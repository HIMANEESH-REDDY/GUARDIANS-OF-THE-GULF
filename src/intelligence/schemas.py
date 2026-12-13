"""Shared request/response contracts for the STARFORGE intelligence engines."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from src.intelligence.evidence import EvidenceItem

EngineName = Literal["sar", "ais", "fusion", "llm"]
AlertSeverity = Literal["info", "low", "medium", "high"]
FusionStatus = Literal["matched", "unmatched", "ambiguous"]


class GeoBounds(BaseModel):
    """North-up geographic bounds of a scene."""

    south: float = Field(..., ge=-90.0, le=90.0)
    west: float = Field(..., ge=-180.0, le=180.0)
    north: float = Field(..., ge=-90.0, le=90.0)
    east: float = Field(..., ge=-180.0, le=180.0)

    @model_validator(mode="after")
    def _ordered(self) -> "GeoBounds":
        if self.north <= self.south:
            raise ValueError("north must be greater than south")
        if self.east <= self.west:
            raise ValueError("east must be greater than west")
        return self


class GeoFence(BaseModel):
    """A named polygon, e.g. a marine protected area or restricted zone."""

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    kind: Literal["mpa", "restricted", "port", "other"] = "mpa"
    polygon: list[list[float]] = Field(..., min_length=3)
    notes: str | None = None


class AisPoint(BaseModel):
    """One AIS position report."""

    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    observed_at: str
    speed_knots: float | None = Field(default=None, ge=0.0, le=102.3)
    course_deg: float | None = Field(default=None, ge=0.0, lt=360.0)
    heading_deg: float | None = Field(default=None, ge=0.0, lt=360.0)
    nav_status: int | None = None
    accuracy_m: float | None = Field(default=None, ge=0.0)


class VesselTrack(BaseModel):
    """AIS history for one vessel."""

    vessel_id: str = Field(..., min_length=1)
    name: str | None = None
    mmsi: str | None = None
    category: str = "unknown"
    points: list[AisPoint] = Field(..., min_length=1)


class SarSceneRequest(BaseModel):
    """A SAR scene as a base64-encoded grayscale image plus optional metadata."""

    model_config = ConfigDict(extra="forbid")

    scene_id: str = "scene-1"
    image_base64: str | None = Field(
        default=None,
        max_length=16_000_000,
        description="Base64 encoded 8-bit grayscale PNG/JPEG/TIFF. Demo scene when omitted.",
    )
    bounds: GeoBounds | None = None
    pixel_size_m: float = Field(default=10.0, gt=0.0, le=1000.0)
    land_mask_base64: str | None = Field(default=None, max_length=16_000_000)
    pfa: float = Field(default=1e-4, gt=0.0, lt=0.5)
    guard_cells: int = Field(default=6, ge=0, le=20)
    train_cells: int = Field(default=10, ge=2, le=40)
    min_length_m: float = Field(default=15.0, gt=0.0)
    max_length_m: float = Field(default=500.0, gt=0.0)
    max_candidates: int = Field(default=100, ge=1, le=500)


class SarCandidate(BaseModel):
    """One vessel candidate extracted from SAR imagery."""

    id: str
    pixel_x: float
    pixel_y: float
    latitude: float | None = None
    longitude: float | None = None
    bbox_px: list[int] = Field(..., min_length=4, max_length=4)
    area_px: int
    peak_snr: float
    mean_snr: float
    contrast: float
    elongation: float
    length_m: float | None = None
    width_m: float | None = None
    heading_deg: float | None = None
    evidence_score: float = Field(..., ge=0.0, le=1.0)
    factors: list[dict[str, Any]] = Field(default_factory=list)
    evidence_id: str


class SarDetectionResponse(BaseModel):
    """Result of the deterministic SAR detection pipeline."""

    scene_id: str
    candidates: list[SarCandidate] = Field(default_factory=list)
    evidence: list[EvidenceItem] = Field(default_factory=list)
    scene: dict[str, Any] = Field(default_factory=dict)
    processing_ms: float = 0.0
    method: str = "adaptive CFAR (gamma approximation) + morphology + connected components"
    notes: list[str] = Field(default_factory=list)


class AisAnalysisRequest(BaseModel):
    """AIS tracks plus optional geographic restrictions and vessel baselines."""

    tracks: list[VesselTrack] = Field(..., min_length=1)
    geofences: list[GeoFence] = Field(default_factory=list)
    gap_threshold_hours: float = Field(default=4.0, gt=0.0)
    loiter_speed_knots: float = Field(default=1.0, ge=0.0)
    loiter_min_hours: float = Field(default=2.0, gt=0.0)
    speed_tolerance_knots: float = Field(default=6.0, ge=0.0)
    course_tolerance_deg: float = Field(default=35.0, ge=0.0, le=180.0)
    geofence_fishing_speed_knots: float = Field(default=8.0, ge=0.0)


class AisAlert(BaseModel):
    """One explainable behavioural alert raised by the rule engine."""

    id: str
    vessel_id: str
    rule: str
    severity: AlertSeverity
    summary: str
    observed_at: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    evidence_score: float = Field(..., ge=0.0, le=1.0)
    factors: list[dict[str, Any]] = Field(default_factory=list)
    evidence_id: str
    refs: list[str] = Field(default_factory=list)
    alternative_explanations: list[str] = Field(default_factory=list)


class AisAnalysisResponse(BaseModel):
    """Result of the deterministic AIS rule engine."""

    tracks_analysed: int
    points_analysed: int
    alerts: list[AisAlert] = Field(default_factory=list)
    evidence: list[EvidenceItem] = Field(default_factory=list)
    vessel_summaries: list[dict[str, Any]] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class FusionRequest(BaseModel):
    """Correlate SAR candidates with AIS tracks."""

    scene_id: str = "scene-1"
    candidates: list[SarCandidate] = Field(..., min_length=1)
    tracks: list[VesselTrack] = Field(default_factory=list)
    geofences: list[GeoFence] = Field(default_factory=list)
    observed_at: str | None = None
    base_uncertainty_m: float = Field(default=250.0, ge=0.0)
    max_time_delta_minutes: float = Field(default=90.0, gt=0.0)
    match_radius_m: float = Field(default=750.0, gt=0.0)


class FusionCandidate(BaseModel):
    """Matched / unmatched / ambiguous classification for one SAR candidate."""

    candidate_id: str
    status: FusionStatus
    latitude: float | None = None
    longitude: float | None = None
    vessel_id: str | None = None
    vessel_name: str | None = None
    distance_m: float | None = None
    uncertainty_m: float | None = None
    time_delta_minutes: float | None = None
    trajectory_consistent: bool | None = None
    in_protected_area: bool = False
    protected_area_names: list[str] = Field(default_factory=list)
    evidence_score: float = Field(..., ge=0.0, le=1.0)
    factors: list[dict[str, Any]] = Field(default_factory=list)
    explanation: str = ""
    alternatives: list[str] = Field(default_factory=list)
    evidence_id: str
    refs: list[str] = Field(default_factory=list)


class FusionResponse(BaseModel):
    """Result of deterministic SAR/AIS correlation."""

    scene_id: str
    candidates: list[FusionCandidate] = Field(default_factory=list)
    unmatched_candidates: int = 0
    matched_candidates: int = 0
    ambiguous_candidates: int = 0
    evidence: list[EvidenceItem] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class IntelligenceCase(BaseModel):
    """Evidence bundle handed to the LLM reasoning layer."""

    case_id: str
    title: str
    summary: str = ""
    vessel: dict[str, Any] | None = None
    observed_at: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    evidence: list[EvidenceItem] = Field(default_factory=list)
    alerts: list[AisAlert] = Field(default_factory=list)
    fusion: list[FusionCandidate] = Field(default_factory=list)
    sar_candidates: list[SarCandidate] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class IntelligenceAnswer(BaseModel):
    """Structured, citation-checked answer from the intelligence layer."""

    mode: Literal["llm", "rules"]
    model: str | None = None
    answer: str
    key_findings: list[str] = Field(default_factory=list)
    alternative_explanations: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)
    recommended_checks: list[str] = Field(default_factory=list)
    citations: list[str] = Field(default_factory=list)
    disclaimer: str = (
        "Evidence scores are transparent heuristic weights, not calibrated probabilities. "
        "Human review is required before any operational action."
    )
