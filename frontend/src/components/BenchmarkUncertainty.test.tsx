import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import BenchmarkUncertainty from './BenchmarkUncertainty';
import artifact from '../data/benchmarkUncertainty.json';

describe('archived benchmark uncertainty', () => {
  it('renders the two distinct evaluation populations and posterior estimates', () => {
    const html = renderToStaticMarkup(<BenchmarkUncertainty />);
    expect(html).toContain('804 image chips');
    expect(html).toContain('199,801 evaluation rows');
    expect(html).toContain('99.75%');
    expect(html).toContain('87.49%');
  });
  it('discloses limitations and does not assert combined predictions', () => {
    const html = renderToStaticMarkup(<BenchmarkUncertainty />);
    expect(html).toContain('Combined prediction: unavailable.');
    expect(html).toContain('independent Bernoulli trials');
    expect(html).toContain(artifact.source_sha256.vision);
    expect(artifact.paired_fusion_trained).toBe(false);
    expect(artifact.joint_prediction).toBeNull();
  });
});
