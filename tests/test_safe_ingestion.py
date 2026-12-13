"""End-to-end ingestion of a minimal synthetic Sentinel-1 SAFE ZIP.

The archive is generated in a temporary directory inside the test. It is test
data only and is never written to the repository or treated as a real product.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import numpy as np
import tifffile
from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import Settings

PRODUCT_ID = "S1B_IW_GRDH_1SDV_20250202T030405_SAFE"


def _manifest() -> bytes:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<xfdu xmlns="urn:ccsds:schema:xfdu:1">
  <metadataSection>
    <metadataObject><metadataWrap><xmlData>
      <generalProductInformation>
        <productURI>{PRODUCT_ID}</productURI>
        <productType>GRD</productType>
        <mode>IW</mode>
        <startTime>2025-02-02T03:04:05Z</startTime>
        <stopTime>2025-02-02T03:05:05Z</stopTime>
        <transmitterReceiverPolarisation>VV</transmitterReceiverPolarisation>
        <transmitterReceiverPolarisation>VH</transmitterReceiverPolarisation>
      </generalProductInformation>
      <platform><familyName>SENTINEL-1</familyName><number>B</number></platform>
    </xmlData></metadataWrap></metadataObject>
  </metadataSection>
</xfdu>""".encode("utf-8")


def _annotation() -> bytes:
    return b"""<?xml version="1.0"?>
<product>
  <imageInformation>
    <numberOfSamples>48</numberOfSamples>
    <numberOfLines>32</numberOfLines>
    <rangePixelSpacing>12.5</rangePixelSpacing>
    <azimuthPixelSpacing>14.0</azimuthPixelSpacing>
  </imageInformation>
  <geolocationGridPoint><incidenceAngle>33.0</incidenceAngle></geolocationGridPoint>
</product>"""


def _measurement() -> bytes:
    rows = np.linspace(20.0, 220.0, 32, dtype=np.float32)
    columns = np.linspace(20.0, 160.0, 48, dtype=np.float32)
    image = np.clip(rows[:, None] + columns[None, :], 0, 4095).astype(np.uint16)
    image[12:20, 18:30] = 3800
    buffer = io.BytesIO()
    tifffile.imwrite(buffer, image)
    return buffer.getvalue()


def _safe_zip(include_measurement: bool = True) -> bytes:
    prefix = f"{PRODUCT_ID}.SAFE/"
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(prefix + "manifest.safe", _manifest())
        archive.writestr(prefix + "annotation/s1b-iw-grd-vv.xml", _annotation())
        if include_measurement:
            archive.writestr(prefix + "measurement/s1b-iw-grd-vv.tiff", _measurement())
    return output.getvalue()


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(
        model_path=tmp_path / "missing-model1.joblib",
        metrics_path=tmp_path / "missing-model1.metrics.json",
        sar_model_path=tmp_path / "missing-yolo.pt",
        sar_metrics_path=tmp_path / "missing-yolo.metrics.json",
        sar_quality_model_path=tmp_path / "missing-model3.json",
        sar_quality_metrics_path=tmp_path / "missing-model3.metrics.json",
        sar_quality_uploads_dir=tmp_path / "uploads",
        sar_quality_previews_dir=tmp_path / "previews",
        sar_quality_exports_dir=tmp_path / "exports",
        sqlite_path=tmp_path / "safe-ingestion.db",
        db_backend="sqlite",
        sar_quality_reviewer_keys={},
        seed_on_startup=False,
    )
    return TestClient(create_app(settings))


def _upload(client: TestClient, payload: bytes):
    return client.post(
        "/api/model3/sar-quality/scenes",
        files={"file": ("minimal-sentinel1-safe.zip", payload, "application/zip")},
    )


def test_minimal_safe_zip_ingests_and_generates_preview(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = _upload(client, _safe_zip())
        assert response.status_code == 201, response.text
        scene = response.json()

        metadata = scene["metadata"]
        assert metadata["mission"] == "Sentinel-1"
        assert metadata["platform"] == "SENTINEL-1B"
        assert metadata["product_type"] == "GRD"
        assert metadata["instrument_mode"] == "IW"
        assert metadata["polarizations"] == ["VH", "VV"]
        assert metadata["width"] == 48
        assert metadata["height"] == 32
        assert metadata["preview_source"] == "measurement TIFF"
        assert metadata["measurement_member"].endswith("measurement/s1b-iw-grd-vv.tiff")
        assert "Only values present in the SAFE product" in metadata["metadata_note"]

        features = scene["features"]
        assert features["incidence_angle_deg"] == 33.0
        assert features["range_pixel_spacing_m"] == 12.5
        assert features["azimuth_pixel_spacing_m"] == 14.0
        assert features["polarization_count"] == 2
        assert 0.0 < features["metadata_completeness"] <= 1.0

        assert len(scene["scene_group_sha256"]) == 64
        assert metadata["manifest_member"] in metadata["evidence_files"]
        assert metadata["measurement_member"] in metadata["evidence_files"]

        listed = client.get("/api/model3/sar-quality/scenes")
        assert listed.status_code == 200
        assert listed.json()["count"] == 1

        preview = client.get(f"/api/model3/sar-quality/scenes/{scene['scene_id']}/preview")
        assert preview.status_code == 200
        assert preview.headers["content-type"] == "image/png"
        assert preview.content.startswith(b"\x89PNG")


def test_ingested_scene_supports_independent_annotation_roundtrip(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        scene = _upload(client, _safe_zip()).json()
        evidence = scene["metadata"]["evidence_files"]

        created = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json={
                "reviewer_tag": "analyst-01",
                "decision": "usable",
                "criteria": {
                    "metadata_consistent": True,
                    "coverage_acceptable": True,
                    "geolocation_quality_verified": True,
                },
                "evidence_refs": [evidence[0], evidence[1]],
                "notes": "Synthetic SAFE manifest and annotation are internally consistent.",
            },
        )
        assert created.status_code == 201, created.text
        annotation = created.json()
        assert annotation["approved"] is False

        approved = client.post(
            f"/api/model3/sar-quality/annotations/{annotation['annotation_id']}/approve",
            json={"approver_tag": "reviewer-02"},
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["approved"] is True

        detail = client.get(f"/api/model3/sar-quality/scenes/{scene['scene_id']}")
        assert detail.status_code == 200
        assert detail.json()["latest_annotation"]["approved"] is True


def test_safe_zip_without_measurement_returns_specific_validation_error(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = _upload(client, _safe_zip(include_measurement=False))
        assert response.status_code == 422, response.text
        assert "Not a complete Sentinel-1 SAFE product" in response.json()["detail"]
        assert "measurement TIFF" in response.json()["detail"]

        listed = client.get("/api/model3/sar-quality/scenes")
        assert listed.status_code == 200
        assert listed.json()["count"] == 0
