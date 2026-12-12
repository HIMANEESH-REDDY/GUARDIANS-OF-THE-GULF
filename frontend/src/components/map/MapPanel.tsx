import { lazy, Suspense, useMemo, useState } from 'react';
import GlobeScene, { type HoverInfo, type ViewRequest } from '../../three/GlobeScene';
import type { ModelStatus } from '../../three/vesselModelPlan';
import type { MarineConditions } from '../../data/marine';
import type {
  DataMode,
  DisplayVessel,
  Layers,
  MapSarDetection,
  MaritimeSnapshot,
  MpaFeatureCollection,
  MpaFeatureProperties,
  MpaMetadata,
  Quality,
} from '../../types';
import Map2D from '../Map2D';

const CoastalMap = lazy(() => import('../CoastalMap'));
const PhotorealisticMap = lazy(() => import('../PhotorealisticMap'));

export type MapRendererMode = 'satellite' | 'globe' | '2d' | 'photo';

interface MapPanelProps {
  renderer: MapRendererMode;
  onRendererChange: (next: MapRendererMode) => void;
  vessels: DisplayVessel[];
  tracks: MaritimeSnapshot['tracks'];
  selectedId: string | null;
  onSelectVessel: (id: string | null) => void;
  sarDetections?: MapSarDetection[];
  selectedSarId?: string | null;
  onSelectSarDetection?: (det: MapSarDetection) => void;
  mpaGeojson?: MpaFeatureCollection | null;
  mpaMetadata?: MpaMetadata | null;
  layers: Layers;
  quality: Quality;
  reducedMotion: boolean;
  follow: boolean;
  viewRequest: ViewRequest | null;
  onViewRequest: (req: ViewRequest) => void;
  stressCount: number;
  onFps: (fps: number) => void;
  onModelStatus: (st: ModelStatus | null) => void;
  hover: HoverInfo | null;
  onHover: (h: HoverInfo | null) => void;
  demoMode: boolean;
  mode: DataMode;
  modeLabel: string;
  nowMs: number;
  attribution?: string;
  marine?: MarineConditions;
  compact?: boolean;
}

export function MapPanel({
  renderer,
  onRendererChange,
  vessels,
  tracks,
  selectedId,
  onSelectVessel,
  sarDetections = [],
  selectedSarId = null,
  onSelectSarDetection,
  mpaGeojson = null,
  mpaMetadata = null,
  layers,
  quality,
  reducedMotion,
  follow,
  viewRequest,
  onViewRequest,
  stressCount,
  onFps,
  onModelStatus,
  hover,
  onHover,
  demoMode,
  mode,
  modeLabel,
  nowMs,
  attribution,
  marine,
  compact = false,
}: MapPanelProps) {
  const [showAis, setShowAis] = useState(true);
  const [showSar, setShowSar] = useState(true);
  const [showMpa, setShowMpa] = useState(true);
  const [sarMatchFilter, setSarMatchFilter] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [selectedMpa, setSelectedMpa] = useState<MpaFeatureProperties | null>(null);

  const filteredSar = useMemo(() => {
    if (sarMatchFilter === 'all') return sarDetections;
    return sarDetections.filter((d) => d.correlationStatus === sarMatchFilter);
  }, [sarDetections, sarMatchFilter]);

  return (
    <div className={`os-map-panel ${compact ? 'is-compact' : ''}`}>
      <div className="os-map-toolbar">
        <div className="os-map-tabs" role="group" aria-label="Map renderer">
          <button
            type="button"
            className={renderer === 'satellite' ? 'is-on' : ''}
            onClick={() => onRendererChange('satellite')}
          >
            Satellite Map
          </button>
          <button
            type="button"
            className={renderer === 'globe' ? 'is-on' : ''}
            onClick={() => onRendererChange('globe')}
          >
            3D Globe
          </button>
          <button
            type="button"
            className={renderer === '2d' ? 'is-on' : ''}
            onClick={() => onRendererChange('2d')}
          >
            2D Map
          </button>
          {!compact && (
            <button
              type="button"
              className={renderer === 'photo' ? 'is-on' : ''}
              onClick={() => onRendererChange('photo')}
            >
              3D Photo Tiles
            </button>
          )}
        </div>

        <div className="os-map-views">
          <label className="os-check-inline" title="Toggle AIS vessels layer">
            <input type="checkbox" checked={showAis} onChange={(e) => setShowAis(e.target.checked)} />
            AIS ({vessels.length})
          </label>
          <label className="os-check-inline" title="Toggle georeferenced SAR detections">
            <input type="checkbox" checked={showSar} onChange={(e) => setShowSar(e.target.checked)} />
            SAR ({filteredSar.length})
          </label>
          {sarDetections.length > 0 && showSar && (
            <select
              value={sarMatchFilter}
              onChange={(e) => setSarMatchFilter(e.target.value as 'all' | 'matched' | 'unmatched')}
              aria-label="Filter SAR map markers"
            >
              <option value="all">All SAR</option>
              <option value="matched">Matched only</option>
              <option value="unmatched">AIS-Dark only</option>
            </select>
          )}
          <label className="os-check-inline" title="Toggle Marine Protected Area boundaries">
            <input
              type="checkbox"
              checked={showMpa}
              disabled={!mpaMetadata?.available}
              onChange={(e) => setShowMpa(e.target.checked)}
            />
            MPAs ({mpaMetadata?.feature_count ?? 0})
          </label>
          <button
            type="button"
            onClick={() => onViewRequest({ view: 'indian', nonce: Date.now() })}
          >
            Indian Ocean
          </button>
          <button
            type="button"
            onClick={() => onViewRequest({ view: 'global', nonce: Date.now() })}
          >
            Global
          </button>
          {selectedId ? (
            <button
              type="button"
              onClick={() => onViewRequest({ view: 'vessel', vesselId: selectedId, nonce: Date.now() })}
            >
              Focus Selected
            </button>
          ) : null}
        </div>
      </div>

      <div className="os-map-stage">
        {renderer === 'photo' ? (
          <Suspense fallback={<p className="os-map-loading">Loading photogrammetry…</p>}>
            <PhotorealisticMap
              vessels={showAis ? vessels : []}
              selectedId={selectedId}
              onSelect={(id) => onSelectVessel(id)}
              mode={mode}
              modeLabel={modeLabel}
              nowMs={nowMs}
              attribution={attribution}
              showLabels={layers.labels}
              onClose={() => onRendererChange('satellite')}
            />
          </Suspense>
        ) : renderer === 'satellite' ? (
          <Suspense fallback={<p className="os-map-loading">Loading satellite map…</p>}>
            <CoastalMap
              demo={demoMode}
              onClose={() => onRendererChange('globe')}
              onFail={() => onRendererChange('2d')}
              onSelect={(id) => onSelectVessel(id)}
              reducedMotion={reducedMotion}
              vessels={vessels}
              selectedId={selectedId}
              sarDetections={filteredSar}
              selectedSarId={selectedSarId}
              onSelectSar={onSelectSarDetection}
              mpaGeojson={mpaGeojson}
              onSelectMpa={setSelectedMpa}
              showAis={showAis}
              showSar={showSar}
              showMpa={showMpa}
              viewRequest={viewRequest}
              marine={marine}
            />
          </Suspense>
        ) : renderer === '2d' ? (
          <Map2D
            vessels={vessels}
            selectedId={selectedId}
            onSelect={(id) => onSelectVessel(id)}
            sarDetections={filteredSar}
            selectedSarId={selectedSarId}
            onSelectSar={onSelectSarDetection}
            mpaGeojson={mpaGeojson}
            onSelectMpa={setSelectedMpa}
            showAis={showAis}
            showSar={showSar}
            showMpa={showMpa}
          />
        ) : (
          <GlobeScene
            vessels={showAis ? vessels : []}
            tracks={tracks}
            selectedId={selectedId}
            layers={layers}
            quality={quality}
            reducedMotion={reducedMotion}
            follow={follow}
            viewRequest={viewRequest}
            stressCount={stressCount}
            onSelect={(id) => onSelectVessel(id)}
            onHover={onHover}
            onFps={onFps}
            onModelStatus={onModelStatus}
            onFail={() => onRendererChange('2d')}
          />
        )}

        {hover && renderer === 'globe' ? (
          <div className="hover-tip" style={{ left: hover.x + 14, top: hover.y + 14 }} role="tooltip">
            {hover.name}
          </div>
        ) : null}
      </div>

      {(selectedMpa || (mpaMetadata && !mpaMetadata.available)) && (
        <div className="os-callout-note" style={{ marginTop: '0.5rem' }}>
          {selectedMpa ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center' }}>
              <span>
                <strong>MPA: {selectedMpa.full_name || selectedMpa.name}</strong> ({selectedMpa.country ?? 'Marine Heritage'})
                {selectedMpa.area_km2 ? ` · ${selectedMpa.area_km2.toLocaleString()} km²` : ''} ·{' '}
                <small>{mpaMetadata?.source_name ?? 'MPA Boundary Dataset'}</small>
              </span>
              <button type="button" className="os-btn-ghost" onClick={() => setSelectedMpa(null)}>
                Dismiss
              </button>
            </div>
          ) : (
            <span>
              MPA boundary data unavailable ({mpaMetadata?.note ?? 'upload WGS84 GeoJSON to enable MPA checks'}).
            </span>
          )}
        </div>
      )}
    </div>
  );
}
