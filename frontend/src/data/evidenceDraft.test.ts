import {describe,it,expect} from 'vitest';
import {decodeEvidenceDraft,encodeEvidenceDraft} from './evidenceDraft';
import {demoArchive} from './evidenceFusion';
import {curatedArchive,margaraArchive} from './curatedArchive';
describe('evidence drafts',()=>{
  it.each([demoArchive,curatedArchive,margaraArchive])('restores bundled archive identity: $title',archive=>{
    const restored=decodeEvidenceDraft(encodeEvidenceDraft({archive,query:'sample',filter:'disputed'}));
    expect(restored.archive).toBe(archive);
    expect(restored.query).toBe('sample');expect(restored.filter).toBe('disputed');
  });
  it('never grants curated status to imported copies',()=>{
    const archive=JSON.parse(JSON.stringify(curatedArchive));
    const restored=decodeEvidenceDraft(encodeEvidenceDraft({archive,query:'',filter:'all'}));
    expect(restored.archive).toEqual(archive);expect(restored.archive).not.toBe(curatedArchive);
  });
  it('rejects ambiguous built-in records',()=>expect(()=>decodeEvidenceDraft(JSON.stringify({version:1,builtin:'cosco',archive:demoArchive,query:'',filter:'all'}))).toThrow());
  it('rejects corrupt or incompatible data',()=>{for(const text of ['{','null','{"version":2}','{"version":1,"query":"","filter":"unknown"}'])expect(()=>decodeEvidenceDraft(text)).toThrow();});
  it('bounds input and search size',()=>{expect(()=>decodeEvidenceDraft('x'.repeat(2000001))).toThrow();expect(()=>encodeEvidenceDraft({archive:demoArchive,query:'x'.repeat(4001),filter:'all'})).toThrow();});
});
