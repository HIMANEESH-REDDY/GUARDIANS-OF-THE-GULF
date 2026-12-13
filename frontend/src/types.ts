// Shared frontend contract (spec §6). ApiMaritimeAdapter and DemoMaritimeAdapter both implement it.

export type DataMode = 'live' | 'demo' | 'replay' | 'offline';

export type VesselCategory = 'cargo' | 'tanker' | 'fishing' | 'passenger' | 'other' | 'unknown';

export interface MlPredictionSummary {
  disablingRiskProb: number;
  decisionThreshold: number;
  supervisedDisablingFlagged: boolean;
  unsupervisedAnomalyScore: number;
  unsupervisedAnomalyFlag: boolean;
  observationStatus: string;
  confidence: string;
  modelScopeNote: string;
  scoredAt: string;
}

export interface VesselObservation {
  id: string;
  name?: string;
  mmsi?: string;
  imo?: string;
  category: VesselCategory;
  flag?: string;
  latitude: number;
  longitude: number;
  speedKnots?: number;
  courseDeg?: number;
  headingDeg?: number;
  observedAt: string; // ISO 8601 with timezone
  receivedAt?: string;
  source: string;
  synthetic: boolean;
  // Optional live-feed particulars (only when the source actually supplies them)
  destination?: string;
  eta?: string;
  callSign?: string;
  lengthM?: number;
  beamM?: number;
  draughtM?: number;
  navStatus?: number;
  /** Optional historical ML prediction retained for audit; not used by current STARFORGE engines. */
  mlPrediction?: MlPredictionSummary;
}

export interface ReviewAuditEntry {
  action: string;
  status: string;
  note?: string;
  actor?: string;
  created_at: string;
}

export interface ReviewItem {
  id: string;
  vesselId?: string;
  kind: 'reporting_gap' | 'inconsistent_observation' | 'other';
  summary: string;
  /** Only meaningful if the backend supplies it; UI must label provenance. */
  confidence?: number;
  observedAt: string;
  source: string;
  evidenceRefs: string[];
  status: 'new' | 'reviewing' | 'resolved' | 'dismissed' | 'escalated';
  synthetic: boolean;
  /** Analyst note (local review workflow; persisted only if backend supports it). */
  notes?: string;
  /** Alternative explanations supplied/shown for context. A gap alone is not evidence of wrongdoing. */
  alternativeExplanations?: string[];
  sourceType?: 'ais' | 'sar';
  sarAnalysisId?: string;
  sarDetectionId?: string;
  correlationRunId?: string;
  aisDatasetId?: string;
  mpaName?: string;
  latitude?: number;
  longitude?: number;
  auditHistory?: ReviewAuditEntry[];
}

export interface TrackPoint {
  latitude: number;
  longitude: number;
  observedAt: string;
  speedKnots?: number;
  courseDeg?: number;
  /** True when this point starts a new stretch after an unheard gap — never connect across it. */
  gapBefore?: boolean;
}

/** Provenance for a live feed snapshot: where it came from and how fresh it is. */
export interface FeedMeta {
  source: string;
  /** Subscribed coverage box [minLat, minLon, maxLat, maxLon], when known. */
  bbox?: [number, number, number, number];
  /** Provider-side maximum observation age for this snapshot, in hours. */
  maxAgeHours?: number;
  fetchedAt: string;
  vesselCount: number;
  latestObservedAt?: string;
}

export interface MaritimeSnapshot {
  vessels: VesselObservation[];
  reviews: ReviewItem[];
  tracks: Record<string, TrackPoint[]>;
  /** ISO timestamp of the latest observation in this snapshot, when known. */
  latestObservedAt?: string;
  /** Source credit lines that must travel with this data (provider attribution). */
  attribution?: string;
  /** Structured feed provenance (live sources only). */
  feed?: FeedMeta;
}

export interface FeedStatus {
  mode: Exclude<DataMode, 'replay'>;
  source: string;
  latestObservedAt?: string;
  receivedAt?: string;
  message?: string;
}

export interface MaritimeAdapter {
  getSnapshot(signal?: AbortSignal): Promise<MaritimeSnapshot>;
  getStatus(): Promise<FeedStatus>;
  /** Optional streaming/polling updates. Returns an unsubscribe function. */
  subscribe?(onUpdate: (v: VesselObservation) => void): () => void;
  /** Optional per-vessel historical track (live feeds); demo tracks ship inside the snapshot. */
  getTrack?(vesselId: string): Promise<TrackPoint[]>;
  /** Optional persistent review update (supported when backed by OceanSentinel API). */
  updateReview?(reviewId: string, patch: Partial<Pick<ReviewItem, 'status' | 'notes'>>): Promise<ReviewItem>;
}

/** A vessel positioned for display (observed, or interpolated during replay — always labeled). */
export interface DisplayVessel {
  obs: VesselObservation;
  latitude: number;
  longitude: number;
  interpolated: boolean;
}

export type Quality = 'low' | 'medium' | 'high';

export interface Layers {
  labels: boolean;
  tracks: boolean;
  wakes: boolean;
  clusters: boolean;
}

// ---------------- Navigation & SAR / Correlation Contracts ----------------

export type NavSectionId =
  | 'overview'
  | 'ais'
  | 'sar'
  | 'quality'
  | 'correlation'
  | 'intelligence'
  | 'alerts'
  | 'heatmap';

export type SarAnalysisStatus =
  | 'idle'
  | 'completed'
  | 'no_detections'
  | 'failed'
  | 'unsupported_image'
  | 'missing_metadata';

export interface SarGeoBounds {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

export interface SarUploadMetadata {
  acquisitionTimestamp?: string;
  region?: string;
  source?: string;
  bounds?: SarGeoBounds;
  sceneQualityFeatures?: Record<string, number | boolean>;
  fileFormat: string;
  fileName: string;
  fileSizeBytes: number;
  width?: number;
  height?: number;
}

export interface SarBoundingBox {
  /** Normalized or pixel coordinates [x, y, width, height]. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional unit indicator ('px' or 'normalized'). */
  unit?: 'px' | 'normalized';
}

export interface SarDetection {
  id: string;
  /** Uncalibrated relative CFAR candidate score; not a probability. */
  confidence: number;
  bbox: SarBoundingBox;
  latitude?: number;
  longitude?: number;
  label?: string;
  notes?: string;
  insideMpa?: boolean;
  nearMpa?: boolean;
  mpaName?: string;
  nearestMpaName?: string;
  mpaDistanceKm?: number;
}

export interface SarSceneQualityAssessment {
  engine?: string;
  version?: string;
  quality_score: number;
  quality_band: 'low' | 'moderate' | 'high';
  data_sufficiency: 'insufficient' | 'partial' | 'sufficient';
  missing_fields: string[];
  quality_flags: string[];
  score_method?: string;
  score_semantics: string;
  review_required: boolean;
  human_review_required?: boolean;
  recommended_action: string;
  pixel_quality_status?: string | null;
  model_probability?: number | null;
  features?: Record<string, number | boolean | null>;
}

export interface SarAnalysisResult {
  analysisId: string;
  status: SarAnalysisStatus;
  numberOfDetections: number;
  detections: SarDetection[];
  imageUrl: string;
  annotatedImageUrl?: string;
  metadata: SarUploadMetadata;
  analyzedAt: string;
  isDemo: boolean;
  statusMessage: string;
  sceneQuality?: SarSceneQualityAssessment;
}

export type CorrelationStatus =
  | 'Matched (Consistent)'
  | 'Unmatched SAR (Potential AIS-Dark)'
  | 'Insufficient Data';

export interface CorrelationRecord {
  id: string;
  sarDetectionId: string;
  sarAcquisitionTime?: string;
  latitude?: number;
  longitude?: number;
  detectionConfidence: number;
  matchedVesselId?: string;
  matchedVesselName?: string;
  matchedMmsi?: string;
  timeDifferenceMinutes?: number;
  distanceDifferenceKm?: number;
  matchStatus: CorrelationStatus;
  reason: string;
  isDemo: boolean;
  insideMpa?: boolean;
  nearMpa?: boolean;
  mpaName?: string;
  nearestMpaName?: string;
  mpaDistanceKm?: number;
  linkedBehavioralFlag?: boolean;
  linkedAisRuleFlag?: boolean;
}

export interface MapSarDetection {
  id: string;
  sarAnalysisId: string;
  sarFilename?: string;
  acquisitionTimestamp?: string;
  latitude: number;
  longitude: number;
  confidence: number;
  correlationStatus: 'matched' | 'unmatched' | 'insufficient' | 'uncorrelated';
  matchedVesselName?: string;
  mpaName?: string;
  insideMpa?: boolean;
  reason?: string;
}

export interface MpaMetadata {
  available: boolean;
  feature_count: number;
  source_name?: string | null;
  layer_id?: string;
  crs?: string;
  retrieved_at?: string;
  license?: string;
  coverage?: string;
  note?: string;
}

export interface MpaFeatureProperties {
  full_name?: string;
  name?: string;
  country?: string;
  area_km2?: number;
  url?: string;
  source?: string;
  year?: string;
}

export interface MpaGeoJsonFeature {
  type: 'Feature';
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  properties: MpaFeatureProperties;
}

export interface MpaFeatureCollection {
  type: 'FeatureCollection';
  features: MpaGeoJsonFeature[];
}

export interface AisArchiveRecord {
  id: string;
  dataset_id: string;
  mmsi?: string | null;
  imo?: string | null;
  vessel_name?: string | null;
  vessel_type?: string | null;
  latitude: number;
  longitude: number;
  observed_at?: string | null;
  speed_knots?: number | null;
  course_deg?: number | null;
  row_index: number;
  synthetic: boolean;
  inside_mpa?: boolean;
  mpa_name?: string | null;
}

export interface AisDatasetSummary {
  dataset_id: string;
  name: string;
  filename: string;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  duplicate_rows: number;
  missing_timestamp_count: number;
  detected_columns: Record<string, string>;
  source: string;
  synthetic: boolean;
  created_at: string;
}

export interface AisCsvPreviewResponse {
  filename: string;
  total_rows: number;
  valid_rows: number;
  rejected_rows: number;
  duplicate_rows: number;
  missing_timestamp_count: number;
  detected_columns: Record<string, string>;
  validation_errors: string[];
  validation_warnings: string[];
  preview_rows: Array<{
    row_index: number;
    mmsi?: string | null;
    imo?: string | null;
    vessel_name?: string | null;
    vessel_type?: string | null;
    latitude: number;
    longitude: number;
    observed_at?: string | null;
    speed_knots?: number | null;
    course_deg?: number | null;
  }>;
}

export interface BackendCorrelationItem {
  id: string;
  correlation_run_id: string;
  sar_analysis_id: string;
  detection_id: string;
  detection_confidence: number;
  latitude?: number | null;
  longitude?: number | null;
  matched_ais_record_id?: string | null;
  matched_vessel_id?: string | null;
  matched_mmsi?: string | null;
  matched_vessel_name?: string | null;
  classification: CorrelationStatus;
  match_confidence: number;
  distance_km?: number | null;
  time_delta_minutes?: number | null;
  inside_mpa: boolean;
  near_mpa: boolean;
  mpa_name?: string | null;
  nearest_mpa_name?: string | null;
  mpa_distance_km?: number | null;
  mpa_explanation?: string | null;
  linked_behavioral_flag: boolean;
  linked_ais_rule_flag?: boolean;
  linked_disabling_risk?: number | null;
  reason: string;
  created_at: string;
}

export interface BackendCorrelationSummary {
  total_detections: number;
  matched_consistent: number;
  unmatched_potential_dark: number;
  insufficient_data: number;
  ais_observations_checked: number;
  unmatched_ais_in_scene_count: number;
  alerts_created_or_updated: number;
  mpa_overlap_count: number;
  ais_rule_flagged_matches?: number;
}

export interface BackendCorrelationRun {
  correlation_run_id: string;
  sar_analysis_id: string;
  sar_filename?: string | null;
  acquisition_timestamp?: string | null;
  ais_source_type: string;
  ais_dataset_id?: string | null;
  distance_tolerance_km: number;
  time_tolerance_minutes: number;
  summary: BackendCorrelationSummary;
  items?: BackendCorrelationItem[];
  unmatched_ais_in_scene?: Array<{
    ais_record_id?: string | null;
    vessel_id?: string | null;
    mmsi?: string | null;
    vessel_name?: string | null;
    latitude: number;
    longitude: number;
    observed_at: string;
    time_delta_minutes: number;
    note: string;
  }>;
  created_at: string;
}
