export type ResearchHealth={engine:string;torch:string;device:string;labels:string[];max_images:number};
export class ResearchRequestError extends Error{
 constructor(message:string,public readonly status?:number){super(message);this.name='ResearchRequestError';}
}
export async function researchRequest<T>(path:string,options?:RequestInit,timeout=5000):Promise<T>{
 const controller=new AbortController();
 const signal=options?.signal;
 const abort=()=>controller.abort();
 if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(abort,timeout);
 try{
  const response=await fetch('/api/research'+path,{...options,cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal});
  if(!response.ok){let message='Local service returned HTTP '+response.status;try{const body=await response.json();if(typeof body.detail==='string')message=body.detail.slice(0,300);}catch{}throw new ResearchRequestError(message,response.status);}
  if(!response.headers.get('content-type')?.includes('application/json'))throw new ResearchRequestError('Unexpected local service response.');
  return await response.json() as T;
 }catch(e){
  if(controller.signal.aborted)throw new ResearchRequestError(signal?.aborted?'Request cancelled.':'Local service request timed out.');
  if(e instanceof ResearchRequestError)throw e;
  throw new ResearchRequestError('Unable to reach the local research service.');
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export function parseResearchHealth(value:unknown):ResearchHealth{
 if(!value||typeof value!=='object')throw Error('Invalid health response.');
 const x=value as Record<string,unknown>;
 if(x.engine!=='PyTorch CNN'||typeof x.torch!=='string'||!x.torch.trim()||x.device!=='CPU'||!Array.isArray(x.labels)||!x.labels.length||!x.labels.every(v=>typeof v==='string')||typeof x.max_images!=='number'||!Number.isInteger(x.max_images)||x.max_images<1)throw Error('Invalid health response.');
 return {engine:x.engine,torch:x.torch,device:x.device,labels:x.labels,max_images:x.max_images};
}
