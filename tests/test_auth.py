"""Tests for optional named API-key authentication and audit attribution."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.backend.app import create_app
from src.backend.auth import AuthConfigError, parse_api_keys
from src.backend.config import Settings

TOKEN = "a" * 40
VIEWER_TOKEN = "v" * 40


def _keys():
    return parse_api_keys(f"alice:analyst:{TOKEN};victor:viewer:{VIEWER_TOKEN}")


def _app(tmp_path: Path, *, required: bool):
    return create_app(
        Settings(
            db_backend="sqlite",
            sqlite_path=tmp_path / ("auth_test.db" if required else "open_test.db"),
            uploads_dir=tmp_path / "uploads",
            seed_on_startup=True,
            auth_required=required,
            api_keys=_keys(),
        )
    )


def _first_review(client: TestClient) -> dict:
    reviews = client.get("/api/reviews", headers={"X-API-Key": TOKEN}).json()
    assert reviews
    return reviews[0]


def test_auth_required_rejects_missing_and_invalid_keys(tmp_path: Path) -> None:
    with TestClient(_app(tmp_path, required=True)) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/status").status_code == 200

        anonymous = client.get("/api/vessels")
        assert anonymous.status_code == 401
        assert "Authentication required" in anonymous.json()["detail"]

        invalid = client.get("/api/vessels", headers={"X-API-Key": "wrong"})
        assert invalid.status_code == 401

        authorized = client.get("/api/vessels", headers={"X-API-Key": TOKEN})
        assert authorized.status_code == 200


def test_review_update_uses_authenticated_actor_and_role(tmp_path: Path) -> None:
    with TestClient(_app(tmp_path, required=True)) as client:
        review = _first_review(client)
        reviewer = client.patch(
            f"/api/reviews/{review['id']}",
            json={"status": "reviewing", "notes": "authenticated review"},
            headers={"X-API-Key": TOKEN},
        )
        assert reviewer.status_code == 200
        latest = reviewer.json()["auditHistory"][0]
        assert latest["actor"] == "alice"
        assert latest["status"] == "reviewing"

        forbidden = client.patch(
            f"/api/reviews/{review['id']}",
            json={"status": "reviewing"},
            headers={"X-API-Key": VIEWER_TOKEN},
        )
        assert forbidden.status_code == 403
        assert "cannot perform this action" in forbidden.json()["detail"]


def test_open_mode_records_declared_analyst_name(tmp_path: Path) -> None:
    with TestClient(_app(tmp_path, required=False)) as client:
        review = _first_review(client)
        response = client.patch(
            f"/api/reviews/{review['id']}",
            json={"notes": "open-mode note"},
            headers={"X-Analyst": "Dana Analyst"},
        )
        assert response.status_code == 200
        assert response.json()["auditHistory"][0]["actor"] == "Dana Analyst"


def test_auth_status_reports_principal_without_leaking_tokens(tmp_path: Path) -> None:
    with TestClient(_app(tmp_path, required=True)) as client:
        payload = client.get(
            "/api/auth/status", headers={"X-API-Key": TOKEN}
        ).json()
        assert payload["auth_required"] is True
        assert payload["configured_keys"] == 2
        assert payload["principal"] == {
            "name": "alice",
            "role": "analyst",
            "authenticated": True,
        }
        assert TOKEN not in str(payload)
        assert VIEWER_TOKEN not in str(payload)


def test_invalid_key_configuration_is_rejected() -> None:
    with pytest.raises(AuthConfigError):
        parse_api_keys("alice:analyst:short")
    with pytest.raises(AuthConfigError):
        parse_api_keys(f"alice:superuser:{TOKEN}")
    with pytest.raises(AuthConfigError):
        parse_api_keys(f"alice:analyst:{TOKEN};alice:viewer:{VIEWER_TOKEN}")
