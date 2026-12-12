export type Stance = 'supports' | 'contradicts' | 'context';
export type EvidenceRecord = { id: string; claim: string; publisher: string; origin: string; reference: string; published: string; stance: Stance; note: string };
export type ArchiveCase = { title: string; records: EvidenceRecord[]; synthetic: boolean };
export function consolidate(records: readonly EvidenceRecord[]) {
  const seen = new Set<string>();
  const unique = records.filter(r => { if (seen.has(r.id)) return false; seen.add(r.id); return true; });
  const groups = new Map<string, EvidenceRecord[]>();
  for (const r of unique) {
    const key = r.claim.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(r); groups.set(key, group);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([claim,items])=>{
    const supporting = new Set(items.filter(r=>r.stance==='supports').map(r=>r.origin.trim().toLowerCase()));
    const contradicting = new Set(items.filter(r=>r.stance==='contradicts').map(r=>r.origin.trim().toLowerCase()));
    const state = supporting.size && contradicting.size ? 'Conflicting records' : supporting.size >= 2 ? 'Multiple declared origins' : supporting.size === 1 ? 'Single declared origin' : contradicting.size ? 'Contradicted in supplied records' : 'Context only';
    return { claim, state, supportingOrigins: supporting.size, contradictingOrigins: contradicting.size, records: items.slice().sort((a,b)=>a.published.localeCompare(b.published)||a.id.localeCompare(b.id)) };
  });
}
export function parseArchive(text: string): ArchiveCase {
  const parsed: unknown = JSON.parse(text);
  // Exported reviews can be re-imported, but review metadata is never trusted.
  const value: unknown = parsed && typeof parsed === 'object' && 'archive' in parsed ? parsed.archive : parsed;
  if (!value || typeof value !== 'object') throw Error('Expected an archive object.');
  const x = value as Record<string,unknown>;
  if (typeof x.title !== 'string' || !x.title.trim() || x.title.length > 4000 || typeof x.synthetic !== 'boolean' || !Array.isArray(x.records) || x.records.length > 2000) throw Error('Expected title, synthetic flag and up to 2,000 records.');
  const fields = ['id','claim','publisher','origin','reference','published','note'] as const;
  const ids = new Set<string>();
  for (const item of x.records) {
    if (!item || typeof item !== 'object' || fields.some(k=>typeof item[k] !== 'string' || !item[k].trim() || item[k].length > 4000) || !['supports','contradicts','context'].includes(item.stance)) throw Error('Invalid record fields or stance.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.published) || !Number.isFinite(Date.parse(item.published)) || new Date(item.published).toISOString().slice(0,10) !== item.published) throw Error('Use a valid YYYY-MM-DD publication date.');
    if (ids.has(item.id)) throw Error('Duplicate record identifier: '+item.id);
    ids.add(item.id);
  }
  return { title:x.title, synthetic:x.synthetic, records:x.records.map(item=>({id:item.id,claim:item.claim,publisher:item.publisher,origin:item.origin,reference:item.reference,published:item.published,stance:item.stance,note:item.note})) };
}
export const demoArchive: ArchiveCase = { title:'Illustrative archive: document review', synthetic:true, records:[
  {id:'A',claim:'A historical report was issued',publisher:'Example archive A',origin:'original-a',reference:'Synthetic document A',published:'2020-01-01',stance:'supports',note:'Illustrative primary document.'},
  {id:'B',claim:'A historical report was issued',publisher:'Example archive B',origin:'original-a',reference:'Synthetic document B',published:'2020-01-02',stance:'supports',note:'Reprint of document A, not independent.'},
  {id:'C',claim:'A historical report was issued',publisher:'Example archive C',origin:'original-c',reference:'Synthetic document C',published:'2020-01-03',stance:'contradicts',note:'Illustrative correction requiring review.'}
] };
