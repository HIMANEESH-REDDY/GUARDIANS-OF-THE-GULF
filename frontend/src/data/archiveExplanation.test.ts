import { describe,it,expect } from 'vitest';
import { explainArchive,explainClaim } from './archiveExplanation';
import { curatedArchive,margaraArchive } from './curatedArchive';
import { consolidate,demoArchive } from './evidenceFusion';
describe('historical explanation',()=>{
 it('counts distinct referenced documents, not individual claims',()=>expect(explainArchive(curatedArchive)).toMatchObject({recordCount:8,publicationCount:5,supported:4,disputed:0,contradicted:0}));
 it('keeps contradictory propositions separate from disputes',()=>expect(explainArchive(margaraArchive)).toMatchObject({recordCount:5,publicationCount:2,supported:3,contradicted:1,disputed:0}));
 it('preserves the unresolved synthetic conflict',()=>{expect(explainArchive(demoArchive).disputed).toBe(1);expect(explainClaim(consolidate(demoArchive.records)[0])).toContain('unresolved');});
 it('does not fabricate dates or findings for empty archives',()=>expect(explainArchive({title:'Empty',synthetic:false,records:[]})).toEqual({recordCount:0,publicationCount:0,firstPublication:null,lastPublication:null,supported:0,disputed:0,contradicted:0,context:0}));
 it('explains context only without a finding',()=>expect(explainClaim(consolidate([{...demoArchive.records[0],stance:'context'}])[0])).toContain('no finding'));
});
