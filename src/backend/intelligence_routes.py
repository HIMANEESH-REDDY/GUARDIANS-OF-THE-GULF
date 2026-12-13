"""REST endpoints for the deterministic STARFORGE intelligence engines."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field

from src.backend.repository import MaritimeRepository
from src.intelligence.ais_rules import analyse_ais
from src.intelligence.evidence import make_evidence
from src.intelligence.fusion import correlate
from src.intelligence.llm.engine import MaritimeIntelligenceEngine
from src.intelligence.pipeline import build_case, capabilities, run_demo
from src.intelligence.sar.processor import detect_vessels
from src.intelligence.schemas import (
    AisAnalysisRequest,
    AisAnalysisResponse,
    FusionRequest,
    FusionResponse,
    IntelligenceCase,
    SarDetectionResponse,
    SarSceneRequest,
    VesselTrack,
)

router = APIRouter(prefix="/api/intelligence", tags=["STARFORGE Intelligence"])


class CaseRequest(BaseModel):
    """Select a case for reasoning: explicit case, persisted vessel, or demo."""

    vessel_id: str | None = None
    case: IntelligenceCase | None = None
    question: str = Field(
        default="Summarise what the evidence supports, what is unresolved, and what to check next.",
        max_length=2000,
    )


class ReportRequest(BaseModel):
    vessel_id: str | None = None
    case: IntelligenceCase | None = None


def _engine(request: Request) -> MaritimeIntelligenceEngine:
    engine: MaritimeIntelligenceEngine = request.app.state.intelligence
    return engine


def _repo(request: Request) -> MaritimeRepository:
    return request.app.state.repository


def _case_for_vessel(vessel_id: str, request: Request) -> IntelligenceCase:
    repo = _repo(request)
    snapshot = repo.get_snapshot()
    vessel = next((item for item in snapshot.vessels if item.id == vessel_id), None)
    if vessel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Vessel '{vessel_id}' not found")

    track_points = snapshot.tracks.get(vessel_id, [])
    tracks: list[VesselTrack] = []
    if len(track_points) >= 2:
        tracks = [
            VesselTrack(
                vessel_id=vessel.id,
                name=vessel.name,
                mmsi=vessel.mmsi,
                category=vessel.category,
                points=[
                    {
                        "latitude": point.latitude,
                        "longitude": point.longitude,
                        "observed_at": point.observedAt,
                        "speed_knots": point.speedKnots,
                        "course_deg": point.courseDeg,
                    }
                    for point in track_points
                ],
            )
        ]

    ais = analyse_ais(AisAnalysisRequest(tracks=tracks)) if tracks else None
    reviews = [item for item in snapshot.reviews if item.vesselId == vessel_id]

    evidence = []
    if ais:
        evidence.extend(ais.evidence)
    for review in reviews:
        evidence.append(
            make_evidence(
                f"EV-REVIEW-{review.id}",
                "analyst_review",
                review.source,
                review.summary,
                observed_at=review.observedAt,
                factors=[
                    (
                        "analyst_review",
                        1.0,
                        review.confidence if review.confidence is not None else 0.5,
                        f"review status {review.status}",
                    )
                ],
                refs=[f"review:{review.id}"],
                data={"kind": review.kind, "status": review.status},
            )
        )

    return build_case(
        f"STARFORGE-{vessel_id}",
        f"Vessel investigation — {vessel.name or vessel.id}",
        summary="Case assembled from the STARFORGE repository (AIS track, reviews, deterministic rules).",
        vessel={
            "id": vessel.id,
            "name": vessel.name,
            "mmsi": vessel.mmsi,
            "imo": vessel.imo,
            "category": vessel.category,
            "flag": vessel.flag,
            "synthetic": vessel.synthetic,
            "last_observed_at": vessel.observedAt,
            "latitude": vessel.latitude,
            "longitude": vessel.longitude,
            "legacy_ml_prediction": vessel.mlPrediction.model_dump() if vessel.mlPrediction else None,
        },
        observed_at=vessel.observedAt,
        latitude=vessel.latitude,
        longitude=vessel.longitude,
        alerts=ais.alerts if ais else [],
        evidence=evidence,
        metadata={
            "synthetic": vessel.synthetic,
            "has_track": bool(tracks),
            "legacy_ml_retained_as_benchmark": vessel.mlPrediction is not None,
            "source": "SQLite repository",
        },
    )


def _select_case(payload: CaseRequest | ReportRequest, request: Request) -> IntelligenceCase:
    if payload.case is not None:
        return payload.case
    if payload.vessel_id:
        return _case_for_vessel(payload.vessel_id, request)
    demo = run_demo(engine=_engine(request))
    return IntelligenceCase(**demo["case"])


@router.get("/capabilities")
def get_capabilities(request: Request) -> dict[str, Any]:
    return capabilities(_engine(request))


@router.post("/sar/detect", response_model=SarDetectionResponse)
def sar_detect(payload: SarSceneRequest | None = None) -> SarDetectionResponse:
    """Run adaptive CFAR detection. Omit image_base64 to analyse the demo scene."""
    try:
        return detect_vessels(payload or SarSceneRequest())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/ais/analyse", response_model=AisAnalysisResponse)
def ais_analyse(payload: AisAnalysisRequest) -> AisAnalysisResponse:
    return analyse_ais(payload)


@router.post("/fusion/correlate", response_model=FusionResponse)
def fusion_correlate(payload: FusionRequest) -> FusionResponse:
    return correlate(payload)


@router.get("/demo")
def intelligence_demo(request: Request) -> dict[str, Any]:
    """Run the full synthetic pipeline and return evidence, answer and report."""
    return run_demo(engine=_engine(request))


@router.get("/case/{vessel_id}")
def intelligence_case(vessel_id: str, request: Request) -> IntelligenceCase:
    return _case_for_vessel(vessel_id, request)


@router.post("/ask")
def intelligence_ask(payload: CaseRequest, request: Request) -> dict[str, Any]:
    case = _select_case(payload, request)
    engine = _engine(request)
    answer = engine.answer(case, payload.question)
    return {"case_id": case.case_id, "answer": answer.model_dump()}


@router.post("/report")
def intelligence_report(payload: ReportRequest, request: Request) -> dict[str, Any]:
    case = _select_case(payload, request)
    engine = _engine(request)
    answer = engine.answer(case, "Summarise this case for an intelligence report.")
    return {
        "case_id": case.case_id,
        "answer": answer.model_dump(),
        "markdown": engine.report_markdown(case, answer),
    }


def build_report_for_app(app: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Run report generation for a background job without an HTTP request."""
    request = SimpleNamespace(app=app)
    model = ReportRequest(**payload)
    case = _select_case(model, request)
    engine: MaritimeIntelligenceEngine = app.state.intelligence
    answer = engine.answer(case, "Summarise this case for an intelligence report.")
    return {
        "case_id": case.case_id,
        "answer": answer.model_dump(),
        "markdown": engine.report_markdown(case, answer),
    }


@router.post("/report/jobs", status_code=status.HTTP_202_ACCEPTED)
def submit_intelligence_report(payload: ReportRequest, request: Request) -> dict[str, Any]:
    """Queue report generation and return a pollable job instead of blocking."""
    jobs = request.app.state.jobs
    job = jobs.submit("intelligence_report", payload.model_dump(exclude_none=True))
    return {
        "job": job,
        "poll_url": f"/api/jobs/{job['id']}",
        "note": "Generation runs in the background with bounded retries.",
    }
