import {fileKind} from './folderIntake';
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex} from '@noble/hashes/utils';
export type Quality={signatureChecked:number;signatureMatched:number;signatureMismatch:number;signatureUnknown:number;hashed:number;duplicateFiles:number;duplicateGroups:number;hashSkipped:number;documentCandidates:number;annotationCandidates:number;emptyFiles:number};
const CHUNK=1024*1024;
export function signatureMatches(name:string,b:Uint8Array):boolean|null{
 const ext=name.split('.').pop()?.toLowerCase();
 const starts=(...a:number[])=>a.every((v,i)=>b[i]===v);
 const ascii=(start:number,end:number)=>String.fromCharCode(...b.slice(start,end));
 switch(ext){
 case 'png':return starts(137,80,78,71,13,10,26,10);
 case 'jpg':case 'jpeg':return starts(255,216,255);
 case 'webp':return ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP';
 case 'gif':return ascii(0,6)==='GIF87a'||ascii(0,6)==='GIF89a';
 case 'bmp':return ascii(0,2)==='BM';
 case 'tiff':case 'tif':return starts(73,73,42,0)||starts(77,77,0,42);
 case 'npy':return starts(147,78,85,77,80,89);
 case 'npz':case 'zip':case 'xlsx':case 'docx':return starts(80,75,3,4)||starts(80,75,5,6);
 case 'pdf':return ascii(0,5)==='%PDF-';
 case 'gz':return starts(31,139);
 case 'parquet':return ascii(0,4)==='PAR1';
 default:return null;
 }
}
export async function inspectQuality(files:File[],active:()=>boolean,progress:(n:number)=>void):Promise<Quality>{
 const q:Quality={signatureChecked:0,signatureMatched:0,signatureMismatch:0,signatureUnknown:0,hashed:0,duplicateFiles:0,duplicateGroups:0,hashSkipped:0,documentCandidates:0,annotationCandidates:0,emptyFiles:0};
 const hashes=new Map<string,number>();
 for(let i=0;i<files.length;i++){
  if(!active())throw Error('Scan cancelled.');
  const f=files[i],kind=fileKind(f.name);
  if(kind==='document')q.documentCandidates++;
  if(kind==='annotation')q.annotationCandidates++;
  if(!f.size)q.emptyFiles++;
  const sig=signatureMatches(f.name,new Uint8Array(await f.slice(0,16).arrayBuffer()));
  if(sig===null)q.signatureUnknown++;else{q.signatureChecked++;if(sig)q.signatureMatched++;else q.signatureMismatch++;}
  const hash=sha256.create();
  try{
   for(let offset=0;offset<f.size;offset+=CHUNK){
    if(!active())throw Error('Scan cancelled.');
    hash.update(new Uint8Array(await f.slice(offset,offset+CHUNK).arrayBuffer()));
   }
   if(!active())throw Error('Scan cancelled.');
   const key=bytesToHex(hash.digest());
   hashes.set(key,(hashes.get(key)??0)+1);q.hashed++;
  }catch(e){if(!active())throw e;q.hashSkipped++;}finally{hash.destroy();}
  progress((i+1)/files.length);
 }
 for(const n of hashes.values())if(n>1){q.duplicateGroups++;q.duplicateFiles+=n-1;}
 return q;
}
