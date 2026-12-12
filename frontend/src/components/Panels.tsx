import { modelPlan, type ModelStatus } from '../three/vesselModelPlan';
import { useState } from 'react';
import type { DisplayVessel, Layers, ReviewItem, VesselCategory, VesselObservation } from '../types';
import { fmtAge, fmtPos, fmtUtc, freshnessOf, missing } from '../format';
import { MARINE_ATTRIBUTION, type MarineConditions } from '../data/marine';

const NAV_STATUS_LABELS: Record<number, string> = {
  0: 'Under way (sailing)',
  1: 'At anchor',
  2: 'Not under command',
  3: 'Restricted manoeuvrability',
  4: 'Constrained by draught',
  5: 'Moored',
  6: 'Aground',
  7: 'Engaged in fishing',
  14: 'AIS-SART active',
  15: 'Undefined',
};

export const CATEGORY_LABEL: Record<VesselCategory, string> = {
  cargo: 'Cargo',
  tanker: 'Tanker',
  fishing: 'Fishing',
  passenger: 'Passenger',
  other: 'Other',
  unknown: 'Unknown',
};

export function FreshnessTag({ observedAt, refMs }: { observedAt: string; refMs: number }) {
  const f = freshnessOf(observedAt, refMs);
  return (
    <span className={`fresh fresh-${f}`}>
      {f === 'fresh' ? '● Fresh' : f === 'delayed' ? '● Delayed' : f === 'stale' ? '▲ Stale' : '? Unknown'}
    </span>
  );
}

// ---------------- Fleet ----------------

export interface FleetStats {
  total: number;
  fresh: number;
  stale: number;
  unknownStatus: number;
  openReviews: number;
}

interface FleetProps {
  vessels: DisplayVessel[];
  stats: FleetStats;
  selectedId: string | null;
  onSelect: (id: string) => void;
  typeFilter: string;
  setTypeFilter: (v: string) => void;
  freshFilter: string;
  setFreshFilter: (v: string) => void;
  watchOnly: boolean;
  setWatchOnly: (v: boolean) => void;
  watchlist: Set<string>;
  layers: Layers;
  setLayers: (l: Layers) => void;
  refMs: number;
  replay: boolean;
}

export function FleetPanel(p: FleetProps) {
  return (
    <div className="panel fleet">
      <h2>Fleet explorer</h2>
      <div className="stats-grid" aria-label="Fleet counts computed from current data">
        <div><strong>{p.stats.total}</strong><span>received</span></div>
        <div><strong>{p.stats.fresh}</strong><span>fresh (&le;30m)</span></div>
        <div><strong>{p.stats.stale}</strong><span>stale (&ge;2h)</span></div>
        <div><strong>{p.stats.openReviews}</strong><span>open reviews</span></div>
      </div>
      <label className="field">
        Reported type
        <select value={p.typeFilter} onChange={(e) => p.setTypeFilter(e.target.value)} aria-label="Filter by reported type">
          <option value="all">All types</option>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <label className="field">
        Data freshness
        <select value={p.freshFilter} onChange={(e) => p.setFreshFilter(e.target.value)} aria-label="Filter by freshness">
          <option value="all">Any freshness</option>
          <option value="fresh">Fresh</option>
          <option value="delayed">Delayed</option>
          <option value="stale">Stale</option>
          <option value="unknown">Unknown status</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={p.watchOnly} onChange={(e) => p.setWatchOnly(e.target.checked)} /> Watchlist only
      </label>

      <fieldset className="layers">
        <legend>Map layers</legend>
        <label className="check"><input type="checkbox" checked={p.layers.labels} onChange={(e) => p.setLayers({ ...p.layers, labels: e.target.checked })} /> Region labels</label>
        <label className="check"><input type="checkbox" checked={p.layers.tracks} onChange={(e) => p.setLayers({ ...p.layers, tracks: e.target.checked })} /> Tracks (gaps shown)</label>
        <label className="check"><input type="checkbox" checked={p.layers.wakes} onChange={(e) => p.setLayers({ ...p.layers, wakes: e.target.checked })} /> Wakes (illustrative only)</label>
        <label className="check"><input type="checkbox" checked={p.layers.clusters} onChange={(e) => p.setLayers({ ...p.layers, clusters: e.target.checked })} /> Far-zoom markers (LOD)</label>
      </fieldset>

      <ul className="fleet-list" aria-label="Vessels">
        {p.vessels.map((v) => {
          const o = v.obs;
          const watched = p.watchlist.has(o.id);
          return (
            <li key={o.id}>
              <button
                className={`fleet-item ${o.id === p.selectedId ? 'sel' : ''}`}
                onClick={() => p.onSelect(o.id)}
                aria-current={o.id === p.selectedId}
              >
                <span className="fleet-name">
                  {watched ? '★ ' : ''}{o.name ?? o.id}
                  {v.interpolated ? <em className="interp"> (interpolated)</em> : null}
                </span>
                <span className="fleet-meta">
                  <span className={`chip cat-${o.category}`}>{CATEGORY_LABEL[o.category]}</span>
                  <FreshnessTag observedAt={o.observedAt} refMs={p.refMs} />
                  <span className="muted">{fmtAge(o.observedAt, p.refMs)}</span>
                </span>
              </button>
            </li>
          );
        })}
        {p.vessels.length === 0 && <li className="muted empty">No vessels match. Try clearing search/filters — no records are invented.</li>}
      </ul>
      <p className="hint">Models are representative low-poly silhouettes, enlarged for readability — not to geographic scale and not vessel replicas.</p>
    </div>
  );
}

// ---------------- Vessel detail ----------------

interface DetailProps {
  modelStatus?: ModelStatus|null;
  vessel: DisplayVessel | null;
  track: { latitude: number; longitude: number; observedAt: string }[];
  refMs: number;
  following: boolean;
  onToggleFollow: () => void;
  watched: boolean;
  onToggleWatch: () => void;
  syntheticLabel: boolean;
  marine: { status: 'loading' | 'ok' | 'error'; data?: MarineConditions } | null;
  onScoreVessel?: () => void;
  scoring?: boolean;
}

export function VesselDetail(p: DetailProps) {
  if (!p.vessel) {
    return (
      <div className="panel detail">
        <h2>Vessel details</h2>
        <p className="muted">Select a vessel on the globe, in 2D map, or in the fleet list to see its reported observations.</p>
      </div>
    );
  }
  const o = p.vessel.obs;
  const plan=modelPlan(o);
  const model=p.modelStatus?.key===plan.key?p.modelStatus:null;
  const rows: [string, string][] = [
    ['Vessel name', missing(o.name)],
    ['MMSI', missing(o.mmsi)],
    ['IMO', missing(o.imo)],
    ['Reported type', CATEGORY_LABEL[o.category]],
    ['Flag', missing(o.flag)],
    ['Last reported position', `${fmtPos(p.vessel.latitude, p.vessel.longitude)}${p.vessel.interpolated ? ' — interpolated between reports (visual only)' : ''}`],
    ['Speed over ground', o.speedKnots === undefined ? 'Not supplied' : `${o.speedKnots} kn`],
    ['Course over ground', o.courseDeg === undefined ? 'Not supplied' : `${o.courseDeg}°`],
    ['Heading', o.headingDeg === undefined ? 'Not supplied (never fabricated)' : `${o.headingDeg}°`],
    ['Report time (UTC)', fmtUtc(o.observedAt)],
    ['Age of last update', fmtAge(o.observedAt, p.refMs)],
    ['Source', o.source],
    ['Position kind', p.vessel.interpolated ? 'Interpolated for replay smoothness — not an observed position' : 'Observed position supplied by source'],
    ...(o.destination ? [['Destination (reported)', o.destination] as [string, string]] : []),
    ...(o.eta ? [['ETA (reported)', o.eta] as [string, string]] : []),
    ...(o.callSign ? [['Call sign', o.callSign] as [string, string]] : []),
    ...(o.lengthM ? [['Length × beam', `${o.lengthM} m × ${o.beamM ?? '?'} m`] as [string, string]] : []),
    ...(o.draughtM ? [['Draught', `${o.draughtM} m`] as [string, string]] : []),
    ...(o.navStatus !== undefined
      ? [['Nav status (reported)', NAV_STATUS_LABELS[o.navStatus] ?? `Code ${o.navStatus}`] as [string, string]]
      : []),
  ];
  return (
    <div className="panel detail">
      <div className="detail-head">
        <h2>{o.name ?? o.id}</h2>
        <span className={`chip cat-${o.category}`}>{CATEGORY_LABEL[o.category]}</span>
        {o.synthetic || p.syntheticLabel ? <span className="badge badge-demo">DEMO</span> : null}
      </div>
      <FreshnessTag observedAt={o.observedAt} refMs={p.refMs} />
      <div className="detail-actions">
        <button type="button" onClick={p.onToggleFollow} aria-pressed={p.following}>
          {p.following ? 'Stop following' : 'Follow vessel'}
        </button>
        <button type="button" onClick={p.onToggleWatch} aria-pressed={p.watched}>
          {p.watched ? '★ Watching' : '☆ Watch'}
        </button>
      </div>
      <div className="callout">
        <strong>3D model provenance</strong>
        <div>{model ? model.kind + ' · ' + model.rendering : 'Model not currently rendered'}</div>
        {model?.kind==='verified asset' ? <div>Verified IMO-matched asset · {model.license} · {model.source}</div> :
          <div>Generated approximation; {plan.measured}/3 dimensions supplied. Missing dimensions are class estimates. Appearance is not a photograph or a confirmed replica.</div>}
        <div className="muted">Reported length: {plan.reportedLength??'not supplied'}{plan.reportedLength?' m':''} · beam: {plan.reportedBeam??'not supplied'}{plan.reportedBeam?' m':''} · draught: {plan.reportedDraught??'not supplied'}{plan.reportedDraught?' m':''}</div>
      </div>
      <dl className="kv">
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      {o.mlPrediction && (
        <div className="callout">
          <strong>OceanSentinel ML assessment</strong>
          <div>
            Status: <strong>{o.mlPrediction.observationStatus}</strong> · Confidence: {o.mlPrediction.confidence}
          </div>
          <div>
            Supervised AIS-disabling risk: {(o.mlPrediction.disablingRiskProb * 100).toFixed(1)}%
            {' '}(threshold {(o.mlPrediction.decisionThreshold * 100).toFixed(1)}% ·{' '}
            {o.mlPrediction.supervisedDisablingFlagged ? 'Flagged' : 'Below threshold'})
          </div>
          <div>
            Unsupervised anomaly score: {o.mlPrediction.unsupervisedAnomalyScore.toFixed(4)}
            {' '}({o.mlPrediction.unsupervisedAnomalyFlag ? 'IsolationForest outlier' : 'Nominal'})
          </div>
          <div className="muted">{o.mlPrediction.modelScopeNote}</div>
          {p.onScoreVessel && (
            <div className="detail-actions">
              <button type="button" onClick={p.onScoreVessel} disabled={p.scoring}>
                {p.scoring ? 'Scoring…' : 'Re-score with ML model'}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="callout">
        <strong>Coverage &amp; quality:</strong> only fields supplied by the source adapter are shown.
        Missing values stay “Not supplied”. A stale marker sits at its <em>last observed</em> position with its
        timestamp — no current or predicted position is invented. Freshness ≠ feed delay ≠ network connectivity.
      </div>
      {p.marine && (
        <div className="callout sea-box">
          <strong>Sea conditions at reported position:</strong>{' '}
          {p.marine.status === 'loading' && <span className="muted">fetching marine forecast…</span>}
          {p.marine.status === 'error' && <span className="muted">unavailable right now (forecast service unreachable).</span>}
          {p.marine.status === 'ok' && p.marine.data && (
            <>
              <span>
                {p.marine.data.waveHeightM !== undefined ? `Waves ${p.marine.data.waveHeightM.toFixed(1)} m` : 'Waves —'}
                {p.marine.data.wavePeriodS !== undefined ? ` · period ${p.marine.data.wavePeriodS.toFixed(0)} s` : ''}
                {p.marine.data.waveDirectionDeg !== undefined ? ` · from ${Math.round(p.marine.data.waveDirectionDeg)}°` : ''}
                {p.marine.data.swellHeightM !== undefined ? ` · swell ${p.marine.data.swellHeightM.toFixed(1)} m` : ''}
                {p.marine.data.currentVelocityKmh !== undefined ? ` · current ${p.marine.data.currentVelocityKmh.toFixed(1)} km/h` : ''}
                {` · (model hour ${p.marine.data.time} GMT)`}
              </span>
              <div className="muted">{MARINE_ATTRIBUTION}</div>
            </>
          )}
        </div>
      )}
      <h3>Track history (observed)</h3>
      {p.track.length === 0 ? (
        <p className="muted">No track supplied for this vessel.</p>
      ) : (
        <ul className="track-list">
          {[...p.track].reverse().slice(0, 8).map((t, i) => (
            <li key={i}>
              <span>{fmtUtc(t.observedAt)}</span>
              <span>{fmtPos(t.latitude, t.longitude)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">On the 3D view, amber rings mark gaps (&gt;3h between reports). Missing observations are never silently connected as confirmed paths.</p>
    </div>
  );
}

// ---------------- Alerts / review ----------------

interface AlertsProps {
  reviews: ReviewItem[];
  vesselsById: Map<string, VesselObservation>;
  onSelectVessel: (id: string) => void;
  onUpdateReview: (id: string, patch: Partial<ReviewItem>) => void;
}

export function AlertsPanel(p: AlertsProps) {
  const [openId, setOpenId] = useState<string | null>(p.reviews[0]?.id ?? null);
  return (
    <div className="panel alerts">
      <h2>Review inbox</h2>
      <p className="callout warn">
        A reporting gap alone is <strong>not</strong> evidence of illegal activity or intent. Treat every item as a
        prompt for human review of coverage, equipment and receiver explanations first.
      </p>
      <ul className="alert-list">
        {p.reviews.map((r) => {
          const open = openId === r.id;
          const vessel = r.vesselId ? p.vesselsById.get(r.vesselId) : undefined;
          return (
            <li key={r.id} className={`alert ${open ? 'open' : ''}`}>
              <button type="button" className="alert-head" onClick={() => setOpenId(open ? null : r.id)} aria-expanded={open}>
                <span className="alert-kind">{r.kind === 'reporting_gap' ? 'Reporting gap' : r.kind === 'inconsistent_observation' ? 'Inconsistent observation' : 'Other'}</span>
                <span className={`status st-${r.status}`}>{r.status}</span>
                <span className="muted">{fmtUtc(r.observedAt)}</span>
              </button>
              {open && (
                <div className="alert-body">
                  <p>{r.summary}</p>
                  <p className="muted">
                    Vessel: {vessel ? vessel.name ?? vessel.id : 'Not linked'} · Source: {r.source}
                    {r.synthetic ? ' · DEMO (synthetic)' : ''}
                  </p>
                  {typeof r.confidence === 'number' && (
                    <div className="conf">
                      <span>Supplied confidence: {Math.round(r.confidence * 100)}%</span>
                      <span className="conf-bar"><span style={{ width: `${Math.round(r.confidence * 100)}%` }} /></span>
                      <span className="muted">As supplied by the source; not independently verified.</span>
                    </div>
                  )}
                  {r.alternativeExplanations && r.alternativeExplanations.length > 0 && (
                    <>
                      <h4>Alternative explanations</h4>
                      <ul className="alt-list">
                        {r.alternativeExplanations.map((a) => <li key={a}>{a}</li>)}
                      </ul>
                    </>
                  )}
                  <h4>Evidence refs</h4>
                  <ul className="track-list">
                    {r.evidenceRefs.map((e) => <li key={e}>{e}</li>)}
                  </ul>
                  <label className="field">
                    Review status
                    <select
                      value={r.status}
                      onChange={(e) => p.onUpdateReview(r.id, { status: e.target.value as ReviewItem['status'] })}
                      aria-label="Review status"
                    >
                      <option value="new">New</option>
                      <option value="reviewing">Reviewing</option>
                      <option value="dismissed">Dismissed</option>
                      <option value="escalated">Escalated (human decision)</option>
                    </select>
                  </label>
                  <label className="field">
                    Analyst notes
                    <textarea
                      rows={3}
                      defaultValue={r.notes ?? ''}
                      key={r.id + (r.notes ?? '')}
                      onBlur={(e) => p.onUpdateReview(r.id, { notes: e.target.value })}
                      placeholder="Notes stay in this browser session unless a backend persists them…"
                      aria-label="Analyst notes"
                    />
                  </label>
                  {r.vesselId && (
                    <button type="button" onClick={() => p.onSelectVessel(r.vesselId!)}>Show vessel on map</button>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {p.reviews.length === 0 && <li className="muted">No review items supplied by the current feed.</li>}
      </ul>
    </div>
  );
}

// ---------------- Report ----------------

export function buildReportText(args: {
  vessel: VesselObservation | null;
  display: DisplayVessel | null;
  reviews: ReviewItem[];
  refMs: number;
  modeLabel: string;
  replayTime: string | null;
  sarAnalysis?: import('../types').SarAnalysisResult | null;
  correlationRecords?: import('../types').CorrelationRecord[];
  mpaMetadata?: import('../types').MpaMetadata | null;
  vesselMpaSummary?: string | null;
}): string {
  const lines: string[] = [
    'OCEANSENTINEL AI — COMBINED OBSERVATION & INVESTIGATION SUMMARY (NOT SENT)',
    '========================================================================',
    `Generated: ${fmtUtc(new Date(args.refMs).toISOString())}`,
    `Data state: ${args.modeLabel}${args.replayTime ? ` | Replay observation time: ${fmtUtc(args.replayTime)}` : ''}`,
    'Status: local investigation report. Nothing has been transmitted to any external authority.',
    '',
  ];
  if (!args.vessel || !args.display) {
    lines.push('No AIS vessel selected. Select a vessel to include its AIS observations in the report.', '');
  } else {
    const o = args.vessel;
    lines.push(
      `VESSEL: ${missing(o.name)} (${o.id})`,
      `Type (reported): ${CATEGORY_LABEL[o.category]} | Flag: ${missing(o.flag)}`,
      `MMSI: ${missing(o.mmsi)} | IMO: ${missing(o.imo)}`,
      `Position shown: ${fmtPos(args.display.latitude, args.display.longitude)}${args.display.interpolated ? ' (INTERPOLATED between reports for replay — not observed)' : ' (last observed position supplied by source)'}`,
      `Speed/course/heading: ${missing(o.speedKnots === undefined ? undefined : `${o.speedKnots} kn`)} / ${missing(o.courseDeg === undefined ? undefined : `${o.courseDeg}°`)} / ${missing(o.headingDeg === undefined ? undefined : `${o.headingDeg}°`)}`,
      `Last report: ${fmtUtc(o.observedAt)} (age ${fmtAge(o.observedAt, args.refMs)})`,
      `Source: ${o.source}${o.synthetic ? ' | SYNTHETIC DEMO DATA' : ''}`,
      ...(o.mlPrediction
        ? [
            `Behavioral ML: ${o.mlPrediction.observationStatus} | Disabling risk ${(o.mlPrediction.disablingRiskProb * 100).toFixed(1)}% (threshold ${(o.mlPrediction.decisionThreshold * 100).toFixed(1)}%) | IsolationForest ${o.mlPrediction.unsupervisedAnomalyScore.toFixed(4)} | Confidence ${o.mlPrediction.confidence}`,
          ]
        : []),
      ...(args.vesselMpaSummary ? [`MPA proximity: ${args.vesselMpaSummary}`] : []),
      '',
    );
  }
  if (args.sarAnalysis) {
    const s = args.sarAnalysis;
    lines.push(
      'SAR SCENE & VESSEL DETECTIONS:',
      `- Analysis ID: ${s.analysisId} | File: ${s.metadata.fileName} (${s.metadata.fileFormat})`,
      `- Acquisition time: ${s.metadata.acquisitionTimestamp ? fmtUtc(s.metadata.acquisitionTimestamp) : 'Not supplied (missing)'}`,
      `- Detections: ${s.numberOfDetections} | Status: ${s.status}${s.isDemo ? ' | DEMO MODE (ILLUSTRATIVE ONLY)' : ''}`,
    );
    s.detections.forEach((d) => {
      lines.push(
        `  * ${d.id}: conf=${Math.round(d.confidence * 100)}%, bbox=[${d.bbox.x}, ${d.bbox.y}, ${d.bbox.width}, ${d.bbox.height}], geo=${typeof d.latitude === 'number' && typeof d.longitude === 'number' ? fmtPos(d.latitude, d.longitude) : 'unavailable'}${d.mpaName ? `, MPA=${d.mpaName}` : ''}`,
      );
    });
    lines.push('');
  }
  if (args.correlationRecords && args.correlationRecords.length > 0) {
    lines.push('SAR-AIS SPATIAL-TEMPORAL CORRELATION:');
    args.correlationRecords.forEach((c) => {
      lines.push(
        `- ${c.sarDetectionId}: ${c.matchStatus} | AIS=${c.matchedVesselName ?? 'None'} | dist=${c.distanceDifferenceKm ?? 'N/A'} km | dt=${c.timeDifferenceMinutes ?? 'N/A'} min | ${c.reason}`,
      );
    });
    lines.push('');
  }
  if (args.mpaMetadata) {
    lines.push(
      `MPA BOUNDARY CONTEXT: ${args.mpaMetadata.available ? `${args.mpaMetadata.source_name} (${args.mpaMetadata.feature_count} polygons)` : 'No MPA boundary dataset loaded'}`,
      '',
    );
  }
  lines.push('INVESTIGATION & REVIEW ITEMS:');
  if (args.reviews.length === 0) lines.push('- None linked.');
  for (const r of args.reviews) {
    lines.push(
      `- [${(r.sourceType ?? 'ais').toUpperCase()} / ${r.kind} / status: ${r.status}] ${r.summary}`,
      `  Observed: ${fmtUtc(r.observedAt)} | Source: ${r.source}${typeof r.confidence === 'number' ? ` | Supplied confidence: ${Math.round(r.confidence * 100)}%` : ''}`,
    );
    if (r.alternativeExplanations?.length) {
      lines.push('  Alternative explanations:');
      r.alternativeExplanations.forEach((a) => lines.push(`    * ${a}`));
    }
    if (r.notes) lines.push(`  Analyst notes: ${r.notes}`);
    lines.push(`  Evidence refs: ${r.evidenceRefs.join(', ') || 'none supplied'}`);
  }
  lines.push(
    '',
    'LIMITATIONS:',
    '- Unmatched SAR detections indicate Potential AIS-Dark contacts for review — not proof of illegal activity or intent.',
    '- Behavioral AIS ML outputs reflect historical transponder/registry patterns and do not prove intentional disabling.',
    '- SAR scenes represent uploaded archival snapshots, not continuous satellite surveillance.',
    '- Presence inside or near an MPA provides conservation context only.',
    '- 3D waves, lighting, wakes and ship silhouettes are illustrative.',
    '',
    'END OF REPORT — verify sources before any operational decision.',
  );
  return lines.join('\n');
}

export function buildReportJson(args: Parameters<typeof buildReportText>[0]): string {
  return JSON.stringify(
    {
      generatedAt: new Date(args.refMs).toISOString(),
      dataState: args.modeLabel,
      replayTime: args.replayTime,
      sentExternally: false,
      vessel: args.vessel,
      positionShown: args.display ? { latitude: args.display.latitude, longitude: args.display.longitude, interpolated: args.display.interpolated } : null,
      vesselMpaSummary: args.vesselMpaSummary ?? null,
      sarAnalysis: args.sarAnalysis ?? null,
      correlationRecords: args.correlationRecords ?? [],
      mpaMetadata: args.mpaMetadata ?? null,
      reviewItems: args.reviews,
      limitations: [
        'Unmatched SAR detections are Potential AIS-Dark contacts for human review, not proof of illegal activity.',
        'Behavioral AIS ML risk does not prove intentional AIS disabling.',
        'SAR analyses represent uploaded archival scenes, not continuous live streaming.',
        '3D waves/wakes/ship scale are illustrative.',
      ],
    },
    null,
    2,
  );
}
