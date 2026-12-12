export const researchViews = [
  { id: 'overview', label: 'Research overview', group: 'Historical research' },
  { id: 'presentation', label: 'Overview', group: 'Historical research' },
  { id: 'evidence', label: 'Evidence archive', group: 'Historical research' },
  { id: 'historical', label: 'Benchmark report', group: 'Historical research' },
  { id: 'archive', label: 'Archive integrity', group: 'Data quality' },
  { id: 'intake', label: 'Dataset intake', group: 'Data quality' },
  { id: 'datasets', label: 'Browser lab', group: 'Educational tools' },
  { id: 'torch', label: 'CPU lab', group: 'Educational tools' },
] as const;
export type ResearchView = typeof researchViews[number]['id'];
export function isResearchView(value: string | null): value is ResearchView {
  return researchViews.some(view => view.id === value);
}
export function researchHref(view: ResearchView): string {
  return '?view=' + encodeURIComponent(view);
}
