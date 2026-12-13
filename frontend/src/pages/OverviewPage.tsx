import { useState } from 'react';
import { AlertCard } from '../components/alerts/AlertCard';
import { MapPanel, type MapRendererMode } from '../components/map/MapPanel';
import { EmptyState } from '../components/ui/EmptyState';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { fmtUtc } from '../format';
import { uploadMpaBoundariesApi } from '../services/fusionApi';
import type { HoverInfo, ViewRequest } from '../three/GlobeScene';
import type { ModelStatus } from '../three/vesselModelPlan';
import type { MarineConditions } from '../data/marine';
import type {
  AisDatasetSummary,
  BackendCorrelationRun,
  DataMode,
  DisplayVessel,
  Layers,
  MapSarDetection,
  MaritimeSnapshot,
  MpaFeatureCollection,
  MpaMetadata,
  NavSectionId,
  Quality,
  ReviewItem,
  SarAnalysisResult,
} from '../types';

interface OverviewPageProps {
  vessels: DisplayVessel[];
  reviews: ReviewItem[];
  tracks: MaritimeSnapshot['tracks'];
  sarAnalyses: SarAnalysisResult[];
  aisDatasets: AisDatasetSummary[];
  latestCorrelationRun: BackendCorrelationRun | null;
  sarDetectionsOnMap: MapSarDetection[];
  selectedSarMapId: string | null;
  onSelectSarMapDetection: (det: MapSarDetection) => void;
  mpaGeojson: MpaFeatureCollection | null;
  mpaMetadata: MpaMetadata | null;
  apiBaseUrl: string;
  onMpaReloadNeeded: () => void;
  refMs: number;
  nowMs: number;
  mode: DataMode;
  modeLabel: string;
  demoMode: boolean;
  attribution?: string;
  layers: Layers;
  quality: Quality;
  reducedMotion: boolean;
  renderer: MapRendererMode;
  onRendererChange: (r: MapRendererMode) => void;
  selectedVesselId: string | null;
  onSelectVessel: (id: string | null) => void;
  viewRequest: ViewRequest | null;
  onViewRequest: (req: ViewRequest) => void;
  hover: HoverInfo | null;
  onHover: (h: HoverInfo | null) => void;
  onFps: (fps: number) => void;
  onModelStatus: (st: ModelStatus | null) => void;
  marine?: MarineConditions;
  onNavigate: (section: NavSectionId) => void;
  onSelectAlert: (reviewId: string) => void;
}

export function OverviewPage(p: OverviewPageProps) {
  const [mpaUploading, setMpaUploading] = useState(false);
  const [mpaNotice, setMpaNotice] = useState('');

  const openReviews = p.reviews.filter((r) => r.status === 'new' || r.status === 'reviewing');
  const openSarReviews = openReviews.filter((r) => r.sourceType === 'sar').length;
  const openAisReviews = openReviews.length - openSarReviews;
  const totalSarDetections = p.sarAnalyses.reduce((acc, s) => acc + s.numberOfDetections, 0);
  const vesselsById = new Map(p.vessels.map((v) => [v.obs.id, v.obs]));

  const categoryCounts = p.vessels.reduce<Record<string, number>>((acc, v) => {
    acc[v.obs.category] = (acc[v.obs.category] ?? 0) + 1;
    return acc;
  }, {});

  const handleUploadMpaGeoJson = async (file: File) => {
    if (!p.apiBaseUrl) return;
    setMpaUploading(true);
    setMpaNotice('');
    try {
      const res = await uploadMpaBoundariesApi(p.apiBaseUrl, file, file.name);
      setMpaNotice(`Loaded ${res.metadata.feature_count} MPA polygon(s) from ${res.metadata.source_name}.`);
      p.onMpaReloadNeeded();
    } catch (err) {
      setMpaNotice(err instanceof Error ? err.message : 'MPA GeoJSON upload failed.');
    } finally {
      setMpaUploading(false);
    }
  };

  return (
    <div className="os-page">
      <section className="os-banner-info">
        <div>
          <span className="os-eyebrow">DUAL-SOURCE MARITIME SURVEILLANCE</span>
          <h2>AIS Behavioral Intelligence &amp; Archival SAR Correlation</h2>
          <p>
            Combines persisted AIS archive/fleet telemetry, deterministic CFAR Sentinel-1 SAR
            candidate detection, spatial-temporal AIS-SAR matching, and Marine Protected Area context.
            Last updated: {p.sarAnalyses[0]?.analyzedAt ? fmtUtc(p.sarAnalyses[0].analyzedAt) : fmtUtc(new Date(p.refMs).toISOString())}.
          </p>
        </div>
        <div className="os-banner-actions">
          <button type="button" className="os-btn-primary" onClick={() => p.onNavigate('ais')}>
            AIS &amp; CSV Import
          </button>
          <button type="button" className="os-btn-secondary" onClick={() => p.onNavigate('sar')}>
            Analyze SAR Imagery
          </button>
          <button type="button" className="os-btn-secondary" onClick={() => p.onNavigate('correlation')}>
            SAR–AIS Correlation
          </button>
        </div>
      </section>

      <section className="os-stats-row" aria-label="Operational metrics">
        <StatCard
          label="AIS Fleet & Archives"
          value={p.vessels.length}
          subtitle={`${p.aisDatasets.length} persisted CSV archive(s)`}
          badge={p.demoMode ? 'DEMO' : 'LIVE'}
          tone="cyan"
        />
        <StatCard
          label="Persisted SAR Scenes"
          value={p.sarAnalyses.length}
          subtitle={`${totalSarDetections} detections (${p.sarDetectionsOnMap.length} georeferenced)`}
          badge={p.sarAnalyses[0]?.isDemo ? 'DEMO' : undefined}
        />
        <StatCard
          label="Correlation Summary"
          value={
            p.latestCorrelationRun
              ? `${p.latestCorrelationRun.summary.matched_consistent}M / ${p.latestCorrelationRun.summary.unmatched_potential_dark}U`
              : '—'
          }
          subtitle={
            p.latestCorrelationRun
              ? `${p.latestCorrelationRun.summary.insufficient_data} insufficient data`
              : 'Run backend correlation to persist'
          }
          tone={
            (p.latestCorrelationRun?.summary.unmatched_potential_dark ?? 0) > 0 ? 'red' : 'green'
          }
        />
        <StatCard
          label="Open Investigation Items"
          value={openReviews.length}
          subtitle={`${openAisReviews} AIS · ${openSarReviews} SAR/MPA`}
          tone={openReviews.length > 0 ? 'amber' : 'default'}
        />
      </section>

      <div className="os-overview-grid">
        <section className="os-card os-overview-map-card">
          <div className="os-card-head">
            <div>
              <h3>Unified Maritime Situation Map (AIS + SAR + MPAs)</h3>
              <p>
                {p.mpaMetadata?.available
                  ? `${p.mpaMetadata.feature_count} MPA polygons loaded · ${p.sarDetectionsOnMap.length} georeferenced SAR detection(s)`
                  : 'MPA boundary dataset not loaded'}
              </p>
            </div>
            <div className="os-inline-actions">
              {p.apiBaseUrl ? (
                <label className="os-btn-ghost" style={{ cursor: 'pointer' }}>
                  {mpaUploading ? 'Uploading MPA…' : 'Upload MPA GeoJSON'}
                  <input
                    type="file"
                    accept=".geojson,.json"
                    hidden
                    disabled={mpaUploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadMpaGeoJson(f);
                    }}
                  />
                </label>
              ) : null}
              <button type="button" className="os-btn-ghost" onClick={() => p.onNavigate('ais')}>
                Expand AIS Map →
              </button>
            </div>
          </div>
          {mpaNotice ? <p className="os-callout-note">{mpaNotice}</p> : null}
          <div className="os-overview-map-box">
            <MapPanel
              compact
              renderer={p.renderer}
              onRendererChange={p.onRendererChange}
              vessels={p.vessels}
              tracks={p.tracks}
              selectedId={p.selectedVesselId}
              onSelectVessel={(id) => p.onSelectVessel(id)}
              sarDetections={p.sarDetectionsOnMap}
              selectedSarId={p.selectedSarMapId}
              onSelectSarDetection={p.onSelectSarMapDetection}
              mpaGeojson={p.mpaGeojson}
              mpaMetadata={p.mpaMetadata}
              layers={p.layers}
              quality={p.quality}
              reducedMotion={p.reducedMotion}
              follow={false}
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
              marine={p.marine}
            />
          </div>
        </section>

        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>AIS Activity &amp; MPA Boundary Provenance</h3>
              <p>Composition of loaded AIS fleet and conservation boundary layer</p>
            </div>
            <StatusBadge label={p.demoMode ? 'DEMO DATA' : 'LIVE FEED'} tone={p.demoMode ? 'demo' : 'success'} />
          </div>
          <div className="os-breakdown-list">
            {Object.entries(categoryCounts).length === 0 ? (
              <EmptyState
                title="No vessel telemetry loaded"
                description="Connect the FastAPI backend, Live AIS, or Demo mode in the header."
              />
            ) : (
              Object.entries(categoryCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([cat, count]) => {
                  const pct = Math.round((count / Math.max(1, p.vessels.length)) * 100);
                  return (
                    <div key={cat} className="os-breakdown-row">
                      <span className="os-breakdown-label">{cat}</span>
                      <div className="os-breakdown-track">
                        <div className="os-breakdown-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="os-breakdown-val">
                        {count} ({pct}%)
                      </span>
                    </div>
                  );
                })
            )}
          </div>
          {p.mpaMetadata?.available && (
            <div className="os-callout-note" style={{ marginTop: '0.75rem' }}>
              <strong>MPA Attribution:</strong> {p.mpaMetadata.source_name} ({p.mpaMetadata.crs},{' '}
              {p.mpaMetadata.license}).
            </div>
          )}
          <div className="os-quick-links">
            <button type="button" className="os-btn-secondary" onClick={() => p.onNavigate('correlation')}>
              AIS–SAR Correlation →
            </button>
            <button type="button" className="os-btn-secondary" onClick={() => p.onNavigate('alerts')}>
              Investigation Queue →
            </button>
          </div>
        </section>
      </div>

      <div className="os-overview-grid">
        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>Recent Investigation Items</h3>
              <p>AIS behavioral anomalies, SAR dark contacts, and MPA overlaps</p>
            </div>
            <button type="button" className="os-btn-ghost" onClick={() => p.onNavigate('alerts')}>
              View all ({p.reviews.length})
            </button>
          </div>
          {p.reviews.length === 0 ? (
            <EmptyState
              title="No active alerts"
              description="No reporting gaps, behavioral anomalies, or SAR alerts are queued."
            />
          ) : (
            <div className="os-alert-stack">
              {p.reviews.slice(0, 3).map((r) => (
                <AlertCard
                  key={r.id}
                  review={r}
                  vessel={r.vesselId ? vesselsById.get(r.vesselId) : undefined}
                  selected={false}
                  onSelect={() => {
                    p.onSelectAlert(r.id);
                    p.onNavigate('alerts');
                  }}
                />
              ))}
            </div>
          )}
        </section>

        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>Persisted SAR Analyses</h3>
              <p>Archival scenes stored in SQLite and ready for inspection</p>
            </div>
            <button type="button" className="os-btn-ghost" onClick={() => p.onNavigate('sar')}>
              New SAR Analysis
            </button>
          </div>
          {p.sarAnalyses.length === 0 ? (
            <EmptyState
              title="No SAR scenes analyzed yet"
              description="Upload a Sentinel-1 GeoTIFF/PNG scene or load the illustrative Demo Scene in SAR Image Analysis."
              action={
                <button type="button" className="os-btn-primary" onClick={() => p.onNavigate('sar')}>
                  Go to SAR Analysis
                </button>
              }
            />
          ) : (
            <ul className="os-recent-list">
              {p.sarAnalyses.slice(0, 5).map((item) => (
                <li key={item.analysisId} className="os-recent-item">
                  <div>
                    <strong>{item.metadata.fileName}</strong>
                    <span>
                      {item.numberOfDetections} detections · {fmtUtc(item.analyzedAt)}
                    </span>
                  </div>
                  <div className="os-recent-badges">
                    {item.isDemo ? <StatusBadge label="DEMO" tone="demo" /> : null}
                    <StatusBadge
                      label={item.status.replace('_', ' ')}
                      tone={item.status === 'completed' ? 'success' : 'warning'}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
