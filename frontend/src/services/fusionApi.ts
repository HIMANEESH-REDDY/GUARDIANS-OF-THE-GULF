import type {
  AisArchiveRecord,
  AisCsvPreviewResponse,
  AisDatasetSummary,
  BackendCorrelationRun,
  MpaFeatureCollection,
  MpaMetadata,
} from '../types';

function cleanBase(baseUrl: string): string {
  return baseUrl.replace(/\/$/, '');
}

async function parseErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
  } catch {
    /* keep fallback */
  }
  return `${fallback} (${res.status})`;
}

// ---------------- AIS CSV Ingestion ----------------

export async function previewAisCsvApi(
  baseUrl: string,
  file: File,
): Promise<AisCsvPreviewResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${cleanBase(baseUrl)}/api/ais/datasets/preview`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'AIS CSV preview failed'));
  return (await res.json()) as AisCsvPreviewResponse;
}

export async function importAisCsvApi(
  baseUrl: string,
  file: File,
  opts: { datasetName?: string; source?: string; synthetic?: boolean } = {},
): Promise<AisDatasetSummary & { validation_errors: string[]; validation_warnings: string[] }> {
  const form = new FormData();
  form.append('file', file);
  if (opts.datasetName) form.append('dataset_name', opts.datasetName);
  if (opts.source) form.append('source', opts.source);
  form.append('synthetic', String(Boolean(opts.synthetic)));

  const res = await fetch(`${cleanBase(baseUrl)}/api/ais/datasets/import`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'AIS CSV import failed'));
  return (await res.json()) as AisDatasetSummary & {
    validation_errors: string[];
    validation_warnings: string[];
  };
}

export async function fetchAisDatasetsApi(baseUrl: string): Promise<AisDatasetSummary[]> {
  const res = await fetch(`${cleanBase(baseUrl)}/api/ais/datasets`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Failed to list AIS datasets'));
  const body = (await res.json()) as { datasets?: AisDatasetSummary[] };
  return Array.isArray(body.datasets) ? body.datasets : [];
}

export async function fetchAisDatasetRecordsApi(
  baseUrl: string,
  datasetId: string,
  limit = 500,
): Promise<{ dataset: AisDatasetSummary; records: AisArchiveRecord[] }> {
  const res = await fetch(
    `${cleanBase(baseUrl)}/api/ais/datasets/${encodeURIComponent(datasetId)}/records?limit=${limit}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) },
  );
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Failed to load AIS records'));
  return (await res.json()) as { dataset: AisDatasetSummary; records: AisArchiveRecord[] };
}

// ---------------- Backend SAR-AIS Correlation ----------------

export async function runBackendCorrelationApi(
  baseUrl: string,
  payload: {
    sar_analysis_id: string;
    ais_dataset_id?: string | null;
    distance_tolerance_km: number;
    time_tolerance_minutes: number;
    mpa_buffer_km?: number;
    create_alerts?: boolean;
  },
): Promise<BackendCorrelationRun> {
  const res = await fetch(`${cleanBase(baseUrl)}/api/sar/correlate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'SAR-AIS correlation failed'));
  return (await res.json()) as BackendCorrelationRun;
}

export async function fetchCorrelationRunsApi(
  baseUrl: string,
  sarAnalysisId?: string,
  limit = 25,
): Promise<BackendCorrelationRun[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (sarAnalysisId) qs.set('sar_analysis_id', sarAnalysisId);
  const res = await fetch(`${cleanBase(baseUrl)}/api/sar/correlations?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Failed to fetch correlation history'));
  const body = (await res.json()) as { correlations?: BackendCorrelationRun[] };
  return Array.isArray(body.correlations) ? body.correlations : [];
}

export async function fetchCorrelationRunDetailApi(
  baseUrl: string,
  runId: string,
): Promise<BackendCorrelationRun> {
  const res = await fetch(
    `${cleanBase(baseUrl)}/api/sar/correlations/${encodeURIComponent(runId)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Failed to fetch correlation run'));
  return (await res.json()) as BackendCorrelationRun;
}

// ---------------- Marine Protected Areas (MPA) ----------------

export async function fetchMpaBoundariesApi(baseUrl: string): Promise<{
  metadata: MpaMetadata;
  geojson: MpaFeatureCollection;
}> {
  const res = await fetch(`${cleanBase(baseUrl)}/api/mpa/boundaries`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Failed to load MPA boundaries'));
  return (await res.json()) as { metadata: MpaMetadata; geojson: MpaFeatureCollection };
}

export async function uploadMpaBoundariesApi(
  baseUrl: string,
  file: File,
  sourceName?: string,
): Promise<{ metadata: MpaMetadata }> {
  const form = new FormData();
  form.append('file', file);
  if (sourceName) form.append('source_name', sourceName);
  const res = await fetch(`${cleanBase(baseUrl)}/api/mpa/upload`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'MPA GeoJSON upload failed'));
  return (await res.json()) as { metadata: MpaMetadata };
}

export interface MpaPointCheckResult {
  id: string;
  available: boolean;
  status: string;
  inside_mpa: boolean;
  near_mpa: boolean;
  mpa_name?: string | null;
  nearest_mpa_name?: string | null;
  distance_km?: number | null;
  explanation: string;
}

export async function checkMpaPointsApi(
  baseUrl: string,
  points: Array<{ id: string; latitude: number; longitude: number }>,
  bufferKm = 25,
): Promise<{ metadata: MpaMetadata; results: MpaPointCheckResult[] }> {
  const res = await fetch(`${cleanBase(baseUrl)}/api/mpa/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ points, buffer_km: bufferKm }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'MPA proximity check failed'));
  return (await res.json()) as { metadata: MpaMetadata; results: MpaPointCheckResult[] };
}

// ---------------- Combined Report Export ----------------

export async function fetchCombinedReportExport(
  baseUrl: string,
  params: {
    format: 'json' | 'csv' | 'txt';
    vesselId?: string;
    sarAnalysisId?: string;
    correlationRunId?: string;
  },
): Promise<{ content: string; mime: string; filename: string }> {
  const qs = new URLSearchParams({ format: params.format });
  if (params.vesselId) qs.set('vessel_id', params.vesselId);
  if (params.sarAnalysisId) qs.set('sar_analysis_id', params.sarAnalysisId);
  if (params.correlationRunId) qs.set('correlation_run_id', params.correlationRunId);

  const res = await fetch(`${cleanBase(baseUrl)}/api/reports/export?${qs.toString()}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res, 'Report export failed'));
  const content = await res.text();
  const mime =
    params.format === 'csv'
      ? 'text/csv;charset=utf-8'
      : params.format === 'txt'
        ? 'text/plain;charset=utf-8'
        : 'application/json;charset=utf-8';
  const suffix = params.sarAnalysisId ? `-${params.sarAnalysisId}` : '';
  return {
    content,
    mime,
    filename: `oceansentinel-report${suffix}.${params.format}`,
  };
}
