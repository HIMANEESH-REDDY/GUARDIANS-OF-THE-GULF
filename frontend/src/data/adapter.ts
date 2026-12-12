import type {
  FeedStatus,
  MaritimeAdapter,
  MaritimeSnapshot,
  MlPredictionSummary,
  ReviewItem,
  VesselObservation,
} from '../types';
import { buildDemoSnapshot } from './demo';

import { isValidObservation } from './observation';
export { isValidObservation } from './observation';

/** Merge by stable ID. Older (or equal-timestamp) incoming records never overwrite newer ones. */
export function mergeObservations(
  existing: VesselObservation[],
  incoming: VesselObservation[],
): VesselObservation[] {
  const byId = new Map(existing.map((v) => [v.id, v]));
  for (const inc of incoming) {
    if (!isValidObservation(inc)) continue;
    const cur = byId.get(inc.id);
    if (!cur || Date.parse(inc.observedAt) > Date.parse(cur.observedAt)) byId.set(inc.id, inc);
  }
  return [...byId.values()];
}

function sanitizeSnapshot(raw: unknown): MaritimeSnapshot {
  if (!raw || typeof raw !== 'object') throw new Error('Snapshot is not an object');
  const r = raw as Partial<MaritimeSnapshot>;
  const vessels = (Array.isArray(r.vessels) ? r.vessels : []).filter(isValidObservation);
  if (vessels.length === 0) throw new Error('Snapshot contained no valid vessel observations');
  const reviews = (Array.isArray(r.reviews) ? r.reviews : []).filter(
    (x): x is MaritimeSnapshot['reviews'][number] =>
      !!x && typeof x.id === 'string' && typeof x.summary === 'string' && !Number.isNaN(Date.parse(x.observedAt ?? '')),
  );
  const tracks: MaritimeSnapshot['tracks'] = {};
  if (r.tracks && typeof r.tracks === 'object') {
    for (const [k, pts] of Object.entries(r.tracks)) {
      if (!Array.isArray(pts)) continue;
      tracks[k] = pts.filter(
        (p) =>
          p &&
          typeof p.latitude === 'number' && Math.abs(p.latitude) <= 90 &&
          typeof p.longitude === 'number' && Math.abs(p.longitude) <= 180 &&
          !Number.isNaN(Date.parse(p.observedAt ?? '')),
      );
    }
  }
  return {
    vessels,
    reviews,
    tracks,
    latestObservedAt: r.latestObservedAt,
    attribution: typeof r.attribution === 'string' ? r.attribution : undefined,
  };
}

/** Synthetic demo feed. Explicitly labeled; never presented as live. */
export class DemoMaritimeAdapter implements MaritimeAdapter {
  private snapshot: MaritimeSnapshot;
  constructor() {
    this.snapshot = buildDemoSnapshot();
  }
  async getSnapshot(): Promise<MaritimeSnapshot> {
    // Deep copy so UI edits never mutate fixtures.
    return structuredClone(this.snapshot);
  }
  async getStatus(): Promise<FeedStatus> {
    return {
      mode: 'demo',
      source: 'DemoMaritimeAdapter (synthetic fixtures)',
      latestObservedAt: this.snapshot.latestObservedAt,
      message: 'DEMO — all vessels and events are synthetic. Not a live feed.',
    };
  }
}

/** Real backend adapter. Throws on failure — the UI must show an error/offline state, never silently fall back to demo. */
export class ApiMaritimeAdapter implements MaritimeAdapter {
  constructor(private baseUrl: string) {}
  private async fetchJson(path: string, signal?: AbortSignal): Promise<unknown> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      headers: { Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Feed request failed (${res.status}) for ${path}`);
    return res.json();
  }
  async getSnapshot(signal?: AbortSignal): Promise<MaritimeSnapshot> {
    const raw = await this.fetchJson('/api/vessels', signal);
    return sanitizeSnapshot(raw);
  }
  async getStatus(): Promise<FeedStatus> {
    const raw = (await this.fetchJson('/api/status')) as Partial<FeedStatus>;
    return {
      mode: raw.mode === 'live' ? 'live' : raw.mode === 'demo' ? 'demo' : 'offline',
      source: typeof raw.source === 'string' ? raw.source : 'Backend feed',
      latestObservedAt: raw.latestObservedAt,
      receivedAt: raw.receivedAt,
      message: raw.message,
    };
  }
  subscribe(onUpdate: (v: VesselObservation) => void): () => void {
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const raw = await this.fetchJson('/api/vessels');
        const snap = sanitizeSnapshot(raw);
        if (!cancelled) snap.vessels.forEach(onUpdate);
      } catch {
        /* status poll surfaces the failure; do not fabricate updates */
      }
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }
  async updateReview(
    reviewId: string,
    patch: Partial<Pick<ReviewItem, 'status' | 'notes'>>,
  ): Promise<ReviewItem> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/reviews/${encodeURIComponent(reviewId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Review update failed (${res.status})`);
    return (await res.json()) as ReviewItem;
  }
  async scoreVessel(vesselId: string): Promise<MlPredictionSummary> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/vessels/${encodeURIComponent(vesselId)}/score`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`ML scoring failed (${res.status})`);
    const raw = (await res.json()) as {
      disabling_risk_prob: number;
      decision_threshold: number;
      supervised_disabling_flagged: boolean;
      unsupervised_anomaly_score: number;
      unsupervised_anomaly_flag: boolean;
      observation_status: string;
      confidence: string;
      model_scope: string;
    };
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
}

export function createAdapter(): MaritimeAdapter {
  const url = import.meta.env.VITE_MARITIME_API_URL as string | undefined;
  if (url && url.trim().length > 0) return new ApiMaritimeAdapter(url.trim());
  return new DemoMaritimeAdapter();
}
