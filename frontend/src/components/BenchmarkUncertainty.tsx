import artifact from '../data/benchmarkUncertainty.json';

const percent = (n: number) => (n * 100).toFixed(2) + '%';
const metrics = [
  ['Accuracy', 'accuracy'],
  ['Precision', 'precision'],
  ['Recall', 'recall'],
  ['False-positive rate', 'false_positive_rate'],
] as const;

export default function BenchmarkUncertainty() {
  const sources = [
    { name: 'Model 1 | Historical optical classifier', target: 'Archived ship / no-ship images', unit: 'image chips', fit: artifact.vision },
    { name: 'Model 2 | Fishing activity classifier', target: 'Historical apparent fishing labels', unit: 'evaluation rows', fit: artifact.activity },
  ];
  return <section aria-labelledby="hb-uncertainty">
    <p className="hb-kicker">Model 3 / Offline statistical analysis</p>
    <h2 id="hb-uncertainty">Historical benchmark uncertainty</h2>
    <p>Saved Bayesian fits to recorded evaluation counts, using separate Beta(1,1) priors. No new predictions are generated in this view.</p>
    <div className="hb-grid">
      {sources.map(source => <article key={source.name} style={{minWidth:0}}>
        <h3>{source.name}</h3>
        <p>{source.target} · {source.fit.sample_count.toLocaleString('en-US')} {source.unit}</p>
        <div style={{overflowX:'auto'}}>
          <table>
            <caption>Posterior estimates for this benchmark only</caption>
            <thead><tr><th scope="col">Metric</th><th scope="col">Mean</th><th scope="col">SD*</th></tr></thead>
            <tbody>{metrics.map(([label, key]) => <tr key={key}>
              <th scope="row">{label}</th><td>{percent(source.fit[key].posterior_mean)}</td>
              <td>{(100 * source.fit[key].posterior_sd_iid_assumption).toFixed(3)} pp</td>
            </tr>)}</tbody>
          </table>
        </div>
      </article>)}
    </div>
    <p>* Standard deviation assumes independent Bernoulli trials. Correlated observations can invalidate that assumption; these are not validated real-world confidence intervals.</p>
    <p><strong>Combined prediction: unavailable.</strong> These benchmarks have distinct targets and no verified paired evaluation. Neither establishes legality.</p>
    <details><summary>Source fingerprints and limitations</summary>
      <ul>{artifact.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      <p style={{overflowWrap:'anywhere'}}>Vision SHA-256: <code>{artifact.source_sha256.vision}</code></p>
      <p style={{overflowWrap:'anywhere'}}>Activity SHA-256: <code>{artifact.source_sha256.activity}</code></p>
    </details>
  </section>;
}
