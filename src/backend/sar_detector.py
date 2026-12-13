"""Deterministic SAR bright-target candidate detection using adaptive local-background CFAR."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any
import math

import numpy as np
from PIL import Image

from src.backend.sar_module.imaging import cfar_candidates, load_image


@dataclass
class SarDetectionItem:
    id: str
    confidence: float
    bbox_xywh: list[float]
    pixel_x: float
    pixel_y: float
    latitude: float | None = None
    longitude: float | None = None
    label: str = "bright-target candidate"


def extract_geotiff_bounds(path: Path) -> tuple[dict[str, float] | None, dict[str, Any]]:
    """Read WGS84 bounds from GeoTIFF tiepoint/scale tags when coordinates are degrees."""
    if path.suffix.lower() not in {".tif", ".tiff"}:
        return None, {}
    try:
        import tifffile

        with tifffile.TiffFile(path) as tif:
            page = tif.pages[0]
            shape = page.shape
            if len(shape) == 2:
                height, width = shape
            elif len(shape) == 3 and shape[-1] in (3, 4):
                height, width = shape[:2]
            elif len(shape) == 3 and shape[0] in (3, 4):
                height, width = shape[1:]
            else:
                height, width = shape[:2]
            tags = {tag.name: tag.value for tag in page.tags.values()}
            tie = tags.get("ModelTiepointTag")
            scale = tags.get("ModelPixelScaleTag")
            metadata: dict[str, Any] = {"tiff_shape": [int(height), int(width)]}
            if tie is None or scale is None or len(tie) < 6 or len(scale) < 2:
                return None, metadata
            i, j, _k, x0, y0, _z = [float(v) for v in tie[:6]]
            sx, sy = float(scale[0]), float(scale[1])
            if sx <= 0.0 or sy <= 0.0:
                return None, metadata
            lon_a = x0 - i * sx
            lon_b = lon_a + width * sx
            lat_a = y0 + j * sy
            lat_b = lat_a - height * sy
            min_lon, max_lon = min(lon_a, lon_b), max(lon_a, lon_b)
            min_lat, max_lat = min(lat_a, lat_b), max(lat_a, lat_b)
            metadata["tiepoint"] = [i, j, x0, y0]
            metadata["pixel_scale"] = [sx, sy]
            if not (-180.0 <= min_lon < max_lon <= 180.0 and -90.0 <= min_lat < max_lat <= 90.0):
                metadata["projected_crs_note"] = (
                    "GeoTIFF coordinates are not WGS84 degrees. Supply explicit WGS84 scene bounds."
                )
                return None, metadata
            return {
                "minLat": round(min_lat, 6),
                "minLon": round(min_lon, 6),
                "maxLat": round(max_lat, 6),
                "maxLon": round(max_lon, 6),
            }, metadata
    except Exception as exc:
        return None, {"geotiff_metadata_error": type(exc).__name__}


def _save_preview(image: np.ndarray, path: Path) -> None:
    finite = image[np.isfinite(image)]
    if finite.size == 0:
        raise ValueError("SAR image contains no finite pixel values.")
    low, high = np.percentile(finite, [1.0, 99.5])
    if high <= low:
        low, high = float(finite.min()), float(finite.max())
    if high <= low:
        preview = np.zeros(image.shape, dtype=np.uint8)
    else:
        preview = (np.clip((image - low) / (high - low), 0.0, 1.0) * 255.0).astype(np.uint8)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(preview, mode="L").save(path, format="PNG")


class SarCfarInferenceService:
    """Runs deterministic SAR candidate extraction; it does not load trained model weights."""

    def __init__(self) -> None:
        self._ready = False

    @property
    def is_loaded(self) -> bool:
        """Compatibility property: the deterministic detector is ready, not a loaded ML model."""
        return self._ready

    @property
    def is_ready(self) -> bool:
        return self._ready

    def load(self) -> None:
        self._ready = True

    def get_info(self) -> dict[str, Any]:
        return {
            "model_loaded": False,
            "detector_ready": self._ready,
            "architecture": "Adaptive local-background CFAR candidate detector",
            "method": "CA-CFAR-like local background and connected-component filtering",
            "device": "CPU",
            "score_semantics": "uncalibrated relative candidate score; not a probability",
            "validation_status": "experimental; requires evaluation on labelled SAR scenes",
            "test_metrics": {},
        }

    def predict_image(
        self,
        image_path: Path,
        preview_out: Path | None = None,
        bounds: dict[str, float] | None = None,
        sigma_threshold: float = 3.8,
        guard_radius: int = 5,
        background_radius: int = 24,
        min_area_px: int = 3,
        max_area_px: int = 2000,
        max_candidates: int = 500,
    ) -> tuple[list[SarDetectionItem], int, int]:
        if not self._ready:
            raise RuntimeError("Deterministic SAR detector has not been initialized.")
        image = load_image(Path(image_path))
        height, width = image.shape
        if preview_out is not None:
            _save_preview(image, Path(preview_out))
        candidates = cfar_candidates(
            image,
            sigma_threshold=sigma_threshold,
            guard_radius=guard_radius,
            background_radius=background_radius,
            min_area_px=min_area_px,
            max_area_px=max_area_px,
            max_candidates=max_candidates,
        )
        detections: list[SarDetectionItem] = []
        for index, candidate in enumerate(candidates, start=1):
            pixel_x = float(candidate["pixel_x"])
            pixel_y = float(candidate["pixel_y"])
            latitude: float | None = None
            longitude: float | None = None
            if bounds is not None:
                latitude = bounds["maxLat"] - (
                    pixel_y / max(1.0, float(height - 1))
                ) * (bounds["maxLat"] - bounds["minLat"])
                longitude = bounds["minLon"] + (
                    pixel_x / max(1.0, float(width - 1))
                ) * (bounds["maxLon"] - bounds["minLon"])
                if not (math.isfinite(latitude) and math.isfinite(longitude)):
                    latitude = longitude = None
                else:
                    latitude = round(latitude, 6)
                    longitude = round(longitude, 6)
            x1, y1, x2, y2 = [float(v) for v in candidate["bbox"]]
            detections.append(
                SarDetectionItem(
                    id=f"cfar-candidate-{index}",
                    confidence=round(float(candidate["confidence"]), 4),
                    bbox_xywh=[
                        round(x1, 1),
                        round(y1, 1),
                        round(max(1.0, x2 - x1 + 1.0), 1),
                        round(max(1.0, y2 - y1 + 1.0), 1),
                    ],
                    pixel_x=round(pixel_x, 1),
                    pixel_y=round(pixel_y, 1),
                    latitude=latitude,
                    longitude=longitude,
                )
            )
        return detections, width, height
