import { describe, expect, it } from 'vitest';
import { consolidate, demoArchive, parseArchive } from './evidenceFusion';
describe('offline evidence consolidation',()=>{
  it('does not count reprints as independent origins',()=>expect(consolidate(demoArchive.records.slice(0,2))[0].supportingOrigins).toBe(1));
  it('preserves conflicts',()=>expect(consolidate(demoArchive.records)[0].state).toBe('Conflicting records'));
  it('retains provenance and chronological order',()=>expect(consolidate([...demoArchive.records].reverse())[0].records.map(r=>r.id)).toEqual(['A','B','C']));
  it('does not infer guilt from missing records',()=>expect(consolidate([])).toEqual([]));
  it('accepts a complete archive',()=>expect(parseArchive(JSON.stringify(demoArchive))).toEqual(demoArchive));
  it('rejects invalid records',()=>expect(()=>parseArchive('{"title":"x","synthetic":true,"records":[{}]}')).toThrow());
  it('rejects duplicate identifiers',()=>expect(()=>parseArchive(JSON.stringify({...demoArchive,records:[demoArchive.records[0],demoArchive.records[0]]}))).toThrow());
  it('rejects invalid calendar dates',()=>expect(()=>parseArchive(JSON.stringify({...demoArchive,records:[{...demoArchive.records[0],published:'2020-02-30'}]}))).toThrow());
});

import { demoArchive as roundtripExample, parseArchive as parseRoundtrip } from './evidenceFusion';
describe('archive import and export round-trip',()=>{
 it('accepts exported archive but discards untrusted review metadata',()=>expect(parseRoundtrip(JSON.stringify({archive:roundtripExample,independentExpertReview:'Approved',sourceSnapshots:[{status:'captured'}]}))).toEqual(roundtripExample));
 it('rejects oversized archive titles',()=>expect(()=>parseRoundtrip(JSON.stringify({...roundtripExample,title:'x'.repeat(4001)}))).toThrow());
 it('strips arbitrary extra record fields',()=>expect(parseRoundtrip(JSON.stringify({...roundtripExample,records:roundtripExample.records.map(r=>({...r,approved:true}))}))).toEqual(roundtripExample));
});
