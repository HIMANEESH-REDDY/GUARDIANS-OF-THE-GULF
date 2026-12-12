// Small educational classifier using global RGB color histograms. No spatial detection or live data.
export type Sample={label:string;features:number[];hash:string};
export type Metrics={accuracy:number;precision:number;recall:number;f1:number;matrix:number[][];labels:string[];count:number};
export const MAX_FILES=2000, MAX_BYTES=200*1024*1024, FEATURES=24;
export function validateSplits(train:Sample[],test:Sample[]){
 const labels=[...new Set(train.map(s=>s.label))].sort();
 if(labels.length<2||labels.length>10)throw Error('Use 2–10 classes.');
 const seen=new Set<string>();
 for(const s of [...train,...test]){
  if(seen.has(s.hash))throw Error('Duplicate image bytes found. Remove duplicates within and across splits.');
  seen.add(s.hash);
  if(s.features.length!==FEATURES||s.features.some(x=>!Number.isFinite(x)))throw Error('Invalid image features.');
 }
 for(const label of labels)if(train.filter(s=>s.label===label).length<2||!test.some(s=>s.label===label))throw Error('Each class needs at least two training images and one held-out image.');
 if(test.some(s=>!labels.includes(s.label)))throw Error('Holdout labels must match training classes.');
 return labels;
}
export function histogram(rgba:Uint8ClampedArray){
 const h=Array(FEATURES).fill(0);let n=0;
 for(let i=0;i<rgba.length;i+=4){if(rgba[i+3]<128)continue;n++;for(let c=0;c<3;c++)h[c*8+Math.min(7,rgba[i+c]>>5)]++;}
 if(!n)throw Error('Fully transparent image.');
 return h.map(x=>x/n);
}
export async function readFolder(files:File[],signal:AbortSignal,onProgress:(n:number)=>void){
 if(!files.length||files.length>MAX_FILES||files.reduce((n,f)=>n+f.size,0)>MAX_BYTES)throw Error('Select 1–2,000 images, at most 200 MB per split.');
 const samples:Sample[]=[];
 for(const f of files){
  signal.throwIfAborted();
  const parts=f.webkitRelativePath.split('/');
  if(parts.length!==3||!parts[1]||!/^image\/(png|jpeg|webp)$/.test(f.type)||f.size>8*1024*1024)throw Error('Use split/class/image.png, JPG or WebP; max 8 MB per image. Remove other files.');
  const data=await f.arrayBuffer();const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  const hash=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
  const bitmap=await createImageBitmap(f);
  try{
   if(bitmap.width*bitmap.height>16000000)throw Error('Image exceeds 16 megapixels.');
   const c=new OffscreenCanvas(32,32),ctx=c.getContext('2d',{willReadFrequently:true});
   if(!ctx)throw Error('Canvas unavailable.');
   ctx.drawImage(bitmap,0,0,32,32);
   samples.push({label:parts[1],features:histogram(ctx.getImageData(0,0,32,32).data),hash});
  }finally{bitmap.close();}
  onProgress(samples.length);
 }
 return samples;
}
export function evaluate(labels:string[],expected:string[],predicted:string[]):Metrics{
 if(!expected.length||expected.length!==predicted.length)throw Error('Invalid evaluation inputs.');
 const matrix=labels.map(()=>labels.map(()=>0));
 expected.forEach((label,i)=>{const a=labels.indexOf(label),b=labels.indexOf(predicted[i]);if(a<0||b<0)throw Error('Unknown class.');matrix[a][b]++;});
 let correct=0,precision=0,recall=0,f1=0;
 labels.forEach((_,i)=>{const tp=matrix[i][i];correct+=tp;const p=tp/(matrix.reduce((n,row)=>n+row[i],0)||1),r=tp/(matrix[i].reduce((n,x)=>n+x,0)||1);precision+=p;recall+=r;f1+=p+r?2*p*r/(p+r):0;});
 return {labels,matrix,count:expected.length,accuracy:correct/expected.length,precision:precision/labels.length,recall:recall/labels.length,f1:f1/labels.length};
}
export async function trainBaseline(train:Sample[],test:Sample[],epochs:number,signal:AbortSignal,onEpoch:(epoch:number,loss:number)=>void){
 const labels=validateSplits(train,test),k=labels.length;
 if(!Number.isInteger(epochs)||epochs<1||epochs>100)throw Error('Epochs must be 1–100.');
 const weights=labels.map(()=>Array(FEATURES+1).fill(0));
 function probs(s:Sample){const logits=weights.map(w=>w[FEATURES]+s.features.reduce((n,x,j)=>n+x*w[j],0));const max=Math.max(...logits),ex=logits.map(x=>Math.exp(x-max)),sum=ex.reduce((a,b)=>a+b,0);return ex.map(x=>x/sum);}
 for(let e=1;e<=epochs;e++){
  signal.throwIfAborted();let loss=0;
  for(const s of train){
   const p=probs(s),target=labels.indexOf(s.label);loss-=Math.log(Math.max(p[target],1e-12));
   for(let i=0;i<k;i++){const d=.08*(p[i]-Number(i===target));for(let j=0;j<FEATURES;j++)weights[i][j]-=d*s.features[j];weights[i][FEATURES]-=d;}
  }
  onEpoch(e,loss/train.length);await new Promise(r=>setTimeout(r,0));
 }
 signal.throwIfAborted();
 const predicted=test.map(s=>{const p=probs(s);return labels[p.indexOf(Math.max(...p))];});
 return evaluate(labels,test.map(s=>s.label),predicted);
}
