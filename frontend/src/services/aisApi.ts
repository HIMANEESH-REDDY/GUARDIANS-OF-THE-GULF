import type { MlPredictionSummary } from '../types';

export interface BehavioralPredictInput {
  vessel_class: string;
  hours: number;
  positions: number;
  active_hours?: number;
  active_positions?: number;
  gaps_count?: number;
  disabling_over_12_hours?: number;
  disabling_over_24_hours?: number;
  mmsi?: string;
  name?: string;
  latitude?: number;
  longitude?: number;
  is_fishing?: boolean;
  persist?: boolean;
}

export interface BehavioralPredictResult {
  mmsi?: string | null;
  vessel_id?: string | null;
  vessel_class: string;
  disabling_risk_prob: number;
  decision_threshold: number;
  supervised_disabling_flagged: boolean;
  unsupervised_anomaly_score: number;
  unsupervised_anomaly_flag: boolean;
  observation_status: string;
  confidence: string;
  model_scope: string;
}

export interface ModelMetricsSummary {
  model_info: {
    model_loaded: boolean;
    decision_threshold: number | null;
    feature_count: number;
    supervised_model: string;
    unsupervised_model: string;
    scope_note: string;
  };
  metrics: {
    dataset?: { total_rows?: number; test_rows?: number; positive_target_rate?: number };
    supervised_f1_tuned?: {
      threshold?: number;
      precision?: number;
      recall?: number;
      f1_score?: number;
      roc_auc?: number;
      pr_auc?: number;
    };
    unsupervised?: { model?: string; flagged_anomaly_rate?: number };
  };
}

export async function predictBehavioralProfile(
  baseUrl: string,
  input: BehavioralPredictInput,
): Promise<BehavioralPredictResult> {
  const cleanUrl = baseUrl.replace(/\/$/, '');
  const res = await fetch(`${cleanUrl}/api/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      persist: Boolean(input.persist),
      synthetic: true,
      vessels: [
        {
          vessel_class: input.vessel_class,
          hours: input.hours,
          positions: input.positions,
          active_hours: input.active_hours ?? input.hours,
          active_positions: input.active_positions ?? input.positions,
          gaps_count: input.gaps_count ?? 0,
          disabling_over_12_hours: input.disabling_over_12_hours ?? 0,
          disabling_over_24_hours: input.disabling_over_24_hours ?? 0,
          mmsi: input.mmsi || undefined,
          name: input.name || undefined,
          latitude: input.latitude,
          longitude: input.longitude,
          is_fishing: Boolean(input.is_fishing),
        },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    let msg = `Prediction request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') msg = body.detail;
    } catch {
      /* keep HTTP message */
    }
    throw new Error(msg);
  }
  const json = (await res.json()) as { predictions: BehavioralPredictResult[] };
  if (!json.predictions?.length) throw new Error('Backend returned no prediction records.');
  return json.predictions[0];
}

export function mapPredictResultToSummary(raw: BehavioralPredictResult): MlPredictionSummary {
  return {
    disablingRiskProb: raw.disabling_risk_prob,
    decisionThreshold: raw.decision_threshold,
    supervisedDisablingFlagged: raw.supervised_disabling_flagged,
    unsupervisedAnomalyScore: raw.unsupervised_anomaly_score,
    unsupervisedAnomalyFlag: raw.unsupervised_anomaly_flag,
    observationStatus: raw.observation_status,
    confidence: raw.confidence,
    modelScopeNote: raw.model_scope,
    scoredAt: new Date().toISOString(),
  };
}

export async function fetchModelMetrics(baseUrl: string): Promise<ModelMetricsSummary> {
  const cleanUrl = baseUrl.replace(/\/$/, '');
  const res = await fetch(`${cleanUrl}/api/model/metrics`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Metrics request failed (${res.status})`);
  return (await res.json()) as ModelMetricsSummary;
}
