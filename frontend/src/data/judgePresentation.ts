import { curatedArchive, margaraArchive } from './curatedArchive';
import { consolidate, demoArchive, type ArchiveCase } from './evidenceFusion';
import { explainClaim } from './archiveExplanation';
import originals from './historicalSourceManifest.json';
import alternates from './historicalAlternateManifest.json';
import state from './historicalStateManifest.json';

export function buildHistoricalReport(archive: ArchiveCase) {
  // Only bundled archives can inherit the recorded capture status.
  const curated=archive===curatedArchive || archive===margaraArchive;
  const sources=curated?originals.sources.filter(s=>archive.records.some(r=>r.reference===s.url)):[];
  const additional=curated?[...alternates.sources,...state.sources].filter(s=>sources.some(x=>x.id===s.relatedSourceId)):[];
  return {
    title: archive.title,
    scope: archive.synthetic?'Synthetic illustration, not real evidence':curated?'Curated historical records':'Unverified imported records',
    recordCount: archive.records.length,
    groups: consolidate(archive.records).map(g=>({...g, explanation:explainClaim(g)})),
    sources, additional,
    captured:sources.filter(s=>s.status==='captured').length,
    independentReview:'Not performed',
    limitations:'Declared origins are not independently verified. Captured hashes concern bytes, not authenticity or factual accuracy. No current vessel assessment or automated legal conclusion.',
  };
}
export const presentationCases=[curatedArchive,margaraArchive] as const;
export const presentationReports=presentationCases.map(buildHistoricalReport);
export const contradictionExample=buildHistoricalReport(demoArchive);
