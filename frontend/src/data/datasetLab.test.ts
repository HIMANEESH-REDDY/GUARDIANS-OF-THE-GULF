import {describe,it,expect} from 'vitest';
import {histogram,validateSplits,trainBaseline,evaluate,type Sample} from './datasetLab';
const sample=(label:string,hash:string,r:number,g:number,b:number):Sample=>({label,hash,features:histogram(new Uint8ClampedArray([r,g,b,255]))});
const train=[sample('red','1',240,0,0),sample('red','2',250,10,0),sample('green','3',0,240,0),sample('green','4',10,250,0)];
const holdout=[sample('red','5',230,20,10),sample('green','6',20,230,10)];
describe('local dataset lab',()=>{
 it('trains on benign synthetic colors and evaluates held-out samples',async()=>{const history:number[]=[];const result=await trainBaseline(train,holdout,20,new AbortController().signal,(_,loss)=>history.push(loss));expect(result.accuracy).toBe(1);expect(history.length).toBe(20);expect(history.at(-1)).toBeLessThan(history[0]);});
 it('rejects duplicate bytes across splits',()=>expect(()=>validateSplits(train,[...holdout,{...train[0]}])).toThrow(/Duplicate/));
 it('rejects unknown and missing holdout labels',()=>{expect(()=>validateSplits(train,[holdout[0]])).toThrow();expect(()=>validateSplits(train,[...holdout,sample('blue','7',0,0,255)])).toThrow();});
 it('reports actual confusion matrix and macro scores',()=>{const m=evaluate(['a','b'],['a','a','b'],['a','b','b']);expect(m.matrix).toEqual([[1,1],[0,1]]);expect(m.accuracy).toBeCloseTo(2/3);expect(m.precision).toBeCloseTo(.75);expect(m.recall).toBeCloseTo(.75);});
 it('stops cancelled training',async()=>{const abort=new AbortController();abort.abort();await expect(trainBaseline(train,holdout,20,abort.signal,()=>{})).rejects.toThrow();});
 it('rejects transparent samples',()=>expect(()=>histogram(new Uint8ClampedArray([0,0,0,0]))).toThrow());
});
