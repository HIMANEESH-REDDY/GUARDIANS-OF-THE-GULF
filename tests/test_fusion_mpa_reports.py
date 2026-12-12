"""Comprehensive backend tests for AIS CSV ingestion, SAR-AIS correlation, alerts, MPA checks, reports, and security."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.config import PROJECT_ROOT, Settings
from src.backend.security import SlidingWindowRateLimiter


def _settings(tmp_path: Path, seed: bool = True) -> Settings:
    return Settings(
        model_path=PROJECT_ROOT / "models" / "oceansentinel_model.joblib",
        metrics_path=PROJECT_ROOT / "models" / "metrics.json",
        sar_model_path=PROJECT_ROOT / "models" / "sar_ship_yolov8n.pt",
        sar_metrics_path=PROJECT_ROOT / "models" / "sar_metrics.json",
        db_backend="sqlite",
        sqlite_path=tmp_path / "fusion_test.db",
        uploads_dir=tmp_path / "uploads",
        seed_on_startup=seed,
    )


def test_ais_csv_preview_import_validation_and_persistence(tmp_path: Path) -> None:
    cfg = _settings(tmp_path, seed=False)
    csv_text = (
        "mmsi,shipname,lat,lng,basedatetime,sog,cog\n"
        "419100201,ARABIAN SCOUT,12.22,53.18,2026-12-12T10:05:00Z,9.5,112\n"
        "419100201,ARABIAN SCOUT,12.22,53.18,2026-12-12T10:05:00Z,9.5,112\n"
        "badmmsi,INVALID MMSI ROW,12.10,53.10,2026-12-12T10:05:00Z,5.0,90\n"
        "419100202,OUT OF RANGE,95.0,53.10,2026-12-12T10:05:00Z,5.0,90\n"
        "419100203,MISSING TIME ROW,12.15,53.05,,4.2,85\n"
    ).encode("utf-8")

    with TestClient(create_app(cfg)) as client:
        prev = client.post(
            "/api/ais/datasets/preview",
            files={"file": ("../../malicious/test_ais.csv", csv_text, "text/csv")},
        )
        assert prev.status_code == 200
        p = prev.json()
        assert p["filename"] == "test_ais.csv"
        assert p["total_rows"] == 5
        assert p["valid_rows"] == 2  # row 1 + row 5 (row 2 duplicate, row 3 bad MMSI, row 4 bad lat)
        assert p["rejected_rows"] == 2
        assert p["duplicate_rows"] == 1
        assert p["missing_timestamp_count"] == 1

        imp = client.post(
            "/api/ais/datasets/import",
            files={"file": ("socotra_ais.csv", csv_text, "text/csv")},
            data={"dataset_name": "Socotra Test AIS", "source": "Test AIS Archive", "synthetic": "true"},
        )
        assert imp.status_code == 200
        body = imp.json()
        ds_id = body["dataset_id"]
        assert body["valid_rows"] == 2
        assert body["rejected_rows"] == 2
        assert body["duplicate_rows"] == 1

    # Restart app on same SQLite DB and verify persistence
    with TestClient(create_app(cfg)) as client2:
        listed = client2.get("/api/ais/datasets").json()
        assert listed["count"] == 1
        assert listed["datasets"][0]["dataset_id"] == ds_id
        detail = client2.get(f"/api/ais/datasets/{ds_id}/records").json()
        assert detail["count"] == 2
        # Row 1 falls inside Socotra Archipelago WHMP polygon
        assert detail["records"][0]["inside_mpa"] is True
        assert "Socotra" in (detail["records"][0]["mpa_name"] or "")


def test_real_sar_correlation_alerts_mpa_and_reports(tmp_path: Path) -> None:
    sar_img = PROJECT_ROOT / "data" / "ssdd_yolo" / "images" / "test" / "000001.jpg"
    if not sar_img.exists() or not (PROJECT_ROOT / "models" / "sar_ship_yolov8n.pt").exists():
        pytest.skip("SSDD test image or SAR YOLOv8 weights not present")

    cfg = _settings(tmp_path, seed=True)
    # 000001.jpg has 1 ship around pixel center (241.9, 98.3) on 416x323.
    # Choose bounds so detection projects near (12.20, 53.20) inside Socotra Archipelago; add one unmatched AIS outside and no match for detection if AIS far away.
    far_ais_csv = (
        "mmsi,vessel_name,latitude,longitude,observed_at,speed_knots,course_deg\n"
        "419555001,FAR TRADER,10.00,56.00,2026-12-12T10:10:00Z,10.2,180\n"
    ).encode("utf-8")

    with TestClient(create_app(cfg)) as client:
        # Check MPA catalog loaded from bundled UNESCO MarineRegions dataset
        mpa_res = client.get("/api/mpa/boundaries")
        assert mpa_res.status_code == 200
        mpa_body = mpa_res.json()
        assert mpa_body["metadata"]["available"] is True
        assert mpa_body["metadata"]["feature_count"] == 14

        chk = client.post(
            "/api/mpa/check",
            json={
                "points": [
                    {"id": "socotra", "latitude": 12.156, "longitude": 53.038},
                    {"id": "open-ocean", "latitude": 2.0, "longitude": 65.0},
                ]
            },
        ).json()
        assert chk["results"][0]["inside_mpa"] is True
        assert "Socotra" in chk["results"][0]["mpa_name"]
        assert chk["results"][1]["inside_mpa"] is False

        # Import far AIS archive so SAR detection becomes Unmatched (Potential AIS-Dark)
        imp = client.post(
            "/api/ais/datasets/import",
            files={"file": ("far.csv", far_ais_csv, "text/csv")},
            data={"dataset_name": "Far Traffic", "synthetic": "true"},
        ).json()
        ds_id = imp["dataset_id"]

        # Analyze real unseen SSDD SAR chip via YOLOv8
        bounds = json.dumps({"minLat": 11.9, "minLon": 52.8, "maxLat": 12.5, "maxLon": 53.5})
        sar = client.post(
            "/api/sar/analyze",
            files={"file": ("000001.jpg", sar_img.read_bytes(), "image/jpeg")},
            data={
                "acquisition_timestamp": "2026-12-12T10:00:00Z",
                "region": "Socotra Corridor",
                "source": "Official SSDD Test Chip (test geo bounds)",
                "bounds": bounds,
            },
        )
        assert sar.status_code == 200
        sar_body = sar.json()
        sar_id = sar_body["analysis_id"]
        assert sar_body["number_of_detections"] >= 1

        # Run backend correlation twice -> verify deduplicated alerts
        corr1 = client.post(
            "/api/sar/correlate",
            json={
                "sar_analysis_id": sar_id,
                "ais_dataset_id": ds_id,
                "distance_tolerance_km": 10.0,
                "time_tolerance_minutes": 60.0,
                "create_alerts": True,
            },
        )
        assert corr1.status_code == 200
        c_body = corr1.json()
        assert c_body["summary"]["unmatched_potential_dark"] >= 1
        assert "not confirmed evidence of illegal activity" in c_body["items"][0]["reason"]
        assert c_body["items"][0]["inside_mpa"] is True

        corr2 = client.post(
            "/api/sar/correlate",
            json={
                "sar_analysis_id": sar_id,
                "ais_dataset_id": ds_id,
                "distance_tolerance_km": 10.0,
                "time_tolerance_minutes": 60.0,
                "create_alerts": True,
            },
        )
        assert corr2.status_code == 200

        reviews = client.get("/api/reviews").json()
        sar_reviews = [r for r in reviews if r.get("sourceType") == "sar" and r.get("sarAnalysisId") == sar_id]
        assert len(sar_reviews) == sar_body["number_of_detections"]
        rev_id = sar_reviews[0]["id"]

        # Update SAR alert status -> resolved + analyst notes, verify audit history
        patched = client.patch(
            f"/api/reviews/{rev_id}",
            json={"status": "resolved", "notes": "Verified local artisanal craft outside AIS class A mandate."},
        )
        assert patched.status_code == 200
        p_json = patched.json()
        assert p_json["status"] == "resolved"
        assert len(p_json["auditHistory"]) >= 2

        # Combined reports in JSON, TXT, and CSV
        rpt_json = client.get(
            "/api/reports/export",
            params={"format": "json", "sar_analysis_id": sar_id, "correlation_run_id": c_body["correlation_run_id"]},
        )
        assert rpt_json.status_code == 200
        rj = rpt_json.json()
        assert rj["sar_analysis"]["analysis_id"] == sar_id
        assert rj["correlation_run"]["correlation_run_id"] == c_body["correlation_run_id"]
        assert any(a["id"] == rev_id for a in rj["alerts_and_reviews"])

        rpt_txt = client.get(
            "/api/reports/export",
            params={"format": "txt", "sar_analysis_id": sar_id},
        )
        assert rpt_txt.status_code == 200
        assert "OCEANSENTINEL AI" in rpt_txt.text
        assert sar_id in rpt_txt.text
        assert "Socotra" in rpt_txt.text

        rpt_csv = client.get(
            "/api/reports/export",
            params={"format": "csv", "sar_analysis_id": sar_id},
        )
        assert rpt_csv.status_code == 200
        assert "sar_correlation" in rpt_csv.text


def test_upload_security_magic_bytes_mpa_validation_and_rate_limit(tmp_path: Path) -> None:
    cfg = _settings(tmp_path, seed=False)
    app = create_app(cfg)
    with TestClient(app) as client:
        # Spoofed PNG magic bytes rejected with 415
        bad_png = client.post(
            "/api/sar/analyze",
            files={"file": ("fake.png", b"NOT_A_PNG_HEADER_BYTES", "image/png")},
        )
        assert bad_png.status_code == 415

        # Binary file disguised as .csv rejected
        bad_csv = client.post(
            "/api/ais/datasets/preview",
            files={"file": ("bad.csv", b"mmsi,lat,lon\x00\x01\x02", "text/csv")},
        )
        assert bad_csv.status_code == 415

        # Invalid GeoJSON CRS rejected with 422
        bad_mpa = client.post(
            "/api/mpa/upload",
            files={
                "file": (
                    "bad.geojson",
                    json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [10, 10]}}]}).encode(),
                    "application/geo+json",
                )
            },
        )
        assert bad_mpa.status_code == 422

        # Trigger rate limiter explicitly
        app.state.rate_limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
        csv_ok = b"lat,lon\n10.0,75.0\n"
        assert client.post("/api/ais/datasets/preview", files={"file": ("a.csv", csv_ok, "text/csv")}).status_code == 200
        assert client.post("/api/ais/datasets/preview", files={"file": ("a.csv", csv_ok, "text/csv")}).status_code == 200
        assert client.post("/api/ais/datasets/preview", files={"file": ("a.csv", csv_ok, "text/csv")}).status_code == 429
