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
import {
  mapPredictResultToSummary,
  predictBehavioralProfile,
} from '../services/aisApi';
import type { HoverInfo, ViewRequest } from '../three/GlobeScene';
import type { ModelStatus } from '../three/vesselModelPlan';
import type {
  AisDatasetSummary,
  DataMode,
  DisplayVessel,
  Layers,
  MapSarDetection,
  MaritimeSnapshot,
  MlPredictionSummary,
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
  canScorePersisted: boolean;
  onScoreVessel: (id: string) => void;
  scoringVesselId: string | null;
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
  const [scorerOpen, setScorerOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);

  // Coordinate & behavioral profile scorer state (uses existing POST /api/predict)
  const [coordForm, setCoordForm] = useState({
    name: 'CUSTOM VESSEL',
    mmsi: '419000999',
    vessel_class: 'drifting_longlines',
    latitude: '11.45',
    longitude: '74.20',
    hours: '320',
    positions: '780',
    active_hours: '210',
    gaps_count: '18',
    disabling_over_12_hours: '2',
  });
  const [customResult, setCustomResult] = useState<MlPredictionSummary | null>(null);
  const [customBusy, setCustomBusy] = useState(false);
  const [customError, setCustomError] = useState('');

  const selectedDisplay = p.vessels.find((v) => v.obs.id === p.selectedId) ?? null;
  const selectedTrack = p.selectedId ? p.tracks[p.selectedId] ?? [] : [];

  const handleCustomPredict = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!p.backendUrl) {
      setCustomError(
        'Backend API URL (VITE_MARITIME_API_URL) is not configured. Connect the FastAPI backend to score custom behavioral profiles.',
      );
      return;
    }
    setCustomBusy(true);
    setCustomError('');
    try {
      const res = await predictBehavioralProfile(p.backendUrl, {
        name: coordForm.name.trim() || undefined,
        mmsi: coordForm.mmsi.trim() || undefined,
        vessel_class: coordForm.vessel_class,
        latitude: Number(coordForm.latitude),
        longitude: Number(coordForm.longitude),
        hours: Number(coordForm.hours),
        positions: Number(coordForm.positions),
        active_hours: Number(coordForm.active_hours),
        gaps_count: Number(coordForm.gaps_count),
        disabling_over_12_hours: Number(coordForm.disabling_over_12_hours),
        is_fishing: ['trawlers', 'drifting_longlines', 'set_gillnets'].includes(
          coordForm.vessel_class,
        ),
        persist: false,
      });
      setCustomResult(mapPredictResultToSummary(res));
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Prediction request failed.');
    } finally {
      setCustomBusy(false);
    }
  };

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
            onClick={() => setScorerOpen((v) => !v)}
          >
            {scorerOpen ? 'Hide Behavioral Scorer' : 'Score Coordinates / Profile'}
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

      {scorerOpen && (
        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>Coordinate &amp; Behavioral Profile Scoring (POST /api/predict)</h3>
              <p>
                Evaluates aggregated AIS behavioral features using the trained tabular model. This does
                not analyze SAR imagery or prove intentional AIS shutdown.
              </p>
            </div>
            <StatusBadge label="Behavioral ML" tone="info" />
          </div>
          <form className="os-form-grid" onSubmit={(e) => void handleCustomPredict(e)}>
            <label className="os-field">
              Vessel Name
              <input
                value={coordForm.name}
                onChange={(e) => setCoordForm({ ...coordForm, name: e.target.value })}
              />
            </label>
            <label className="os-field">
              MMSI
              <input
                value={coordForm.mmsi}
                onChange={(e) => setCoordForm({ ...coordForm, mmsi: e.target.value })}
              />
            </label>
            <label className="os-field">
              Vessel Class
              <select
                value={coordForm.vessel_class}
                onChange={(e) => setCoordForm({ ...coordForm, vessel_class: e.target.value })}
              >
                <option value="trawlers">trawlers</option>
                <option value="drifting_longlines">drifting_longlines</option>
                <option value="set_gillnets">set_gillnets</option>
                <option value="cargo">cargo</option>
                <option value="tanker">tanker</option>
                <option value="supply_vessel">supply_vessel</option>
              </select>
            </label>
            <label className="os-field">
              Latitude
              <input
                type="number"
                step="0.001"
                value={coordForm.latitude}
                onChange={(e) => setCoordForm({ ...coordForm, latitude: e.target.value })}
              />
            </label>
            <label className="os-field">
              Longitude
              <input
                type="number"
                step="0.001"
                value={coordForm.longitude}
                onChange={(e) => setCoordForm({ ...coordForm, longitude: e.target.value })}
              />
            </label>
            <label className="os-field">
              Total Hours
              <input
                type="number"
                min="0"
                value={coordForm.hours}
                onChange={(e) => setCoordForm({ ...coordForm, hours: e.target.value })}
              />
            </label>
            <label className="os-field">
              Positions
              <input
                type="number"
                min="0"
                value={coordForm.positions}
                onChange={(e) => setCoordForm({ ...coordForm, positions: e.target.value })}
              />
            </label>
            <label className="os-field">
              AIS Gaps Count
              <input
                type="number"
                min="0"
                value={coordForm.gaps_count}
                onChange={(e) => setCoordForm({ ...coordForm, gaps_count: e.target.value })}
              />
            </label>
            <label className="os-field">
              Disabling Events (&gt;12h)
              <input
                type="number"
                min="0"
                value={coordForm.disabling_over_12_hours}
                onChange={(e) =>
                  setCoordForm({ ...coordForm, disabling_over_12_hours: e.target.value })
                }
              />
            </label>
            <div className="os-form-submit">
              <button type="submit" className="os-btn-primary" disabled={customBusy}>
                {customBusy ? 'Scoring…' : 'Run Behavioral Prediction'}
              </button>
            </div>
          </form>

          {customError ? <p className="os-error-banner">{customError}</p> : null}
          {customResult ? (
            <div className="os-predict-result">
              <strong>Prediction Result: {customResult.observationStatus}</strong>
              <span>
                Supervised disabling risk: {(customResult.disablingRiskProb * 100).toFixed(1)}%
                (threshold {(customResult.decisionThreshold * 100).toFixed(1)}%) · Unsupervised
                IsolationForest score: {customResult.unsupervisedAnomalyScore.toFixed(4)} (
                {customResult.unsupervisedAnomalyFlag ? 'Outlier' : 'Nominal'}) · Confidence:{' '}
                {customResult.confidence}
              </span>
              <small>{customResult.modelScopeNote}</small>
            </div>
          ) : null}
        </section>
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
                <div className="os-ml-callout">
                  <div className="os-ml-head">
                    <strong>Behavioral ML Assessment</strong>
                    <StatusBadge
                      label={selectedDisplay.obs.mlPrediction.observationStatus}
                      tone={
                        selectedDisplay.obs.mlPrediction.observationStatus === 'Potential Anomaly'
                          ? 'danger'
                          : selectedDisplay.obs.mlPrediction.observationStatus === 'Insufficient Data'
                            ? 'warning'
                            : 'success'
                      }
                    />
                  </div>
                  <p>
                    Supervised AIS-disabling risk:{' '}
                    <strong>
                      {(selectedDisplay.obs.mlPrediction.disablingRiskProb * 100).toFixed(1)}%
                    </strong>{' '}
                    (threshold{' '}
                    {(selectedDisplay.obs.mlPrediction.decisionThreshold * 100).toFixed(1)}%) ·
                    Confidence: {selectedDisplay.obs.mlPrediction.confidence}
                  </p>
                  <p>
                    Unsupervised IsolationForest anomaly score:{' '}
                    <strong>
                      {selectedDisplay.obs.mlPrediction.unsupervisedAnomalyScore.toFixed(4)}
                    </strong>{' '}
                    (
                    {selectedDisplay.obs.mlPrediction.unsupervisedAnomalyFlag
                      ? 'Behavioral outlier'
                      : 'Nominal'}
                    )
                  </p>
                  <small>{selectedDisplay.obs.mlPrediction.modelScopeNote}</small>
                  {p.canScorePersisted ? (
                    <button
                      type="button"
                      className="os-btn-secondary"
                      disabled={p.scoringVesselId === selectedDisplay.obs.id}
                      onClick={() => p.onScoreVessel(selectedDisplay.obs.id)}
                    >
                      {p.scoringVesselId === selectedDisplay.obs.id
                        ? 'Re-scoring…'
                        : 'Re-score with ML Model'}
                    </button>
                  ) : null}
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
