import type {
  FeedStatus,
  MaritimeAdapter,
  MaritimeSnapshot,
  ReviewItem,
  TrackPoint,
  VesselCategory,
  VesselObservation,
} from '../types';
import { isValidObservation } from './observation';
import { FeedHealth, retryDelay, validPositionTime } from './feedHealth';

// Live AIS via Open Waters (https://openwaters.io/ais/) — anonymous browser access:
// REST snapshot + SSE stream, CORS open, no token. Anonymous tier caps total subscribed
// area at 100 sq°, so the UI subscribes to one modest box at a time and says so.
// Each record keeps its per-source `source` for attribution (see snapshot.attribution).

export interface LiveArea {
  key: string;
  label: string;
  /** [minLat, minLon, maxLat, maxLon] — each box totals ≤100 sq° for the anonymous tier. */
  bbox: [number, number, number, number];
}

export const LIVE_AREAS: LiveArea[] = [
  { key: 'sri-lanka', label: 'Sri Lanka · S India', bbox: [5, 72, 15, 82] },
  { key: 'malacca', label: 'Malacca Strait', bbox: [1, 96, 9, 106] },
  { key: 'bengal', label: 'Bay of Bengal', bbox: [10, 88, 20, 98] },
  { key: 'aden', label: 'Gulf of Aden', bbox: [10, 42, 18, 52] },
  { key: 'gulf', label: 'Persian Gulf', bbox: [24, 47, 30, 57] },
];

/**
 * Worldwide mode: the anonymous tier caps any single subscription/request at
 * 100 sq° total, so the world is covered by polling these major shipping-area
 * boxes sequentially (each ≤100 sq°) and merging. Oceans far from receivers
 * have no terrestrial AIS coverage — the UI labels this honestly.
 */
export const WORLD_BOXES: [number, number, number, number][] = [
  [32, -125, 42, -115], [42, -130, 50, -120], [35, -78, 45, -68], [20, -90, 30, -80],
  [18, -98, 26, -90], [5, -85, 15, -75], [10, -70, 20, -60], [-10, -40, 0, -30],
  [-25, -50, -15, -40], [0, -10, 10, 0], [-35, 10, -25, 20], [35, 0, 45, 10],
  [30, 22, 38, 34], [40, 28, 47, 38], [50, 0, 58, 10], [55, 15, 62, 25],
  [58, 0, 68, 10], [10, 42, 18, 52], [18, 32, 28, 42], [24, 47, 30, 57],
  [15, 65, 25, 75], [5, 72, 15, 82], [10, 88, 20, 98], [0, 96, 10, 106],
  [10, 108, 20, 118], [25, 115, 35, 125], [32, 128, 42, 138], [-10, 100, 0, 110],
  [-30, 145, -20, 155], [-25, 110, -15, 120], [-45, 165, -35, 175], [55, -170, 65, -160],
];

export const WORLD_SNAPSHOT_CAP = 640;
export const WORLD_STREAM_CAP = 660;
/** Per-box quota so dense receiver regions (NW Europe) can't crowd out the rest of the world. */
export const WORLD_PER_BOX_CAP = 20;

const BASE = 'https://ais.openwaters.io';

/** ITU ship-type code → our category. Only ranges with a clear meaning are mapped. */
export function ituTypeToCategory(type: number | undefined): VesselCategory {
  if (type === undefined || type === 0) return 'unknown';
  if (type === 30) return 'fishing';
  if (type >= 60 && type <= 69) return 'passenger';
  if (type >= 70 && type <= 79) return 'cargo';
  if (type >= 80 && type <= 89) return 'tanker';
  return 'other';
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;
}
/** AIS sentinel values: SOG 102.3 kn, COG 360°, heading 511° mean "not available". */
function cleanSog(v: unknown): number | undefined {
  const n = num(v);
  return n === undefined || n < 0 || n >= 102.3 ? undefined : n;
}
function cleanCog(v: unknown): number | undefined {
  const n = num(v);
  return n === undefined || n < 0 || n >= 360 ? undefined : n;
}
function cleanHeading(v: unknown): number | undefined {
  const n = num(v);
  return n === undefined || n < 0 || n >= 360 ? undefined : n;
}

interface OwFeature {
  id?: number;
  geometry?: { coordinates?: [number, number] } | null;
  properties?: Record<string, unknown>;
}

export function parseOpenWatersGeoJSON(json: unknown): VesselObservation[] {
  if (!json || typeof json !== 'object') return [];
  const features = (json as { features?: unknown }).features;
  if (!Array.isArray(features)) return [];
  const out: VesselObservation[] = [];
  for (const f of features as OwFeature[]) {
    if (!f || typeof f !== "object") continue;
    const p = f.properties ?? {};
    const coords = f.geometry?.coordinates;
    const mmsi = num(p.mmsi) ?? num(f.id);
    if (!Array.isArray(coords) || coords.length !== 2 || mmsi === undefined || !Number.isInteger(mmsi) || mmsi <= 0) continue;
    if (p.kind && p.kind !== "vessel") continue;
    const seen = validPositionTime(p.seen);
    if (!seen) continue;
    const [lon, lat] = coords;
    const source = str(p.source) ?? 'openwaters';
    const obs: VesselObservation = {
      id: `ow-${mmsi}`,
      name: str(p.name),
      mmsi: String(mmsi),
      imo: num(p.imo) ? String(num(p.imo)) : undefined,
      category: ituTypeToCategory(num(p.type)),
      flag: str(p.flag),
      latitude: lat,
      longitude: lon,
      speedKnots: cleanSog(p.sog),
      courseDeg: cleanCog(p.cog) ?? cleanHeading(p.heading),
      headingDeg: cleanHeading(p.heading),
      observedAt: seen,
      source: `Open Waters AIS (${source})`,
      synthetic: false,
      destination: str(p.destination),
      eta: str(p.eta),
      callSign: str(p.callsign),
      lengthM: num(p.length),
      beamM: num(p.beam),
      draughtM: num(p.draught),
      navStatus: num(p.nav_status),
    };
    if (isValidObservation(obs)) out.push(obs);
  }
  return out;
}

export interface OwEvent {
  type?: string;
  mmsi?: number;
  msg_type?: string;
  time?: string;
  lat?: number;
  lon?: number;
  source?: string;
  message?: Record<string, unknown>;
}

const POSITION_TYPES = ['PositionReport', 'ClassBPositionReport'];

/**
 * Merge one SSE event into the cached observation for that MMSI.
 * Returns the merged record, or null when the event carries nothing usable
 * (base stations, aids to navigation, out-of-order positions).
 */
export function applyOpenWatersEvent(
  cache: Map<string, VesselObservation>,
  ev: OwEvent,
): VesselObservation | null {
  const msgType = ev.msg_type ?? '';
  const isPosition = POSITION_TYPES.some((t) => msgType.includes(t));
  const isStatic = msgType.includes('Static');
  if (!isPosition && !isStatic) return null;
  if (typeof ev.mmsi !== 'number' || !Number.isInteger(ev.mmsi) || ev.mmsi <= 0) return null;
  const id = `ow-${ev.mmsi}`;
  const cur = cache.get(id);
  const msg = ev.message ?? {};
  const source = `Open Waters AIS (${ev.source ?? 'openwaters'})`;

  if (isPosition) {
    const lat = num(ev.lat) ?? num(msg.Latitude);
    const lon = num(ev.lon) ?? num(msg.Longitude);
    const time = validPositionTime(ev.time);
    if (lat === undefined || lon === undefined || !time) return null;
    if (cur && Date.parse(time) <= Date.parse(cur.observedAt)) return null; // out-of-order: never regress
    const merged: VesselObservation = {
      ...(cur ?? {
        id,
        category: 'unknown' as VesselCategory,
        latitude: lat,
        longitude: lon,
        observedAt: time,
        source,
        synthetic: false,
        mmsi: String(ev.mmsi),
      }),
      latitude: lat,
      longitude: lon,
      observedAt: time,
      speedKnots: cleanSog(msg.Sog) ?? cur?.speedKnots,
      courseDeg: cleanCog(msg.Cog) ?? cleanHeading(msg.TrueHeading) ?? cur?.courseDeg,
      headingDeg: cleanHeading(msg.TrueHeading) ?? cur?.headingDeg,
      navStatus: num(msg.NavigationalStatus) ?? cur?.navStatus,
      source,
      synthetic: false,
    };
    if (!isValidObservation(merged)) return null;
    cache.set(id, merged);
    return merged;
  }

  // Static frames can carry forwarded coordinates. Never create a position from them.
  if (!cur) return null;
  // Static data: identity/particulars only. Never move observedAt backwards.
  const type = num(msg.Type);
  const dim = (msg.Dimension ?? {}) as Record<string, unknown>;
  const dimA = num(dim.A) ?? 0;
  const dimB = num(dim.B) ?? 0;
  const dimC = num(dim.C) ?? 0;
  const dimD = num(dim.D) ?? 0;
  const etaObj = (msg.Eta ?? {}) as Record<string, unknown>;
  const eta =
    num(etaObj.Month) !== undefined
      ? `${String(num(etaObj.Month)).padStart(2, '0')}-${String(num(etaObj.Day ?? 0)).padStart(2, '0')} ${String(num(etaObj.Hour ?? 0)).padStart(2, '0')}:${String(num(etaObj.Minute ?? 0)).padStart(2, '0')}`
      : undefined;
  const base = cur;
  const merged: VesselObservation = {
    ...base,
    name: str(msg.Name) ?? base.name,
    imo: num(msg.ImoNumber) ? String(num(msg.ImoNumber)) : base.imo,
    category: type !== undefined ? ituTypeToCategory(type) : base.category,
    callSign: str(msg.CallSign) ?? base.callSign,
    destination: str(msg.Destination) ?? base.destination,
    eta: eta ?? base.eta,
    draughtM: num(msg.MaximumStaticDraught) ?? base.draughtM,
    lengthM: dimA + dimB > 0 ? dimA + dimB : base.lengthM,
    beamM: dimC + dimD > 0 ? dimC + dimD : base.beamM,
    source: base.source,
  };
  if (!isValidObservation(merged)) return null;
  cache.set(id, merged);
  return merged;
}

/** Locally derived stale-underway candidates. Labeled as local rules, not backend alerts. */
export function deriveStaleReviews(vessels: VesselObservation[], nowMs: number): ReviewItem[] {
  const alternatives = [
    'Left terrestrial receiver coverage (VHF AIS range)',
    'Transponder off or equipment fault',
    'Feed/source delay — check the source timestamp and other nearby vessels',
  ];
  return vessels
    .filter((v) => {
      const ageH = (nowMs - Date.parse(v.observedAt)) / 3_600_000;
      return ageH > 6 && (v.speedKnots ?? 0) >= 5;
    })
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
    .slice(0, 12)
    .map((v, i) => ({
      id: `ow-stale-${v.id}-${i}`,
      vesselId: v.id,
      kind: 'reporting_gap' as const,
      summary: `Last heard ${Math.round((nowMs - Date.parse(v.observedAt)) / 3_600_000)}h ago with last reported speed ${v.speedKnots} kn. Locally derived from last-seen age — not a backend alert, and not evidence of wrongdoing.`,
      observedAt: v.observedAt,
      source: `${v.source}; local stale rule`,
      evidenceRefs: [`obs:${v.id}@${v.observedAt}`],
      status: 'new' as const,
      synthetic: false,
      alternativeExplanations: alternatives,
    }));
}

export class OpenWatersAdapter implements MaritimeAdapter {
  private cache = new Map<string, VesselObservation>();
  private health = new FeedHealth();
  private worldIndex = 0;
  constructor(
    private bbox: [number, number, number, number] | null,
    private world = false,
  ) {}

  private async fetchBox(bbox: [number, number, number, number], signal?: AbortSignal): Promise<{ vessels: VesselObservation[]; attribution?: string }> {
    const url = `${BASE}/v1/vessels?bbox=${bbox.join(',')}&kind=vessel&max_age=48h`;
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`Open Waters snapshot HTTP ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`);
      const json = (await res.json()) as { type?: string; features?: unknown; attribution?: Record<string, string> };
      if (json?.type !== 'FeatureCollection' || !Array.isArray(json.features)) throw new Error('Invalid AIS snapshot response');
      const vessels = parseOpenWatersGeoJSON(json);
      if (json.features.length && !vessels.length) throw new Error('AIS snapshot contained no valid timestamped observations');
      if (signal?.aborted) throw new Error('AIS request cancelled');
      this.health.success('REST');
      return { vessels, attribution: json.attribution ? Object.values(json.attribution).filter(Boolean).join(' · ') : undefined };
    } catch (error) {
      if (!signal?.aborted) this.health.failure(error instanceof Error ? error.message : 'AIS request failed');
      throw error;
    }
  }

  async getSnapshot(signal?: AbortSignal): Promise<MaritimeSnapshot> {
    // Start with one region; expand gradually instead of issuing dozens of requests at startup.
    const bbox = this.world ? WORLD_BOXES[this.worldIndex++ % WORLD_BOXES.length] : this.bbox;
    if (!bbox) throw new Error('No live area configured');
    const { vessels: parsed, attribution } = await this.fetchBox(bbox, signal);
    const vessels = parsed.sort((a,b) => Date.parse(b.observedAt)-Date.parse(a.observedAt)).slice(0, this.world ? WORLD_PER_BOX_CAP : 250);
    this.cache = new Map(vessels.map(v => [v.id,v]));
    const fetchedAt = new Date().toISOString();
    const latestObservedAt = vessels[0]?.observedAt;
    const coverage = `coverage ${bbox[0]}..${bbox[2]}°N, ${bbox[1]}..${bbox[3]}°E`;
    return { vessels, reviews: deriveStaleReviews(vessels, Date.now()), tracks: {}, latestObservedAt,
      attribution: `Data: ${attribution ?? 'Open Waters AIS (https://openwaters.io/ais/)'} · ${coverage} · max age 48h · fetched ${fetchedAt} · ${vessels.length} vessels` ,
      feed: { source: 'Open Waters AIS', bbox: [...bbox] as [number, number, number, number], maxAgeHours: 48, fetchedAt, vesselCount: vessels.length, latestObservedAt } };
  }

  async getStatus(): Promise<FeedStatus> {
    const latest = [...this.cache.values()].sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))[0]?.observedAt;
    return this.health.status(latest);
  }

  subscribe(onUpdate: (v: VesselObservation) => void): () => void {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: EventSource | undefined;
    let failures = 0;
    const abort = new AbortController();
    const cap = this.world ? WORLD_STREAM_CAP : 260;
    const accept = (v: VesselObservation) => {
      const cur = this.cache.get(v.id);
      if ((!cur && this.cache.size >= cap) || (cur && Date.parse(v.observedAt) < Date.parse(cur.observedAt))) return;
      this.cache.set(v.id, v); onUpdate({...v});
    };
    // REST polling remains active even if the stream is rejected or interrupted.
    // Await each request before scheduling the next, avoiding overlapping polls.
    const poll = async () => {
      if (cancelled) return;
      const bbox = this.world ? WORLD_BOXES[this.worldIndex++ % WORLD_BOXES.length] : this.bbox;
      if (!bbox) return;
      try {
        const {vessels} = await this.fetchBox(bbox,abort.signal);
        if (cancelled) return;
        failures = 0;
        const candidates = vessels.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt)).slice(0,this.world ? WORLD_PER_BOX_CAP : 250);
        for (const v of candidates) accept(v);
      } catch { failures++; }
      if (!cancelled) timer = setTimeout(poll, failures ? retryDelay(failures) : this.world ? 10000 : 30000);
    };
    if (!this.world && this.bbox && typeof EventSource !== 'undefined') {
      stream = new EventSource(`${BASE}/v1/stream?bbox=${this.bbox.join(',')}&snapshot=1`);
      stream.onopen = () => { if (!cancelled) this.health.streamOpened(); };
      stream.onerror = () => { if (!cancelled) this.health.streamClosed('SSE disconnected; REST polling continues'); };
      stream.onmessage = e => {
        if (cancelled) return;
        try {
          const ev = JSON.parse(e.data) as OwEvent;
          if (ev.type === 'error') { this.health.streamClosed('SSE provider rejected stream; REST polling continues'); stream?.close(); return; }
          if (ev.type !== 'event') return;
          if (!this.cache.has(`ow-${ev.mmsi}`) && this.cache.size >= cap) return;
          const merged = applyOpenWatersEvent(this.cache, ev);
          if (merged) { if (POSITION_TYPES.some(t => (ev.msg_type ?? '').includes(t))) this.health.success('SSE'); onUpdate({...merged}); }
        } catch { /* malformed frame does not refresh feed health */ }
      };
    }
    timer = setTimeout(poll, this.world ? 0 : 1000);
    return () => { cancelled = true; abort.abort(); if (timer) clearTimeout(timer); stream?.close(); this.health.streamClosed('Subscription stopped'); };
  }

  async getTrack(vesselId: string): Promise<TrackPoint[]> {
    const mmsi = vesselId.replace(/^ow-/, '');
    const to = new Date();
    const from = new Date(to.getTime() - 48 * 3_600_000);
    const url = `${BASE}/v1/vessels/${encodeURIComponent(mmsi)}/track?from=${from.toISOString()}&to=${to.toISOString()}&interval=15m&limit=1000`;
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Track request failed (${res.status})`);
    const json = (await res.json()) as {
      geometry?: { type?: string; coordinates?: number[][] | number[] } | null;
      properties?: { times?: string[]; sog?: (number | null)[]; cog?: (number | null)[]; breaks?: number[] };
    };
    const coords = json.geometry?.coordinates;
    const times = json.properties?.times ?? [];
    if (!coords || !Array.isArray(coords) || coords.length === 0 || times.length === 0) return [];
    const pts = json.geometry?.type === 'Point' ? [coords as number[]] : (coords as number[][]);
    const breaks = new Set(json.properties?.breaks ?? []);
    const sogs = json.properties?.sog ?? [];
    const cogs = json.properties?.cog ?? [];
    return pts.flatMap((c, i) => {
      const [lon, lat] = c;
      const t = times[i];
      if (typeof lat !== 'number' || typeof lon !== 'number' || !t) return [];
      return [
        {
          latitude: lat,
          longitude: lon,
          observedAt: t,
          speedKnots: typeof sogs[i] === 'number' ? sogs[i]! : undefined,
          courseDeg: typeof cogs[i] === 'number' ? cogs[i]! : undefined,
          gapBefore: breaks.has(i) || undefined,
        } satisfies TrackPoint,
      ];
    });
  }
}
