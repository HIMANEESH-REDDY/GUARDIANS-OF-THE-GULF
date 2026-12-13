"""Safe, provenance-preserving ingestion of Sentinel-1 SAFE ZIP products.

Only product metadata and a genuine SAFE quick-look are surfaced. The original
archive is stored under an opaque generated key; no AIS/vessel fields are read.
"""
from __future__ import annotations

import hashlib
import io
import math
import re
import statistics
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import PurePosixPath
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from src.ml.sar_quality import FEATURE_COLUMNS

MAX_SCENE_UPLOAD_BYTES = 512 * 1024 * 1024
MAX_SAFE_ENTRIES = 30000
MAX_SAFE_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
MAX_PREVIEW_BYTES = 24 * 1024 * 1024
MAX_ANNOTATION_XML_BYTES = 8 * 1024 * 1024
MAX_TIFF_FALLBACK_BYTES = 128 * 1024 * 1024
PREVIEW_SIZE = (1800, 1200)


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].split(":")[-1]


def _xml_values(root: ET.Element) -> dict[str, list[str]]:
    values: dict[str, list[str]] = {}
    for node in root.iter():
        name = _local_name(node.tag)
        value = (node.text or "").strip()
        if value:
            values.setdefault(name, []).append(value)
    return values


def _first(values: dict[str, list[str]], *names: str) -> str | None:
    for name in names:
        candidates = values.get(name, [])
        if candidates:
            return candidates[0]
    return None


def _number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def _safe_member_name(name: str) -> bool:
    if not name or "\\" in name or name.startswith(("/", "\\")):
        return False
    path = PurePosixPath(name)
    return not path.is_absolute() and all(part not in {"", ".", ".."} for part in path.parts) and ":" not in path.parts[0]


def _read_limited(archive: zipfile.ZipFile, member: zipfile.ZipInfo, limit: int) -> bytes:
    if member.file_size > limit:
        raise ValueError(f"SAFE member exceeds the {limit // (1024 * 1024)} MB processing limit.")
    with archive.open(member, "r") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("SAFE member exceeded its processing limit.")
    return data


def _make_preview(archive: zipfile.ZipFile, members: dict[str, zipfile.ZipInfo],
                  quicklook_name: str | None, measurement_name: str) -> bytes:
    candidates: list[tuple[str, int]] = []
    if quicklook_name:
        candidates.append((quicklook_name, MAX_PREVIEW_BYTES))
    else:
        info = members[measurement_name]
        if info.file_size > MAX_TIFF_FALLBACK_BYTES:
            raise ValueError(
                "This SAFE product has no quick-look image and its measurement TIFF is too large "
                "for safe preview generation. Use a SAFE product that includes preview/quick-look.png."
            )
        candidates.append((measurement_name, MAX_TIFF_FALLBACK_BYTES))

    last_error: Exception | None = None
    for name, limit in candidates:
        try:
            raw = _read_limited(archive, members[name], limit)
            with Image.open(io.BytesIO(raw)) as opened:
                image = ImageOps.exif_transpose(opened)
                image.thumbnail(PREVIEW_SIZE, Image.Resampling.LANCZOS)
                if image.mode not in {"RGB", "RGBA"}:
                    image = ImageOps.autocontrast(image.convert("L")).convert("RGB")
                else:
                    image = image.convert("RGB")
                output = io.BytesIO()
                image.save(output, format="PNG", optimize=True)
                return output.getvalue()
        except Exception as exc:
            last_error = exc
    raise ValueError(f"Could not create a preview from the SAFE product: {last_error}")


def inspect_sentinel1_safe(path: Path) -> dict[str, Any]:
    """Validate a Sentinel-1 SAFE ZIP and extract auditable metadata plus a quick-look."""
    if not zipfile.is_zipfile(path):
        raise ValueError("Upload must be a valid Sentinel-1 SAFE ZIP product.")
    try:
        archive = zipfile.ZipFile(path, "r")
    except (OSError, zipfile.BadZipFile) as exc:
        raise ValueError("SAFE ZIP archive could not be opened.") from exc

    with archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_SAFE_ENTRIES:
            raise ValueError("SAFE archive is empty or contains too many entries.")
        total_uncompressed = 0
        members: dict[str, zipfile.ZipInfo] = {}
        for info in infos:
            if not _safe_member_name(info.filename):
                raise ValueError("SAFE archive contains an unsafe member path.")
            mode = (info.external_attr >> 16) & 0xFFFF
            if mode and (mode & 0o170000) == 0o120000:
                raise ValueError("SAFE archive may not contain symbolic links.")
            if info.flag_bits & 0x1:
                raise ValueError("Encrypted SAFE archives are not supported.")
            total_uncompressed += info.file_size
            if total_uncompressed > MAX_SAFE_UNCOMPRESSED_BYTES:
                raise ValueError("SAFE archive expands beyond the 2 GB processing limit.")
            if info.file_size > 1024 * 1024 and info.compress_size > 0:
                if info.file_size / info.compress_size > 250:
                    raise ValueError("SAFE archive contains a suspicious compression ratio.")
            members[info.filename] = info

        manifest_names = [
            name for name in members if PurePosixPath(name).name.lower() == "manifest.safe"
        ]
        measurement_names = [
            name for name in members
            if "measurement" in PurePosixPath(name).parts
            and PurePosixPath(name).suffix.lower() in {".tif", ".tiff"}
        ]
        annotation_names = [
            name for name in members
            if "annotation" in PurePosixPath(name).parts
            and PurePosixPath(name).suffix.lower() == ".xml"
        ]
        quicklook_names = [
            name for name in members
            if PurePosixPath(name).name.lower() in {"quick-look.png", "quick-look.jpg", "quick-look.jpeg"}
            and "preview" in PurePosixPath(name).parts
        ]
        if len(manifest_names) != 1 or not measurement_names or not annotation_names:
            raise ValueError(
                "Not a complete Sentinel-1 SAFE product: manifest.safe, measurement TIFF and annotation XML are required."
            )

        manifest_name = manifest_names[0]
        manifest_bytes = _read_limited(archive, members[manifest_name], MAX_MANIFEST_BYTES)
        try:
            manifest_root = ET.fromstring(manifest_bytes)
        except ET.ParseError as exc:
            raise ValueError("Sentinel-1 manifest.safe is not valid XML.") from exc
        manifest_values = _xml_values(manifest_root)
        manifest_text = " ".join(
            value for values in manifest_values.values() for value in values
        ).upper()

        product_id = (
            _first(manifest_values, "productURI", "productName", "productId")
            or PurePosixPath(manifest_name).parent.name
        )
        family = _first(manifest_values, "familyName", "missionId", "mission")
        if "SENTINEL-1" not in manifest_text and not re.match(r"^S1[ABC]_", product_id.upper()):
            raise ValueError("SAFE manifest does not identify a Sentinel-1 mission.")
        product_type = (_first(manifest_values, "productType") or "").upper()
        if product_type and product_type not in {"GRD", "SLC", "OCN"}:
            raise ValueError(f"Unsupported Sentinel-1 product type: {product_type}")
        if not product_type:
            match = re.search(r"_((?:GRD|SLC|OCN)[A-Z0-9]*)_", product_id.upper())
            product_type = match.group(1) if match else "UNKNOWN"

        platform_number = _first(manifest_values, "number")
        platform = (
            f"SENTINEL-1{platform_number.upper()}"
            if platform_number and platform_number.upper() in {"A", "B", "C"}
            else family or "SENTINEL-1"
        )
        instrument_mode = _first(manifest_values, "mode", "instrumentMode")
        acquisition_start = _first(manifest_values, "startTime", "productStartTime")
        acquisition_stop = _first(manifest_values, "stopTime", "productStopTime")
        polarization_values = manifest_values.get("transmitterReceiverPolarisation", [])
        polarizations = sorted({value.upper() for value in polarization_values if value.strip()})

        annotation_values: dict[str, list[str]] = {}
        for annotation_name in annotation_names[:8]:
            raw = _read_limited(
                archive, members[annotation_name], MAX_ANNOTATION_XML_BYTES
            )
            try:
                parsed = _xml_values(ET.fromstring(raw))
            except ET.ParseError:
                continue
            for key, values in parsed.items():
                annotation_values.setdefault(key, []).extend(values)

        range_spacing = _number(_first(annotation_values, "rangePixelSpacing"))
        azimuth_spacing = _number(_first(annotation_values, "azimuthPixelSpacing"))
        incidence_values = [
            number for raw in annotation_values.get("incidenceAngle", [])
            if (number := _number(raw)) is not None and 0 <= number <= 70
        ]
        incidence_angle = statistics.median(incidence_values) if incidence_values else None
        width_value = _first(annotation_values, "numberOfSamples")
        height_value = _first(annotation_values, "numberOfLines")
        width = int(width_value) if width_value and width_value.isdigit() else None
        height = int(height_value) if height_value and height_value.isdigit() else None

        measurement_name = sorted(measurement_names)[0]
        quicklook_name = sorted(quicklook_names)[0] if quicklook_names else None
        try:
            import tifffile

            with archive.open(measurement_name, "r") as measurement_stream:
                with tifffile.TiffFile(measurement_stream) as tiff:
                    if not tiff.pages:
                        raise ValueError("Measurement TIFF contains no image pages.")
                    first_page = tiff.pages[0]
                    tiff_width = int(first_page.imagewidth)
                    tiff_height = int(first_page.imagelength)
                    tiff_dtype = str(first_page.dtype)
                    if tiff_width < 1 or tiff_height < 1:
                        raise ValueError("Measurement TIFF has invalid dimensions.")
                    width = width or tiff_width
                    height = height or tiff_height
        except Exception as exc:
            raise ValueError(f"Sentinel-1 measurement member is not a readable TIFF: {exc}") from exc

        preview_png = _make_preview(
            archive, members, quicklook_name, measurement_name
        )

        start_dt = _parse_time(acquisition_start)
        age_hours = (
            max(0.0, (datetime.now(timezone.utc) - start_dt).total_seconds() / 3600.0)
            if start_dt else None
        )
        feature_values: dict[str, Any] = {
            "valid_pixel_fraction": None,
            "nodata_fraction": None,
            "saturation_fraction": None,
            "incidence_angle_deg": incidence_angle,
            "geolocation_rmse_m": None,
            "range_pixel_spacing_m": range_spacing,
            "azimuth_pixel_spacing_m": azimuth_spacing,
            "signal_to_noise_db": None,
            "speckle_cv": None,
            "polarization_count": len(polarizations) or None,
            "radiometric_calibrated": None,
            "thermal_noise_removed": None,
            "terrain_corrected": None,
            "metadata_completeness": None,
            "acquisition_age_hours": age_hours,
        }
        populated = sum(value is not None for value in feature_values.values())
        feature_values["metadata_completeness"] = populated / len(FEATURE_COLUMNS)

        evidence_files = [manifest_name, *sorted(annotation_names[:8]), *sorted(measurement_names[:8])]
        if quicklook_name:
            evidence_files.append(quicklook_name)
        metadata = {
            "mission": "Sentinel-1",
            "platform": platform,
            "product_id": product_id,
            "product_type": product_type,
            "instrument_mode": instrument_mode,
            "acquisition_start": acquisition_start,
            "acquisition_stop": acquisition_stop,
            "polarizations": polarizations,
            "width": width,
            "height": height,
            "measurement_member": measurement_name,
            "annotation_members": sorted(annotation_names[:8]),
            "manifest_member": manifest_name,
            "quicklook_member": quicklook_name,
            "evidence_files": evidence_files,
            "preview_source": "SAFE quick-look" if quicklook_name else "measurement TIFF",
            "metadata_note": (
                "Only values present in the SAFE product were extracted. "
                "Pixel coverage, geolocation RMSE, SNR, speckle and processing flags remain unknown unless independently supplied."
            ),
            "range_pixel_spacing_m": range_spacing,
            "azimuth_pixel_spacing_m": azimuth_spacing,
            "incidence_angle_deg_median": incidence_angle,
        }
        group_digest = hashlib.sha256(product_id.strip().upper().encode("utf-8")).hexdigest()
        return {
            "metadata": metadata,
            "features": feature_values,
            "scene_group_sha256": group_digest,
            "preview_png": preview_png,
        }
