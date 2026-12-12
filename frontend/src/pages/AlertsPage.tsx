import { useMemo, useState } from 'react';
import { AlertCard, REVIEW_STATUS_LABELS } from '../components/alerts/AlertCard';
import { buildReportJson, buildReportText } from '../components/Panels';
import { EmptyState } from '../components/ui/EmptyState';
import { FiltersBar } from '../components/ui/FiltersBar';
import { StatusBadge } from '../components/ui/StatusBadge';
import { fmtPos, fmtUtc } from '../format';
import { fetchCombinedReportExport } from '../services/fusionApi';
import type {
  CorrelationRecord,
  DisplayVessel,
  MpaMetadata,
  ReviewItem,
  SarAnalysisResult,
  VesselObservation,
} from '../types';

interface AlertsPageProps {
  reviews: ReviewItem[];
  vesselsById: Map<string, VesselObservation>;
  selectedDisplay: DisplayVessel | null;
  selectedAlertId: string | null;
  onSelectAlert: (id: string) => void;
  onUpdateReview: (id: string, patch: Partial<ReviewItem>) => void;
  onInspectVessel: (vesselId: string) => void;
  onInspectSarScene: (sarAnalysisId: string) => void;
  apiBaseUrl: string;
  sarAnalyses: SarAnalysisResult[];
  correlationRecords: CorrelationRecord[];
  mpaMetadata: MpaMetadata | null;
  refMs: number;
  modeLabel: string;
  replayTime: string | null;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AlertsPage({
  reviews,
  vesselsById,
  selectedDisplay,
  selectedAlertId,
  onSelectAlert,
  onUpdateReview,
  onInspectVessel,
  onInspectSarScene,
  apiBaseUrl,
  sarAnalyses,
  correlationRecords,
  mpaMetadata,
  refMs,
  modeLabel,
  replayTime,
}: AlertsPageProps) {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'ais' | 'sar'>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [riskFilter, setRiskFilter] = useState('all');
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [savedNotice, setSavedNotice] = useState('');
  const [reportPreviewOpen, setReportPreviewOpen] = useState(false);
  const [backendReportPreview, setBackendReportPreview] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reviews.filter((r) => {
      const src = r.sourceType ?? 'ais';
      if (sourceFilter !== 'all' && src !== sourceFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      const conf = r.confidence ?? 0;
      if (riskFilter === 'high' && conf < 0.7) return false;
      if (riskFilter === 'medium' && (conf < 0.35 || conf >= 0.7)) return false;
      if (riskFilter === 'low' && conf >= 0.35) return false;
      const vName = r.vesselId ? vesselsById.get(r.vesselId)?.name ?? '' : '';
      if (
        q &&
        !`${r.id} ${r.summary} ${r.vesselId ?? ''} ${vName} ${r.sarAnalysisId ?? ''} ${r.mpaName ?? ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [reviews, sourceFilter, statusFilter, kindFilter, riskFilter, search, vesselsById]);

  const active =
    reviews.find((r) => r.id === selectedAlertId) ?? filtered[0] ?? reviews[0] ?? null;

  const activeVessel = active?.vesselId ? vesselsById.get(active.vesselId) ?? null : null;
  const activeSar =
    (active?.sarAnalysisId
      ? sarAnalyses.find((s) => s.analysisId === active.sarAnalysisId)
      : undefined) ??
    sarAnalyses[0] ??
    null;

  const reportVessel = activeVessel ?? selectedDisplay?.obs ?? null;
  const reportDisplay: DisplayVessel | null = activeVessel
    ? {
        obs: activeVessel,
        latitude: activeVessel.latitude,
        longitude: activeVessel.longitude,
        interpolated: false,
      }
    : selectedDisplay;

  const linkedReviews = reportVessel
    ? reviews.filter((r) => r.vesselId === reportVessel.id || (activeSar && r.sarAnalysisId === activeSar.analysisId))
    : active
      ? [active]
      : [];

  const reportText = useMemo(
    () =>
      buildReportText({
        vessel: reportVessel,
        display: reportDisplay,
        reviews: linkedReviews,
        refMs,
        modeLabel,
        replayTime,
        sarAnalysis: activeSar,
        correlationRecords,
        mpaMetadata,
      }),
    [reportVessel, reportDisplay, linkedReviews, refMs, modeLabel, replayTime, activeSar, correlationRecords, mpaMetadata],
  );

  const reportJson = useMemo(
    () =>
      buildReportJson({
        vessel: reportVessel,
        display: reportDisplay,
        reviews: linkedReviews,
        refMs,
        modeLabel,
        replayTime,
        sarAnalysis: activeSar,
        correlationRecords,
        mpaMetadata,
      }),
    [reportVessel, reportDisplay, linkedReviews, refMs, modeLabel, replayTime, activeSar, correlationRecords, mpaMetadata],
  );

  const currentNotes = active ? (draftNotes[active.id] ?? active.notes ?? '') : '';

  const saveReviewNotes = (reviewId: string, notes: string) => {
    onUpdateReview(reviewId, { notes });
    setSavedNotice('Analyst notes saved.');
    window.setTimeout(() => setSavedNotice(''), 2500);
  };

  const handleOpenPreview = async () => {
    setReportPreviewOpen(true);
    setBackendReportPreview(null);
    if (!apiBaseUrl.trim()) return;
    try {
      const res = await fetchCombinedReportExport(apiBaseUrl, {
        format: 'txt',
        vesselId: reportVessel?.id,
        sarAnalysisId: activeSar?.analysisId,
        correlationRunId: active?.correlationRunId,
      });
      setBackendReportPreview(res.content);
    } catch {
      /* keep client-rendered combined draft if backend unreachable */
    }
  };

  const handleDownloadBackendOrFallback = async (fmt: 'txt' | 'json' | 'csv') => {
    if (apiBaseUrl.trim()) {
      setExportBusy(true);
      try {
        const res = await fetchCombinedReportExport(apiBaseUrl, {
          format: fmt,
          vesselId: reportVessel?.id,
          sarAnalysisId: activeSar?.analysisId,
          correlationRunId: active?.correlationRunId,
        });
        downloadFile(res.filename, res.content, res.mime);
        return;
      } catch {
        /* fallback cleanly if offline or demo */
      } finally {
        setExportBusy(false);
      }
    }
    if (fmt === 'json') downloadFile('oceansentinel-report.json', reportJson, 'application/json');
    else downloadFile('oceansentinel-report.txt', reportText, 'text/plain');
  };

  return (
    <div className="os-page">
      <section className="os-banner-info">
        <div>
          <span className="os-eyebrow">UNIFIED AIS + SAR + MPA INVESTIGATION</span>
          <h2>Alerts &amp; Investigation Queue</h2>
          <p>
            Unified human-in-the-loop review queue combining AIS behavioral anomalies, unmatched
            SAR (Potential AIS-Dark) detections, and MPA contextual proximity findings. No single
            flag proves illegal activity without analyst verification.
          </p>
        </div>
        <div className="os-banner-actions">
          <button type="button" className="os-btn-secondary" onClick={() => void handleOpenPreview()}>
            Preview Combined Report
          </button>
          <button
            type="button"
            className="os-btn-primary"
            disabled={exportBusy}
            onClick={() => void handleDownloadBackendOrFallback('txt')}
          >
            Download .txt Report
          </button>
        </div>
      </section>

      <section className="os-card">
        <FiltersBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search alert ID, summary, vessel, SAR ID, MPA…"
        >
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | 'ais' | 'sar')}
            aria-label="Filter by source type"
          >
            <option value="all">All sources ({reviews.length})</option>
            <option value="ais">AIS Behavioral</option>
            <option value="sar">SAR Correlation / MPA</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by review status"
          >
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="reviewing">Under review</option>
            <option value="escalated">Escalated</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">False positive</option>
          </select>

          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            aria-label="Filter by alert category"
          >
            <option value="all">All categories</option>
            <option value="reporting_gap">Reporting gap</option>
            <option value="inconsistent_observation">Inconsistent / Potential AIS-Dark</option>
            <option value="other">MPA / Other</option>
          </select>

          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            aria-label="Filter by risk score"
          >
            <option value="all">All risk levels</option>
            <option value="high">High (≥70%)</option>
            <option value="medium">Medium (35–69%)</option>
            <option value="low">Low (&lt;35%)</option>
          </select>
        </FiltersBar>

        {reviews.length === 0 ? (
          <EmptyState
            title="No review items in queue"
            description="Run AIS behavioral scoring or backend SAR-AIS correlation to queue anomalies."
          />
        ) : (
          <div className="os-alerts-split">
            <div className="os-alerts-list-col">
              {filtered.length === 0 ? (
                <EmptyState
                  title="No matching alerts"
                  description="Clear or adjust filters to inspect other review items."
                />
              ) : (
                filtered.map((r) => (
                  <AlertCard
                    key={r.id}
                    review={r}
                    vessel={r.vesselId ? vesselsById.get(r.vesselId) : undefined}
                    selected={active?.id === r.id}
                    onSelect={() => onSelectAlert(r.id)}
                  />
                ))
              )}
            </div>

            <div className="os-alert-detail-col">
              {!active ? (
                <EmptyState
                  title="Select an alert"
                  description="Choose an item from the queue to review evidence and update status."
                />
              ) : (
                <div className="os-alert-investigation">
                  <div className="os-detail-header">
                    <div>
                      <span className="os-eyebrow">
                        {(active.sourceType ?? 'ais').toUpperCase()} ALERT · {active.id}
                      </span>
                      <h3>
                        {active.sourceType === 'sar'
                          ? active.kind === 'other'
                            ? 'MPA Contextual Proximity Review'
                            : 'SAR Potential AIS-Dark Review'
                          : active.kind === 'reporting_gap'
                            ? 'AIS Reporting Gap Review'
                            : 'Inconsistent Observation Review'}
                      </h3>
                    </div>
                    <div className="os-recent-badges">
                      {active.synthetic ? <StatusBadge label="DEMO" tone="demo" /> : null}
                      <StatusBadge
                        label={REVIEW_STATUS_LABELS[active.status]}
                        tone={
                          active.status === 'escalated'
                            ? 'danger'
                            : active.status === 'resolved'
                              ? 'success'
                              : active.status === 'reviewing'
                                ? 'info'
                                : active.status === 'new'
                                  ? 'warning'
                                  : 'neutral'
                        }
                      />
                    </div>
                  </div>

                  <p className="os-evidence-reason">{active.summary}</p>

                  <dl className="os-kv-list">
                    <div>
                      <dt>Observed at</dt>
                      <dd>{fmtUtc(active.observedAt)}</dd>
                    </div>
                    <div>
                      <dt>Source</dt>
                      <dd>{active.source}</dd>
                    </div>
                    <div>
                      <dt>Linked vessel</dt>
                      <dd>
                        {activeVessel
                          ? `${activeVessel.name ?? activeVessel.id} (${activeVessel.mmsi ?? 'No MMSI'})`
                          : active.vesselId ?? 'Not linked'}
                      </dd>
                    </div>
                    {active.sarAnalysisId && (
                      <div>
                        <dt>Linked SAR scene / det</dt>
                        <dd className="os-mono">
                          {active.sarAnalysisId} · {active.sarDetectionId ?? '—'}
                        </dd>
                      </div>
                    )}
                    {typeof active.latitude === 'number' && typeof active.longitude === 'number' && (
                      <div>
                        <dt>Coordinates</dt>
                        <dd className="os-mono">{fmtPos(active.latitude, active.longitude)}</dd>
                      </div>
                    )}
                    {active.mpaName && (
                      <div>
                        <dt>MPA overlap / proximity</dt>
                        <dd>{active.mpaName} (contextual)</dd>
                      </div>
                    )}
                    {typeof active.confidence === 'number' && (
                      <div>
                        <dt>Confidence / score</dt>
                        <dd>{Math.round(active.confidence * 100)}% (requires verification)</dd>
                      </div>
                    )}
                  </dl>

                  {active.alternativeExplanations?.length ? (
                    <div className="os-callout-note">
                      <strong>Alternative Explanations</strong>
                      <ul className="os-bullet-list">
                        {active.alternativeExplanations.map((alt) => (
                          <li key={alt}>{alt}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="os-callout-note">
                    <strong>Evidence References</strong>
                    <ul className="os-bullet-list">
                      {active.evidenceRefs.map((ref) => (
                        <li key={ref} className="os-mono">
                          {ref}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {active.auditHistory && active.auditHistory.length > 0 && (
                    <div className="os-callout-note">
                      <strong>Persisted Audit History ({active.auditHistory.length})</strong>
                      <ul className="os-bullet-list">
                        {active.auditHistory.slice(0, 6).map((h, i) => (
                          <li key={i}>
                            <span className="os-mono">{fmtUtc(h.created_at)}</span> ·{' '}
                            <strong>{h.action}</strong> ({h.status})
                            {h.note ? ` — ${h.note}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="os-review-controls">
                    <label className="os-field">
                      Review Status
                      <select
                        value={active.status}
                        onChange={(e) => {
                          onUpdateReview(active.id, {
                            status: e.target.value as ReviewItem['status'],
                          });
                          setSavedNotice('Status persisted to SQLite.');
                          window.setTimeout(() => setSavedNotice(''), 2000);
                        }}
                        aria-label="Update review status"
                      >
                        <option value="new">New</option>
                        <option value="reviewing">Under review</option>
                        <option value="escalated">Escalated</option>
                        <option value="resolved">Resolved</option>
                        <option value="dismissed">False positive</option>
                      </select>
                    </label>

                    <label className="os-field">
                      Analyst Notes
                      <textarea
                        rows={4}
                        value={currentNotes}
                        onChange={(e) =>
                          setDraftNotes((prev) => ({ ...prev, [active.id]: e.target.value }))
                        }
                        placeholder="Record verification steps, SAR visual review, MPA context, or resolution rationale…"
                      />
                    </label>

                    <div className="os-inline-actions">
                      <button
                        type="button"
                        className="os-btn-primary"
                        onClick={() => saveReviewNotes(active.id, currentNotes)}
                      >
                        Save Review Notes
                      </button>
                      {active.vesselId ? (
                        <button
                          type="button"
                          className="os-btn-secondary"
                          onClick={() => onInspectVessel(active.vesselId!)}
                        >
                          Inspect Vessel on AIS Map
                        </button>
                      ) : null}
                      {active.sarAnalysisId ? (
                        <button
                          type="button"
                          className="os-btn-secondary"
                          onClick={() => onInspectSarScene(active.sarAnalysisId!)}
                        >
                          Open Linked SAR Scene
                        </button>
                      ) : null}
                      {savedNotice ? <span className="os-saved-msg">{savedNotice}</span> : null}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {reportPreviewOpen && (
        <div className="modal-backdrop" onClick={() => setReportPreviewOpen(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Combined maritime investigation report"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>Combined AIS + SAR + MPA Investigation Report</h2>
              <button type="button" onClick={() => setReportPreviewOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <pre>{backendReportPreview ?? reportText}</pre>
            <div className="detail-actions">
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => void handleDownloadBackendOrFallback('txt')}
              >
                Download .txt
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => void handleDownloadBackendOrFallback('json')}
              >
                Download .json
              </button>
              {apiBaseUrl.trim() ? (
                <button
                  type="button"
                  disabled={exportBusy}
                  onClick={() => void handleDownloadBackendOrFallback('csv')}
                >
                  Download .csv
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
