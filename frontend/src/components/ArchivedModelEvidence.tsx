import benchmark from '../data/historicalBenchmark.json';

const percent = (n: number) => (n * 100).toFixed(2) + '%';

export default function ArchivedModelEvidence() {
  return <section className="lab-card" aria-labelledby="archived-model-title">
    <div className="lab-section-top">
      <div><p className="lab-overline">MODEL EVIDENCE / ARCHIVE</p><h2 id="archived-model-title">Historical optical classifier</h2></div>
      <span className="lab-state">Archived results</span>
    </div>
    <p>MobileNetV3-based model. Previously reproduced on {benchmark.samples} historical image chips; separate from the educational training workflow below.</p>
    <div className="lab-metrics">
      {([['Accuracy', percent(benchmark.metrics.accuracy)], ['F1 score', percent(benchmark.metrics.f1)], ['Matched predictions', benchmark.matchedPredictions + '/' + benchmark.samples], ['Recorded CPU latency', benchmark.latencyMs[0].toFixed(2) + ' ms']] as const).map(([name, value]) =>
        <div key={name}><span>{name}</span><strong>{value}</strong><small>Prior verification</small></div>)}
    </div>
    <p>Abstentions: {benchmark.abstentions}. Errors missed by abstention: {benchmark.errorsNotAbstained}. Scores are not calibrated.</p>
    <p><strong>Inference unavailable in this view.</strong> This panel displays saved aggregate evidence, not new predictions or latency measured on this computer. The original model and holdout are required for replay. External validation remains pending.</p>
    <a className="lab-export" href="?view=historical">Open historical evaluation and Adaption report</a>
  </section>;
}
