import { describe, expect, it } from 'vitest';
import benchmark from './historicalBenchmark.json';
import draft from './adaptionHistoricalDraft.json';
import { archivedDraftMatches } from './archivedDraftMatches';

describe('archived report consistency', () => {
  it('accepts the matching saved snapshot', () => {
    expect(archivedDraftMatches(benchmark, draft)).toBe(true);
  });
  it('rejects mismatched provenance', () => {
    expect(archivedDraftMatches(benchmark, {...draft, benchmarkSourceCommit: 'wrong'})).toBe(false);
  });
  it('rejects different sample counts', () => {
    expect(archivedDraftMatches(benchmark, {...draft, sampleCount: 803})).toBe(false);
  });
  it.each(['accuracy', 'precision', 'recall', 'f1', 'fpr'] as const)('rejects changed %s', key => {
    expect(archivedDraftMatches(benchmark, {...draft, metrics: {...draft.metrics, [key]: 0.123}})).toBe(false);
  });
  it('rejects nonfinite values', () => {
    expect(archivedDraftMatches(benchmark, {...draft, metrics: {...draft.metrics, accuracy: NaN}})).toBe(false);
  });
});
