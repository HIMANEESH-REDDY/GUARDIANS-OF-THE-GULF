import BrowserReportArchive,{evaluationSummary} from './BrowserReportArchive';
import ResearchDraftControls from './ResearchDraftControls';
import {loadEpochs,storeEpochs} from '../data/researchSettings';
import ResearchNavigation from './ResearchNavigation';
import {useResearchConnection} from './ResearchConnectionProvider';
import {researchRequest as request,ResearchRequestError} from '../data/researchConnection';
import {useEffect,useRef,useState} from 'react';
import type {Metrics} from '../data/datasetLab';
import './datasetLab.css';
import ExperimentAnalytics from './ExperimentAnalytics';
import {loadHistory,validExperiment,type Experiment} from '../data/experimentHistory';

type Job={state:string;progress:number;loss:number[];counts:{label:string;train:number;test:number}[];metrics:Metrics|null;message:string};
const pct=(n:number)=>(n*100).toFixed(1)+'%';
function encode(f:File){return new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onerror=()=>reject(Error('Cannot read image'));r.onload=()=>resolve(String(r.result).split(',')[1]);r.readAsDataURL(f);});}
export default function TorchLab({onRelease}: {onRelease?:()=>void} = {}){
 const {health}=useResearchConnection();
 const [train,setTrain]=useState<File[]>([]),[test,setTest]=useState<File[]>([]);
 const [epochs,setEpochs]=useState(()=>loadEpochs("torch",8,30)),[job,setJob]=useState<Job|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [history,setHistory]=useState<Experiment[]>([]),[historyError,setHistoryError]=useState(""),[historyReady,setHistoryReady]=useState(false);
 const id=useRef<string|null>(null),alive=useRef(true),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 async function refreshHistory(){
  try{const runs=await request<unknown>('/experiments');if(!Array.isArray(runs)||!runs.every(validExperiment))throw Error('Invalid history response');if(alive.current){setHistory(runs);setHistoryReady(true);setHistoryError('');}}
  catch(e){if(alive.current){setHistoryReady(false);setHistoryError('SQLite history unavailable: '+String(e));}}
 }
 async function clearSavedHistory(){
  try{await request('/experiments',{method:'DELETE'});await refreshHistory();}
  catch(e){if(alive.current)setHistoryError(String(e));}
 }
 useEffect(()=>{alive.current=true;
 return()=>{alive.current=false;if(timer.current)clearTimeout(timer.current);if(id.current)void request('/jobs/'+id.current+'/cancel',{method:'POST'}).catch(()=>{});};},[]);
 useEffect(()=>{if(health)void refreshHistory();},[!!health]);
 function reset(){setJob(null);setError('');}
 async function poll(jobId:string,retries=0){
  try{const data=await request<Job>('/jobs/'+jobId);if(!alive.current)return;setJob(data);setError('');
   if(['validating','training'].includes(data.state)){timer.current=setTimeout(()=>void poll(jobId),350);}else{setBusy(false);id.current=null;if(data.state==="completed"&&data.metrics){await refreshHistory();}}}
  catch(e){if(alive.current){if(e instanceof ResearchRequestError&&e.status===404){id.current=null;setError('Training job is no longer available. The local service may have restarted.');setBusy(false);}else if(retries<3){setError('Connection interrupted. Checking the existing training job again.');timer.current=setTimeout(()=>void poll(jobId,retries+1),1500);}else{setError('Connection lost. Use Reconnect to existing job before starting another run.');setBusy(false);}}}
 }
 async function start(){
  if(busy||!health||id.current)return;setBusy(true);reset();
  try{
   if(train.length>128||test.length>128||[...train,...test].reduce((n,f)=>n+f.size,0)>11*1024*1024)throw Error('At most 128 images per split and 11 MiB total.');
   async function rows(files:File[]){const out=[];for(const f of files){const path=f.webkitRelativePath.split('/');if(path.length!==3||!health?.labels.includes(path[1])||f.size>512*1024)throw Error('Use split/class/image folders, supported labels and images up to 512 KiB.');out.push({label:path[1],image:await encode(f)});}return out;}
   const body=JSON.stringify({epochs,train:await rows(train),test:await rows(test)});
   if(!alive.current)return;
   const result=await request<{id:string}>('/train',{method:'POST',headers:{'Content-Type':'application/json'},body},20000);
   if(!alive.current){void request('/jobs/'+result.id+'/cancel',{method:'POST'}).catch(()=>{});return;}
   id.current=result.id;await poll(result.id);
  }catch(e){if(alive.current){setError(String(e));setBusy(false);}}
 }
 const files=(name:string,list:File[],pick:(f:File[])=>void)=><div className="lab-upload"><h3>{name}</h3><label className="lab-drop"><strong>{list.length?list.length+' images selected':'Browse image folder'}</strong><span>Class-labeled PNG, JPEG or WebP</span><input type="file" aria-label={name} multiple ref={e=>e?.setAttribute('webkitdirectory','')} disabled={busy||!!id.current} onChange={e=>{pick(Array.from(e.target.files??[]));reset();}}/></label></div>;
 const loss=job?.loss??[],m=job?.metrics,max=Math.max(.001,...loss);
 return <main className="dataset-lab"><ResearchNavigation view="torch" status="Environmental CNN"/><div className="lab-body">
 <div className="lab-intro"><div><p className="lab-kicker">ENVIRONMENTAL IMAGE RESEARCH</p><h1>PyTorch Lab<span>.</span></h1><p>Offline, non-sensitive environmental and classroom image classification.</p></div><span className="lab-tag">{health?'PyTorch '+health.torch:'Local service required'}</span></div>
 <ResearchDraftControls draftKey="torch" draft={{epochs,train,test}} disabled={busy||!!id.current} onRelease={!job&&!id.current?onRelease:undefined} onRestore={d=>{setTrain(d.train);setTest(d.test);setEpochs(d.epochs);storeEpochs("torch",d.epochs,30);reset();}}/>
 <div className="lab-pipeline">{['Dataset validation','CNN training','Holdout evaluation'].map((s,i)=><div key={s} className="lab-step"><span className="lab-step-num">{i+1}</span><strong>{s}</strong></div>)}</div>
 <div className="lab-workspace"><section className="lab-card"><h2>Dataset preparation</h2><p>Supported class folder names: {health?.labels.join(', ')??'forest, grassland, bare-soil, snow, flowers, fruit, leaves'}. Separate, independently collected holdout required.</p><div className="lab-grid">{files('Training set',train,setTrain)}{files('Holdout set',test,setTest)}</div><p>Maximum 128 files per split, 512 KiB per image, 11 MiB combined. Duplicate bytes rejected.</p></section>
 <section className="lab-card"><h2>Training setup</h2><div className="lab-model"><span>MODEL</span><strong>Compact convolutional network</strong><small>3 convolution layers · random initialization · CPU</small></div><label className="lab-epoch">Epochs <input type="number" min="1" max="30" value={epochs} disabled={busy||!!id.current} onChange={e=>{const value=Number(e.target.value);setEpochs(value);reset();storeEpochs("torch",value,30);}}/></label><button className="lab-primary" disabled={!health||busy||!!id.current||!train.length||!test.length||!Number.isInteger(epochs)||epochs<1||epochs>30} onClick={start}>{busy?'Running…':'Validate & train CNN'}</button>{!busy&&id.current&&<button onClick={()=>{setBusy(true);void poll(id.current!);}}>Reconnect to existing job</button>}{busy&&id.current&&<button onClick={()=>void request('/jobs/'+id.current+'/cancel',{method:'POST'}).catch(e=>setError(String(e)))}>Cancel training</button>}<div className="lab-progress-head"><span>Run progress</span><b>{Math.round((job?.progress??0)*100)}%</b></div><progress max={1} value={job?.progress??0}/><p role="status">{job?.message??(busy?'Preparing images':'Ready')}</p>{error&&<p role="alert" className="lab-error">{error}</p>}</section></div>
 <section className="lab-card"><h2>Training loss</h2><div className="lab-loss"><strong>{loss.at(-1)?.toFixed(4)??'—'}</strong><span>{loss.length} epochs recorded</span></div><div className="lab-plot"><svg viewBox="0 0 760 160" className="lab-chart" preserveAspectRatio="none" role="img" aria-label="Cross entropy">{[12,48,84,120,156].map(y=><line key={y} x1="0" x2="760" y1={y} y2={y} stroke="#283b4d"/>)}<polyline fill="none" stroke="#75ddd3" strokeWidth="2" points={loss.map((v,i)=>[6+i/Math.max(1,epochs-1)*748,150-v/max*136].join(',')).join(' ')}/></svg>{!loss.length&&<div className="lab-plot-empty">Awaiting training data</div>}</div></section>
 <section className="lab-card"><h2>Holdout evaluation</h2><div className="lab-metrics">{[['Accuracy',m?.accuracy],['Macro precision',m?.precision],['Macro recall',m?.recall],['Macro F1',m?.f1]].map(([label,v])=><div key={String(label)}><span>{label}</span><strong>{typeof v==='number'?pct(v):'—'}</strong></div>)}</div>{m&&<><h3>Confusion matrix (actual rows / predicted columns)</h3><div className="lab-table-scroll"><table><thead><tr><th>Class</th>{m.labels.map(l=><th key={l}>{l}</th>)}</tr></thead><tbody>{m.matrix.map((row,i)=><tr key={m.labels[i]}><th>{m.labels[i]}</th>{row.map((v,j)=><td key={j} className={i===j?'lab-diagonal':''}>{v}</td>)}</tr>)}</tbody></table></div></>}<p>Metrics are not evidence of generalization. No live feeds, location data, model serving or checkpoint exports.</p></section>
 {historyError&&<p role="alert" className="lab-error">{historyError}</p>}
 {loadHistory(localStorage).length>0&&<section className="lab-card"><h2>Previous browser reports</h2><p>Existing full browser-only reports are retained. You can import numeric summaries below.</p><button onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(loadHistory(localStorage),null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='legacy-research-experiments.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Export previous browser reports</button></section>}
 <BrowserReportArchive kind="legacy" reports={loadHistory(localStorage).flatMap(e=>evaluationSummary("legacy",e.epochs,e.metrics))}/><ExperimentAnalytics history={history} onClear={()=>void clearSavedHistory()} canClear={historyReady&&!busy&&!id.current}/></div></main>;
}
