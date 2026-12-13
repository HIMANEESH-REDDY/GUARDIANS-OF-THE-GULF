import benchmark from './historicalBenchmark.json';
import draft from './adaptionHistoricalDraft.json';

export function archivedDraftMatches(
  evidence: typeof benchmark,
  report: typeof draft,
): boolean {
  const keys = ['accuracy', 'precision', 'recall', 'f1', 'fpr'] as const;
  return report.kind === 'saved_cloud_draft' &&
    report.benchmarkSourceCommit === evidence.sourceCommit &&
    Number.isSafeInteger(report.sampleCount) &&
    report.sampleCount === evidence.samples &&
    keys.every(key =>
      Number.isFinite(report.metrics[key]) &&
      report.metrics[key] >= 0 && report.metrics[key] <= 1 &&
      report.metrics[key] === evidence.metrics[key]
    );
}
