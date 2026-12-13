import { useState } from 'react';
import ResearchNavigation, {type ResearchView} from './ResearchNavigation';
import benchmark from '../data/historicalBenchmark.json';
import './researchOverview.css';

const pct = (value: number) => (value * 100).toFixed(2) + '%';
const number = (value: number) => value.toLocaleString('en-US');

export default function ResearchOverview() {
  const [expanded, setExpanded] = useState(true);
  const href = (view: ResearchView) => { const params = new URLSearchParams(location.search); params.set('view', view); return '?' + params.toString(); };
  const [[tn, fp], [fn, tp]] = benchmark.matrix;
  const distribution = [['No ship', tn + fp], ['Ship', fn + tp]] as const;
  return <main className={'sf-overview' + (expanded ? '' : ' sf-overview-collapsed')} aria-labelledby="sf-title">
    <div className="sf-overview-rail" id="sf-overview-navigation" hidden={!expanded}>
      <ResearchNavigation view="overview" status="Historical research"/>
      <p className="sf-rail-note">Civilian research<br/>Offline evidence workspace</p>
    </div>
    <div className="sf-overview-content">
      <header className="sf-overview-top">
        <button className="sf-overview-toggle" type="button" aria-controls="sf-overview-navigation" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? 'Hide navigation' : 'Show navigation'}</button>
        <span className="sf-mode"><span aria-hidden="true"/>Historical research mode</span>
        <span className="sf-top-label">Frozen evaluation / read only</span>
      </header>
      <div className="sf-overview-body">
        <div className="sf-title-row"><div><p className="sf-kicker">STARFORGE / MARITIME EVIDENCE INTELLIGENCE</p><h1 id="sf-title">Evidence overview<span>.</span></h1><p>Explore documented historical optical image classification and its limitations.</p></div><div className="sf-title-actions"><a className="sf-action" href="?feed=demo">Open 3D demonstration map</a><a className="sf-action sf-secondary" href={href('historical')}>Open benchmark</a></div></div>
        <section className="sf-map-launch" aria-labelledby="sf-map-title">
          <div><p className="sf-kicker">VISUAL WORKSPACE / SIMULATED</p><h2 id="sf-map-title">Explore ships on the ocean map</h2><p>Open the existing map with fictional demonstration vessels and representative 3D models. Historical benchmark results are separate; they do not identify the displayed vessels.</p></div>
          <a className="sf-action sf-secondary" href="?feed=demo">Launch synthetic map</a>
        </section>
        <div className="sf-summary" aria-label="Recorded evaluation summary">
          <div><span>Imagery</span><strong>Optical archive</strong><small>80 × 80 image chips</small></div>
          <div><span>Held-out samples</span><strong data-benchmark-samples>{number(benchmark.samples)}</strong><small>{number(benchmark.holdoutScenes)} distinct scene IDs</small></div>
          <div><span>Recorded accuracy</span><strong data-benchmark-accuracy>{pct(benchmark.metrics.accuracy)}</strong><small>{number(benchmark.correct)} correct / {number(benchmark.samples)}</small></div>
        </div>
        <div className="sf-overview-grid">
          <section className="sf-visual" aria-labelledby="sf-visual-title">
            <div className="sf-visual-top"><div><p className="sf-kicker">01 / ARCHIVE VISUALIZATION</p><h2 id="sf-visual-title">Historical sample composition</h2></div><span>AGGREGATE ONLY</span></div>
            <div className="sf-matrix-visual">
              <div className="sf-matrix-heading"><span>Confusion matrix</span><small>Frozen holdout / image chips</small></div>
              <table className="sf-matrix"><caption className="sr-only">Recorded predicted and actual classes</caption><thead><tr><th scope="col">Actual / predicted</th><th scope="col">No ship</th><th scope="col">Ship</th></tr></thead><tbody><tr><th scope="row">No ship</th><td className="sf-correct"><strong>{number(tn)}</strong><small>True negative</small></td><td className="sf-error"><strong>{number(fp)}</strong><small>False positive</small></td></tr><tr><th scope="row">Ship</th><td className="sf-error"><strong>{number(fn)}</strong><small>False negative</small></td><td className="sf-correct"><strong>{number(tp)}</strong><small>True positive</small></td></tr></tbody></table>
              <p className="sf-matrix-caption">Measured aggregate counts, not geographic observations or current vessels.</p>
            </div>
            <div className="sf-distribution">
              {distribution.map(([label, count]) => <div key={label}><div className="sf-distribution-label"><span>{label}</span><strong>{number(count)} / {number(benchmark.samples)}</strong></div><div className="sf-track"><div style={{width: pct(count / benchmark.samples)}} /></div></div>)}
            </div>
            <p className="sf-footnote">Class labels for archived image chips, not individual vessel counts. No geographic or time metadata is available for this aggregate evaluation.</p>
          </section>
          <aside className="sf-evidence" aria-labelledby="sf-evidence-title">
            <p className="sf-kicker">02 / AI EVIDENCE</p><h2 id="sf-evidence-title">Frozen model evaluation</h2>
            <p>Recorded held-out results, not live inference.</p>
            <dl>
              <dt>F1 score</dt><dd>{pct(benchmark.metrics.f1)}</dd>
              <dt>Precision</dt><dd>{pct(benchmark.metrics.precision)}</dd>
              <dt>Recall</dt><dd>{pct(benchmark.metrics.recall)}</dd>
              <dt>Abstentions</dt><dd>{benchmark.abstentions}</dd>
              <dt>Errors missed by abstention</dt><dd className="sf-amber">{benchmark.errorsNotAbstained}</dd>
              <dt>Source commit</dt><dd><code>{benchmark.sourceCommit.slice(0, 7)}</code></dd>
            </dl>
            <div className="sf-limit"><strong>Uncertainty remains</strong><p>Confidence is not calibrated; external and geographic generalization are unverified. No image-level prediction is available here.</p></div>
            <a className="sf-action sf-secondary" href={href('historical')}>Review evidence and provenance →</a>
          </aside>
        </div>
        <section className="sf-workflow" aria-labelledby="sf-workflow-title"><div><p className="sf-kicker">03 / RESEARCH WORKFLOW</p><h2 id="sf-workflow-title">From archive to documented results</h2></div><div className="sf-workflow-steps">
          <a href={href('archive')}><small>01</small><strong>Archive review</strong><span>Inspect recorded file integrity and evidence gaps.</span></a>
          <a href={href('historical')}><small>02</small><strong>Model evaluation</strong><span>Review the confusion matrix and fixed metrics.</span></a>
          <a href={href('historical')}><small>03</small><strong>Provenance & export</strong><span>Open the documented results and aggregate JSON export.</span></a>
        </div></section>
        <section className="sf-workflow" aria-labelledby="sf-modules-title">
          <p className="sf-kicker">04 / RESEARCH TOOLS</p><h2 id="sf-modules-title">Continue your research</h2>
          <div className="sf-workflow-steps sf-module-grid">
            {([
              ['intake','01 / DATA','Folder intake','Inspect local dataset structure and file summaries.'],
              ['datasets','02 / EXPERIMENT','Dataset Lab','Run an educational browser-side baseline.'],
              ['torch','03 / EXPERIMENT','PyTorch Lab','Open the local CPU experiment workspace.'],
              ['evidence','04 / EVIDENCE','Evidence fusion','Review archived documents and limitations.'],
              ['presentation','05 / PRESENT','Judge demo','Open the historical evidence briefing.'],
              ['ships','06 / OPTIONAL','Model reference studio','Inspect representative model assets separately.'],
            ] as const).map(([id,tag,title,description])=><a href={href(id)} key={id}><small>{tag}</small><strong>{title}</strong><span>{description}</span><span className="sf-module-open">Open workspace &rarr;</span></a>)}
          </div>
        </section>
        <footer className="sf-overview-footer">Historical research only · No live observations, geographic positions or AIS-status conclusions.</footer>
      </div>
    </div>
  </main>;
}
