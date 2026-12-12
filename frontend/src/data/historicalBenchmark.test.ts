import { describe, expect, it } from 'vitest';
import data from './historicalBenchmark.json';

describe('historical benchmark snapshot', () => {
  const [[tn, fp], [fn, tp]] = data.matrix;
  it('recomputes every reported metric from the confusion matrix', () => {
    expect(tn + fp + fn + tp).toBe(data.samples);
    expect(tn + tp).toBe(data.correct);
    expect(data.metrics.accuracy).toBeCloseTo((tn + tp) / data.samples, 12);
    expect(data.metrics.precision).toBeCloseTo(tp / (tp + fp), 12);
    expect(data.metrics.recall).toBeCloseTo(tp / (tp + fn), 12);
    expect(data.metrics.f1).toBeCloseTo(2 * tp / (2 * tp + fp + fn), 12);
    expect(data.metrics.fpr).toBeCloseTo(fp / (fp + tn), 12);
  });
  it('preserves the recorded error and abstention limitation', () => {
    expect(data.errors).toBe(fp + fn);
    expect(data.errorsNotAbstained).toBe(1);
    expect(data.abstentions).toBe(1);
    expect(data.matchedPredictions).toBe(data.samples);
    expect(data.matchedReviewDecisions).toBe(data.samples);
  });
  it('preserves the historical scope and split audit', () => {
    expect(data.samples + data.trainingSamples).toBe(4000);
    expect(data.sharedSceneIds).toBe(0);
    expect(data.sharedExactImages).toBe(0);
    expect(data.limitations.join(' ')).toContain('External dataset');
    expect(data.limitations.join(' ')).toContain('not calibrated');
    expect(data.scope).toContain('Historical');
  });
});
