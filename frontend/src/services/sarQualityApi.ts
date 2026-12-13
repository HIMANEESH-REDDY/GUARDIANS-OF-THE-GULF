export type SarQualityDecision = 'usable' | 'unusable' | 'needs_more_data';

export interface SarQualityFeatures {
  valid_pixel_fraction: number | null;
  nodata_fraction: number | null;
  saturation_fraction: number | null;
  incidence_angle_deg: number | null;
  geolocation_rmse_m: number | null;
  range_pixel_spacing_m: number | null;
  azimuth_pixel_spacing_m: number | null;
  signal_to_noise_db: number | null;
  speckle_cv: number | null;
  polarization_count: number | null;
  radiometric_calibrated: boolean | null;
  thermal_noise_removed: boolean | null;
  terrain_corrected: boolean | null;
  metadata_completeness: number | null;
  acquisition_age_hours: number | null;
}

export interface SarQualityAnnotation {
  annotation_id: string;
  scene_id: string;
  revision: number;
  decision: SarQualityDecision;
  reviewer_tag: string;
  approver_tag: string | null;
  criteria: Record<string, boolean | null>;
  evidence_refs: string[];
  notes: string;
  reviewed_at: string;
  approved_at: string | null;
  approved: boolean;
}

export interface SarQualityScene {
  scene_id: string;
  file_name: string;
  file_sha256: string;
  scene_group_sha256: string;
  file_size_bytes: number;
  metadata: {
    mission: string;
    platform: string;
    product_id: string;
    product_type: string;
    instrument_mode: string | null;
    acquisition_start: string | null;
    acquisition_stop: string | null;
    polarizations: string[];
    width: number | null;
    height: number | null;
    measurement_member: string;
    annotation_members: string[];
    manifest_member: string;
    quicklook_member: string | null;
    evidence_files: string[];
    preview_source: string;
    metadata_note: string;
    range_pixel_spacing_m: number | null;
    azimuth_pixel_spacing_m: number | null;
    incidence_angle_deg_median: number | null;
  };
  features: SarQualityFeatures;
  ingested_at: string;
  latest_annotation: SarQualityAnnotation | null;
  annotations?: SarQualityAnnotation[];
}

export interface SarQualityDatasetVersion {
  version: number;
  created_at: string;
  file_name: string;
  sha256: string;
  row_count: number;
  usable_count: number;
  unusable_count: number;
  group_count: number;
  training_ready: boolean;
  readiness_note: string;
  download_url?: string;
}

export interface SarQualityModelStatus {
  model_loaded: boolean;
  inference_mode: string;
  training_status: string;
  model_version: string;
  message: string;
  reviewer_auth_enabled?: boolean;
  reviewer_auth_note?: string;
}

async function requestJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const base = baseUrl.replace(/\/+$/, '');
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body?.detail;
    const message =
      typeof detail === 'string'
        ? detail
        : typeof detail?.message === 'string'
          ? detail.message
          : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return body as T;
}

export async function fetchSarQualityScenes(baseUrl: string): Promise<SarQualityScene[]> {
  const result = await requestJson<{ scenes: SarQualityScene[] }>(
    baseUrl,
    '/api/model3/sar-quality/scenes?limit=200',
  );
  return Array.isArray(result.scenes) ? result.scenes : [];
}

export async function fetchSarQualityScene(
  baseUrl: string,
  sceneId: string,
): Promise<SarQualityScene> {
  return requestJson<SarQualityScene>(
    baseUrl,
    `/api/model3/sar-quality/scenes/${encodeURIComponent(sceneId)}`,
  );
}

export async function uploadSarQualityScene(
  baseUrl: string,
  file: File,
): Promise<SarQualityScene> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<SarQualityScene>(baseUrl, '/api/model3/sar-quality/scenes', {
    method: 'POST',
    body: form,
  });
}

export async function createSarQualityAnnotation(
  baseUrl: string,
  sceneId: string,
  payload: {
    reviewer_tag: string;
    decision: SarQualityDecision;
    criteria: Record<string, boolean | null>;
    evidence_refs: string[];
    notes: string;
    reviewerToken?: string;
  },
): Promise<SarQualityAnnotation> {
  const { reviewerToken, ...body } = payload;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (reviewerToken) headers.Authorization = `Bearer ${reviewerToken}`;
  return requestJson<SarQualityAnnotation>(
    baseUrl,
    `/api/model3/sar-quality/scenes/${encodeURIComponent(sceneId)}/annotations`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
  );
}

export async function approveSarQualityAnnotation(
  baseUrl: string,
  annotationId: string,
  approverTag: string,
  approverToken?: string,
): Promise<SarQualityAnnotation> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (approverToken) headers.Authorization = `Bearer ${approverToken}`;
  return requestJson<SarQualityAnnotation>(
    baseUrl,
    `/api/model3/sar-quality/annotations/${encodeURIComponent(annotationId)}/approve`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ approver_tag: approverTag }),
    },
  );
}

export async function fetchSarQualityVersions(
  baseUrl: string,
): Promise<SarQualityDatasetVersion[]> {
  const result = await requestJson<{ versions: SarQualityDatasetVersion[] }>(
    baseUrl,
    '/api/model3/sar-quality/dataset/versions',
  );
  return Array.isArray(result.versions) ? result.versions : [];
}

export async function exportSarQualityDataset(
  baseUrl: string,
): Promise<SarQualityDatasetVersion> {
  return requestJson<SarQualityDatasetVersion>(
    baseUrl,
    '/api/model3/sar-quality/dataset/export',
    { method: 'POST' },
  );
}

export async function downloadSarQualityDataset(
  baseUrl: string,
  version: number,
): Promise<Blob> {
  const base = baseUrl.replace(/\/+$/, '');
  const response = await fetch(
    `${base}/api/model3/sar-quality/dataset/versions/${version}/download`,
  );
  if (!response.ok) throw new Error(`Dataset download failed (${response.status})`);
  return response.blob();
}

export async function trainSarQualityModel(
  baseUrl: string,
  version: number,
): Promise<{ training_status: string; evaluation?: Record<string, number> }> {
  return requestJson(
    baseUrl,
    `/api/model3/sar-quality/dataset/versions/${version}/train`,
    { method: 'POST' },
  );
}

export async function fetchSarQualityModelStatus(
  baseUrl: string,
): Promise<SarQualityModelStatus> {
  return requestJson<SarQualityModelStatus>(baseUrl, '/api/model3/sar-quality/status');
}
