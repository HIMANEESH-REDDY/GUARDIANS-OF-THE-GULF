import { useEffect, useMemo, useState } from 'react';
import {
  askIntelligence,
  fetchCapabilities,
  runIntelligenceDemo,
  submitIntelligenceReportJob,
  waitForReportJob,
  type Capabilities,
  type DemoResponse,
  type FusionCandidate,
  type IntelligenceAnswer,
} from '../data/intelligence';
import './intelligence.css';

interface Props {
  apiBase: string;
  selectedVesselId: string | null;
  selectedVesselName?: string;
}

function pct(value: number, min: number, max: number): number {
  if (max <= min) return 50;
  return ((value - min) / (max - min)) * 100;
}

function scorePct(score: number): string {
  return `${Math.round(score * 100)}%`;
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function SceneMap({ demo }: { demo: DemoResponse }) {
  const bounds = demo.scene.bounds;
  const statusByCandidate = useMemo(() => {
    const map = new Map<string, FusionCandidate>();
    for (const item of demo.fusion.candidates) map.set(item.candidate_id, item);
    return map;
  }, [demo]);
  const dots = demo.sar.candidates
    .filter((c) => typeof c.latitude === 'number' && typeof c.longitude === 'number')
    .map((c) => {
      const fusion = statusByCandidate.get(c.id);
      return {
        id: c.id,
        x: pct(c.longitude as number, bounds.west, bounds.east),
        y: 100 - pct(c.latitude as number, bounds.south, bounds.north),
        status: fusion?.status ?? 'unmatched',
        label: `${c.id} · ${c.length_m ?? '?'} m · ${fusion?.status ?? 'unmatched'}`,
      };
    });
  return (
    <svg className="intel-map" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Synthetic SAR candidate positions and correlation status">
      <rect x="0" y="0" width="100" height="100" />
      {dots.map((dot) => (
        <circle key={dot.id} cx={dot.x} cy={dot.y} r={2.1} className={`intel-dot intel-dot-${dot.status}`}>
          <title>{dot.label}</title>
        </circle>
      ))}
    </svg>
  );
}

export default function IntelligencePanel({ apiBase, selectedVesselId, selectedVesselName }: Props) {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [demo, setDemo] = useState<DemoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [question, setQuestion] = useState('What does the evidence support, and what remains unresolved?');
  const [answer, setAnswer] = useState<IntelligenceAnswer | null>(null);
  const [answerScope, setAnswerScope] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  useEffect(() => {
    if (!apiBase) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      fetchCapabilities(apiBase, controller.signal),
      runIntelligenceDemo(apiBase, controller.signal),
    ])
      .then(([caps, scene]) => {
        if (controller.signal.aborted) return;
        setCapabilities(caps);
        setDemo(scene);
        setAnswer(scene.answer);
        setAnswerScope('Synthetic demo scene');
        setReport(scene.report_markdown);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Intelligence API unavailable');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [apiBase, reload]);

  async function ask() {
    if (!apiBase || !question.trim()) return;
    setAskBusy(true);
    setError(null);
    try {
      const scope = selectedVesselId ? `Vessel ${selectedVesselName ?? selectedVesselId}` : 'Synthetic demo scene';
      const result = await askIntelligence(apiBase, {
        question: question.trim(),
        vesselId: selectedVesselId ?? undefined,
        demoCase: selectedVesselId ? undefined : demo?.case,
      });
      setAnswer(result.answer);
      setAnswerScope(scope);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reasoning request failed');
    } finally {
      setAskBusy(false);
    }
  }

  async function makeReport() {
    if (!apiBase) return;
    setReportBusy(true);
    setError(null);
    try {
      const job = await submitIntelligenceReportJob(apiBase, {
        vesselId: selectedVesselId ?? undefined,
        demoCase: selectedVesselId ? undefined : demo?.case,
      });
      const result = await waitForReportJob(apiBase, job);
      setReport(result.markdown);
      downloadText(`${result.case_id}-report.md`, result.markdown);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report request failed');
    } finally {
      setReportBusy(false);
    }
  }

  if (!apiBase) {
    return (
      <div className="panel intel-panel">
        <p className="workspace-kicker">STARFORGE intelligence</p>
        <h2>Evidence engines</h2>
        <p className="hint">
          Set <code>VITE_MARITIME_API_URL</code> to the FastAPI backend to run the SAR, AIS and
          correlation engines. Without a backend this panel has no evidence to show — it never
          invents any.
        </p>
      </div>
    );
  }

  const fusion = demo?.fusion;
  const topEvidence = demo?.case.evidence.slice(0, 6) ?? [];

  return (
    <div className="panel intel-panel">
      <p className="workspace-kicker">STARFORGE intelligence</p>
      <h2>Evidence engines</h2>
      <p className="hint">
        Deterministic detection and rules produce the evidence. The optional LLM only explains
        it and must cite evidence IDs. Scores are heuristic, not probabilities.
      </p>

      <div className="intel-chips" aria-label="Engine status">
        <span className="intel-chip">SAR · CFAR</span>
        <span className="intel-chip">AIS · rules</span>
        <span className="intel-chip">Fusion · deterministic</span>
        <span className={`intel-chip ${capabilities?.llm.mode === 'llm' ? 'intel-chip-on' : ''}`}>
          LLM · {capabilities?.llm.mode ?? 'rules'}
        </span>
      </div>

      <div className="intel-actions">
        <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading}>
          {loading ? 'Running pipeline…' : 'Run demo pipeline'}
        </button>
        {selectedVesselId && <span className="intel-scope">Selected: {selectedVesselName ?? selectedVesselId}</span>}
      </div>

      {error && <p className="intel-error" role="alert">{error}</p>}

      {demo && (
        <>
          <div className="intel-stats">
            <div><strong>{demo.sar.candidates.length}</strong><span>SAR candidates</span></div>
            <div><strong>{demo.ais.alerts.length}</strong><span>AIS alerts</span></div>
            <div><strong>{fusion?.matched_candidates ?? 0}</strong><span>matched</span></div>
            <div><strong>{fusion?.unmatched_candidates ?? 0}</strong><span>unmatched</span></div>
          </div>
          <p className="intel-demo-note">
            DEMO — synthetic SAR scene and AIS tracks. Not Sentinel-1 imagery, not live traffic.
          </p>

          <SceneMap demo={demo} />

          <details className="intel-section" open>
            <summary>SAR candidates ({demo.sar.candidates.length})</summary>
            <ul className="intel-list">
              {demo.sar.candidates.map((candidate) => (
                <li key={candidate.id}>
                  <div className="intel-row">
                    <span className="intel-id">{candidate.id}</span>
                    <span className="intel-score">{scorePct(candidate.evidence_score)}</span>
                  </div>
                  <p>
                    {candidate.length_m?.toFixed(0) ?? '?'} m · axis {candidate.heading_deg?.toFixed(0) ?? '?'}° ·
                    SNR {candidate.peak_snr.toFixed(1)}
                  </p>
                  <p className="intel-ref">{candidate.evidence_id}</p>
                </li>
              ))}
            </ul>
          </details>

          <details className="intel-section">
            <summary>AIS alerts ({demo.ais.alerts.length})</summary>
            <ul className="intel-list">
              {demo.ais.alerts.map((alert) => (
                <li key={alert.id}>
                  <div className="intel-row">
                    <span className={`intel-sev intel-sev-${alert.severity}`}>{alert.severity}</span>
                    <span className="intel-score">{scorePct(alert.evidence_score)}</span>
                  </div>
                  <p><strong>{alert.rule}</strong> · {alert.vessel_id}</p>
                  <p>{alert.summary}</p>
                  <p className="intel-ref">{alert.evidence_id}</p>
                </li>
              ))}
            </ul>
          </details>

          <details className="intel-section">
            <summary>SAR/AIS correlation ({demo.fusion.candidates.length})</summary>
            <ul className="intel-list">
              {demo.fusion.candidates.map((item) => (
                <li key={item.evidence_id}>
                  <div className="intel-row">
                    <span className={`intel-status intel-status-${item.status}`}>{item.status}</span>
                    <span className="intel-score">{scorePct(item.evidence_score)}</span>
                  </div>
                  <p>{item.explanation}</p>
                  {item.in_protected_area && <p className="intel-warn">Inside: {item.protected_area_names.join(', ')}</p>}
                  <p className="intel-ref">{item.evidence_id}</p>
                </li>
              ))}
            </ul>
          </details>

          <details className="intel-section">
            <summary>Evidence register ({demo.case.evidence.length})</summary>
            <ul className="intel-list intel-evidence">
              {topEvidence.map((item) => (
                <li key={item.id}>
                  <div className="intel-row">
                    <span className="intel-id">{item.id}</span>
                    <span className="intel-score">{scorePct(item.score)}</span>
                  </div>
                  <p>{item.summary}</p>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}

      <section className="intel-ask">
        <label htmlFor="intel-question">Ask about the evidence</label>
        <textarea
          id="intel-question"
          rows={3}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={2000}
        />
        <div className="intel-actions">
          <button type="button" onClick={() => void ask()} disabled={askBusy || !question.trim()}>
            {askBusy ? 'Reasoning…' : selectedVesselId ? 'Investigate selected vessel' : 'Ask about demo'}
          </button>
          <button type="button" onClick={() => void makeReport()} disabled={reportBusy}>
            {reportBusy ? 'Building report…' : 'Generate report'}
          </button>
        </div>
      </section>

      {answer && (
        <section className="intel-answer" aria-live="polite">
          <div className="intel-row">
            <h3>Assessment</h3>
            <span className="intel-mode">{answer.mode === 'llm' ? 'LLM cited' : 'rules fallback'}</span>
          </div>
          {answerScope && <p className="intel-ref">{answerScope}</p>}
          <p>{answer.answer}</p>
          {answer.key_findings.length > 0 && (
            <>
              <h4>Key findings</h4>
              <ul>{answer.key_findings.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </>
          )}
          {answer.alternative_explanations.length > 0 && (
            <>
              <h4>Alternative explanations</h4>
              <ul>{answer.alternative_explanations.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </>
          )}
          {answer.missing_evidence.length > 0 && (
            <>
              <h4>Missing evidence</h4>
              <ul>{answer.missing_evidence.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </>
          )}
          <p className="intel-disclaimer">{answer.disclaimer}</p>
        </section>
      )}

      {report && (
        <details className="intel-section">
          <summary>Intelligence report</summary>
          <pre className="intel-report">{report}</pre>
          <button type="button" onClick={() => downloadText('starforge-intelligence-report.md', report)}>
            Download .md
          </button>
        </details>
      )}
    </div>
  );
}
