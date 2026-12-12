"""Pydantic schemas matching the frontend ApiMaritimeAdapter contract and ML API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

VesselCategory = Literal["cargo", "tanker", "fishing", "passenger", "other", "unknown"]
ReviewKind = Literal["reporting_gap", "inconsistent_observation", "other"]
ReviewStatus = Literal["new", "reviewing", "resolved", "dismissed", "escalated"]
DataMode = Literal["live", "demo", "offline"]


class TrackPointSchema(BaseModel):
    """Historical observed track point matching frontend TrackPoint."""

    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    observedAt: str
    speedKnots: float | None = Field(default=None, ge=0.0)
    courseDeg: float | None = Field(default=None, ge=0.0, le=360.0)
    gapBefore: bool | None = None


class MlPredictionSummary(BaseModel):
    """Behavioral ML prediction summary attached to vessel observations."""

    disablingRiskProb: float = Field(..., ge=0.0, le=1.0)
    decisionThreshold: float = Field(..., ge=0.0, le=1.0)
    supervisedDisablingFlagged: bool
    unsupervisedAnomalyScore: float
    unsupervisedAnomalyFlag: bool
    observationStatus: str
    confidence: str
    modelScopeNote: str
    scoredAt: str


class VesselObservationSchema(BaseModel):
    """Vessel observation matching frontend VesselObservation interface."""

    id: str = Field(..., min_length=1)
    name: str | None = None
    mmsi: str | None = None
    imo: str | None = None
    category: VesselCategory
    flag: str | None = None
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    speedKnots: float | None = Field(default=None, ge=0.0)
    courseDeg: float | None = Field(default=None, ge=0.0, le=360.0)
    headingDeg: float | None = Field(default=None, ge=0.0, le=360.0)
    observedAt: str
    receivedAt: str | None = None
    source: str = Field(..., min_length=1)
    synthetic: bool
    destination: str | None = None
    eta: str | None = None
    callSign: str | None = None
    lengthM: float | None = Field(default=None, gt=0.0)
    beamM: float | None = Field(default=None, gt=0.0)
    draughtM: float | None = Field(default=None, gt=0.0)
    navStatus: int | None = None
    mlPrediction: MlPredictionSummary | None = None


class ReviewItemSchema(BaseModel):
    """Analyst review item matching frontend ReviewItem interface."""

    id: str = Field(..., min_length=1)
    vesselId: str | None = None
    kind: ReviewKind
    summary: str = Field(..., min_length=1)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    observedAt: str
    source: str = Field(..., min_length=1)
    evidenceRefs: list[str] = Field(default_factory=list)
    status: ReviewStatus = "new"
    synthetic: bool
    notes: str | None = None
    alternativeExplanations: list[str] | None = None
    sourceType: Literal["ais", "sar"] = "ais"
    sarAnalysisId: str | None = None
    sarDetectionId: str | None = None
    correlationRunId: str | None = None
    aisDatasetId: str | None = None
    mpaName: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    auditHistory: list[dict[str, Any]] = Field(default_factory=list)


class MaritimeSnapshotSchema(BaseModel):
    """Snapshot response matching GET /api/vessels contract."""

    vessels: list[VesselObservationSchema]
    reviews: list[ReviewItemSchema]
    tracks: dict[str, list[TrackPointSchema]]
    latestObservedAt: str | None = None
    attribution: str | None = None


class FeedStatusSchema(BaseModel):
    """Feed status response matching GET /api/status contract."""

    mode: DataMode
    source: str
    latestObservedAt: str | None = None
    receivedAt: str | None = None
    message: str | None = None
    modelLoaded: bool = False
    databaseBackend: str = "sqlite"
    scoredVesselsCount: int = 0


class VesselFeatureInput(BaseModel):
    """Validated input row for OceanSentinel AI behavioral scoring via score_vessels()."""

    model_config = ConfigDict(extra="allow")

    # Core required behavioral & class inputs
    vessel_class: str = Field(..., min_length=1, description="Vessel class (e.g. trawlers, cargo)")
    hours: float = Field(..., ge=0.0, description="Total observed AIS hours")
    positions: float = Field(..., ge=0.0, description="Total AIS position reports")

    # Optional identifiers & registry/AIS fields used by engineer_features()
    mmsi: str | int | None = None
    is_fishing: bool | str = False
    ais_shipname: str | None = None
    registry_shipname: str | None = None
    ais_imo: str | int | None = None
    registry_imo: str | int | None = None
    ais_callsign: str | None = None
    registry_callsign: str | None = None
    best_flag: str | None = None
    ais_flag: str | None = None
    registry_flag: str | None = None
    top_port: str | None = None
    top_port_state: str | None = None

    active_hours: float = Field(default=0.0, ge=0.0)
    active_positions: float = Field(default=0.0, ge=0.0)
    previously_iuu_listed: int = Field(default=0, ge=0)
    number_encounters: float = Field(default=0.0, ge=0.0)
    number_forced_labor_encounters: float = Field(default=0.0, ge=0.0)
    number_iuu_listed_encounters: float = Field(default=0.0, ge=0.0)
    number_previously_iuu_listed_encounters: float = Field(default=0.0, ge=0.0)
    average_voyage_duration_hours: float = Field(default=0.0, ge=0.0)
    number_voyages: float = Field(default=0.0, ge=0.0)
    gaps_count: float = Field(default=0.0, ge=0.0)
    disabling_over_12_hours: float = Field(default=0.0, ge=0.0)
    disabling_over_24_hours: float = Field(default=0.0, ge=0.0)
    overlap_hours_multinames: float = Field(default=0.0, ge=0.0)

    # Optional spatial observation metadata for optional SQLite persistence
    vessel_id: str | None = None
    name: str | None = None
    category: VesselCategory | None = None
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    speed_knots: float | None = Field(default=None, ge=0.0)
    course_deg: float | None = Field(default=None, ge=0.0, le=360.0)
    observed_at: str | None = None

    @model_validator(mode="after")
    def _validate_logical_bounds(self) -> "VesselFeatureInput":
        if self.active_hours > self.hours and self.hours > 0:
            raise ValueError("active_hours cannot exceed total hours")
        if self.active_positions > self.positions and self.positions > 0:
            raise ValueError("active_positions cannot exceed total positions")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be provided when specifying position")
        return self


class PredictRequest(BaseModel):
    """Request payload for POST /api/predict."""

    vessels: list[VesselFeatureInput] = Field(..., min_length=1, max_length=1000)
    persist: bool = False
    synthetic: bool = True
    source: str = Field(
        default="OceanSentinel API (behavioral ML scoring)",
        min_length=1,
    )

    @model_validator(mode="before")
    @classmethod
    def _accept_single_vessel_or_batch(cls, data: Any) -> Any:
        if isinstance(data, dict) and "vessels" not in data:
            if "vessel" in data and isinstance(data["vessel"], dict):
                return {
                    "vessels": [data["vessel"]],
                    "persist": data.get("persist", False),
                    "synthetic": data.get("synthetic", True),
                    "source": data.get("source", "OceanSentinel API (behavioral ML scoring)"),
                }
            # Allow posting a single VesselFeatureInput directly when behavioral keys are present
            if any(k in data for k in ("vessel_class", "hours", "positions")):
                return {"vessels": [data]}
        return data


class ScoredVesselResult(BaseModel):
    """Structured ML prediction result preserving supervised vs unsupervised distinction."""

    mmsi: str | None = None
    vessel_id: str | None = None
    vessel_class: str
    disabling_risk_prob: float = Field(..., ge=0.0, le=1.0)
    decision_threshold: float = Field(..., ge=0.0, le=1.0)
    supervised_disabling_flagged: bool
    unsupervised_anomaly_score: float
    unsupervised_anomaly_flag: bool
    observation_status: str
    confidence: str
    model_scope: str


class PredictResponse(BaseModel):
    """Response payload for POST /api/predict."""

    count: int
    persisted: bool
    model_info: dict[str, Any]
    predictions: list[ScoredVesselResult]


class ReviewUpdateRequest(BaseModel):
    """Payload for PATCH /api/reviews/{review_id}."""

    status: ReviewStatus | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def _ensure_at_least_one_field(self) -> "ReviewUpdateRequest":
        if self.status is None and self.notes is None:
            raise ValueError("Provide at least one of 'status' or 'notes'")
        return self


# ---------------- Historical SAR + AIS Fusion Schemas ----------------

DetectionSource = Literal["experimental_cfar", "imported_detections", "trained_sar_model"]
MatchClassification = Literal["Consistent Observation", "Potential Anomaly", "Insufficient Data"]
SessionStatus = Literal["created", "ready", "matched"]


class AnalysisSessionCreate(BaseModel):
    """Payload to create a new historical SAR-AIS analysis session."""

    name: str = Field(..., min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    distance_tolerance_km: float = Field(default=5.0, gt=0.0, le=500.0)
    time_tolerance_minutes: float = Field(default=60.0, gt=0.0, le=10080.0)
    synthetic: bool = False


class AnalysisSessionSchema(BaseModel):
    """Persisted SAR-AIS analysis session metadata and summary counts."""

    id: str
    name: str
    description: str
    distance_tolerance_km: float
    time_tolerance_minutes: float
    status: SessionStatus
    synthetic: bool
    created_at: str
    updated_at: str
    scene_count: int = 0
    ais_count: int = 0
    detection_count: int = 0
    match_count: int = 0


class SarSceneSchema(BaseModel):
    """Persisted SAR satellite scene metadata."""

    id: str
    session_id: str
    filename: str
    file_format: str
    file_size_bytes: int
    sha256: str
    width: int
    height: int
    channels: int
    dtype: str
    captured_at: str | None = None
    sensor: str = "Sentinel-1 SAR"
    bounds: list[float] | None = None  # [min_lon, min_lat, max_lon, max_lat]
    geotransform: dict[str, Any] | None = None
    georeferenced: bool = False
    synthetic: bool = False
    preview_url: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class AisRecordSchema(BaseModel):
    """Validated historical AIS observation imported into an analysis session."""

    id: str
    session_id: str
    vessel_id: str | None = None
    mmsi: str | None = None
    imo: str | None = None
    vessel_name: str | None = None
    vessel_type: str | None = None
    latitude: float
    longitude: float
    observed_at: str | None = None
    speed_knots: float | None = None
    course_deg: float | None = None
    source: str
    synthetic: bool = False
    row_index: int


class AisImportResponse(BaseModel):
    """Result of uploading and validating an AIS CSV dataset."""

    session_id: str
    imported_count: int
    skipped_count: int
    missing_timestamp_count: int
    validation_errors: list[str] = Field(default_factory=list)
    validation_warnings: list[str] = Field(default_factory=list)
    records: list[AisRecordSchema] = Field(default_factory=list)


class SarDetectionSchema(BaseModel):
    """Vessel detection candidate linked to a SAR scene."""

    id: str
    session_id: str
    scene_id: str
    detection_source: DetectionSource
    pixel_x: float | None = None
    pixel_y: float | None = None
    bbox: list[float] | None = None  # [x1, y1, x2, y2] in pixels
    latitude: float | None = None
    longitude: float | None = None
    detected_at: str | None = None
    confidence: float = Field(..., ge=0.0, le=1.0)
    area_pixels: float | None = None
    peak_intensity: float | None = None
    snr_db: float | None = None
    synthetic: bool = False
    notes: str | None = None


class SarDetectRequest(BaseModel):
    """Parameters for running experimental CFAR vessel detection on a SAR scene."""

    scene_id: str
    sigma_threshold: float = Field(default=3.8, ge=1.5, le=12.0)
    min_area_px: int = Field(default=4, ge=1, le=500)
    max_area_px: int = Field(default=600, ge=4, le=20000)
    guard_radius: int = Field(default=4, ge=1, le=20)
    outer_radius: int = Field(default=14, ge=4, le=40)


class SarDetectResponse(BaseModel):
    """Response from running SAR vessel detection."""

    session_id: str
    scene_id: str
    detector_kind: DetectionSource
    methodology_note: str
    detection_count: int
    detections: list[SarDetectionSchema]


class SarDetectionImportItem(BaseModel):
    """Single imported SAR detection record (precomputed externally)."""

    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    detected_at: str | None = None
    confidence: float = Field(default=0.75, ge=0.0, le=1.0)
    pixel_x: float | None = None
    pixel_y: float | None = None
    bbox: list[float] | None = None
    notes: str | None = None


class SarDetectionImportRequest(BaseModel):
    """JSON payload for importing precomputed SAR detections."""

    scene_id: str
    synthetic: bool = False
    detections: list[SarDetectionImportItem] = Field(..., min_length=1, max_length=2000)


class SarAisMatchRequest(BaseModel):
    """Spatial-temporal matching tolerances for a session."""

    distance_tolerance_km: float = Field(default=5.0, gt=0.0, le=500.0)
    time_tolerance_minutes: float = Field(default=60.0, gt=0.0, le=10080.0)


class SarAisMatchSchema(BaseModel):
    """Matched or unmatched SAR detection with classification, evidence, and human review."""

    id: str
    session_id: str
    scene_id: str
    detection_id: str
    matched_ais_id: str | None = None
    matched_mmsi: str | None = None
    matched_vessel_name: str | None = None
    classification: MatchClassification
    confidence: float = Field(..., ge=0.0, le=1.0)
    distance_km: float | None = None
    time_delta_minutes: float | None = None
    reason: str
    evidence: dict[str, Any] = Field(default_factory=dict)
    review_status: ReviewStatus = "new"
    analyst_notes: str = ""
    updated_at: str


class MatchReviewUpdateRequest(BaseModel):
    """Human verification update for a SAR-AIS match record."""

    review_status: ReviewStatus | None = None
    analyst_notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def _ensure_at_least_one_field(self) -> "MatchReviewUpdateRequest":
        if self.review_status is None and self.analyst_notes is None:
            raise ValueError("Provide at least one of 'review_status' or 'analyst_notes'")
        return self


class SessionSummaryCounts(BaseModel):
    """Real counts computed from persisted session records."""

    total_scenes: int
    total_ais_records: int
    ais_with_timestamps: int
    total_detections: int
    consistent_observations: int
    potential_anomalies: int
    insufficient_data: int
    reviewed_count: int
    escalated_count: int


class SessionDetailResponse(BaseModel):
    """Complete session workspace payload."""

    session: AnalysisSessionSchema
    scenes: list[SarSceneSchema]
    ais_records: list[AisRecordSchema]
    detections: list[SarDetectionSchema]
    matches: list[SarAisMatchSchema]
    summary: SessionSummaryCounts
