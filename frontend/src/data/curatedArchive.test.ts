import { describe,it,expect } from 'vitest';
import { curatedArchive, margaraArchive, curatedArchives } from './curatedArchive';
import { consolidate,parseArchive } from './evidenceFusion';
describe('official historical archive fixtures',()=>{
 it('validates both archives',()=>{for(const a of curatedArchives)expect(parseArchive(JSON.stringify(a))).toEqual(a);});
 it('separates spill, criminal penalty, civil settlement and safety recommendations',()=>expect(consolidate(curatedArchive.records)).toHaveLength(4));
 it('retains separate environmental, prosecution and safety accounts',()=>expect(consolidate(curatedArchive.records).find(g=>g.claim.includes('spill occurred'))?.supportingOrigins).toBe(3));
 it('does not double count repeated legal outcomes',()=>expect(consolidate(curatedArchive.records).filter(g=>g.claim.includes('million')).map(g=>g.supportingOrigins)).toEqual([1,1]));
 it('retains 13 records and 7 distinct official HTTPS documents',()=>{const rs=curatedArchives.flatMap(a=>a.records);expect(rs).toHaveLength(13);expect(new Set(rs.map(r=>r.reference)).size).toBe(7);for(const r of rs){const u=new URL(r.reference);expect(u.protocol).toBe('https:');expect(['www.justice.gov','darrp.noaa.gov','www.ntsb.gov']).toContain(u.hostname);}});
 it('does not turn two trustee publications into independent origins',()=>expect(consolidate(margaraArchive.records).find(g=>g.claim.includes('coral reef damage'))?.supportingOrigins).toBe(1));
 it('preserves explicit contradiction of a spill without inferring a legal outcome',()=>{const g=consolidate(margaraArchive.records).find(g=>g.claim.startsWith('an oil spill'));expect(g?.state).toBe('Contradicted in supplied records');expect(g?.supportingOrigins).toBe(0);expect(g?.contradictingOrigins).toBe(1);});
});