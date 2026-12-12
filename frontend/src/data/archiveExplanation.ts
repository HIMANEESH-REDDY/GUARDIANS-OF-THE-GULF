import { consolidate, type ArchiveCase } from './evidenceFusion';

export function explainArchive(archive: ArchiveCase) {
  const claims = consolidate(archive.records);
  const publications = new Set(archive.records.map(r=>r.reference));
  const dates = archive.records.map(r=>r.published).sort();
  return {
    recordCount: archive.records.length,
    publicationCount: publications.size,
    firstPublication: dates[0] ?? null,
    lastPublication: dates.at(-1) ?? null,
    supported: claims.filter(g=>g.supportingOrigins>0 && g.contradictingOrigins===0).length,
    disputed: claims.filter(g=>g.supportingOrigins>0 && g.contradictingOrigins>0).length,
    contradicted: claims.filter(g=>g.supportingOrigins===0 && g.contradictingOrigins>0).length,
    context: claims.filter(g=>g.supportingOrigins===0 && g.contradictingOrigins===0).length,
  };
}

export function explainClaim(group: ReturnType<typeof consolidate>[number]) {
  if(group.supportingOrigins && group.contradictingOrigins)
    return 'The supplied records disagree. Keep both positions visible; the claim remains unresolved.';
  if(group.contradictingOrigins)
    return 'The supplied records contradict this proposition. This does not establish a separate legal conclusion.';
  if(group.supportingOrigins)
    return 'The supplied records support this proposition. Repeated reports are grouped by declared origin, not treated as independent verification.';
  return 'The supplied records provide context only; no finding is established.';
}
