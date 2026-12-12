import { describe,it,expect } from 'vitest';
import { consolidate,demoArchive } from './evidenceFusion';
import { curatedArchive,margaraArchive } from './curatedArchive';
import { filterEvidence } from './evidenceSearch';

describe('historical evidence browsing',()=>{
 it('matches case-insensitive record IDs and retains the entire claim group',()=>{
   const result=filterEvidence(consolidate(curatedArchive.records),'  cb-3  ','all');
   expect(result).toHaveLength(1);
   expect(result[0].records.map(r=>r.id)).toEqual(['CB-3','CB-4']);
 });
 it('never hides contrary records when searching for a supporting source',()=>{
   const result=filterEvidence(consolidate(demoArchive.records),'original-a','all');
   expect(result[0].state).toBe('Conflicting records');
   expect(result[0].records.map(r=>r.id)).toEqual(['A','B','C']);
 });
 it('separates disputes from contradicted propositions',()=>{
   expect(filterEvidence(consolidate(margaraArchive.records),'','disputed')).toEqual([]);
   expect(filterEvidence(consolidate(margaraArchive.records),'','contradicted')).toHaveLength(1);
   expect(filterEvidence(consolidate(demoArchive.records),'','disputed')).toHaveLength(1);
 });
 it('combines search terms and category',()=>{
   expect(filterEvidence(consolidate(curatedArchive.records),'civil NOAA','supported')).toHaveLength(1);
   expect(filterEvidence(consolidate(curatedArchive.records),'civil NOAA','contradicted')).toHaveLength(0);
 });
 it('does not mutate the source groups',()=>{
   const groups=consolidate(curatedArchive.records), before=JSON.stringify(groups);
   filterEvidence(groups,'not present','all');
   expect(JSON.stringify(groups)).toBe(before);
   expect(filterEvidence(groups,'  ','all')).toEqual(groups);
 });
 it('handles empty archives and context-only records',()=>{
   expect(filterEvidence([],'','all')).toEqual([]);
   expect(filterEvidence(consolidate([{...demoArchive.records[0],stance:'context'}]),'','context')).toHaveLength(1);
 });
});
