import { useEffect, useMemo, useState } from 'react';
import { DataTable, type TableColumn } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { FiltersBar } from '../components/ui/FiltersBar';
import { LoadingState } from '../components/ui/LoadingState';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { buildDemoSarAnalysis, getBuiltInDemoSarRequest } from '../data/sarDemo';
import { fmtPos, fmtUtc } from '../format';
import {
  fetchCombinedReportExport,
  fetchCorrelationRunDetailApi,
  runBackendCorrelationApi,
} from '../services/fusionApi';
import type {
  AisDatasetSummary,
  BackendCorrelationRun,
  CorrelationRecord,
  MaritimeSnapshot,
  SarAnalysisResult,
  VesselObservation,
} from '../types';
import { correlateSarDetectionsWithAis } from '../utils/correlation';

interface CorrelationPageProps {
  sarMode: 'demo' | 'api';
  apiBaseUrl: string;
  sarAnalyses: SarAnalysisResult[];
  selectedSarAnalysis: SarAnalysisResult | null;
  onSelectSarAnalysis: (analysis: SarAnalysisResult) => void;
  aisDatasets: AisDatasetSummary[];
  vessels: VesselObservation[];
  tracks: MaritimeSnapshot['tracks'];
  correlationRuns: BackendCorrelationRun[];
  activeCorrelationRun: BackendCorrelationRun | null;
  onSelectCorrelationRun: (run: BackendCorrelationRun) => void;
  onCorrelationCompleted: (run: BackendCorrelationRun) => void;
  onLoadDemoSar: (res: SarAnalysisResult) => void;
  onGoToSar: () => void;
  onGoToAisImport: () => void;
  onSelectVesselAndViewAis: (vesselId: string) => void;
  onOpenSarAlerts: (sarAnalysisId: string) => void;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function CorrelationPage({
  sarMode,
  apiBaseUrl,
  sarAnalyses,
  selectedSarAnalysis,
  onSelectSarAnalysis,
  aisDatasets,
  vessels,
  tracks,
  correlationRuns,
  activeCorrelationRun,
  onSelectCorrelationRun,
  onCorrelationCompleted,
  onLoadDemoSar,
  onGoToSar,
  onGoToAisImport,
  onSelectVesselAndViewAis,
  onOpenSarAlerts,
}: CorrelationPageProps) {
  const [selectedAisDatasetId, setSelectedAisDatasetId] = useState<string>(
    aisDatasets[0]?.dataset_id ?? '__active__',
  );
  const [distanceKm, setDistanceKm] = useState(15);
  const [timeMin, setTimeMin] = useState(120);
  const [mpaBufferKm, setMpaBufferKm] = useState(25);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [correlating, setCorrelating] = useState(false);
  const [apiError, setApiError] = useState('');
  const [exportBusy, setExportBusy] = useState(false);

  // Unified chronological SAR + AIS replay controls
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayCursorMs, setReplayCursorMs] = useState<number | null>(null);
  const [replaySpeed, setReplaySpeed] = useState(300);

  useEffect(() => {
    if (aisDatasets.length > 0 && selectedAisDatasetId === '__active__') {
      // keep user choice if already chosen, otherwise pick first dataset only when no selection yet
    } else if (
      selectedAisDatasetId !== '__active__' &&
      !aisDatasets.some((d) => d.dataset_id === selectedAisDatasetId)
    ) {
      setSelectedAisDatasetId('__active__');
    }
  }, [aisDatasets, selectedAisDatasetId]);

  const useBackendMode = sarMode === 'api' && Boolean(apiBaseUrl.trim());

  const handleRunBackendCorrelation = async () => {
    if (!selectedSarAnalysis || !apiBaseUrl.trim()) return;
    setCorrelating(true);
    setApiError('');
    try {
      const run = await runBackendCorrelationApi(apiBaseUrl, {
        sar_analysis_id: selectedSarAnalysis.analysisId,
        ais_dataset_id: selectedAisDatasetId === '__active__' ? null : selectedAisDatasetId,
        distance_tolerance_km: distanceKm,
        time_tolerance_minutes: timeMin,
        mpa_buffer_km: mpaBufferKm,
        create_alerts: true,
      });
      onCorrelationCompleted(run);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Backend correlation request failed.');
    } finally {
      setCorrelating(false);
    }
  };

  const handleLoadRunDetail = async (runId: string) => {
    if (!apiBaseUrl.trim() || !runId) return;
    setApiError('');
    try {
      const detail = await fetchCorrelationRunDetailApi(apiBaseUrl, runId);
      onSelectCorrelationRun(detail);
      const matchingSar = sarAnalyses.find((s) => s.analysisId === detail.sar_analysis_id);
      if (matchingSar) onSelectSarAnalysis(matchingSar);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to load correlation run.');
    }
  };

  // Convert active backend correlation run (when matching selected SAR scene) OR client demo fallback into unified rows
  const backendMatchesSelectedSar =
    useBackendMode &&
    activeCorrelationRun &&
    selectedSarAnalysis &&
    activeCorrelationRun.sar_analysis_id === selectedSarAnalysis.analysisId &&
    Array.isArray(activeCorrelationRun.items);

  const records: CorrelationRecord[] = useMemo(() => {
    if (backendMatchesSelectedSar && activeCorrelationRun?.items) {
      return activeCorrelationRun.items.map((item) => ({
        id: item.id,
        sarDetectionId: item.detection_id,
        sarAcquisitionTime: activeCorrelationRun.acquisition_timestamp ?? undefined,
        latitude: typeof item.latitude === 'number' ? item.latitude : undefined,
        longitude: typeof item.longitude === 'number' ? item.longitude : undefined,
        detectionConfidence: item.detection_confidence,
        matchedVesselId: item.matched_vessel_id ?? undefined,
        matchedVesselName: item.matched_vessel_name ?? undefined,
        matchedMmsi: item.matched_mmsi ?? undefined,
        timeDifferenceMinutes:
          typeof item.time_delta_minutes === 'number' ? item.time_delta_minutes : undefined,
        distanceDifferenceKm: typeof item.distance_km === 'number' ? item.distance_km : undefined,
        matchStatus: item.classification,
        reason: item.reason,
        isDemo: false,
        insideMpa: item.inside_mpa,
        nearMpa: item.near_mpa,
        mpaName: item.mpa_name ?? undefined,
        nearestMpaName: item.nearest_mpa_name ?? undefined,
        mpaDistanceKm: typeof item.mpa_distance_km === 'number' ? item.mpa_distance_km : undefined,
        linkedBehavioralFlag: item.linked_behavioral_flag,
        linkedAisRuleFlag: item.linked_ais_rule_flag ?? item.linked_behavioral_flag,
      }));
    }
    return correlateSarDetectionsWithAis(selectedSarAnalysis, vessels, {
      distanceToleranceKm: distanceKm,
      timeToleranceMinutes: timeMin,
    });
  }, [backendMatchesSelectedSar, activeCorrelationRun, selectedSarAnalysis, vessels, distanceKm, timeMin]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.matchStatus !== statusFilter) return false;
      if (
        q &&
        !`${r.sarDetectionId} ${r.matchedVesselName ?? ''} ${r.matchedMmsi ?? ''} ${r.mpaName ?? ''} ${r.reason}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [records, statusFilter, search]);

  const matchedCount = records.filter((r) => r.matchStatus === 'Matched (Consistent)').length;
  const unmatchedCount = records.filter(
    (r) => r.matchStatus === 'Unmatched SAR (Potential AIS-Dark)',
  ).length;
  const insufficientCount = records.filter((r) => r.matchStatus === 'Insufficient Data').length;
  const selectedRecord = records.find((r) => r.id === selectedRecordId) ?? filtered[0] ?? null;

  // Timeline bounds combining archived SAR acquisition times + AIS timestamps/tracks
  const timelineEvents = useMemo(() => {
    const pts: Array<{ ts: number; label: string; kind: 'sar' | 'ais'; detail: string }> = [];
    for (const sar of sarAnalyses) {
      if (sar.metadata.acquisitionTimestamp) {
        const ms = Date.parse(sar.metadata.acquisitionTimestamp);
        if (Number.isFinite(ms)) {
          pts.push({
            ts: ms,
            label: `SAR Scene: ${sar.metadata.fileName}`,
            kind: 'sar',
            detail: `${sar.numberOfDetections} detection(s)`,
          });
        }
      }
    }
    for (const v of vessels) {
      const ms = Date.parse(v.observedAt);
      if (Number.isFinite(ms)) {
        pts.push({
          ts: ms,
          label: `AIS: ${v.name ?? v.id}`,
          kind: 'ais',
          detail: fmtPos(v.latitude, v.longitude),
        });
      }
      for (const tp of tracks[v.id] ?? []) {
        const tms = Date.parse(tp.observedAt);
        if (Number.isFinite(tms)) {
          pts.push({
            ts: tms,
            label: `Track: ${v.name ?? v.id}`,
            kind: 'ais',
            detail: fmtPos(tp.latitude, tp.longitude),
          });
        }
      }
    }
    pts.sort((a, b) => a.ts - b.ts);
    return pts;
  }, [sarAnalyses, vessels, tracks]);

  const timelineRange = useMemo(() => {
    if (timelineEvents.length < 2) return null;
    return {
      min: timelineEvents[0].ts,
      max: timelineEvents[timelineEvents.length - 1].ts,
    };
  }, [timelineEvents]);

  useEffect(() => {
    if (!replayPlaying || replayCursorMs === null || !timelineRange) return;
    const iv = window.setInterval(() => {
      setReplayCursorMs((cur) => {
        if (cur === null) return timelineRange.min;
        const next = cur + replaySpeed * 120;
        if (next >= timelineRange.max) {
          setReplayPlaying(false);
          return timelineRange.max;
        }
        return next;
      });
    }, 150);
    return () => window.clearInterval(iv);
  }, [replayPlaying, replayCursorMs !== null, replaySpeed, timelineRange]);

  const visibleReplayEvents = useMemo(() => {
    if (replayCursorMs === null) return [];
    return timelineEvents.filter((e) => e.ts <= replayCursorMs).slice(-8).reverse();
  }, [timelineEvents, replayCursorMs]);

  const handleLoadDemoExample = () => {
    const req = getBuiltInDemoSarRequest();
    const demo = buildDemoSarAnalysis(req.imageUrl, req.metadata);
    onLoadDemoSar(demo);
  };

  const handleExportReport = async (fmt: 'txt' | 'json' | 'csv') => {
    if (!apiBaseUrl.trim()) return;
    setExportBusy(true);
    try {
      const res = await fetchCombinedReportExport(apiBaseUrl, {
        format: fmt,
        sarAnalysisId: selectedSarAnalysis?.analysisId,
        correlationRunId: backendMatchesSelectedSar ? activeCorrelationRun?.correlation_run_id : undefined,
      });
      triggerDownload(res.filename, res.content, res.mime);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Report export failed.');
    } finally {
      setExportBusy(false);
    }
  };

  const columns: TableColumn<CorrelationRecord>[] = [
    {
      key: 'detId',
      header: 'SAR Detection ID',
      render: (r) => <strong className="os-mono">{r.sarDetectionId}</strong>,
    },
    {
      key: 'acq',
      header: 'SAR Acquisition Time',
      render: (r) => <span>{fmtUtc(r.sarAcquisitionTime)}</span>,
    },
    {
      key: 'loc',
      header: 'Location & MPA',
      render: (r) => (
        <div className="os-cell-stack">
          {typeof r.latitude === 'number' && typeof r.longitude === 'number' ? (
            <span className="os-mono">{fmtPos(r.latitude, r.longitude)}</span>
          ) : (
            <span className="muted">Missing coordinates</span>
          )}
          {r.insideMpa ? (
            <StatusBadge label={`Inside ${r.mpaName ?? 'MPA'}`} tone="warning" />
          ) : r.nearMpa && r.mpaName ? (
            <small>Near {r.mpaName} ({r.mpaDistanceKm?.toFixed(1)} km)</small>
          ) : null}
        </div>
      ),
    },
    {
      key: 'ais',
      header: 'Corresponding AIS Vessel',
      render: (r) =>
        r.matchedVesselName ? (
          <div className="os-cell-stack">
            <strong>{r.matchedVesselName}</strong>
            <small>
              {r.matchedMmsi ? `MMSI ${r.matchedMmsi}` : r.matchedVesselId}
              {r.linkedAisRuleFlag ? ' · AIS Rule Signal' : ''}
            </small>
          </div>
        ) : (
          <span className="muted">No matching AIS vessel</span>
        ),
    },
    {
      key: 'timeDiff',
      header: 'Time / Distance Diff',
      render: (r) => (
        <span className="os-mono">
          {r.timeDifferenceMinutes !== undefined ? `${r.timeDifferenceMinutes.toFixed(1)}m` : '—'} ·{' '}
          {r.distanceDifferenceKm !== undefined ? `${r.distanceDifferenceKm.toFixed(2)}km` : '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Match Status',
      render: (r) => {
        const tone =
          r.matchStatus === 'Matched (Consistent)'
            ? 'success'
            : r.matchStatus === 'Unmatched SAR (Potential AIS-Dark)'
              ? 'danger'
              : 'warning';
        return <StatusBadge label={r.matchStatus} tone={tone} />;
      },
    },
  ];

  return (
    <div className="os-page">
      <section className="os-banner-info">
        <div>
          <span className="os-eyebrow">MULTI-SOURCE CORRELATION &amp; ARCHIVAL REPLAY</span>
          <h2>AIS + SAR Spatial–Temporal Correlation</h2>
          <p>
            Compares persisted SAR bright-target candidates against archived AIS CSV datasets or active
            vessels within configurable spatial, temporal, and MPA proximity tolerances. A spatial–temporal
            match indicates consistency only; unmatched detections are flagged as Potential AIS-Dark
            contacts for human review—never confirmed proof of illegal activity.
          </p>
        </div>
        <div className="os-banner-actions">
          {selectedSarAnalysis?.isDemo ? (
            <StatusBadge label="DEMO SAR DATA" tone="demo" />
          ) : (
            <StatusBadge
              label={backendMatchesSelectedSar ? 'BACKEND PERSISTED RUN' : 'READY FOR BACKEND RUN'}
              tone={backendMatchesSelectedSar ? 'success' : 'info'}
            />
          )}
          {useBackendMode && selectedSarAnalysis && (
            <button
              type="button"
              className="os-btn-secondary"
              disabled={exportBusy}
              onClick={() => void handleExportReport('txt')}
            >
              Export Combined Report (.txt)
            </button>
          )}
        </div>
      </section>

      <section className="os-stats-row">
        <StatCard
          label="SAR Detections"
          value={records.length}
          subtitle={selectedSarAnalysis ? selectedSarAnalysis.metadata.fileName : 'Awaiting SAR scene'}
          badge={selectedSarAnalysis?.isDemo ? 'DEMO' : undefined}
        />
        <StatCard
          label="Matched (Consistent)"
          value={matchedCount}
          subtitle={`Within ${distanceKm} km & ±${timeMin} min`}
          tone="green"
        />
        <StatCard
          label="Potential AIS-Dark"
          value={unmatchedCount}
          subtitle={
            backendMatchesSelectedSar
              ? `${activeCorrelationRun?.summary.alerts_created_or_updated ?? 0} queued in Alerts`
              : 'Requires human verification'
          }
          tone={unmatchedCount > 0 ? 'red' : 'default'}
        />
        <StatCard
          label="Insufficient Data"
          value={insufficientCount}
          subtitle="Missing coordinates or timestamp"
          tone={insufficientCount > 0 ? 'amber' : 'default'}
        />
      </section>

      {useBackendMode && (
        <section className="os-card" aria-label="Backend correlation controls">
          <div className="os-card-head">
            <div>
              <h3>Configure &amp; Persist Backend Correlation Run</h3>
              <p>Persists results in SQLite and automatically queues deduplicated SAR investigation items</p>
            </div>
            <div className="os-inline-actions">
              <button type="button" className="os-btn-ghost" onClick={onGoToAisImport}>
                Import AIS CSV →
              </button>
              {correlationRuns.length > 0 && (
                <select
                  value={activeCorrelationRun?.correlation_run_id ?? ''}
                  onChange={(e) => void handleLoadRunDetail(e.target.value)}
                  aria-label="Load persisted correlation run"
                >
                  <option value="" disabled>
                    Load persisted run ({correlationRuns.length})…
                  </option>
                  {correlationRuns.map((run) => (
                    <option key={run.correlation_run_id} value={run.correlation_run_id}>
                      {run.sar_filename ?? run.sar_analysis_id} · {run.ais_source_type} ·{' '}
                      {run.summary.matched_consistent}M/{run.summary.unmatched_potential_dark}U
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="os-form-grid">
            <label className="os-field">
              Persisted SAR Scene
              <select
                value={selectedSarAnalysis?.analysisId ?? ''}
                onChange={(e) => {
                  const chosen = sarAnalyses.find((s) => s.analysisId === e.target.value);
                  if (chosen) onSelectSarAnalysis(chosen);
                }}
              >
                {sarAnalyses.length === 0 ? (
                  <option value="">No SAR scenes persisted yet</option>
                ) : (
                  sarAnalyses.map((s) => (
                    <option key={s.analysisId} value={s.analysisId}>
                      {s.metadata.fileName} ({s.numberOfDetections} dets · {s.status})
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="os-field">
              AIS Dataset Source
              <select
                value={selectedAisDatasetId}
                onChange={(e) => setSelectedAisDatasetId(e.target.value)}
              >
                <option value="__active__">
                  Active Fleet Observations ({vessels.length} vessels)
                </option>
                {aisDatasets.map((d) => (
                  <option key={d.dataset_id} value={d.dataset_id}>
                    CSV Archive: {d.name} ({d.valid_rows} records)
                  </option>
                ))}
              </select>
            </label>

            <label className="os-field">
              Distance Tolerance (km)
              <input
                type="number"
                min="0.5"
                max="500"
                step="0.5"
                value={distanceKm}
                onChange={(e) => setDistanceKm(Math.max(0.5, Number(e.target.value) || 5))}
              />
            </label>

            <label className="os-field">
              Time Window (minutes)
              <input
                type="number"
                min="5"
                max="10080"
                step="5"
                value={timeMin}
                onChange={(e) => setTimeMin(Math.max(5, Number(e.target.value) || 60))}
              />
            </label>

            <label className="os-field">
              MPA Buffer Radius (km)
              <input
                type="number"
                min="0"
                max="250"
                step="5"
                value={mpaBufferKm}
                onChange={(e) => setMpaBufferKm(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>

            <div className="os-form-submit">
              <button
                type="button"
                className="os-btn-primary"
                disabled={correlating || !selectedSarAnalysis}
                onClick={() => void handleRunBackendCorrelation()}
              >
                {correlating ? 'Correlating & Persisting…' : 'Run Backend Correlation'}
              </button>
            </div>
          </div>

          {apiError ? (
            <div className="os-error-banner" role="alert">
              {apiError}
            </div>
          ) : null}
          {correlating ? <LoadingState title="Running backend spatial-temporal matching…" /> : null}
        </section>
      )}

      {/* Chronological SAR + AIS Archival Replay */}
      <section className="os-card" aria-label="Historical SAR and AIS replay timeline">
        <div className="os-card-head">
          <div>
            <h3>Historical SAR + AIS Chronological Replay</h3>
            <p>
              Step across discrete archival SAR acquisitions alongside AIS observation timestamps
              (SAR imagery represents discrete satellite snapshots, not continuous live streaming).
            </p>
          </div>
          {!timelineRange ? (
            <span className="muted">Need ≥2 timestamped SAR/AIS events for timeline replay</span>
          ) : replayCursorMs === null ? (
            <button
              type="button"
              className="os-btn-secondary"
              onClick={() => setReplayCursorMs(timelineRange.min)}
            >
              Open SAR+AIS Timeline ({timelineEvents.length} events)
            </button>
          ) : (
            <button
              type="button"
              className="os-btn-ghost"
              onClick={() => {
                setReplayPlaying(false);
                setReplayCursorMs(null);
              }}
            >
              Close Replay
            </button>
          )}
        </div>

        {replayCursorMs !== null && timelineRange && (
          <div>
            <div className="os-replay-bar">
              <StatusBadge label="ARCHIVAL REPLAY" tone="warning" />
              <button
                type="button"
                className="os-btn-secondary"
                onClick={() => setReplayPlaying((p) => !p)}
              >
                {replayPlaying ? '❚❚ Pause' : '▶ Play'}
              </button>
              <input
                type="range"
                min={timelineRange.min}
                max={timelineRange.max}
                value={replayCursorMs}
                onChange={(e) => {
                  setReplayPlaying(false);
                  setReplayCursorMs(Number(e.target.value));
                }}
                aria-label="SAR and AIS replay timestamp"
              />
              <select
                value={replaySpeed}
                onChange={(e) => setReplaySpeed(Number(e.target.value))}
                aria-label="Replay speed"
              >
                <option value={60}>×60</option>
                <option value={300}>×300</option>
                <option value={900}>×900</option>
              </select>
              <span className="os-mono">
                Playback cursor: {fmtUtc(new Date(replayCursorMs).toISOString())}
              </span>
            </div>
            {visibleReplayEvents.length > 0 && (
              <ul className="os-recent-list" style={{ marginTop: '0.6rem' }}>
                {visibleReplayEvents.map((ev, i) => (
                  <li key={`${ev.kind}-${ev.ts}-${i}`} className="os-recent-item">
                    <div>
                      <strong>{ev.label}</strong>
                      <span>
                        Observed {fmtUtc(new Date(ev.ts).toISOString())} · {ev.detail}
                      </span>
                    </div>
                    <StatusBadge
                      label={ev.kind === 'sar' ? 'DISCRETE SAR SCENE' : 'AIS REPORT'}
                      tone={ev.kind === 'sar' ? 'info' : 'neutral'}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {!selectedSarAnalysis ? (
        <section className="os-card">
          <EmptyState
            title="No SAR detection dataset active"
            description="Upload & analyze a SAR image on the SAR Image Analysis page first, or load the illustrative Demo SAR Example."
            action={
              <div className="os-inline-actions">
                <button type="button" className="os-btn-primary" onClick={onGoToSar}>
                  Open SAR Image Analysis
                </button>
                <button type="button" className="os-btn-secondary" onClick={handleLoadDemoExample}>
                  Load Demo Correlation Example
                </button>
              </div>
            }
          />
        </section>
      ) : (
        <>
          <section className="os-card">
            <div className="os-toolbar-row">
              <FiltersBar
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search detection ID, vessel, MMSI, MPA…"
              >
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by match status"
                >
                  <option value="all">All match statuses</option>
                  <option value="Matched (Consistent)">Matched (Consistent)</option>
                  <option value="Unmatched SAR (Potential AIS-Dark)">
                    Unmatched SAR (Potential AIS-Dark)
                  </option>
                  <option value="Insufficient Data">Insufficient Data</option>
                </select>
              </FiltersBar>

              {!useBackendMode && (
                <div className="os-tolerance-controls">
                  <label className="os-inline-input">
                    <span>Distance (km)</span>
                    <input
                      type="number"
                      min="0.5"
                      max="500"
                      step="0.5"
                      value={distanceKm}
                      onChange={(e) => setDistanceKm(Math.max(0.5, Number(e.target.value) || 5))}
                    />
                  </label>
                  <label className="os-inline-input">
                    <span>Time window (min)</span>
                    <input
                      type="number"
                      min="5"
                      max="10080"
                      step="5"
                      value={timeMin}
                      onChange={(e) => setTimeMin(Math.max(5, Number(e.target.value) || 60))}
                    />
                  </label>
                </div>
              )}
            </div>

            <DataTable
              columns={columns}
              rows={filtered}
              rowKey={(r) => r.id}
              selectedKey={selectedRecord?.id ?? null}
              onRowClick={(r) => setSelectedRecordId(r.id)}
              emptyMessage="No correlation records match the selected filters."
            />
          </section>

          {selectedRecord && (
            <section className="os-card">
              <div className="os-card-head">
                <div>
                  <h3>Correlation Evidence — {selectedRecord.sarDetectionId}</h3>
                  <p>Spatial-temporal audit trail, MPA proximity, and investigation links</p>
                </div>
                <StatusBadge
                  label={selectedRecord.matchStatus}
                  tone={
                    selectedRecord.matchStatus === 'Matched (Consistent)'
                      ? 'success'
                      : selectedRecord.matchStatus === 'Unmatched SAR (Potential AIS-Dark)'
                        ? 'danger'
                        : 'warning'
                  }
                />
              </div>
              <p className="os-evidence-reason">{selectedRecord.reason}</p>
              {selectedRecord.mpaName && (
                <p className="os-callout-note">
                  <strong>MPA Context:</strong>{' '}
                  {selectedRecord.insideMpa
                    ? `Detection falls inside ${selectedRecord.mpaName}.`
                    : `Detection is ${selectedRecord.mpaDistanceKm?.toFixed(2) ?? '—'} km from ${selectedRecord.mpaName}.`}{' '}
                  Contextual conservation information only.
                </p>
              )}
              <div className="os-inline-actions">
                <button type="button" className="os-btn-secondary" onClick={onGoToSar}>
                  Inspect SAR Scene →
                </button>
                {selectedRecord.matchedVesselId ? (
                  <button
                    type="button"
                    className="os-btn-secondary"
                    onClick={() => onSelectVesselAndViewAis(selectedRecord.matchedVesselId!)}
                  >
                    Inspect Matched AIS Vessel →
                  </button>
                ) : null}
                {selectedRecord.matchStatus === 'Unmatched SAR (Potential AIS-Dark)' &&
                selectedSarAnalysis ? (
                  <button
                    type="button"
                    className="os-btn-primary"
                    onClick={() => onOpenSarAlerts(selectedSarAnalysis.analysisId)}
                  >
                    Open SAR Investigation Queue →
                  </button>
                ) : null}
              </div>
            </section>
          )}

          {backendMatchesSelectedSar &&
            activeCorrelationRun?.unmatched_ais_in_scene &&
            activeCorrelationRun.unmatched_ais_in_scene.length > 0 && (
              <section className="os-card">
                <div className="os-card-head">
                  <div>
                    <h3>
                      AIS Observations Inside Scene Without SAR Match (
                      {activeCorrelationRun.unmatched_ais_in_scene.length})
                    </h3>
                    <p>
                      Vessels reporting AIS within scene bounds &amp; time window that did not match a
                      SAR detection (small/wooden hull, sea state, or timestamp offset).
                    </p>
                  </div>
                </div>
                <ul className="os-recent-list">
                  {activeCorrelationRun.unmatched_ais_in_scene.map((ua, i) => (
                    <li key={`${ua.mmsi ?? ua.vessel_name ?? i}`} className="os-recent-item">
                      <div>
                        <strong>
                          {ua.vessel_name ?? 'Unnamed'} {ua.mmsi ? `(MMSI ${ua.mmsi})` : ''}
                        </strong>
                        <span>
                          {fmtPos(ua.latitude, ua.longitude)} · {fmtUtc(ua.observed_at)} (dt{' '}
                          {ua.time_delta_minutes} min)
                        </span>
                      </div>
                      <StatusBadge label="AIS Only" tone="neutral" />
                    </li>
                  ))}
                </ul>
              </section>
            )}
        </>
      )}
    </div>
  );
}
