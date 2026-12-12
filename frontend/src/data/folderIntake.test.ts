import {describe,it,expect} from 'vitest';
import {inventory,readNpyHeader} from './folderIntake';
const entry=(name:string,size=20)=>({name,size,webkitRelativePath:'dataset/'+name});
function npy(header:string,payload=8){
 const bytes=new TextEncoder().encode(header);
 const prefix=new Uint8Array([0x93,78,85,77,80,89,1,0,bytes.length&255,bytes.length>>8]);
 return new Blob([prefix,bytes,new Uint8Array(payload)]);
}
describe('universal folder intake',()=>{
 it('routes arrays without assuming training labels',()=>{const r=inventory([entry('a.NPY'),entry('readme.md')]);expect(r.decision).toBe('Array metadata review');expect(r.counts.document).toBe(1);expect(r.bytes).toBe(40);});
 it('recognizes mixed and unknown folders',()=>{expect(inventory([entry('a.jpg'),entry('b.csv')]).decision).toBe('Mixed dataset review');expect(inventory([entry('a.exe')]).decision).toBe('Manual review');});
 it('recognizes tables, image files and archive containers',()=>{expect(inventory([entry('a.csv')]).decision).toBe('Tabular data review');expect(inventory([entry('a.png')]).decision).toBe('Image dataset review');expect(inventory([entry('a.zip')]).decision).toBe('Archive review');});
 it('checks numeric header and payload length',async()=>{const h="{'descr': '<u2', 'fortran_order': False, 'shape': (2, 2), }";expect(await readNpyHeader(npy(h))).toEqual({dtype:'<u2',rank:2,consistent:true});expect((await readNpyHeader(npy(h,7))).consistent).toBe(false);});
 it('rejects object dtype and corrupt signatures',async()=>{await expect(readNpyHeader(npy("{'descr':'|O8','shape':(1,),}"))).rejects.toThrow();await expect(readNpyHeader(new Blob(['bad']))).rejects.toThrow();});
});
