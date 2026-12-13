import ResearchNavigation from './ResearchNavigation';
import benchmark from '../data/historicalBenchmark.json';
import adaptionHistoricalDraft from '../data/adaptionHistoricalDraft.json';
import { archivedDraftMatches } from '../data/archivedDraftMatches';
import AcademicReportControls from './AcademicReportControls';
import ArchivedThreeModelReport from './ArchivedThreeModelReport';
import BenchmarkUncertainty from './BenchmarkUncertainty';
import './historicalBenchmark.css';

const pct = (value: number) => (value * 100).toFixed(2) + '%';
const integer = (value: number) => value.toLocaleString('en-US');
const metricLabels = [
  ['Accuracy', benchmark.metrics.accuracy],
  ['Precision', benchmark.metrics.precision],
  ['Recall', benchmark.metrics.recall],
  ['F1 score', benchmark.metrics.f1],
  ['False-positive rate', benchmark.metrics.fpr],
] as const;

function exportBenchmark() {
  const blob = new Blob([JSON.stringify(benchmark, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'starforge-historical-benchmark.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function HistoricalBenchmark() {
  const [[tn, fp], [fn, tp]] = benchmark.matrix;
  const back = new URLSearchParams(window.location.search);
  back.delete('view');
  return (
    <main className="historical-benchmark" aria-labelledby="historical-title">
      <ResearchNavigation view="historical" status="Fixed archived results"/>
      <header className="hb-header">
        <div><p className="hb-kicker">STARFORGE / Research archive</p><h1 id="historical-title">Historical model evaluation</h1></div>
        <a className="hb-button" href={window.location.pathname + (back.size ? '?' + back.toString() : '')}>Back to dashboard</a>
      </header>
      <p className="hb-warning"><strong>HISTORICAL ONLY — NOT LIVE</strong><br />These are fixed, previously reproduced image-classification results. They are not current vessel observations, AIS assessments or confirmed violations.</p>
      <section aria-labelledby="hb-results">
        <h2 id="hb-results">Measured performance</h2>
        <p>{benchmark.dataset} · {integer(benchmark.correct)} correct / {integer(benchmark.samples)} held-out samples</p>
        <div className="hb-metrics">{metricLabels.map(([label, value]) => <article key={label}><span>{label}</span><strong>{pct(value)}</strong></article>)}</div>
      </section>
      <ArchivedThreeModelReport />
      <BenchmarkUncertainty />
      <section aria-labelledby="hb-visual">
        <h2 id="hb-visual">Historical observation breakdown</h2>
        <p>Archived image-chip labels, not counts of unique vessels or current traffic.</p>
        <div className="hb-observation-bars">
          {([['No ship', tn + fp], ['Ship', fn + tp]] as const).map(([label, count]) => <div key={label}>
            <div className="hb-bar-label"><strong>{label}</strong><span>{integer(count)} / {integer(benchmark.samples)} ({pct(count / benchmark.samples)})</span></div>
            <div className="hb-bar-track" aria-hidden="true"><div style={{width: pct(count / benchmark.samples)}} /></div>
          </div>)}
        </div>
        <p>No geographic positions or observation times are available in this aggregate report. Geographic coverage and observation freshness cannot be inferred.</p>
        <a className="hb-button" href="?view=ships">Open illustrative 3D vessel studio</a>
        <p>Generic 3D models illustrate vessel geometry only; they are not matched to the archived images.</p>
      </section>

      <div className="hb-grid">
        <section aria-labelledby="hb-matrix">
          <h2 id="hb-matrix">Confusion matrix</h2>
          <table><caption>Rows: actual class; columns: predicted class</caption><thead><tr><th scope="col">Actual</th><th scope="col">No ship</th><th scope="col">Ship</th></tr></thead><tbody>
            <tr><th scope="row">No ship</th><td className="hb-correct">{tn}</td><td>{fp}</td></tr>
            <tr><th scope="row">Ship</th><td className="hb-error">{fn}</td><td className="hb-correct">{tp}</td></tr>
          </tbody></table>
          <p>False positives: {fp}. False negatives: {fn}. These are historical binary classifications, not human-reviewed maritime violations.</p>
        </section>
        <section aria-labelledby="hb-review">
          <h2 id="hb-review">Review outcomes and uncertainty</h2>
          <dl><dt>Reproduced binary predictions</dt><dd>{benchmark.matchedPredictions}/{benchmark.samples}</dd>
          <dt>Reproduced review decisions</dt><dd>{benchmark.matchedReviewDecisions}/{benchmark.samples}</dd>
          <dt>Abstentions</dt><dd>{benchmark.abstentions}</dd>
          <dt>Misclassifications</dt><dd>{benchmark.errors}</dd>
          <dt>Errors missed by abstention</dt><dd className="hb-error">{benchmark.errorsNotAbstained}</dd></dl>
          <p>Abstention is not a calibrated guarantee of correctness.</p>
        </section>
        <section aria-labelledby="hb-split">
          <h2 id="hb-split">Dataset separation</h2>
          <dl><dt>Training images</dt><dd>{integer(benchmark.trainingSamples)}</dd>
          <dt>Training scene IDs</dt><dd>{benchmark.trainingScenes}</dd>
          <dt>Holdout scene IDs</dt><dd>{benchmark.holdoutScenes}</dd>
          <dt>Shared scene IDs</dt><dd>{benchmark.sharedSceneIds}</dd>
          <dt>Exact duplicate images across splits</dt><dd>{benchmark.sharedExactImages}</dd></dl>
          <p>Scene-ID independence is verified; geographic independence remains unverified.</p>
        </section>
        <section aria-labelledby="hb-source">
          <h2 id="hb-source">Provenance and runtime</h2>
          <p>Recorded CPU latency: {benchmark.latencyMs[0].toFixed(2)} ms median / {benchmark.latencyMs[1].toFixed(2)} ms p95, on the original verification hardware. Not a measurement on this device.</p>
          <p>Source commit: <code>{benchmark.sourceCommit.slice(0, 7)}</code></p>
          <ul>{benchmark.reportPaths.map(path => <li key={path}><a href={'https://github.com/HIMANEESH-REDDY/GUARDIANS-OF-THE-GULF/blob/' + benchmark.sourceCommit + '/' + path}>{path.split('/').pop()}</a></li>)}</ul>
          <button className="hb-button" type="button" onClick={exportBenchmark}>Export aggregate JSON</button>
        </section>
      </div>
      <section aria-labelledby="hb-adaption">
        <h2 id="hb-adaption">Adaption | Archived research report</h2>
        <p><strong>Saved cloud-generated draft; not a new evaluation.</strong> External generalization and geographic independence are not certified by this draft.</p>
        {archivedDraftMatches(benchmark, adaptionHistoricalDraft) ? <>
          <p>Archived sample count, source commit and five structured metrics match. This check does not independently verify the report prose.</p>
          <p>{adaptionHistoricalDraft.text}</p>
          <p>Provider: {adaptionHistoricalDraft.provider} | Model: {adaptionHistoricalDraft.model}. No new API call or local language model is required.</p>
        </> : <p role="alert">Saved draft withheld: its provenance or metric metadata does not match the archived benchmark.</p>}
        <AcademicReportControls />
      </section>
      <section aria-labelledby="hb-limits"><h2 id="hb-limits">Limitations / pending validation</h2><ul>{benchmark.limitations.map(item => <li key={item}>{item}</li>)}</ul></section>
    </main>
  );
}
