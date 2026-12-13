"""Integration tests for SAFE ingestion, independent annotation and dataset export.

The in-memory SAFE fixture is synthetic test data only; it is never exported as a
production training label or checkpoint.
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

import numpy as np
import tifffile
from fastapi.testclient import TestClient
from PIL import Image

from src.backend.app import create_app
from src.backend.config import PROJECT_ROOT, Settings


def _safe_product_bytes(product_id: str = "S1A_IW_GRDH_1SDV_20250101T000000_SAFE") -> bytes:
    manifest = f"""<?xml version="1.0" encoding="UTF-8"?>
    <xfdu xmlns="urn:ccsds:schema:xfdu:1">
      <metadataSection>
        <metadataObject><metadataWrap><xmlData>
          <generalProductInformation>
            <productURI>{product_id}</productURI>
            <productType>GRD</productType>
            <mode>IW</mode>
            <startTime>2025-01-01T00:00:00Z</startTime>
            <stopTime>2025-01-01T00:01:00Z</stopTime>
            <transmitterReceiverPolarisation>VV</transmitterReceiverPolarisation>
            <transmitterReceiverPolarisation>VH</transmitterReceiverPolarisation>
          </generalProductInformation>
          <platform><familyName>SENTINEL-1</familyName><number>A</number></platform>
        </xmlData></metadataWrap></metadataObject>
      </metadataSection>
    </xfdu>""".encode()

    annotation = b"""<?xml version="1.0"?>
    <product>
      <imageInformation>
        <numberOfSamples>64</numberOfSamples>
        <numberOfLines>64</numberOfLines>
        <rangePixelSpacing>10.0</rangePixelSpacing>
        <azimuthPixelSpacing>10.0</azimuthPixelSpacing>
      </imageInformation>
      <geolocationGridPoint><incidenceAngle>34.5</incidenceAngle></geolocationGridPoint>
    </product>"""

    tiff_bytes = io.BytesIO()
    tifffile.imwrite(tiff_bytes, np.arange(64 * 64, dtype=np.uint16).reshape(64, 64))
    quicklook_bytes = io.BytesIO()
    Image.new("RGB", (64, 64), (42, 80, 110)).save(quicklook_bytes, format="PNG")

    prefix = f"{product_id}.SAFE/"
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(prefix + "manifest.safe", manifest)
        archive.writestr(prefix + "annotation/s1a-iw-grd-vv.xml", annotation)
        archive.writestr(prefix + "measurement/s1a-iw-grd-vv.tiff", tiff_bytes.getvalue())
        archive.writestr(prefix + "preview/quick-look.png", quicklook_bytes.getvalue())
    return output.getvalue()


def _client(tmp_path: Path, reviewer_keys: dict[str, str] | None = None) -> TestClient:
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
        sqlite_path=tmp_path / "annotations.db",
        db_backend="sqlite",
        sar_quality_reviewer_keys=reviewer_keys or {},
        seed_on_startup=False,
    )
    return TestClient(create_app(settings))


def _upload(client: TestClient, payload: bytes | None = None):
    return client.post(
        "/api/model3/sar-quality/scenes",
        files={"file": ("sentinel1-safe.zip", payload or _safe_product_bytes(), "application/zip")},
    )


def test_safe_ingestion_extracts_manifest_metadata_and_real_preview(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = _upload(client)
        assert response.status_code == 201, response.text
        scene = response.json()
        assert scene["metadata"]["mission"] == "Sentinel-1"
        assert scene["metadata"]["platform"] == "SENTINEL-1A"
        assert scene["metadata"]["product_type"] == "GRD"
        assert scene["metadata"]["polarizations"] == ["VH", "VV"]
        assert scene["metadata"]["width"] == 64
        assert scene["features"]["incidence_angle_deg"] == 34.5
        assert scene["features"]["range_pixel_spacing_m"] == 10.0
        assert scene["features"]["signal_to_noise_db"] is None

        listed = client.get("/api/model3/sar-quality/scenes")
        assert listed.status_code == 200
        assert listed.json()["count"] == 1

        preview = client.get(f"/api/model3/sar-quality/scenes/{scene['scene_id']}/preview")
        assert preview.status_code == 200
        assert preview.headers["content-type"] == "image/png"
        assert preview.content.startswith(b"\x89PNG")


def test_non_sentinel_archive_is_rejected(tmp_path: Path) -> None:
    invalid = io.BytesIO()
    with zipfile.ZipFile(invalid, "w") as archive:
        archive.writestr("product/manifest.safe", "<manifest>not Sentinel data</manifest>")
        archive.writestr("product/measurement/image.tiff", b"not a tiff")
        archive.writestr("product/annotation/image.xml", "<annotation/>")
    with _client(tmp_path) as client:
        response = _upload(client, invalid.getvalue())
        assert response.status_code == 422
        assert "Sentinel-1" in response.json()["detail"]


def test_annotation_requires_evidence_and_independent_approval(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        scene_response = _upload(client)
        assert scene_response.status_code == 201, scene_response.text
        scene = scene_response.json()
        evidence = scene["metadata"]["evidence_files"]
        payload = {
            "reviewer_tag": "analyst-01",
            "decision": "usable",
            "criteria": {
                "metadata_consistent": True,
                "coverage_acceptable": True,
                "geolocation_quality_verified": True,
            },
            "evidence_refs": [evidence[0], evidence[1]],
            "notes": "Manifest and annotation metadata reviewed against the scene.",
        }
        annotation_response = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json=payload,
        )
        assert annotation_response.status_code == 201, annotation_response.text
        annotation = annotation_response.json()
        assert annotation["approved"] is False

        same_reviewer = client.post(
            f"/api/model3/sar-quality/annotations/{annotation['annotation_id']}/approve",
            json={"approver_tag": "analyst-01"},
        )
        assert same_reviewer.status_code == 409

        independent = client.post(
            f"/api/model3/sar-quality/annotations/{annotation['annotation_id']}/approve",
            json={"approver_tag": "reviewer-02"},
        )
        assert independent.status_code == 200
        assert independent.json()["approved"] is True
        assert independent.json()["approver_tag"] == "reviewer-02"

        detail = client.get(f"/api/model3/sar-quality/scenes/{scene['scene_id']}")
        assert detail.status_code == 200
        assert detail.json()["latest_annotation"]["approved"] is True


def test_only_approved_labels_enter_versioned_export_and_training_is_gated(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        scene = _upload(client).json()
        evidence = scene["metadata"]["evidence_files"]
        response = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json={
                "reviewer_tag": "analyst-01",
                "decision": "unusable",
                "criteria": {"coverage_acceptable": False},
                "evidence_refs": [evidence[0]],
                "notes": "Coverage evidence is insufficient for analyst use.",
            },
        )
        assert response.status_code == 201
        annotation_id = response.json()["annotation_id"]

        export = client.post("/api/model3/sar-quality/dataset/export")
        assert export.status_code == 201
        first_version = export.json()
        assert first_version["row_count"] == 0
        assert first_version["training_ready"] is False

        approved = client.post(
            f"/api/model3/sar-quality/annotations/{annotation_id}/approve",
            json={"approver_tag": "reviewer-02"},
        )
        assert approved.status_code == 200

        export = client.post("/api/model3/sar-quality/dataset/export")
        assert export.status_code == 201
        version = export.json()
        assert version["row_count"] == 1
        assert version["unusable_count"] == 1
        assert version["training_ready"] is False

        downloaded = client.get(version["download_url"])
        assert downloaded.status_code == 200
        assert "scene_group_sha256,usable_label" in downloaded.text
        assert ",0," in downloaded.text

        blocked = client.post(
            f"/api/model3/sar-quality/dataset/versions/{version['version']}/train"
        )
        assert blocked.status_code == 409


def test_duplicate_safe_product_is_not_stored_twice(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        first = _upload(client)
        assert first.status_code == 201
        second = _upload(client)
        assert second.status_code == 409
        assert second.json()["detail"]["scene_id"] == first.json()["scene_id"]
        assert client.get("/api/model3/sar-quality/scenes").json()["count"] == 1


def test_safe_archive_path_traversal_is_rejected(tmp_path: Path) -> None:
    invalid = io.BytesIO()
    with zipfile.ZipFile(invalid, "w") as archive:
        archive.writestr("../manifest.safe", "<manifest>SENTINEL-1</manifest>")
        archive.writestr("../measurement/image.tiff", b"unsafe")
        archive.writestr("../annotation/image.xml", "<annotation/>")
    with _client(tmp_path) as client:
        response = _upload(client, invalid.getvalue())
        assert response.status_code == 422
        assert "unsafe member path" in response.json()["detail"]


def test_safe_archive_with_invalid_measurement_tiff_is_rejected(tmp_path: Path) -> None:
    invalid = io.BytesIO()
    product_id = "S1A_IW_GRDH_1SDV_20250101T000000_SAFE"
    prefix = f"{product_id}.SAFE/"
    manifest = f"""<xfdu><generalProductInformation>
      <productURI>{product_id}</productURI><productType>GRD</productType>
      <familyName>SENTINEL-1</familyName><startTime>2025-01-01T00:00:00Z</startTime>
    </generalProductInformation></xfdu>"""
    annotation = "<product><numberOfSamples>64</numberOfSamples><numberOfLines>64</numberOfLines></product>"
    quicklook = io.BytesIO()
    Image.new("RGB", (16, 16), (20, 30, 40)).save(quicklook, format="PNG")
    with zipfile.ZipFile(invalid, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(prefix + "manifest.safe", manifest)
        archive.writestr(prefix + "annotation/a.xml", annotation)
        archive.writestr(prefix + "measurement/a.tiff", b"not-a-tiff")
        archive.writestr(prefix + "preview/quick-look.png", quicklook.getvalue())
    with _client(tmp_path) as client:
        response = _upload(client, invalid.getvalue())
        assert response.status_code == 422
        assert "not a readable TIFF" in response.json()["detail"]


def test_evidence_must_reference_uploaded_safe_members(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        scene = _upload(client).json()
        response = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json={
                "reviewer_tag": "analyst-01",
                "decision": "usable",
                "criteria": {},
                "evidence_refs": ["C:/Users/private/evidence.txt"],
                "notes": "This is an invalid external evidence reference.",
            },
        )
        assert response.status_code == 422
        assert "Evidence references" in response.json()["detail"]["message"]


def test_new_annotation_revision_supersedes_previously_approved_label(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        scene = _upload(client).json()
        evidence = scene["metadata"]["evidence_files"]
        first = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json={
                "reviewer_tag": "analyst-01",
                "decision": "usable",
                "criteria": {},
                "evidence_refs": [evidence[0]],
                "notes": "Initial scene quality decision based on the manifest.",
            },
        ).json()
        approved = client.post(
            f"/api/model3/sar-quality/annotations/{first['annotation_id']}/approve",
            json={"approver_tag": "reviewer-02"},
        )
        assert approved.status_code == 200

        second = client.post(
            f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations",
            json={
                "reviewer_tag": "analyst-03",
                "decision": "needs_more_data",
                "criteria": {"geolocation_quality_verified": None},
                "evidence_refs": [evidence[1]],
                "notes": "A later review found that more geolocation evidence is needed.",
            },
        )
        assert second.status_code == 201
        export = client.post("/api/model3/sar-quality/dataset/export")
        assert export.status_code == 201
        assert export.json()["row_count"] == 0


def test_configured_analyst_tokens_are_required_for_review_and_approval(tmp_path: Path) -> None:
    reviewer_token = "analyst-token-0123456789-0123456789-abcdef"
    approver_token = "approver-token-9876543210-9876543210-fedcba"
    keys = {"analyst-01": reviewer_token, "reviewer-02": approver_token}
    with _client(tmp_path, reviewer_keys=keys) as client:
        status = client.get("/api/model3/sar-quality/status")
        assert status.status_code == 200
        assert status.json()["reviewer_auth_enabled"] is True

        scene = _upload(client).json()
        evidence = scene["metadata"]["evidence_files"]
        payload = {
            "reviewer_tag": "analyst-01",
            "decision": "usable",
            "criteria": {"metadata_consistent": True},
            "evidence_refs": [evidence[0]],
            "notes": "Authenticated analyst review of SAFE manifest.",
        }
        endpoint = f"/api/model3/sar-quality/scenes/{scene['scene_id']}/annotations"
        assert client.post(endpoint, json=payload).status_code == 401
        assert client.post(
            endpoint,
            json=payload,
            headers={"Authorization": "Bearer incorrect-token"},
        ).status_code == 401

        created = client.post(
            endpoint,
            json=payload,
            headers={"Authorization": f"Bearer {reviewer_token}"},
        )
        assert created.status_code == 201, created.text
        annotation_id = created.json()["annotation_id"]
        approve_url = f"/api/model3/sar-quality/annotations/{annotation_id}/approve"
        approve_payload = {"approver_tag": "reviewer-02"}
        assert client.post(approve_url, json=approve_payload).status_code == 401
        approved = client.post(
            approve_url,
            json=approve_payload,
            headers={"Authorization": f"Bearer {approver_token}"},
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["approved"] is True
