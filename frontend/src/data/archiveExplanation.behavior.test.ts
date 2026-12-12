import { describe, it, expect } from 'vitest';
import { explainArchive, explainClaim } from './archiveExplanation';
import { consolidate, demoArchive, type Stance } from './evidenceFusion';
import { curatedArchive, margaraArchive } from './curatedArchive';

describe('historical explanation behavioral verification',()=>{
  it('matches eight explicitly specified historical proposition outcomes',()=>{
    const cases = [
      [curatedArchive, 'a marine oil spill occurred in november 2007', 'Multiple declared origins'],
      [curatedArchive, 'a $10 million criminal monetary penalty was imposed on the operator', 'Single declared origin'],
      [curatedArchive, 'a $44.4 million civil settlement was reported', 'Single declared origin'],
      [curatedArchive, 'the ntsb issued safety recommendations', 'Single declared origin'],
      [margaraArchive, 'coral reef damage occurred in the 2006 grounding incident', 'Single declared origin'],
      [margaraArchive, 'an oil spill occurred during the 2006 grounding', 'Contradicted in supplied records'],
      [margaraArchive, 'restoration funding was provided in 2019', 'Single declared origin'],
      [margaraArchive, 'a final compensatory restoration plan was released in 2021', 'Single declared origin'],
    ] as const;
    for(const [archive, claim, expected] of cases) expect(consolidate(archive.records).find(g=>g.claim===claim)?.state, claim).toBe(expected);
  });
  const states: Stance[]=['supports','contradicts','context'];
  for(const a of states) for(const b of states) for(const c of states) for(const d of states) {
    const input=[a,b,c,d];
    it('retains all evidence for '+input.join('/'),()=>{
      const records=input.map((stance,i)=>({...demoArchive.records[0],id:String(i),origin:i<2?'same-origin':'origin-'+i,stance}));
      const archive={title:'Synthetic validation',synthetic:true,records};
      const result=explainArchive(archive);
      const hasSupport=input.includes('supports'), hasContradiction=input.includes('contradicts');
      const expected=hasSupport&&hasContradiction?'disputed':hasSupport?'supported':hasContradiction?'contradicted':'context';
      expect(result[expected]).toBe(1);
      expect(result.supported+result.disputed+result.contradicted+result.context).toBe(1);
      const groups=consolidate(records);
      expect(groups[0].records).toHaveLength(4);
      expect(groups[0].supportingOrigins).toBe(new Set(records.filter(r=>r.stance==='supports').map(r=>r.origin)).size);
      expect(groups[0].contradictingOrigins).toBe(new Set(records.filter(r=>r.stance==='contradicts').map(r=>r.origin)).size);
      expect(consolidate([...records].reverse())).toEqual(groups);
      expect(explainArchive({...archive,records:[...records].reverse()})).toEqual(result);
      expect(explainClaim(groups[0])).not.toMatch(/\b(?:guilty|innocent|illegal activity detected)\b/i);
    });
  }
});
