import { useState } from 'react';
import ResearchNavigation from './ResearchNavigation';
import benchmark from '../data/historicalBenchmark.json';
import './researchOverview.css';

const pct = (value: number) => (value * 100).toFixed(2) + '%';
const number = (value: number) => value.toLocaleString('en-US');

export default function ResearchOverview() {
  const [expanded, setExpanded] = useState(true);
  const href = (view: 'archive' | 'historical') => { const params = new URLSearchParams(location.search); params.set('view', view); return '?' + params.toString(); };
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
        <div className="sf-title-row"><div><p className="sf-kicker">STARFORGE / MARITIME EVIDENCE INTELLIGENCE</p><h1 id="sf-title">Evidence overview<span>.</span></h1><p>Explore documented historical optical image classification and its limitations.</p></div><a className="sf-action" href={href('historical')}>Open benchmark →</a></div>
        <div className="sf-summary" aria-label="Recorded evaluation summary">
          <div><span>Imagery</span><strong>Optical archive</strong><small>80 × 80 image chips</small></div>
          <div><span>Held-out samples</span><strong data-benchmark-samples>{number(benchmark.samples)}</strong><small>{number(benchmark.holdoutScenes)} distinct scene IDs</small></div>
          <div><span>Recorded accuracy</span><strong data-benchmark-accuracy>{pct(benchmark.metrics.accuracy)}</strong><small>{number(benchmark.correct)} correct / {number(benchmark.samples)}</small></div>
        </div>
        <div className="sf-overview-grid">
          <section className="sf-visual" aria-labelledby="sf-visual-title">
            <div className="sf-visual-top"><div><p className="sf-kicker">01 / ARCHIVE VISUALIZATION</p><h2 id="sf-visual-title">Historical sample composition</h2></div><span>AGGREGATE ONLY</span></div>
            <div className="sf-ocean" aria-hidden="true"><div className="sf-ocean-grid"/><div className="sf-ocean-orbit"/><div className="sf-ocean-orbit sf-ocean-orbit-two"/><div className="sf-ocean-label">ILLUSTRATIVE OCEAN TEXTURE<br/>NOT SATELLITE IMAGERY</div></div>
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
        <footer className="sf-overview-footer">Historical research only · No live observations, geographic positions or AIS-status conclusions.</footer>
      </div>
    </div>
  </main>;
}
