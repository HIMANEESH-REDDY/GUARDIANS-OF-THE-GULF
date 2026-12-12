import {useEffect,useRef,useState} from 'react';
import type {Metrics} from '../data/datasetLab';
type Kind='baseline'|'intake'|'legacy';
type EvaluationSummary={kind:'baseline'|'legacy';epochs:number;holdoutCount:number;accuracy:number;precision:number;recall:number;f1:number};
type InventorySummary={kind:'intake';files:number;bytes:number;hashed:number;duplicateFiles:number;emptyFiles:number};
type Summary=EvaluationSummary|InventorySummary;
type Saved={id:string;savedAt:string;source:'browser-reported';summary:Summary};
const benign=new Set(['forest','grassland','bare-soil','snow','flowers','fruit','leaves']);
export function evaluationSummary(kind:'baseline'|'legacy',epochs:number,metrics:Metrics):EvaluationSummary[]{
 if(!metrics.labels.every(label=>benign.has(label)))return [];
 return [{kind,epochs,holdoutCount:metrics.count,accuracy:metrics.accuracy,precision:metrics.precision,recall:metrics.recall,f1:metrics.f1}];
}
const titles:Record<Kind,string>={baseline:'Saved evaluation summaries',intake:'Saved inventory summaries',legacy:'Imported browser summaries'};
const api='/api/research/browser-reports';
async function request<T>(path:string,options?:RequestInit):Promise<T>{
 const r=await fetch(api+path,{...options,cache:'no-store'});
 if(!r.ok)throw Error('Local report archive unavailable or request rejected ('+r.status+').');
 return r.json() as Promise<T>;
}
export default function BrowserReportArchive({kind,reports}:{kind:Kind;reports:Summary[]}){
 const [rows,setRows]=useState<Saved[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const alive=useRef(false);
 async function load(signal?:AbortSignal){
   const data=await request<Saved[]>('/'+kind,{signal});
   if(!Array.isArray(data))throw Error('Invalid archive response.');
   if(alive.current&&!signal?.aborted)setRows(data);
 }
 useEffect(()=>{
  alive.current=true;const controller=new AbortController();
  void load(controller.signal).catch(e=>{if(alive.current&&!controller.signal.aborted)setMessage(String(e));});
  return()=>{alive.current=false;controller.abort();};
 },[kind]);
 async function act(action:'save'|'clear'){
  if(busy||action==='save'&&!reports.length)return;
  if(action==='clear'&&!window.confirm('Clear these saved summaries? Original files and JSON exports are unchanged.'))return;
  setBusy(true);setMessage('');
  try{
   if(action==='save'){await request('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(reports)});}
   else await request('/'+kind,{method:'DELETE'});
   await load();
   if(alive.current)setMessage(action==='save'?'Summaries saved; identical summaries are deduplicated.':'Saved summaries cleared.');
  }catch(e){if(alive.current)setMessage(String(e));}
  finally{if(alive.current)setBusy(false);}
 }
 function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='research-'+kind+'-summaries.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <section className="lab-card browser-report-archive" data-report-kind={kind}>
  <h2>{titles[kind]}</h2>
  <p>Optional local SQLite archive of numeric summaries only, up to 20 unique summaries per type. No filenames, paths, images, weights or class labels are stored. Browser-reported summaries are not server-verified experiments.</p>
  <p>{kind==='legacy'?'Previous full reports remain in the original browser storage.':'The original full JSON export is unchanged.'}</p>
  <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button disabled={busy||!reports.length} onClick={()=>void act('save')}>{kind==='legacy'?'Import previous summaries':'Save current summary'}</button>
    <button disabled={busy||!rows.length} onClick={download}>Export saved summaries</button>
    <button disabled={busy||!rows.length} onClick={()=>void act('clear')}>Clear saved summaries</button>
  </div>
  <p aria-live="polite" data-report-message>{message}</p><p data-report-count>{rows.length} saved summaries</p>
  {!!rows.length&&<div className="lab-table-scroll"><table><thead><tr><th>Saved</th><th>Summary</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{new Date(row.savedAt).toLocaleString()}</td><td>{row.summary.kind==='intake'?row.summary.files+' files, '+row.summary.bytes+' bytes':row.summary.epochs+' epochs, '+row.summary.holdoutCount+' holdout images, '+(row.summary.accuracy*100).toFixed(1)+'% reported accuracy'}</td></tr>)}</tbody></table></div>}
 </section>;
}
