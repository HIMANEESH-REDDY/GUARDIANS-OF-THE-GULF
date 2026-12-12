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
  /** Optional behavioral ML prediction supplied by OceanSentinel backend. */
  mlPrediction?: MlPredictionSummary;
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
  status: 'new' | 'reviewing' | 'dismissed' | 'escalated';
  synthetic: boolean;
  /** Analyst note (local review workflow; persisted only if backend supports it). */
  notes?: string;
  /** Alternative explanations supplied/shown for context. A gap alone is not evidence of wrongdoing. */
  alternativeExplanations?: string[];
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

export interface MaritimeSnapshot {
  vessels: VesselObservation[];
  reviews: ReviewItem[];
  tracks: Record<string, TrackPoint[]>;
  /** ISO timestamp of the latest observation in this snapshot, when known. */
  latestObservedAt?: string;
  /** Source credit lines that must travel with this data (provider attribution). */
  attribution?: string;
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
  /** Optional on-demand ML re-scoring for a persisted vessel. */
  scoreVessel?(vesselId: string): Promise<MlPredictionSummary>;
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
