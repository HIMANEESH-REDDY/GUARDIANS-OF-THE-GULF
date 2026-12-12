// Explicit, bounded local draft storage for benign research images.
const LABELS=new Set(['forest','grassland','bare-soil','snow','flowers','fruit','leaves']);
export type DraftKey='datasets'|'torch';
type StoredFile={file:File;relativePath:string};
type StoredDraft={version:1;epochs:number;train:StoredFile[];test:StoredFile[]};
export type ResearchDraft={epochs:number;train:File[];test:File[]};
function open():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('starforge-local-research-drafts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??Error('Local draft storage unavailable'));
    request.onblocked=()=>reject(Error('Close other research tabs and retry.'));
  });
}
async function transaction<T>(mode:IDBTransactionMode, operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await open();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('drafts',mode);
      const request=operation(tx.objectStore('drafts'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error??Error('Local draft transaction cancelled'));
      tx.onerror=()=>reject(tx.error??request.error??Error('Local draft transaction failed'));
    });
  }finally{db.close();}
}
export const DRAFT_LIMITS = {
  datasets: {filesPerSplit:2000, bytesPerSplit:200*1024*1024, totalBytes:400*1024*1024, bytesPerFile:8*1024*1024, maxEpoch:100},
  torch: {filesPerSplit:128, bytesPerSplit:11*1024*1024, totalBytes:11*1024*1024, bytesPerFile:512*1024, maxEpoch:30},
} as const;
const mib=(bytes:number)=>bytes/(1024*1024);
export function draftBytes(draft:ResearchDraft){return [...draft.train,...draft.test].reduce((sum,f)=>sum+f.size,0);}
export function validateDraft(key:DraftKey,draft:ResearchDraft){
  const limits=DRAFT_LIMITS[key];
  if(!Number.isInteger(draft.epochs)||draft.epochs<1||draft.epochs>limits.maxEpoch)throw Error('Enter a valid epoch count.');
  for(const split of [draft.train,draft.test]){
    if(split.length>limits.filesPerSplit||split.reduce((sum,f)=>sum+f.size,0)>limits.bytesPerSplit)throw Error('Each split supports at most '+limits.filesPerSplit+' files and '+mib(limits.bytesPerSplit)+' MiB.');
    for(const f of split){
      const parts=f.webkitRelativePath.split('/');
      if(f.size<=0||f.size>limits.bytesPerFile)throw Error('Image size outside supported limits.');
      if(parts.length!==3||parts.some(p=>!p||p==='.'||p==='..')||!LABELS.has(parts[1])||!/^image\/(png|jpeg|webp)$/.test(f.type))throw Error('Local drafts support only the listed benign image classes and PNG, JPEG or WebP.');
    }
  }
  if(draftBytes(draft)>limits.totalBytes)throw Error('Combined draft exceeds '+mib(limits.totalBytes)+' MiB.');
}
export function hasStorageHeadroom(bytes:number,usage:number,quota:number){
  // Budget extra room for replacing an existing record atomically and metadata.
  return Number.isFinite(usage)&&Number.isFinite(quota)&&usage>=0&&quota>=usage&&quota-usage>=bytes*1.2+16*1024*1024;
}
async function checkStorage(bytes:number){
  if(!navigator.storage?.estimate)return; // IndexedDB transaction remains authoritative.
  let estimate:StorageEstimate;
  try{estimate=await navigator.storage.estimate();}catch{return;}
  if(estimate.quota!==undefined&&estimate.usage!==undefined&&!hasStorageHeadroom(bytes,estimate.usage,estimate.quota))throw Error('Insufficient browser storage headroom. Clear an old draft or choose fewer images.');
}

export async function saveDraft(key:DraftKey,draft:ResearchDraft){
  validateDraft(key,draft);
  await checkStorage(draftBytes(draft));
  const rows=(files:File[])=>files.map(file=>({file,relativePath:file.webkitRelativePath}));
  const record:StoredDraft={version:1,epochs:draft.epochs,train:rows(draft.train),test:rows(draft.test)};
  await transaction('readwrite',s=>s.put(record,key));
}
export async function readDraft(key:DraftKey):Promise<ResearchDraft|undefined>{
  const raw=await transaction('readonly',s=>s.get(key)) as StoredDraft|undefined;
  if(!raw)return undefined;
  if(raw.version!==1||!Array.isArray(raw.train)||!Array.isArray(raw.test))throw Error('Unrecognized saved draft.');
  const restore=(rows:StoredFile[])=>rows.map(row=>{
    if(!(row.file instanceof Blob)||typeof row.relativePath!=='string')throw Error('Invalid saved file.');
    const file=new File([row.file],row.file.name,{type:row.file.type,lastModified:row.file.lastModified});
    Object.defineProperty(file,'webkitRelativePath',{value:row.relativePath});
    return file;
  });
  const draft={epochs:raw.epochs,train:restore(raw.train),test:restore(raw.test)};
  validateDraft(key,draft);
  return draft;
}
export async function deleteDraft(key:DraftKey){await transaction('readwrite',s=>s.delete(key));}
