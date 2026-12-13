"""FastAPI endpoints for non-identifying SAR scene-quality triage and human review."""
from __future__ import annotations

import csv
import hashlib
import hmac
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, File, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from src.backend.sar_annotation_ingestion import inspect_sentinel1_safe
from src.backend.sar_annotation_repository import SarAnnotationRepository
from src.backend.sar_annotation_schemas import (
    SarSceneAnnotationApproval,
    SarSceneAnnotationCreate,
)
from src.backend.sar_quality_repository import SarSceneQualityRepository
from src.backend.sar_quality_schemas import (
    SarQualityReviewStatus,
    SarSceneQualityAssessmentRequest,
    SarSceneQualityReviewUpdate,
)
from src.backend.sar_quality_service import SarSceneQualityService
from src.ml.sar_quality import FEATURE_COLUMNS
from src.ml.train_sar_quality import split_groups, train_model

router = APIRouter(
    prefix="/api/model3/sar-quality",
    tags=["Model 3 — SAR Scene Quality"],
)


def _services(
    request: Request,
) -> tuple[SarSceneQualityService, SarSceneQualityRepository]:
    return (
        request.app.state.sar_quality_service,
        request.app.state.sar_quality_repository,
    )


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@router.get("/status")
def get_sar_quality_status(request: Request) -> dict[str, Any]:
    """Report model state and whether analyst bearer-token verification is configured."""
    service, _ = _services(request)
    result = service.get_status()
    result["reviewer_auth_enabled"] = bool(request.app.state.settings.sar_quality_reviewer_keys)
    result["reviewer_auth_note"] = (
        "Analyst-specific bearer tokens are enforced."
        if result["reviewer_auth_enabled"]
        else "Local development mode: reviewer handles are not authenticated."
    )
    return result


@router.post("/assess")
def assess_sar_scene(
    payload: SarSceneQualityAssessmentRequest,
    request: Request,
) -> dict[str, Any]:
    """Assess SAR scene-quality metadata without accepting vessel identity or location."""
    service, repository = _services(request)
    features = payload.model_dump(exclude={"scene_token"})
    assessment = service.assess(features)
    assessment_id = str(uuid4())
    review_id = str(uuid4()) if assessment["review_required"] else None
    assessed_at = _utc_now()
    assessment["assessment_id"] = assessment_id
    assessment["review_id"] = review_id
    assessment["assessed_at"] = assessed_at
    repository.create_assessment(
        assessment_id=assessment_id,
        review_id=review_id or str(uuid4()),
        scene_token_sha256=payload.scene_token,
        features=features,
        assessment=assessment,
    )
    return assessment


@router.get("/assessments/{assessment_id}")
def get_sar_scene_assessment(
    assessment_id: str,
    request: Request,
) -> dict[str, Any]:
    """Retrieve one stored scene-quality assessment by its generated record ID."""
    _, repository = _services(request)
    result = repository.get_assessment(assessment_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Scene-quality assessment not found")
    return result


@router.get("/reviews")
def list_sar_quality_reviews(
    request: Request,
    status: SarQualityReviewStatus | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    """List the independent scene-quality human-review queue."""
    _, repository = _services(request)
    items = repository.list_reviews(status=status, limit=limit)
    return {"count": len(items), "reviews": items}


@router.patch("/reviews/{review_id}")
def update_sar_quality_review(
    review_id: str,
    patch: SarSceneQualityReviewUpdate,
    request: Request,
) -> dict[str, Any]:
    """Record an analyst's scene-quality decision and optional notes."""
    _, repository = _services(request)
    updated = repository.update_review(
        review_id=review_id,
        status=patch.status,
        notes=patch.notes,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Scene-quality review not found")
    return updated


# Sentinel-1 annotation lab: ingestion, independent review, and versioned training exports.


def _annotation_repository(request: Request) -> SarAnnotationRepository:
    return request.app.state.sar_annotation_repository


def _safe_child(base: Path, name: str) -> Path:
    root = base.resolve()
    target = (root / name).resolve()
    if not target.is_relative_to(root):
        raise HTTPException(status_code=400, detail="Invalid stored file reference")
    return target


@router.post("/scenes", status_code=201)
async def upload_sentinel1_scene(
    request: Request,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """Ingest one genuine Sentinel-1 SAFE ZIP product with manifest validation."""
    settings = request.app.state.settings
    uploads_dir = Path(settings.sar_quality_uploads_dir)
    previews_dir = Path(settings.sar_quality_previews_dir)
    uploads_dir.mkdir(parents=True, exist_ok=True)
    previews_dir.mkdir(parents=True, exist_ok=True)

    original_name = re.split(r"[\\/]", file.filename or "sentinel1-product.zip")[-1]
    if not original_name.lower().endswith(".zip"):
        raise HTTPException(
            status_code=415,
            detail="Upload a Sentinel-1 SAFE product as a .zip archive.",
        )

    temporary_key = f".{uuid4().hex}.upload"
    temporary_path = uploads_dir / temporary_key
    digest = hashlib.sha256()
    size = 0
    limit = int(settings.sar_quality_max_upload_bytes)
    try:
        with temporary_path.open("wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > limit:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Scene exceeds the configured {limit // (1024 * 1024)} MB upload limit.",
                    )
                digest.update(chunk)
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Uploaded SAFE archive is empty.")

        file_sha256 = digest.hexdigest()
        repository = _annotation_repository(request)
        duplicate = repository.get_scene_by_hash(file_sha256)
        if duplicate:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "This exact Sentinel-1 product is already in the annotation library.",
                    "scene_id": duplicate["scene_id"],
                },
            )

        try:
            inspected = inspect_sentinel1_safe(temporary_path)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        scene_id = uuid4().hex
        storage_key = f"{scene_id}.safe.zip"
        preview_key = f"{scene_id}.png"
        final_archive = uploads_dir / storage_key
        preview_path = previews_dir / preview_key
        temporary_path.replace(final_archive)
        try:
            preview_path.write_bytes(inspected["preview_png"])
            repository.create_scene(
                scene_id=scene_id,
                file_name=original_name[:240],
                storage_key=storage_key,
                preview_key=preview_key,
                file_sha256=file_sha256,
                scene_group_sha256=inspected["scene_group_sha256"],
                file_size_bytes=size,
                metadata=inspected["metadata"],
                features=inspected["features"],
            )
        except Exception:
            final_archive.unlink(missing_ok=True)
            preview_path.unlink(missing_ok=True)
            raise
        result = repository.get_scene(scene_id)
        if result is None:
            raise HTTPException(status_code=500, detail="Scene was stored but could not be retrieved.")
        result.pop("storage_key", None)
        result.pop("preview_key", None)
        result.pop("annotations", None)
        return result
    except HTTPException:
        raise
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Could not store the uploaded SAFE product.") from exc
    finally:
        temporary_path.unlink(missing_ok=True)
        await file.close()


@router.get("/scenes")
def list_sentinel1_scenes(
    request: Request,
    limit: int = Query(default=100, ge=1, le=200),
) -> dict[str, Any]:
    scenes = _annotation_repository(request).list_scenes(limit=limit)
    return {"count": len(scenes), "scenes": scenes}


@router.get("/scenes/{scene_id}")
def get_sentinel1_scene(scene_id: str, request: Request) -> dict[str, Any]:
    scene = _annotation_repository(request).get_scene(scene_id)
    if scene is None:
        raise HTTPException(status_code=404, detail="Sentinel-1 scene not found.")
    scene.pop("storage_key", None)
    scene.pop("preview_key", None)
    return scene


@router.get("/scenes/{scene_id}/preview")
def get_sentinel1_scene_preview(scene_id: str, request: Request) -> FileResponse:
    scene = _annotation_repository(request).get_scene(scene_id)
    if scene is None:
        raise HTTPException(status_code=404, detail="Sentinel-1 scene not found.")
    path = _safe_child(Path(request.app.state.settings.sar_quality_previews_dir), scene["preview_key"])
    if not path.is_file():
        raise HTTPException(status_code=410, detail="Scene preview is no longer available.")
    return FileResponse(path, media_type="image/png", filename=f"{scene_id}-quicklook.png")


@router.post("/scenes/{scene_id}/annotations", status_code=201)
def create_sentinel1_annotation(
    scene_id: str,
    payload: SarSceneAnnotationCreate,
    request: Request,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_reviewer(request, payload.reviewer_tag, authorization)
    repository = _annotation_repository(request)
    scene = repository.get_scene(scene_id)
    if scene is None:
        raise HTTPException(status_code=404, detail="Sentinel-1 scene not found.")
    allowed_evidence = set(scene["metadata"].get("evidence_files", []))
    unknown_evidence = sorted(set(payload.evidence_refs) - allowed_evidence)
    if unknown_evidence:
        raise HTTPException(
            status_code=422,
            detail={"message": "Evidence references must point to files in the uploaded SAFE product.", "unknown": unknown_evidence},
        )
    annotation = repository.create_annotation(
        annotation_id=uuid4().hex,
        scene_id=scene_id,
        decision=payload.decision,
        reviewer_tag=payload.reviewer_tag,
        criteria=payload.criteria.model_dump(),
        evidence_refs=payload.evidence_refs,
        notes=payload.notes.strip(),
    )
    if annotation is None:
        raise HTTPException(status_code=404, detail="Sentinel-1 scene not found.")
    return annotation


@router.post("/annotations/{annotation_id}/approve")
def approve_sentinel1_annotation(
    annotation_id: str,
    payload: SarSceneAnnotationApproval,
    request: Request,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    _verify_reviewer(request, payload.approver_tag, authorization)
    annotation, error = _annotation_repository(request).approve_annotation(
        annotation_id, payload.approver_tag
    )
    if error == "not_found":
        raise HTTPException(status_code=404, detail="Annotation not found.")
    if error == "independent_approver_required":
        raise HTTPException(
            status_code=409,
            detail="A different analyst must approve this annotation.",
        )
    if annotation is None:
        raise HTTPException(status_code=500, detail="Could not approve annotation.")
    return annotation


@router.get("/dataset/versions")
def list_sar_quality_dataset_versions(request: Request) -> dict[str, Any]:
    versions = _annotation_repository(request).list_dataset_versions()
    return {"count": len(versions), "versions": versions}


@router.post("/dataset/export", status_code=201)
def export_approved_sar_quality_dataset(request: Request) -> dict[str, Any]:
    """Create an immutable CSV snapshot from independently approved scene labels only."""
    repository = _annotation_repository(request)
    approved_rows = repository.get_approved_training_rows()

    # One record per acquisition group. Conflicting approved decisions are quarantined.
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in approved_rows:
        grouped.setdefault(row["scene_group_sha256"], []).append(row)
    export_rows: list[dict[str, Any]] = []
    conflicted_groups: list[str] = []
    for group_digest, group_rows in sorted(grouped.items()):
        labels = {row["usable_label"] for row in group_rows}
        if len(labels) != 1:
            conflicted_groups.append(group_digest)
            continue
        export_rows.append(group_rows[-1])

    exports_dir = Path(request.app.state.settings.sar_quality_exports_dir)
    exports_dir.mkdir(parents=True, exist_ok=True)
    file_name = f"sar-scene-quality-{uuid4().hex[:12]}.csv"
    export_path = exports_dir / file_name
    fieldnames = ["scene_group_sha256", "usable_label", *FEATURE_COLUMNS]
    with export_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for row in export_rows:
            features = row["features"]
            csv_row: dict[str, Any] = {
                "scene_group_sha256": row["scene_group_sha256"],
                "usable_label": row["usable_label"],
            }
            for feature in FEATURE_COLUMNS:
                value = features.get(feature)
                if isinstance(value, bool):
                    csv_row[feature] = "true" if value else "false"
                else:
                    csv_row[feature] = "" if value is None else value
            writer.writerow(csv_row)

    labels = [row["usable_label"] for row in export_rows]
    groups = {row["scene_group_sha256"] for row in export_rows}
    training_ready = False
    readiness_note = (
        f"{len(export_rows)} approved acquisition groups; {sum(labels)} usable and "
        f"{len(labels) - sum(labels)} unusable labels."
    )
    if conflicted_groups:
        readiness_note += f" {len(conflicted_groups)} conflicting acquisition groups were excluded."
    if len(export_rows) < 30 or len(groups) < 15 or set(labels) != {0, 1}:
        readiness_note += " Training is blocked: require at least 30 approved rows, 15 acquisition groups, and both labels."
    else:
        split_rows = [
            {
                "scene_group_sha256": row["scene_group_sha256"],
                "usable_label": row["usable_label"],
            }
            for row in export_rows
        ]
        try:
            split_groups(split_rows, seed=42)
            training_ready = True
            readiness_note += " Group-disjoint train/calibration/test partitions passed the minimum row and class checks."
        except ValueError as exc:
            readiness_note += f" Training is blocked by split validation: {exc}"

    csv_bytes = export_path.read_bytes()
    version = repository.create_dataset_version(
        file_name=file_name,
        sha256=hashlib.sha256(csv_bytes).hexdigest(),
        row_count=len(export_rows),
        usable_count=sum(labels),
        unusable_count=len(labels) - sum(labels),
        group_count=len(groups),
        training_ready=training_ready,
        readiness_note=readiness_note,
    )
    return {
        **version,
        "download_url": f"/api/model3/sar-quality/dataset/versions/{version['version']}/download",
        "excluded_conflicting_groups": len(conflicted_groups),
    }


@router.get("/dataset/versions/{version}/download")
def download_sar_quality_dataset(version: int, request: Request) -> FileResponse:
    record = _annotation_repository(request).get_dataset_version(version)
    if record is None:
        raise HTTPException(status_code=404, detail="Dataset version not found.")
    path = _safe_child(Path(request.app.state.settings.sar_quality_exports_dir), record["file_name"])
    if not path.is_file():
        raise HTTPException(status_code=410, detail="Dataset export file is no longer available.")
    return FileResponse(
        path,
        media_type="text/csv",
        filename=f"sar-scene-quality-v{version:04d}.csv",
    )


@router.post("/dataset/versions/{version}/train")
async def train_model3_from_dataset_version(
    version: int,
    request: Request,
) -> dict[str, Any]:
    """Train Model 3 only from a previously exported, independently approved dataset."""
    repository = _annotation_repository(request)
    record = repository.get_dataset_version(version)
    if record is None:
        raise HTTPException(status_code=404, detail="Dataset version not found.")
    if not record["training_ready"]:
        raise HTTPException(
            status_code=409,
            detail={"message": "This dataset version has not passed training-readiness checks.", "readiness_note": record["readiness_note"]},
        )
    dataset_path = _safe_child(
        Path(request.app.state.settings.sar_quality_exports_dir), record["file_name"]
    )
    if not dataset_path.is_file():
        raise HTTPException(status_code=410, detail="Dataset export file is no longer available.")
    settings = request.app.state.settings
    try:
        result = await run_in_threadpool(
            train_model,
            dataset_path,
            settings.sar_quality_model_path,
            settings.sar_quality_metrics_path,
            42,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not result.get("checkpoint_exported"):
        raise HTTPException(
            status_code=422,
            detail={"message": "Model 3 did not pass held-out promotion gates; no checkpoint was exported.", "evaluation": result.get("evaluation")},
        )
    request.app.state.sar_quality_service.load()
    return {
        "training_status": "trained_and_promoted" if request.app.state.sar_quality_service.is_model_loaded else "checkpoint_exported_but_runtime_reload_failed",
        "dataset_version": version,
        "model_status": request.app.state.sar_quality_service.get_status(),
        "evaluation": result.get("evaluation"),
        "dataset": result.get("dataset"),
    }

def _verify_reviewer(
    request: Request, reviewer_tag: str, authorization: str | None
) -> None:
    """Verify an analyst-specific bearer token when reviewer keys are configured."""
    configured = request.app.state.settings.sar_quality_reviewer_keys
    if not configured:
        return  # Explicit local-development mode; handles are not authenticated.
    expected = configured.get(reviewer_tag.casefold())
    scheme, separator, token = (authorization or "").partition(" ")
    if (
        expected is None
        or not separator
        or scheme.casefold() != "bearer"
        or not hmac.compare_digest(expected, token.strip())
    ):
        raise HTTPException(
            status_code=401,
            detail="A valid bearer token for this analyst handle is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

