// Client for the deterministic STARFORGE intelligence API.
// No data is inferred client-side: everything shown comes from the backend
// engines, and evidence scores are explicitly not probabilities.

export interface EvidenceFactor {
  name: string;
  weight: number;
  value: number;
  detail: string;
}

export interface EvidenceItem {
  id: string;
  kind: string;
  source: string;
  summary: string;
  observed_at?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  score: number;
  score_note: string;
  factors: EvidenceFactor[];
  refs: string[];
  data: Record<string, unknown>;
}

export interface SarCandidate {
  id: string;
  pixel_x: number;
  pixel_y: number;
  latitude?: number | null;
  longitude?: number | null;
  bbox_px: number[];
  area_px: number;
  peak_snr: number;
  mean_snr: number;
  contrast: number;
  elongation: number;
  length_m?: number | null;
  width_m?: number | null;
  heading_deg?: number | null;
  evidence_score: number;
  factors: EvidenceFactor[];
  evidence_id: string;
}

export interface SarResponse {
  scene_id: string;
  candidates: SarCandidate[];
  evidence: EvidenceItem[];
  scene: Record<string, unknown>;
  processing_ms: number;
  method: string;
  notes: string[];
}

export interface AisAlert {
  id: string;
  vessel_id: string;
  rule: string;
  severity: 'info' | 'low' | 'medium' | 'high';
  summary: string;
  observed_at?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  evidence_score: number;
  factors: EvidenceFactor[];
  evidence_id: string;
  refs: string[];
  alternative_explanations: string[];
}

export interface AisResponse {
  tracks_analysed: number;
  points_analysed: number;
  alerts: AisAlert[];
  evidence: EvidenceItem[];
  vessel_summaries: Array<Record<string, unknown>>;
  notes: string[];
}

export interface FusionCandidate {
  candidate_id: string;
  status: 'matched' | 'unmatched' | 'ambiguous';
  latitude?: number | null;
  longitude?: number | null;
  vessel_id?: string | null;
  vessel_name?: string | null;
  distance_m?: number | null;
  uncertainty_m?: number | null;
  time_delta_minutes?: number | null;
  trajectory_consistent?: boolean | null;
  in_protected_area: boolean;
  protected_area_names: string[];
  evidence_score: number;
  factors: EvidenceFactor[];
  explanation: string;
  alternatives: string[];
  evidence_id: string;
  refs: string[];
}

export interface FusionResponse {
  scene_id: string;
  candidates: FusionCandidate[];
  unmatched_candidates: number;
  matched_candidates: number;
  ambiguous_candidates: number;
  evidence: EvidenceItem[];
  notes: string[];
}

export interface IntelligenceAnswer {
  mode: 'llm' | 'rules';
  model?: string | null;
  answer: string;
  key_findings: string[];
  alternative_explanations: string[];
  missing_evidence: string[];
  recommended_checks: string[];
  citations: string[];
  disclaimer: string;
}

export interface DemoResponse {
  synthetic: boolean;
  scene: {
    id: string;
    observed_at: string;
    bounds: { south: number; west: number; north: number; east: number };
    pixel_size_m: number;
    notes: string[];
  };
  sar: SarResponse;
  ais: AisResponse;
  fusion: FusionResponse;
  case: {
    case_id: string;
    title: string;
    evidence: EvidenceItem[];
    alerts: AisAlert[];
    fusion: FusionCandidate[];
    sar_candidates: SarCandidate[];
  };
  answer: IntelligenceAnswer;
  report_markdown: string;
  score_note: string;
}

export interface Capabilities {
  platform: string;
  engines: Array<{ id: string; name: string; method: string; trained_model: boolean }>;
  llm: { configured: boolean; model?: string | null; mode: 'llm' | 'rules' };
  score_note: string;
  human_review_required: boolean;
}

function baseUrl(apiBase: string): string {
  return apiBase.trim().replace(/\/$/, '');
}

async function request<T>(apiBase: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl(apiBase)}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      /* keep status text */
    }
    throw new Error(`Intelligence API: ${detail}`);
  }
  return (await res.json()) as T;
}

export function fetchCapabilities(apiBase: string, signal?: AbortSignal): Promise<Capabilities> {
  return request<Capabilities>(apiBase, '/api/intelligence/capabilities', { signal });
}

export function runIntelligenceDemo(apiBase: string, signal?: AbortSignal): Promise<DemoResponse> {
  return request<DemoResponse>(apiBase, '/api/intelligence/demo', { signal });
}

export function askIntelligence(
  apiBase: string,
  args: { question: string; vesselId?: string; demoCase?: DemoResponse['case'] },
  signal?: AbortSignal,
): Promise<{ case_id: string; answer: IntelligenceAnswer }> {
  return request(apiBase, '/api/intelligence/ask', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      question: args.question,
      ...(args.vesselId ? { vessel_id: args.vesselId } : {}),
      ...(!args.vesselId && args.demoCase ? { case: args.demoCase } : {}),
    }),
  });
}

export function fetchIntelligenceReport(
  apiBase: string,
  args: { vesselId?: string; demoCase?: DemoResponse['case'] },
  signal?: AbortSignal,
): Promise<{ case_id: string; answer: IntelligenceAnswer; markdown: string }> {
  return request(apiBase, '/api/intelligence/report', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      ...(args.vesselId ? { vessel_id: args.vesselId } : {}),
      ...(!args.vesselId && args.demoCase ? { case: args.demoCase } : {}),
    }),
  });
}

export interface JobRecord<T = unknown> {
  id: string;
  kind: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  attempts: number;
  max_attempts: number;
  result: T | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface ReportJobResult {
  case_id: string;
  answer: IntelligenceAnswer;
  markdown: string;
}

function reportPayload(args: { vesselId?: string; demoCase?: DemoResponse['case'] }) {
  return {
    ...(args.vesselId ? { vessel_id: args.vesselId } : {}),
    ...(!args.vesselId && args.demoCase ? { case: args.demoCase } : {}),
  };
}

/** Queue report generation; returns immediately so the UI is not blocked. */
export async function submitIntelligenceReportJob(
  apiBase: string,
  args: { vesselId?: string; demoCase?: DemoResponse['case'] },
  signal?: AbortSignal,
): Promise<JobRecord<ReportJobResult>> {
  const response = await request<{ job: JobRecord<ReportJobResult> }>(
    apiBase,
    '/api/intelligence/report/jobs',
    { method: 'POST', signal, body: JSON.stringify(reportPayload(args)) },
  );
  return response.job;
}

export function fetchJob<T = unknown>(
  apiBase: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<JobRecord<T>> {
  return request(apiBase, `/api/jobs/${encodeURIComponent(jobId)}`, { signal });
}

/** Poll a queued report job until it finishes or the caller stops it. */
export async function waitForReportJob(
  apiBase: string,
  job: JobRecord<ReportJobResult>,
  signal?: AbortSignal,
): Promise<ReportJobResult> {
  let current = job;
  const deadline = Date.now() + 8 * 60 * 1000;
  while (current.status === 'queued' || current.status === 'running') {
    if (signal?.aborted) throw new DOMException('Report cancelled', 'AbortError');
    if (Date.now() > deadline) throw new Error('Report generation timed out after 8 minutes');
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    current = await fetchJob<ReportJobResult>(apiBase, job.id, signal);
  }
  if (current.status === 'failed') {
    throw new Error(current.error || 'Report generation failed');
  }
  if (!current.result) throw new Error('Report job finished without a result');
  return current.result;
}
