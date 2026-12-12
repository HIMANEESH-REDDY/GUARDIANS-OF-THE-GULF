import { useEffect, useState } from 'react';
import { DetectionDetails } from '../components/sar/DetectionDetails';
import { FileUpload } from '../components/sar/FileUpload';
import { ImagePreview } from '../components/sar/ImagePreview';
import { DataTable, type TableColumn } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { StatusBadge, type BadgeTone } from '../components/ui/StatusBadge';
import {
  buildDemoSarAnalysis,
  DEMO_SAR_BOUNDS,
  getBuiltInDemoSarRequest,
} from '../data/sarDemo';
import { fmtPos } from '../format';
import {
  analyzeSarImageApi,
  fetchSarModelMetrics,
  getDefaultSarConfig,
  parseBoundsInputs,
  type SarModelMetricsInfo,
} from '../services/sarApi';
import type {
  SarAnalysisResult,
  SarAnalysisStatus,
  SarDetection,
  SarUploadMetadata,
} from '../types';

interface SarAnalysisPageProps {
  sarMode: 'demo' | 'api';
  onSarModeChange: (mode: 'demo' | 'api') => void;
  sarAnalyses: SarAnalysisResult[];
  latestAnalysis: SarAnalysisResult | null;
  onSelectAnalysis: (analysis: SarAnalysisResult) => void;
  onAnalysisComplete: (result: SarAnalysisResult) => void;
  onGoToCorrelation: () => void;
}

const STATUS_DISPLAY: Record<SarAnalysisStatus, { label: string; tone: BadgeTone }> = {
  idle: { label: 'Ready', tone: 'neutral' },
  completed: { label: 'Analysis completed', tone: 'success' },
  no_detections: { label: 'No detections found', tone: 'warning' },
  failed: { label: 'Processing failed', tone: 'danger' },
  unsupported_image: { label: 'Unsupported image', tone: 'danger' },
  missing_metadata: { label: 'Missing geographic metadata', tone: 'warning' },
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export function SarAnalysisPage({
  sarMode,
  onSarModeChange,
  sarAnalyses,
  latestAnalysis,
  onSelectAnalysis,
  onAnalysisComplete,
  onGoToCorrelation,
}: SarAnalysisPageProps) {
  const defaultCfg = getDefaultSarConfig();
  const [apiBaseUrl, setApiBaseUrl] = useState(defaultCfg.baseUrl || 'http://127.0.0.1:8000');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewDims, setPreviewDims] = useState<{ w?: number; h?: number }>({});
  const [validationError, setValidationError] = useState('');
  const [apiError, setApiError] = useState('');
  const [analyzing, setAnalyzing] = useState(false);

  // Optional SAR metadata
  const [acqTime, setAcqTime] = useState('');
  const [region, setRegion] = useState('');
  const [source, setSource] = useState('Sentinel-1 IW GRD');
  const [minLat, setMinLat] = useState('');
  const [minLon, setMinLon] = useState('');
  const [maxLat, setMaxLat] = useState('');
  const [maxLon, setMaxLon] = useState('');

  // Results state
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(
    latestAnalysis?.detections[0]?.id ?? null,
  );
  const [showBoxes, setShowBoxes] = useState(true);
  const [isUsingBuiltInDemo, setIsUsingBuiltInDemo] = useState(false);
  const [sarModelInfo, setSarModelInfo] = useState<SarModelMetricsInfo['model_info'] | null>(null);

  useEffect(() => {
    if (sarMode !== 'api' || !apiBaseUrl.trim()) {
      setSarModelInfo(null);
      return;
    }
    let cancelled = false;
    fetchSarModelMetrics(apiBaseUrl)
      .then((res) => {
        if (!cancelled) setSarModelInfo(res.model_info);
      })
      .catch(() => {
        if (!cancelled) setSarModelInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sarMode, apiBaseUrl]);

  const handleFileAccepted = async (file: File) => {
    setSelectedFile(file);
    setIsUsingBuiltInDemo(false);
    setApiError('');
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPreviewUrl(dataUrl);
      // Extract image dimensions if browser decodes it
      const img = new Image();
      img.onload = () => setPreviewDims({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => setPreviewDims({});
      img.src = dataUrl;
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to preview image.');
    }
  };

  const handleLoadDemoSample = () => {
    const sample = getBuiltInDemoSarRequest();
    setSelectedFile(null);
    setIsUsingBuiltInDemo(true);
    setValidationError('');
    setApiError('');
    setPreviewUrl(sample.imageUrl);
    setPreviewDims({ w: sample.metadata.width, h: sample.metadata.height });
    setAcqTime(sample.metadata.acquisitionTimestamp ?? '');
    setRegion(sample.metadata.region ?? '');
    setSource(sample.metadata.source ?? '');
    if (sample.metadata.bounds) {
      setMinLat(String(sample.metadata.bounds.minLat));
      setMinLon(String(sample.metadata.bounds.minLon));
      setMaxLat(String(sample.metadata.bounds.maxLat));
      setMaxLon(String(sample.metadata.bounds.maxLon));
    }
  };

  const handleAnalyze = async () => {
    setApiError('');
    setValidationError('');

    const parsedBounds = parseBoundsInputs({ minLat, minLon, maxLat, maxLon });
    if (parsedBounds.error) {
      setValidationError(parsedBounds.error);
      return;
    }

    if (!previewUrl) {
      setValidationError('Upload a SAR image or load the sample scene before analyzing.');
      return;
    }

    const metadata: SarUploadMetadata = {
      acquisitionTimestamp: acqTime.trim() ? new Date(acqTime.trim()).toISOString() : undefined,
      region: region.trim() || undefined,
      source: source.trim() || undefined,
      bounds: parsedBounds.bounds,
      fileFormat: selectedFile
        ? selectedFile.name.split('.').pop()?.toUpperCase() ?? 'IMAGE'
        : 'DEMO SCENE',
      fileName: selectedFile?.name ?? 'S1A_IW_GRDH_DEMO_COLOMBO.png',
      fileSizeBytes: selectedFile?.size ?? 184320,
      width: previewDims.w,
      height: previewDims.h,
    };

    if (metadata.acquisitionTimestamp === 'Invalid Date') {
      setValidationError('Acquisition timestamp is invalid. Use ISO 8601 UTC format.');
      return;
    }

    setAnalyzing(true);
    try {
      if (sarMode === 'demo') {
        await new Promise((r) => setTimeout(r, 350));
        const demoRes = buildDemoSarAnalysis(previewUrl, metadata);
        onAnalysisComplete(demoRes);
        setSelectedDetectionId(demoRes.detections[0]?.id ?? null);
      } else {
        if (!selectedFile) {
          throw new Error(
            'External SAR API mode requires a real uploaded file (GeoTIFF, PNG, JPEG, or WebP).',
          );
        }
        const apiRes = await analyzeSarImageApi(
          { ...defaultCfg, baseUrl: apiBaseUrl },
          { file: selectedFile, previewDataUrl: previewUrl, metadata },
        );
        onAnalysisComplete(apiRes);
        setSelectedDetectionId(apiRes.detections[0]?.id ?? null);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'SAR analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const selectedDetection =
    latestAnalysis?.detections.find((d) => d.id === selectedDetectionId) ?? null;

  const detectionColumns: TableColumn<SarDetection>[] = [
    {
      key: 'id',
      header: 'Detection ID',
      render: (d) => <strong className="os-mono">{d.id}</strong>,
    },
    {
      key: 'confidence',
      header: 'Confidence',
      render: (d) => (
        <StatusBadge
          label={`${Math.round(d.confidence * 100)}%`}
          tone={d.confidence >= 0.8 ? 'success' : d.confidence >= 0.6 ? 'warning' : 'neutral'}
        />
      ),
    },
    {
      key: 'bbox',
      header: 'Bounding Box (px)',
      render: (d) => (
        <span className="os-mono">
          [{d.bbox.x}, {d.bbox.y}, {d.bbox.width}, {d.bbox.height}]
        </span>
      ),
    },
    {
      key: 'geo',
      header: 'Coordinates / MPA',
      render: (d) =>
        typeof d.latitude === 'number' && typeof d.longitude === 'number' ? (
          <div className="os-cell-stack">
            <span className="os-mono">{fmtPos(d.latitude, d.longitude)}</span>
            {d.insideMpa ? (
              <StatusBadge label={`Inside ${d.mpaName ?? 'MPA'}`} tone="warning" />
            ) : d.nearMpa && d.mpaName ? (
              <small>Near {d.mpaName} ({d.mpaDistanceKm?.toFixed(1)} km)</small>
            ) : null}
          </div>
        ) : (
          <span className="muted">Missing metadata</span>
        ),
    },
  ];

  return (
    <div className="os-page">
      <section className="os-banner-info">
        <div>
          <span className="os-eyebrow">SYNTHETIC APERTURE RADAR DETECTION</span>
          <h2>Sentinel-1 SAR Vessel Detection Workspace</h2>
          <p>
            SAR satellites transmit radar pulses that penetrate clouds and darkness to capture metallic
            vessels as bright backscatter targets. Uploaded scenes are archival snapshots—not
            continuous real-time streams.
          </p>
        </div>
        <div className="os-mode-switch-box">
          <StatusBadge
            label={sarMode === 'demo' ? 'DEMO MODE — ILLUSTRATIVE ONLY' : 'TRAINED YOLOv8 SAR API'}
            tone={sarMode === 'demo' ? 'demo' : 'info'}
          />
          <div className="os-seg-control">
            <button
              type="button"
              className={sarMode === 'api' ? 'is-on' : ''}
              onClick={() => onSarModeChange('api')}
            >
              Trained SAR API
            </button>
            <button
              type="button"
              className={sarMode === 'demo' ? 'is-on' : ''}
              onClick={() => onSarModeChange('demo')}
            >
              Demo Mode
            </button>
          </div>
        </div>
      </section>

      <div className="os-sar-layout">
        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>1. Upload SAR Imagery &amp; Metadata</h3>
              <p>GeoTIFF (.tif/.tiff), PNG, JPEG, or WebP up to 50 MB</p>
            </div>
            {sarMode === 'demo' ? (
              <button type="button" className="os-btn-secondary" onClick={handleLoadDemoSample}>
                Load Sample Scene
              </button>
            ) : null}
          </div>

          {sarMode === 'api' && (
            <>
              <label className="os-field">
                SAR Inference API Base URL
                <input
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8000"
                />
              </label>
              {sarModelInfo && (
                <div className="os-callout-note">
                  <strong>
                    {sarModelInfo.model_loaded ? sarModelInfo.architecture : 'Model weights not loaded'}
                  </strong>
                  {sarModelInfo.model_loaded && sarModelInfo.test_metrics?.map50 !== undefined ? (
                    <span>
                      {' '}
                      · SSDD Test mAP@50: {(sarModelInfo.test_metrics.map50 * 100).toFixed(1)}% ·
                      Precision: {((sarModelInfo.test_metrics.precision ?? 0) * 100).toFixed(1)}% ·
                      Recall: {((sarModelInfo.test_metrics.recall ?? 0) * 100).toFixed(1)}%
                    </span>
                  ) : null}
                </div>
              )}
            </>
          )}

          <FileUpload
            selectedFile={selectedFile}
            disabled={analyzing}
            onFileAccepted={(f) => void handleFileAccepted(f)}
            onValidationError={(err) => setValidationError(err)}
          />

          {validationError ? (
            <div className="os-error-banner" role="alert">
              {validationError}
            </div>
          ) : null}

          <div className="os-form-grid">
            <label className="os-field">
              Acquisition Time (UTC, optional)
              <input
                value={acqTime}
                onChange={(e) => setAcqTime(e.target.value)}
                placeholder="2026-12-12T10:00:00Z"
              />
            </label>
            <label className="os-field">
              Geographic Region (optional)
              <input
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g. Strait of Hormuz / Sri Lanka"
              />
            </label>
            <label className="os-field">
              Image Source (optional)
              <input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="Sentinel-1 IW GRD"
              />
            </label>
            <label className="os-field">
              Min Latitude (optional)
              <input
                type="number"
                step="0.001"
                value={minLat}
                onChange={(e) => setMinLat(e.target.value)}
                placeholder="6.70"
              />
            </label>
            <label className="os-field">
              Min Longitude (optional)
              <input
                type="number"
                step="0.001"
                value={minLon}
                onChange={(e) => setMinLon(e.target.value)}
                placeholder="79.55"
              />
            </label>
            <label className="os-field">
              Max Latitude (optional)
              <input
                type="number"
                step="0.001"
                value={maxLat}
                onChange={(e) => setMaxLat(e.target.value)}
                placeholder="7.25"
              />
            </label>
            <label className="os-field">
              Max Longitude (optional)
              <input
                type="number"
                step="0.001"
                value={maxLon}
                onChange={(e) => setMaxLon(e.target.value)}
                placeholder="80.15"
              />
            </label>
            <div className="os-form-submit">
              <button
                type="button"
                className="os-btn-ghost"
                onClick={() => {
                  setMinLat(String(DEMO_SAR_BOUNDS.minLat));
                  setMinLon(String(DEMO_SAR_BOUNDS.minLon));
                  setMaxLat(String(DEMO_SAR_BOUNDS.maxLat));
                  setMaxLon(String(DEMO_SAR_BOUNDS.maxLon));
                  if (!acqTime) setAcqTime(new Date().toISOString());
                }}
              >
                Fill Indian Ocean Bounds
              </button>
            </div>
          </div>

          <div className="os-analyze-actions">
            <button
              type="button"
              className="os-btn-primary"
              disabled={analyzing || !previewUrl}
              onClick={() => void handleAnalyze()}
            >
              {analyzing
                ? 'Analyzing SAR Scene…'
                : sarMode === 'demo'
                  ? 'Run Demo SAR Detection'
                  : 'Analyze Image via API'}
            </button>
            {isUsingBuiltInDemo ? (
              <span className="os-inline-note">Using illustrative sample scene</span>
            ) : null}
          </div>

          {apiError ? (
            <div className="os-error-banner" role="alert">
              {apiError}
            </div>
          ) : null}
        </section>

        <section className="os-card">
          <div className="os-card-head">
            <div>
              <h3>2. Image Preview &amp; Detection Overlays</h3>
              <p>
                {latestAnalysis
                  ? latestAnalysis.statusMessage
                  : 'Preview appears before submission; bounding boxes appear after analysis.'}
              </p>
            </div>
            {latestAnalysis ? (
              <StatusBadge
                label={STATUS_DISPLAY[latestAnalysis.status].label}
                tone={STATUS_DISPLAY[latestAnalysis.status].tone}
              />
            ) : null}
          </div>

          {analyzing ? (
            <LoadingState
              title="Running SAR scene analysis…"
              detail={
                sarMode === 'demo'
                  ? 'Generating illustrative DEMO detections…'
                  : `Sending scene to ${apiBaseUrl}/api/sar/analyze…`
              }
            />
          ) : previewUrl || latestAnalysis?.imageUrl ? (
            <ImagePreview
              imageUrl={latestAnalysis?.imageUrl || previewUrl}
              annotatedImageUrl={latestAnalysis?.annotatedImageUrl}
              alt={selectedFile?.name ?? latestAnalysis?.metadata.fileName ?? 'Uploaded SAR scene preview'}
              naturalWidth={latestAnalysis?.metadata.width ?? previewDims.w ?? 640}
              naturalHeight={latestAnalysis?.metadata.height ?? previewDims.h ?? 420}
              detections={latestAnalysis?.detections ?? []}
              selectedDetectionId={selectedDetectionId}
              onSelectDetection={setSelectedDetectionId}
              showBoxes={showBoxes}
              onToggleBoxes={setShowBoxes}
              isDemo={latestAnalysis?.isDemo ?? sarMode === 'demo'}
            />
          ) : (
            <EmptyState
              title="No SAR image loaded"
              description="Drag and drop a GeoTIFF/PNG/JPEG SAR image on the left, or load the built-in DEMO sample scene."
            />
          )}
        </section>
      </div>

      {sarAnalyses.length > 0 && (
        <section className="os-card" aria-label="Historical SAR scene archive">
          <div className="os-card-head">
            <div>
              <h3>Persisted SAR Scenes ({sarAnalyses.length})</h3>
              <p>Select any previously analyzed archival SAR scene to restore its detections &amp; preview</p>
            </div>
            <select
              value={latestAnalysis?.analysisId ?? ''}
              onChange={(e) => {
                const chosen = sarAnalyses.find((s) => s.analysisId === e.target.value);
                if (chosen) {
                  onSelectAnalysis(chosen);
                  setPreviewUrl(chosen.imageUrl);
                  setSelectedDetectionId(chosen.detections[0]?.id ?? null);
                }
              }}
              aria-label="Select historical SAR analysis"
            >
              {sarAnalyses.map((item) => (
                <option key={item.analysisId} value={item.analysisId}>
                  {item.metadata.fileName} · {item.numberOfDetections} det(s) · {item.isDemo ? 'DEMO' : item.status}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      {latestAnalysis && (
        <div className="os-sar-results-grid">
          <section className="os-card">
            <div className="os-card-head">
              <div>
                <h3>
                  Detected Vessels ({latestAnalysis.numberOfDetections})
                </h3>
                <p>
                  Analysis ID: <span className="os-mono">{latestAnalysis.analysisId}</span> · Format:{' '}
                  {latestAnalysis.metadata.fileFormat}
                  {latestAnalysis.isDemo ? ' · DEMO MODE (Illustrative, not real ML inference)' : ''}
                </p>
              </div>
              <button type="button" className="os-btn-primary" onClick={onGoToCorrelation}>
                Correlate with AIS →
              </button>
            </div>

            <DataTable
              columns={detectionColumns}
              rows={latestAnalysis.detections}
              rowKey={(d) => d.id}
              selectedKey={selectedDetectionId}
              onRowClick={(d) => setSelectedDetectionId(d.id)}
              emptyMessage="No vessel detections were returned for this scene."
            />
          </section>

          <section className="os-card">
            <DetectionDetails
              detection={selectedDetection}
              isDemo={latestAnalysis.isDemo}
              onGoToCorrelation={onGoToCorrelation}
            />
          </section>
        </div>
      )}
    </div>
  );
}
