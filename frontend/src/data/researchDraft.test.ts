import {describe,it,expect} from 'vitest';
import {validateDraft,hasStorageHeadroom} from './researchDraft';
const MiB=1024*1024;
const file=(size=64,label='fruit')=>({size,type:'image/png',webkitRelativePath:'train/'+label+'/sample.png'} as File);
const draft=(train:File[],test:File[]=[])=>({epochs:8,train,test});
describe('local research draft bounds',()=>{
 it('accepts 2000 files in each baseline split',()=>expect(()=>validateDraft('datasets',draft(Array(2000).fill(file()),Array(2000).fill(file())))).not.toThrow());
 it('rejects 2001 files in a split',()=>expect(()=>validateDraft('datasets',draft(Array(2001).fill(file())))).toThrow());
 it('accepts both 200 MiB splits',()=>expect(()=>validateDraft('datasets',draft(Array(25).fill(file(8*MiB)),Array(25).fill(file(8*MiB))))).not.toThrow());
 it('rejects oversized split and file',()=>{
  expect(()=>validateDraft('datasets',draft(Array(26).fill(file(8*MiB))))).toThrow();
  expect(()=>validateDraft('datasets',draft([file(8*MiB+1)]))).toThrow();
 });
 it('preserves the environmental label restriction',()=>expect(()=>validateDraft('datasets',draft([file(64,'unsupported')]))).toThrow());
 it('enforces existing torch split and combined byte limits',()=>{
  expect(()=>validateDraft('torch',draft(Array(128).fill(file()),Array(128).fill(file())))).not.toThrow();
  expect(()=>validateDraft('torch',draft(Array(129).fill(file())))).toThrow();
  expect(()=>validateDraft('torch',draft(Array(12).fill(file(MiB/2)),Array(12).fill(file(MiB/2))))).toThrow();
 });
 it('requires browser quota headroom',()=>{
  expect(hasStorageHeadroom(100*MiB,50*MiB,200*MiB)).toBe(true);
  expect(hasStorageHeadroom(100*MiB,90*MiB,200*MiB)).toBe(false);
  expect(hasStorageHeadroom(1,0,NaN)).toBe(false);
 });
});
