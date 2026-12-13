"""End-to-end orchestration for the deterministic engines + reasoning layer."""

from __future__ import annotations

from typing import Any, Iterable

from src.intelligence.ais_rules import analyse_ais
from src.intelligence.demo import build_demo_scene
from src.intelligence.evidence import EVIDENCE_SCORE_NOTE
from src.intelligence.fusion import correlate
from src.intelligence.llm.engine import MaritimeIntelligenceEngine
from src.intelligence.sar.processor import detect_vessels
from src.intelligence.schemas import (
    AisAlert,
    AisAnalysisRequest,
    FusionCandidate,
    FusionRequest,
    GeoFence,
    IntelligenceCase,
    SarCandidate,
    SarSceneRequest,
    VesselTrack,
)


def build_case(
    case_id: str,
    title: str,
    *,
    summary: str = "",
    vessel: dict[str, Any] | None = None,
    observed_at: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    sar_candidates: Iterable[SarCandidate] = (),
    alerts: Iterable[AisAlert] = (),
    fusion: Iterable[FusionCandidate] = (),
    evidence: Iterable[Any] = (),
    metadata: dict[str, Any] | None = None,
) -> IntelligenceCase:
    deduped = {}
    for item in evidence:
        deduped[item.id] = item
    ordered = sorted(deduped.values(), key=lambda item: item.score, reverse=True)
    return IntelligenceCase(
        case_id=case_id,
        title=title,
        summary=summary,
        vessel=vessel,
        observed_at=observed_at,
        latitude=latitude,
        longitude=longitude,
        evidence=ordered,
        alerts=list(alerts),
        fusion=list(fusion),
        sar_candidates=list(sar_candidates),
        metadata=metadata or {},
    )


def run_demo(
    question: str | None = None,
    engine: MaritimeIntelligenceEngine | None = None,
) -> dict[str, Any]:
    """Run the full STARFORGE pipeline on the fixed synthetic scene."""
    engine = engine or MaritimeIntelligenceEngine()
    scene = build_demo_scene()
    sar_request = SarSceneRequest(scene_id=scene["scene_id"])
    sar = detect_vessels(sar_request)

    tracks = [VesselTrack(**item) for item in scene["tracks"]]
    fences = [GeoFence(**item) for item in scene["geofences"]]
    ais = analyse_ais(AisAnalysisRequest(tracks=tracks, geofences=fences))
    fusion = correlate(
        FusionRequest(
            scene_id=scene["scene_id"],
            candidates=sar.candidates,
            tracks=tracks,
            geofences=fences,
            observed_at=scene["observed_at"],
        )
    )

    case = build_case(
        "STARFORGE-DEMO-001",
        "Synthetic Gulf SAR/AIS evidence case",
        summary=(
            "Synthetic SAR scene with matching AIS tracks, one protected-area loiter, "
            "one reporting gap and deliberately ambiguous correlations."
        ),
        vessel=None,
        observed_at=scene["observed_at"],
        sar_candidates=sar.candidates,
        alerts=ais.alerts,
        fusion=fusion.candidates,
        evidence=[*sar.evidence, *ais.evidence, *fusion.evidence],
        metadata={"synthetic": True, "scene_bounds": scene["bounds"], "pixel_size_m": scene["pixel_size_m"]},
    )
    answer = engine.answer(
        case,
        question or "Summarise what the deterministic evidence supports and what remains unresolved.",
    )
    return {
        "synthetic": True,
        "scene": {
            "id": scene["scene_id"],
            "observed_at": scene["observed_at"],
            "bounds": scene["bounds"],
            "pixel_size_m": scene["pixel_size_m"],
            "notes": scene["notes"],
        },
        "sar": sar.model_dump(),
        "ais": ais.model_dump(),
        "fusion": fusion.model_dump(),
        "case": case.model_dump(),
        "answer": answer.model_dump(),
        "report_markdown": engine.report_markdown(case, answer),
        "score_note": EVIDENCE_SCORE_NOTE,
    }


def capabilities(engine: MaritimeIntelligenceEngine | None = None) -> dict[str, Any]:
    engine = engine or MaritimeIntelligenceEngine()
    return {
        "platform": "STARFORGE Maritime Evidence Intelligence",
        "engines": [
            {
                "id": "sar",
                "name": "Adaptive CFAR SAR detection",
                "method": "OS-CFAR median background + robust noise + gamma tail factor, morphology, connected components",
                "trained_model": False,
            },
            {
                "id": "ais",
                "name": "AIS rule engine",
                "method": "kinematic consistency, gaps, loitering, route deviation, geofences, per-vessel robust thresholds",
                "trained_model": False,
            },
            {
                "id": "fusion",
                "name": "Deterministic SAR/AIS correlation",
                "method": "space/time gating, uncertainty growth, trajectory axis check, evidence ranking",
                "trained_model": False,
            },
            {
                "id": "llm",
                "name": "Citation-checked reasoning layer",
                "method": "optional OpenAI-compatible LLM; deterministic fallback; cannot create evidence",
                "trained_model": False,
                "external_service_configured": engine.config.configured,
            },
        ],
        "llm": engine.status(),
        "score_note": EVIDENCE_SCORE_NOTE,
        "human_review_required": True,
    }
