import { consolidate } from './evidenceFusion';

export type ClaimGroup = ReturnType<typeof consolidate>[number];
export type EvidenceFilter = 'all' | 'supported' | 'disputed' | 'contradicted' | 'context';

// Filters choose whole claim groups; never remove a dissenting record from a visible group.
export function filterEvidence(groups: readonly ClaimGroup[], query: string, filter: EvidenceFilter): ClaimGroup[] {
  const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return groups.filter(group=>{
    const category=group.supportingOrigins>0
      ? group.contradictingOrigins>0?'disputed':'supported'
      : group.contradictingOrigins>0?'contradicted':'context';
    if(filter!=='all' && filter!==category)return false;
    const text=[group.claim,...group.records.flatMap(r=>[r.id,r.publisher,r.origin,r.reference,r.published,r.note,r.stance])].join(' ').toLowerCase();
    return terms.every(term=>text.includes(term));
  });
}
