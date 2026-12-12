export type FileKind='image'|'array'|'table'|'annotation'|'document'|'archive'|'other';
export type Entry={name:string;size:number;webkitRelativePath:string};
const extensions:Record<FileKind,string[]>={image:['png','jpg','jpeg','webp','bmp','gif','tif','tiff'],array:['npy','npz','h5','hdf5','mat','zarr'],table:['csv','tsv','parquet','xlsx'],annotation:['json','jsonl','xml','yaml','yml'],document:['txt','md','pdf','rst','docx'],archive:['zip','tar','gz','7z','rar'],other:[]};
export function fileKind(name:string):FileKind{
 const ext=name.split('.').pop()?.toLowerCase()??'';
 return (Object.keys(extensions) as FileKind[]).find(k=>extensions[k].includes(ext))??'other';
}
export function inventory(files:Entry[]){
 const counts:Record<FileKind,number>={image:0,array:0,table:0,annotation:0,document:0,archive:0,other:0};
 const suffixes=new Map<string,number>();
 const roots=new Set<string>();
 let bytes=0;
 for(const f of files){
  counts[fileKind(f.name)]++;bytes+=f.size;
  const ext=f.name.includes('.')?f.name.split('.').pop()!.toLowerCase():'(none)';
  suffixes.set(ext,(suffixes.get(ext)??0)+1);
  const root=f.webkitRelativePath.split('/')[0];if(root)roots.add(root);
 }
 const dataKinds=(['image','array','table','archive'] as FileKind[]).filter(k=>counts[k]>0);
 let decision='Manual review',reason='No recognized dataset format. Inspect documentation before choosing an analysis workflow.';
 if(!files.length){decision='Select folder';reason='No files selected.';}
 else if(dataKinds.length>1){decision='Mixed dataset review';reason='Multiple data formats detected. Separate and document them before choosing a workflow.';}
 else if(counts.array){decision='Array metadata review';reason='Numerical arrays detected. Data semantics, labels and provenance require independent documentation.';}
 else if(counts.archive){decision='Archive review';reason='Compressed containers detected. Contents are not opened or executed automatically.';}
 else if(counts.table){decision='Tabular data review';reason='Tables detected. Column meaning, target labels and privacy need review.';}
 else if(counts.image){decision='Image dataset review';reason='Image files detected. Folder names alone do not establish class labels, appropriate use or independent evaluation.';}
 return {folder:roots.size===1?[...roots][0]:'Selected folder',files:files.length,bytes,counts,suffixes:[...suffixes].sort((a,b)=>b[1]-a[1]),decision,reason};
}
export async function readNpyHeader(file:Blob){
 const prefix=new Uint8Array(await file.slice(0,12).arrayBuffer());
 if(prefix.length<10||prefix[0]!==0x93||String.fromCharCode(...prefix.slice(1,6))!=='NUMPY')throw Error('Invalid NumPy signature');
 const version=prefix[6];if(version!==1&&version!==2&&version!==3)throw Error('Unsupported version');
 const offset=version===1?10:12;
 if(prefix.length<offset)throw Error('Truncated header');
 const view=new DataView(prefix.buffer);
 const length=version===1?view.getUint16(8,true):view.getUint32(8,true);
 if(!length||length>65536||offset+length>file.size)throw Error('Invalid header length');
 const text=new TextDecoder(version===3?'utf-8':'latin1').decode(await file.slice(offset,offset+length).arrayBuffer());
 // Strictly recognize primitive numeric headers; never evaluate Python literals.
 const dtype=text.match(/['"]descr['"]\s*:\s*['"]([<>=|]?[biufc]\d+)['"]/);
 const shape=text.match(/['"]shape['"]\s*:\s*\((\s*\d+\s*(?:,\s*\d+\s*)*,?\s*)\)/);
 if(!dtype||!shape)throw Error('Unsupported dtype or shape');
 const dims=shape[1].split(',').map(s=>s.trim()).filter(Boolean).map(Number);
 const width=Number(dtype[1].match(/\d+$/)?.[0]);
 if(!dims.length||dims.length>32||!dims.every(Number.isSafeInteger)||!Number.isSafeInteger(width)||width<1||width>32)throw Error('Invalid numeric header');
 const expected=dims.reduce((a,b)=>a*BigInt(b),BigInt(width))+BigInt(offset+length);
 return {dtype:dtype[1],rank:dims.length,consistent:expected===BigInt(file.size)};
}
