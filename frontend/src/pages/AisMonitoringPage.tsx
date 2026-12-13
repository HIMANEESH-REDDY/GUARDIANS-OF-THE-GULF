import { useState } from 'react';
import { AisCsvImportPanel } from '../components/ais/AisCsvImportPanel';
import { MapPanel, type MapRendererMode } from '../components/map/MapPanel';
import { CATEGORY_LABEL, FreshnessTag } from '../components/Panels';
import { DataTable, type TableColumn } from '../components/ui/DataTable';
import { FiltersBar } from '../components/ui/FiltersBar';
import { LoadingState } from '../components/ui/LoadingState';
import { StatusBadge } from '../components/ui/StatusBadge';
import { MARINE_ATTRIBUTION, type MarineConditions } from '../data/marine';
import { fmtAge, fmtPos, fmtUtc, freshnessOf, missing } from '../format';
import type { HoverInfo, ViewRequest } from '../three/GlobeScene';
import type { ModelStatus } from '../three/vesselModelPlan';
import type {
  AisDatasetSummary,
  DataMode,
  DisplayVessel,
  Layers,
  MapSarDetection,
  MaritimeSnapshot,
  MpaFeatureCollection,
  MpaMetadata,
  Quality,
} from '../types';
import type { MpaPointCheckResult } from '../services/fusionApi';

interface AisMonitoringPageProps {
  vessels: DisplayVessel[];
  filteredVessels: DisplayVessel[];
  tracks: MaritimeSnapshot['tracks'];
  selectedId: string | null;
  onSelectVessel: (id: string | null) => void;
  typeFilter: string;
  onTypeFilterChange: (v: string) => void;
  freshFilter: string;
  onFreshFilterChange: (v: string) => void;
  watchOnly: boolean;
  onWatchOnlyChange: (v: boolean) => void;
  watchlist: Set<string>;
  onToggleWatch: (id: string) => void;
  follow: boolean;
  onToggleFollow: () => void;
  search: string;
  onSearchChange: (v: string) => void;
  layers: Layers;
  onLayersChange: (l: Layers) => void;
  quality: Quality;
  reducedMotion: boolean;
  renderer: MapRendererMode;
  onRendererChange: (r: MapRendererMode) => void;
  viewRequest: ViewRequest | null;
  onViewRequest: (req: ViewRequest) => void;
  hover: HoverInfo | null;
  onHover: (h: HoverInfo | null) => void;
  onFps: (fps: number) => void;
  onModelStatus: (st: ModelStatus | null) => void;
  demoMode: boolean;
  mode: DataMode;
  modeLabel: string;
  nowMs: number;
  refMs: number;
  attribution?: string;
  loading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  marine: { status: 'loading' | 'ok' | 'error'; data?: MarineConditions } | null;
  backendUrl: string;
  onOpenIntelligence: () => void;
  onOpenReport: () => void;
  // Replay controls
  replay: boolean;
  replayMs: number | null;
  range: { min: number; max: number } | null;
  playing: boolean;
  speed: number;
  onEnterReplay: () => void;
  onExitReplay: () => void;
  onTogglePlay: () => void;
  onScrubReplay: (ms: number) => void;
  onSpeedChange: (spd: number) => void;
  // AIS CSV archives & unified map / MPA overlays
  aisDatasets: AisDatasetSummary[];
  onAisDatasetsChange: (datasets: AisDatasetSummary[], selectedId?: string) => void;
  sarDetections: MapSarDetection[];
  mpaGeojson: MpaFeatureCollection | null;
  mpaMetadata: MpaMetadata | null;
  vesselMpaMap: Record<string, MpaPointCheckResult>;
}

export function AisMonitoringPage(p: AisMonitoringPageProps) {
  const [viewMode, setViewMode] = useState<'split' | 'map' | 'table'>('split');
  const [csvImportOpen, setCsvImportOpen] = useState(false);

  const selectedDisplay = p.vessels.find((v) => v.obs.id === p.selectedId) ?? null;
  const selectedTrack = p.selectedId ? p.tracks[p.selectedId] ?? [] : [];

  const columns: TableColumn<DisplayVessel>[] = [
    {
      key: 'vessel',
      header: 'Vessel / MMSI',
      render: (v) => (
        <div className="os-cell-stack">
          <strong>
            {p.watchlist.has(v.obs.id) ? '★ ' : ''}
            {v.obs.name ?? v.obs.id}
          </strong>
          <small>
            MMSI: {v.obs.mmsi ?? '—'} · {CATEGORY_LABEL[v.obs.category]}
          </small>
        </div>
      ),
    },
    {
      key: 'position',
      header: 'Position',
      render: (v) => <span className="os-mono">{fmtPos(v.latitude, v.longitude)}</span>,
    },
    {
      key: 'kinematics',
      header: 'Speed / Course',
      render: (v) => (
        <span className="os-mono">
          {v.obs.speedKnots !== undefined ? `${v.obs.speedKnots} kn` : '—'} ·{' '}
          {v.obs.courseDeg !== undefined ? `${v.obs.courseDeg}°` : '—'}
        </span>
      ),
    },
    {
      key: 'reported',
      header: 'Last Reported',
      render: (v) => (
        <div className="os-cell-stack">
          <FreshnessTag observedAt={v.obs.observedAt} refMs={p.refMs} />
          <small>{fmtAge(v.obs.observedAt, p.refMs)}</small>
        </div>
      ),
    },
    {
      key: 'risk',
      header: 'Risk Score',
      render: (v) => {
        const ml = v.obs.mlPrediction;
        if (!ml) return <span className="muted">Not scored</span>;
        const pct = Math.round(ml.disablingRiskProb * 100);
        return (
          <StatusBadge
            label={`${pct}%`}
            tone={ml.supervisedDisablingFlagged ? 'danger' : pct >= 35 ? 'warning' : 'success'}
          />
        );
      },
    },
    {
      key: 'status',
      header: 'Behavioural Status',
      render: (v) => {
        const ml = v.obs.mlPrediction;
        if (!ml) {
          return <StatusBadge label={freshnessOf(v.obs.observedAt, p.refMs)} tone="neutral" />;
        }
        const tone =
          ml.observationStatus === 'Potential Anomaly'
            ? 'danger'
            : ml.observationStatus === 'Insufficient Data'
              ? 'warning'
              : 'success';
        return <StatusBadge label={ml.observationStatus} tone={tone} />;
      },
    },
    {
      key: 'indicators',
      header: 'Indicators',
      render: (v) => {
        const ml = v.obs.mlPrediction;
        const staleUnderway =
          freshnessOf(v.obs.observedAt, p.refMs) === 'stale' && (v.obs.speedKnots ?? 0) > 2;
        return (
          <div className="os-tag-group">
            {ml?.supervisedDisablingFlagged ? (
              <StatusBadge label="AIS Disabling Risk" tone="danger" />
            ) : null}
            {ml?.unsupervisedAnomalyFlag ? (
              <StatusBadge label="IsolationForest Outlier" tone="warning" />
            ) : null}
            {staleUnderway ? <StatusBadge label="Stale Underway" tone="warning" /> : null}
            {!ml?.supervisedDisablingFlagged && !ml?.unsupervisedAnomalyFlag && !staleUnderway ? (
              <span className="muted">Nominal</span>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <div className="os-page">
      <div className="os-toolbar-row">
        <FiltersBar
          search={p.search}
          onSearchChange={p.onSearchChange}
          searchPlaceholder="Filter by vessel name, ID, MMSI or IMO…"
        >
          <select
            value={p.typeFilter}
            onChange={(e) => p.onTypeFilterChange(e.target.value)}
            aria-label="Filter by vessel category"
          >
            <option value="all">All types</option>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <select
            value={p.freshFilter}
            onChange={(e) => p.onFreshFilterChange(e.target.value)}
            aria-label="Filter by freshness"
          >
            <option value="all">Any freshness</option>
            <option value="fresh">Fresh (≤30m)</option>
            <option value="delayed">Delayed</option>
            <option value="stale">Stale (≥2h)</option>
            <option value="unknown">Unknown</option>
          </select>

          <label className="os-check-inline">
            <input
              type="checkbox"
              checked={p.watchOnly}
              onChange={(e) => p.onWatchOnlyChange(e.target.checked)}
            />
            Watchlist
          </label>
        </FiltersBar>

        <div className="os-toolbar-actions">
          <div className="os-seg-control" role="group" aria-label="Layout mode">
            <button
              type="button"
              className={viewMode === 'split' ? 'is-on' : ''}
              onClick={() => setViewMode('split')}
            >
              Split
            </button>
            <button
              type="button"
              className={viewMode === 'map' ? 'is-on' : ''}
              onClick={() => setViewMode('map')}
            >
              Map
            </button>
            <button
              type="button"
              className={viewMode === 'table' ? 'is-on' : ''}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
          </div>
          <button
            type="button"
            className="os-btn-secondary"
            onClick={p.onOpenIntelligence}
          >
            Open AI Intelligence
          </button>
          <button
            type="button"
            className={csvImportOpen ? 'os-btn-primary' : 'os-btn-secondary'}
            onClick={() => setCsvImportOpen((v) => !v)}
          >
            {csvImportOpen ? 'Hide AIS CSV Import' : `Import AIS CSV (${p.aisDatasets.length})`}
          </button>
        </div>
      </div>

      {csvImportOpen && (
        <AisCsvImportPanel
          apiBaseUrl={p.backendUrl}
          datasets={p.aisDatasets}
          onDatasetsChanged={p.onAisDatasetsChange}
        />
      )}

      {p.loading ? <LoadingState title="Loading AIS vessel feed…" /> : null}
      {p.loadError ? (
        <div className="os-error-banner">
          <span>Feed error: {p.loadError}</span>
          <button type="button" className="os-btn-secondary" onClick={p.onRetryLoad}>
            Retry
          </button>
        </div>
      ) : null}

      <div className={`os-ais-workspace mode-${viewMode}`}>
        {viewMode !== 'table' && (
          <section className="os-card os-ais-map-card">
            <div className="os-ais-map-box">
              <MapPanel
                renderer={p.renderer}
                onRendererChange={p.onRendererChange}
                vessels={p.filteredVessels}
                tracks={p.tracks}
                selectedId={p.selectedId}
                onSelectVessel={(id) => p.onSelectVessel(id)}
                sarDetections={p.sarDetections}
                mpaGeojson={p.mpaGeojson}
                mpaMetadata={p.mpaMetadata}
                layers={p.layers}
                quality={p.quality}
                reducedMotion={p.reducedMotion}
                follow={p.follow}
                viewRequest={p.viewRequest}
                onViewRequest={p.onViewRequest}
                stressCount={0}
                onFps={p.onFps}
                onModelStatus={p.onModelStatus}
                hover={p.hover}
                onHover={p.onHover}
                demoMode={p.demoMode}
                mode={p.mode}
                modeLabel={p.modeLabel}
                nowMs={p.nowMs}
                attribution={p.attribution}
                marine={p.marine?.status === 'ok' ? p.marine.data : undefined}
              />
            </div>

            <div className="os-map-controls-bar">
              <div className="os-layer-toggles">
                <label className="os-check-inline">
                  <input
                    type="checkbox"
                    checked={p.layers.tracks}
                    onChange={(e) => p.onLayersChange({ ...p.layers, tracks: e.target.checked })}
                  />
                  Tracks
                </label>
                <label className="os-check-inline">
                  <input
                    type="checkbox"
                    checked={p.layers.labels}
                    onChange={(e) => p.onLayersChange({ ...p.layers, labels: e.target.checked })}
                  />
                  Labels
                </label>
              </div>

              <div className="os-replay-bar">
                {!p.replay ? (
                  <button
                    type="button"
                    className="os-btn-secondary"
                    disabled={!p.range || !p.demoMode}
                    title={
                      !p.demoMode
                        ? 'Replay uses historical tracks available in Demo/Backend mode.'
                        : undefined
                    }
                    onClick={p.onEnterReplay}
                  >
                    Historical Track Replay
                  </button>
                ) : (
                  <>
                    <StatusBadge label="REPLAY" tone="warning" />
                    <button type="button" className="os-btn-secondary" onClick={p.onTogglePlay}>
                      {p.playing ? '❚❚ Pause' : '▶ Play'}
                    </button>
                    <input
                      type="range"
                      min={p.range?.min ?? 0}
                      max={p.range?.max ?? 1}
                      value={p.replayMs ?? 0}
                      onChange={(e) => p.onScrubReplay(Number(e.target.value))}
                      aria-label="Replay timestamp"
                    />
                    <select
                      value={p.speed}
                      onChange={(e) => p.onSpeedChange(Number(e.target.value))}
                      aria-label="Playback speed"
                    >
                      <option value={60}>×60</option>
                      <option value={300}>×300</option>
                      <option value={900}>×900</option>
                    </select>
                    <span className="os-mono">
                      {p.replayMs ? fmtUtc(new Date(p.replayMs).toISOString()) : ''}
                    </span>
                    <button type="button" className="os-btn-ghost" onClick={p.onExitReplay}>
                      Exit
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="os-card os-ais-detail-card" aria-label="Selected vessel details">
          {!selectedDisplay ? (
            <div className="os-detail-empty">
              <strong>No vessel selected</strong>
              <p>Select any vessel from the map or fleet table to inspect kinematics and ML risk.</p>
            </div>
          ) : (
            <div className="os-vessel-detail">
              <div className="os-detail-header">
                <div>
                  <span className="os-eyebrow">VESSEL DOSSIER</span>
                  <h3>{selectedDisplay.obs.name ?? selectedDisplay.obs.id}</h3>
                </div>
                {selectedDisplay.obs.synthetic ? <StatusBadge label="DEMO" tone="demo" /> : null}
              </div>

              <div className="os-detail-actions">
                <button
                  type="button"
                  className="os-btn-secondary"
                  onClick={p.onToggleFollow}
                  aria-pressed={p.follow}
                >
                  {p.follow ? 'Following' : 'Follow'}
                </button>
                <button
                  type="button"
                  className="os-btn-secondary"
                  onClick={() => p.onToggleWatch(selectedDisplay.obs.id)}
                  aria-pressed={p.watchlist.has(selectedDisplay.obs.id)}
                >
                  {p.watchlist.has(selectedDisplay.obs.id) ? '★ Watched' : '☆ Watch'}
                </button>
                <button type="button" className="os-btn-secondary" onClick={p.onOpenReport}>
                  Draft Report
                </button>
              </div>

              {selectedDisplay.obs.mlPrediction && (
                <div className="os-callout-note">
                  <strong>Archived ML output</strong>
                  <p>
                    This historical model result is retained for audit only. Current STARFORGE
                    assessments use deterministic AIS rules and do not use this prediction.
                  </p>
                </div>
              )}

              <dl className="os-kv-list">
                <div>
                  <dt>MMSI / IMO</dt>
                  <dd>
                    {missing(selectedDisplay.obs.mmsi)} / {missing(selectedDisplay.obs.imo)}
                  </dd>
                </div>
                <div>
                  <dt>Reported type / Flag</dt>
                  <dd>
                    {CATEGORY_LABEL[selectedDisplay.obs.category]} ·{' '}
                    {missing(selectedDisplay.obs.flag)}
                  </dd>
                </div>
                <div>
                  <dt>Position</dt>
                  <dd>{fmtPos(selectedDisplay.latitude, selectedDisplay.longitude)}</dd>
                </div>
                <div>
                  <dt>Speed / Course</dt>
                  <dd>
                    {selectedDisplay.obs.speedKnots !== undefined
                      ? `${selectedDisplay.obs.speedKnots} kn`
                      : 'Not supplied'}{' '}
                    /{' '}
                    {selectedDisplay.obs.courseDeg !== undefined
                      ? `${selectedDisplay.obs.courseDeg}°`
                      : 'Not supplied'}
                  </dd>
                </div>
                <div>
                  <dt>Report time</dt>
                  <dd>
                    {fmtUtc(selectedDisplay.obs.observedAt)} (
                    {fmtAge(selectedDisplay.obs.observedAt, p.refMs)})
                  </dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>{selectedDisplay.obs.source}</dd>
                </div>
              </dl>

              {p.vesselMpaMap[selectedDisplay.obs.id] && (
                <div className="os-callout-note">
                  <strong>MPA Proximity: </strong>
                  {p.vesselMpaMap[selectedDisplay.obs.id].explanation}
                </div>
              )}

              {p.marine && (
                <div className="os-callout-note">
                  <strong>Marine conditions (Open-Meteo): </strong>
                  {p.marine.status === 'loading' && 'Fetching…'}
                  {p.marine.status === 'error' && 'Forecast service unavailable.'}
                  {p.marine.status === 'ok' && p.marine.data && (
                    <>
                      Waves {p.marine.data.waveHeightM?.toFixed(1) ?? '—'} m · Swell{' '}
                      {p.marine.data.swellHeightM?.toFixed(1) ?? '—'} m · Current{' '}
                      {p.marine.data.currentVelocityKmh?.toFixed(1) ?? '—'} km/h ({MARINE_ATTRIBUTION})
                    </>
                  )}
                </div>
              )}

              <div className="os-track-history">
                <h4>Position, Speed &amp; Course History ({selectedTrack.length})</h4>
                {selectedTrack.length === 0 ? (
                  <p className="muted">No historical track points supplied for this vessel.</p>
                ) : (
                  <ul>
                    {[...selectedTrack]
                      .reverse()
                      .slice(0, 6)
                      .map((pt, i) => (
                        <li key={i}>
                          <span>
                            {fmtUtc(pt.observedAt)}
                            {pt.gapBefore ? ' [GAP BEFORE]' : ''}
                          </span>
                          <span className="os-mono">
                            {fmtPos(pt.latitude, pt.longitude)} ·{' '}
                            {pt.speedKnots !== undefined ? `${pt.speedKnots}kn` : '—'} ·{' '}
                            {pt.courseDeg !== undefined ? `${pt.courseDeg}°` : '—'}
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {viewMode !== 'map' && (
        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>Monitored Fleet ({p.filteredVessels.length})</h3>
              <p>Click any vessel row to inspect track history and behavioral scoring</p>
            </div>
          </div>
          <DataTable
            columns={columns}
            rows={p.filteredVessels}
            rowKey={(v) => v.obs.id}
            selectedKey={p.selectedId}
            onRowClick={(v) => p.onSelectVessel(v.obs.id)}
            emptyMessage="No vessels match your current filters."
          />
        </section>
      )}
    </div>
  );
}
