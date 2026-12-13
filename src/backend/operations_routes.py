"""Operational endpoints: jobs, backups, webhook deliveries, and retention."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, status

from src.backend.auth import require_roles
from src.backend.database import backup_database, cleanup_retention

router = APIRouter(prefix="/api", tags=["STARFORGE Operations"])


@router.get("/jobs")
def list_jobs(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    require_roles(request, "viewer")
    jobs = request.app.state.jobs
    return {"jobs": jobs.list(limit=limit), "stats": jobs.stats()}


@router.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "viewer")
    job = request.app.state.jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Job '{job_id}' not found")
    return job


@router.post("/admin/backup", status_code=status.HTTP_201_CREATED)
def create_backup(request: Request) -> dict[str, Any]:
    """Create a consistent SQLite backup in the configured backup directory."""
    require_roles(request, "admin")
    settings = request.app.state.settings
    try:
        return backup_database(settings.sqlite_path, settings.backup_dir)
    except Exception as exc:  # noqa: BLE001 - surface storage failure clearly
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Database backup failed: {exc}",
        ) from exc


@router.get("/admin/webhooks")
def list_webhook_deliveries(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    require_roles(request, "admin")
    webhooks = request.app.state.webhooks
    return {
        "configured": webhooks.configured,
        "deliveries": webhooks.list(limit=limit),
    }


@router.post("/admin/retention/cleanup")
def run_retention_cleanup(request: Request) -> dict[str, Any]:
    """Delete finished jobs and webhook deliveries older than the configured windows."""
    require_roles(request, "admin")
    settings = request.app.state.settings
    removed = cleanup_retention(
        settings.sqlite_path,
        job_retention_days=settings.job_retention_days,
        webhook_retention_days=settings.webhook_retention_days,
    )
    return {
        "removed": removed,
        "job_retention_days": settings.job_retention_days,
        "webhook_retention_days": settings.webhook_retention_days,
    }


@router.get("/admin/operations")
def operations_summary(request: Request) -> dict[str, Any]:
    require_roles(request, "admin")
    settings = request.app.state.settings
    jobs = request.app.state.jobs
    webhooks = request.app.state.webhooks
    return {
        "jobs": jobs.stats(),
        "webhooks_configured": webhooks.configured,
        "auth_required": settings.auth_required,
        "configured_keys": len(settings.api_keys),
        "job_retention_days": settings.job_retention_days,
        "webhook_retention_days": settings.webhook_retention_days,
        "backup_dir": str(settings.backup_dir),
        "sqlite_path": str(settings.sqlite_path),
    }
