import {describe,it,expect} from 'vitest';
import {signatureMatches,inspectQuality} from './intakeQuality';
import {loadHistory,saveExperiment,clearHistory,type Experiment} from './experimentHistory';
const sample:Experiment={id:'run1',createdAt:'2026-12-12T00:00:00Z',epochs:2,loss:[.7,.6],engine:'Compact CNN / CPU',metrics:{labels:['fruit','leaves'],matrix:[[1,0],[0,1]],count:2,accuracy:1,precision:1,recall:1,f1:1},counts:[{label:'fruit',train:2,test:1},{label:'leaves',train:2,test:1}]};
function memory(){const m=new Map<string,string>();return {getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}};}
describe('intake validation',()=>{
 it('checks supported signatures without decoding',()=>{expect(signatureMatches('x.png',new Uint8Array([137,80,78,71,13,10,26,10]))).toBe(true);expect(signatureMatches('x.jpg',new Uint8Array([0,0]))).toBe(false);expect(signatureMatches('x.csv',new Uint8Array())).toBe(null);});
 it('counts exact duplicates and docs',async()=>{const f=[new File(['hello'],'readme.md'),new File(['hello'],'copy.txt'),new File(['{}'],'labels.json')];const q=await inspectQuality(f,()=>true,()=>{});expect(q.hashed).toBe(3);expect(q.duplicateFiles).toBe(1);expect(q.documentCandidates).toBe(2);expect(q.annotationCandidates).toBe(1);});
 it('stops cancelled inspections',async()=>{await expect(inspectQuality([new File(['x'],'x.txt')],()=>false,()=>{})).rejects.toThrow(/cancelled/);});
});
describe('experiment persistence',()=>{
 it('persists, deduplicates and clears completed records',()=>{const s=memory();saveExperiment(s,sample);saveExperiment(s,sample);expect(loadHistory(s)).toEqual([sample]);clearHistory(s);expect(loadHistory(s)).toEqual([]);});
 it('rejects inconsistent metrics and unexpected labels',()=>{expect(()=>saveExperiment(memory(),{...sample,metrics:{...sample.metrics,count:3}})).toThrow();expect(()=>saveExperiment(memory(),{...sample,metrics:{...sample.metrics,labels:['a','b']}})).toThrow();});
 it('keeps at most 20 records',()=>{const s=memory();for(let i=0;i<25;i++)saveExperiment(s,{...sample,id:String(i)});expect(loadHistory(s)).toHaveLength(20);});
});
