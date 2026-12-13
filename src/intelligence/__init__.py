"""Deterministic maritime intelligence engines for STARFORGE.

Three signal-processing / rule-based engines (SAR, AIS, fusion) plus one
LLM reasoning layer that may only explain evidence produced by those engines.
No trained task-specific ML models are used here.
"""

from src.intelligence.evidence import (
    EVIDENCE_SCORE_NOTE,
    EvidenceFactor,
    EvidenceItem,
    make_evidence,
)
from src.intelligence.schemas import (
    AisAlert,
    AisAnalysisRequest,
    AisAnalysisResponse,
    AisPoint,
    FusionCandidate,
    FusionRequest,
    FusionResponse,
    GeoBounds,
    GeoFence,
    IntelligenceCase,
    SarCandidate,
    SarDetectionResponse,
    SarSceneRequest,
    VesselTrack,
)

__all__ = [
    "AisAlert",
    "AisAnalysisRequest",
    "AisAnalysisResponse",
    "AisPoint",
    "EVIDENCE_SCORE_NOTE",
    "EvidenceFactor",
    "EvidenceItem",
    "FusionCandidate",
    "FusionRequest",
    "FusionResponse",
    "GeoBounds",
    "GeoFence",
    "IntelligenceCase",
    "SarCandidate",
    "SarDetectionResponse",
    "SarSceneRequest",
    "VesselTrack",
    "make_evidence",
]
