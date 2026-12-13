import type {
  SarAnalysisResult,
  SarAnalysisStatus,
  SarBoundingBox,
  SarDetection,
  SarGeoBounds,
  SarUploadMetadata,
} from '../types';

export interface SarApiConfig {
  baseUrl: string;
  analyzePath: string;
  supportedExtensions: string[];
  maxFileSizeBytes: number;
}

export const DEFAULT_SAR_FORMATS = ['.tif', '.tiff', '.png', '.jpg', '.jpeg', '.webp'];
export const DEFAULT_MAX_SAR_BYTES = 50 * 1024 * 1024; // 50 MB

export function getDefaultSarConfig(): SarApiConfig {
  const sarEnv = (import.meta.env.VITE_SAR_API_URL as string | undefined)?.trim();
  const apiEnv = (import.meta.env.VITE_MARITIME_API_URL as string | undefined)?.trim();
  return {
    baseUrl: sarEnv || apiEnv || '',
    analyzePath: '/api/sar/analyze',
    supportedExtensions: DEFAULT_SAR_FORMATS,
    maxFileSizeBytes: DEFAULT_MAX_SAR_BYTES,
  };
}

export interface SarFileValidationResult {
  valid: boolean;
  error?: string;
  extension: string;
}

export function validateSarFile(
  file: File,
  supportedExtensions: string[] = DEFAULT_SAR_FORMATS,
  maxBytes: number = DEFAULT_MAX_SAR_BYTES,
): SarFileValidationResult {
  const lower = file.name.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (lower.endsWith('.safe') || lower.endsWith('.safe.zip') || lower.includes('.safe/')) {
    return {
      valid: false,
      extension: ext || '.safe',
      error:
        'Sentinel-1 .SAFE archives/directories contain multi-file XML manifests and measurement GeoTIFFs. Please extract a measurement GeoTIFF (.tif/.tiff) or calibrated PNG/JPEG image to upload.',
    };
  }

  if (!ext || !supportedExtensions.includes(ext)) {
    return {
      valid: false,
      extension: ext || 'unknown',
      error: `Unsupported file format "${ext || 'unknown'}". Supported SAR formats: ${supportedExtensions.join(', ')}.`,
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      extension: ext,
      error: 'Selected file is empty (0 bytes).',
    };
  }

  if (file.size > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      extension: ext,
      error: `File exceeds the ${mb} MB upload limit (${(file.size / (1024 * 1024)).toFixed(1)} MB provided).`,
    };
  }

  return { valid: true, extension: ext };
}

export function parseBoundsInputs(raw: {
  minLat: string;
  minLon: string;
  maxLat: string;
  maxLon: string;
}): { bounds?: SarGeoBounds; error?: string } {
  const vals = [raw.minLat.trim(), raw.minLon.trim(), raw.maxLat.trim(), raw.maxLon.trim()];
  if (vals.every((v) => v === '')) return {};
  if (vals.some((v) => v === '')) {
    return { error: 'Provide all four bounding coordinates (Min/Max Lat & Lon) or leave all blank.' };
  }
  const [minLat, minLon, maxLat, maxLon] = vals.map(Number);
  if (![minLat, minLon, maxLat, maxLon].every(Number.isFinite)) {
    return { error: 'Geographic bounding coordinates must be valid numbers.' };
  }
  if (minLat < -90 || maxLat > 90 || minLat >= maxLat) {
    return { error: 'Latitude bounds must satisfy -90 <= Min Lat < Max Lat <= 90.' };
  }
  if (minLon < -180 || maxLon > 180 || minLon >= maxLon) {
    return { error: 'Longitude bounds must satisfy -180 <= Min Lon < Max Lon <= 180.' };
  }
  return { bounds: { minLat, minLon, maxLat, maxLon } };
}

export interface SarUploadRequest {
  file: File;
  previewDataUrl: string;
  metadata: SarUploadMetadata;
}

interface RawSarDetection {
  id?: string;
  detection_id?: string;
  confidence?: number;
  bbox?: number[] | { x: number; y: number; width: number; height: number; unit?: 'px' | 'normalized' };
  latitude?: number | null;
  longitude?: number | null;
  label?: string;
  notes?: string;
  inside_mpa?: boolean;
  near_mpa?: boolean;
  mpa_name?: string | null;
  nearest_mpa_name?: string | null;
  mpa_distance_km?: number | null;
}

interface RawSarAnalysisResponse {
  analysis_id?: string;
  filename?: string;
  file_format?: string;
  file_size_bytes?: number;
  acquisition_timestamp?: string | null;
  region?: string | null;
  source?: string | null;
  status?: string;
  number_of_detections?: number;
  detections?: RawSarDetection[];
  annotated_image_url?: string;
  preview_image_url?: string;
  image_width?: number;
  image_height?: number;
  geographic_bounds?: SarGeoBounds | null;
  message?: string;
  created_at?: string;
  model_info?: {
    scene_quality?: import('../types').SarSceneQualityAssessment;
  };
}

function normalizeBbox(raw: RawSarDetection['bbox']): SarBoundingBox {
  if (Array.isArray(raw) && raw.length >= 4) {
    const [x, y, a, b] = raw.map(Number);
    // Support either [x, y, w, h] or [x1, y1, x2, y2] heuristically when positive
    return { x, y, width: Math.max(1, a), height: Math.max(1, b), unit: 'px' };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      x: Number(raw.x) || 0,
      y: Number(raw.y) || 0,
      width: Math.max(1, Number(raw.width) || 16),
      height: Math.max(1, Number(raw.height) || 16),
      unit: raw.unit ?? 'px',
    };
  }
  return { x: 0, y: 0, width: 20, height: 20, unit: 'px' };
}

/**
 * Reusable SAR analysis API client.
 * Never fabricates responses when the backend is absent; throws clear errors so
 * callers can surface honest API unavailable / failed states.
 */
export async function analyzeSarImageApi(
  config: SarApiConfig,
  req: SarUploadRequest,
  signal?: AbortSignal,
): Promise<SarAnalysisResult> {
  if (!config.baseUrl.trim()) {
    throw new Error(
      'SAR inference API base URL is not configured. Set VITE_SAR_API_URL or switch to DEMO MODE.',
    );
  }

  const form = new FormData();
  form.append('file', req.file);
  if (req.metadata.acquisitionTimestamp) {
    form.append('acquisition_timestamp', req.metadata.acquisitionTimestamp);
  }
  if (req.metadata.region) form.append('region', req.metadata.region);
  if (req.metadata.source) form.append('source', req.metadata.source);
  if (req.metadata.bounds) {
    form.append('bounds', JSON.stringify(req.metadata.bounds));
  }
  if (req.metadata.sceneQualityFeatures && Object.keys(req.metadata.sceneQualityFeatures).length > 0) {
    form.append('quality_features', JSON.stringify(req.metadata.sceneQualityFeatures));
  }

  const endpoint = `${config.baseUrl.replace(/\/$/, '')}${config.analyzePath}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    body: form,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });

  if (res.status === 404 || res.status === 501) {
    throw new Error(
      `SAR inference endpoint (${config.analyzePath}) is not yet available on the connected backend (${res.status}). Use DEMO MODE for illustrative inspection.`,
    );
  }
  if (res.status === 415) {
    throw new Error('Backend rejected image format as unsupported.');
  }
  if (!res.ok) {
    let detail = `SAR analysis failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      /* keep HTTP status message */
    }
    throw new Error(detail);
  }

  const raw = (await res.json()) as RawSarAnalysisResponse;
  return mapRawSarResponse(raw, config.baseUrl, req.metadata, req.previewDataUrl);
}

function mapRawSarResponse(
  raw: RawSarAnalysisResponse,
  baseUrl: string,
  fallbackMeta?: Partial<SarUploadMetadata>,
  fallbackPreview?: string,
): SarAnalysisResult {
  const detections: SarDetection[] = (Array.isArray(raw.detections) ? raw.detections : []).map(
    (d, idx) => ({
      id: d.id ?? d.detection_id ?? `sar-det-${idx + 1}`,
      confidence: typeof d.confidence === 'number' ? d.confidence : 0,
      bbox: normalizeBbox(d.bbox),
      latitude: typeof d.latitude === 'number' ? d.latitude : undefined,
      longitude: typeof d.longitude === 'number' ? d.longitude : undefined,
      label: d.label,
      notes: d.notes,
      insideMpa: typeof d.inside_mpa === 'boolean' ? d.inside_mpa : undefined,
      nearMpa: typeof d.near_mpa === 'boolean' ? d.near_mpa : undefined,
      mpaName: d.mpa_name ?? undefined,
      nearestMpaName: d.nearest_mpa_name ?? undefined,
      mpaDistanceKm: typeof d.mpa_distance_km === 'number' ? d.mpa_distance_km : undefined,
    }),
  );

  const count = raw.number_of_detections ?? detections.length;
  const resolvedBounds = raw.geographic_bounds ?? fallbackMeta?.bounds;
  const hasGeo = Boolean(
    resolvedBounds ||
      detections.some((d) => typeof d.latitude === 'number' && typeof d.longitude === 'number'),
  );

  let status: SarAnalysisStatus = 'completed';
  if (raw.status === 'failed') status = 'failed';
  else if (raw.status === 'unsupported_image') status = 'unsupported_image';
  else if (count === 0) status = 'no_detections';
  else if (!hasGeo) status = 'missing_metadata';

  const baseClean = baseUrl.replace(/\/$/, '');
  const resolveUrl = (u?: string) =>
    !u ? undefined : u.startsWith('http') || u.startsWith('data:') ? u : `${baseClean}${u}`;

  return {
    analysisId: raw.analysis_id ?? `sar-${Date.now()}`,
    status,
    numberOfDetections: count,
    detections,
    imageUrl: resolveUrl(raw.preview_image_url) ?? fallbackPreview ?? '',
    annotatedImageUrl: resolveUrl(raw.annotated_image_url),
    metadata: {
      acquisitionTimestamp: raw.acquisition_timestamp ?? fallbackMeta?.acquisitionTimestamp,
      region: raw.region ?? fallbackMeta?.region,
      source: raw.source ?? fallbackMeta?.source,
      fileFormat: raw.file_format ?? fallbackMeta?.fileFormat ?? 'IMAGE',
      fileName: raw.filename ?? fallbackMeta?.fileName ?? 'sar_scene',
      fileSizeBytes: raw.file_size_bytes ?? fallbackMeta?.fileSizeBytes ?? 0,
      width: raw.image_width ?? fallbackMeta?.width,
      height: raw.image_height ?? fallbackMeta?.height,
      bounds: resolvedBounds ?? undefined,
    },
    analyzedAt: raw.created_at ?? new Date().toISOString(),
    isDemo: false,
    statusMessage:
      raw.message ??
      (status === 'no_detections'
        ? 'Analysis completed with 0 bright-target candidates.'
        : status === 'missing_metadata'
          ? 'Analysis completed, but geographic coordinates/bounds are missing.'
          : `Analysis completed (${count} bright-target candidate${count === 1 ? '' : 's'}).`),
    sceneQuality: raw.model_info?.scene_quality,
  };
}

export async function fetchSarAnalysesApi(
  baseUrl: string,
  limit = 25,
): Promise<SarAnalysisResult[]> {
  const clean = baseUrl.replace(/\/$/, '');
  const res = await fetch(`${clean}/api/sar/analyses?limit=${limit}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Failed to fetch SAR history (${res.status})`);
  const body = (await res.json()) as { analyses?: RawSarAnalysisResponse[] };
  return (Array.isArray(body.analyses) ? body.analyses : []).map((raw) =>
    mapRawSarResponse(raw, clean),
  );
}

export interface SarModelMetricsInfo {
  model_info: {
    model_loaded: boolean;
    detector_ready: boolean;
    architecture: string;
    method?: string;
    device: string;
    score_semantics: string;
    validation_status: string;
    test_metrics?: Record<string, number>;
  };
  validation_note?: string;
  scene_quality_engine?: {
    engine: string;
    version: string;
    model_loaded: boolean;
    method: string;
    score_semantics: string;
    validation_status: string;
  } | null;
}

export async function fetchSarModelMetrics(baseUrl: string): Promise<SarModelMetricsInfo> {
  const clean = baseUrl.replace(/\/$/, '');
  const res = await fetch(`${clean}/api/sar/metrics`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`SAR metrics unavailable (${res.status})`);
  return (await res.json()) as SarModelMetricsInfo;
}
