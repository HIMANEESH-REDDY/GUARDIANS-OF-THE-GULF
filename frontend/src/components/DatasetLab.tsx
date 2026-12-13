import BrowserReportArchive,{evaluationSummary} from './BrowserReportArchive';
import ArchivedModelEvidence from './ArchivedModelEvidence';
import ResearchDraftControls from './ResearchDraftControls';
import {loadEpochs,storeEpochs} from '../data/researchSettings';
import ResearchNavigation from './ResearchNavigation';
import {useState,useRef,useEffect} from 'react';
import {readFolder,validateSplits,trainBaseline,type Sample,type Metrics} from '../data/datasetLab';
import './datasetLab.css';

const pct=(n:number)=>(100*n).toFixed(1)+'%';
type Glyph='folder'|'chart'|'layers'|'check'|'arrow'|'lock'|'play'|'download';
function Icon({name,size=20}:{name:Glyph;size?:number}){
 const paths:Record<Glyph,string>={folder:'M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v11H3V7m9 3v6m-3-3 3-3 3 3',chart:'M3 3v18h18M6 16l5-6 4 3 5-8',layers:'m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',check:'m5 12 4 4L19 6',arrow:'M19 12H5m7-7-7 7 7 7',lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',play:'m8 5 12 7-12 7Z',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'};
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
function FolderPicker({id,title,description,files,onPick,disabled}:{id:string;title:string;description:string;files:File[];onPick:(files:File[])=>void;disabled:boolean}){
 const classes=new Set(files.map(f=>f.webkitRelativePath.split('/')[1]).filter(Boolean)).size;
 return <div className="lab-upload"><div className="lab-card-heading"><span className="lab-icon"><Icon name="folder"/></span><div><h3>{title}</h3><span>{description}</span></div><span className={'lab-state '+(files.length?'is-ready':'')}>{files.length?'Selected':'Required'}</span></div>
 <label className={'lab-drop '+(disabled?'is-disabled':'')} htmlFor={id}><Icon name="folder" size={26}/><strong>{files.length?'Replace folder':'Browse image folder'}</strong><span>PNG, JPEG or WebP · class subfolders</span></label>
 <input className="lab-file" id={id} aria-label={title} type="file" ref={el=>{el?.setAttribute('webkitdirectory','');}} multiple disabled={disabled} onChange={e=>onPick(Array.from(e.target.files??[]))}/>
 <div className="lab-file-info"><span><b>{files.length}</b> images</span><span><b>{classes}</b> classes</span><span><b>{(files.reduce((n,f)=>n+f.size,0)/1048576).toFixed(1)}</b> MB</span></div></div>;
}
export default function DatasetLab({onRelease}: {onRelease?:()=>void} = {}){
 const [training,setTraining]=useState<File[]>([]),[holdout,setHoldout]=useState<File[]>([]);
 const [epochs,setEpochs]=useState(()=>loadEpochs("datasets",20,100)),[busy,setBusy]=useState(false),[message,setMessage]=useState('Select both folders to begin.');
 const [progress,setProgress]=useState(0),[error,setError]=useState(''),[metrics,setMetrics]=useState<Metrics|null>(null);
 const [history,setHistory]=useState<number[]>([]),[counts,setCounts]=useState<{label:string;train:number;test:number}[]>([]);
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 const ready=!!training.length&&!!holdout.length;
 const validEpoch=Number.isInteger(epochs)&&epochs>=1&&epochs<=100;
 function reset(){setMetrics(null);setHistory([]);setCounts([]);setError('');setProgress(0);setMessage('Ready to validate folders.');}
 async function run(){
  if(!ready||!validEpoch||busy)return;
  const abort=new AbortController();controller.current=abort;setBusy(true);reset();
  try{
   setMessage('Reading training images…');
   const a=await readFolder(training,abort.signal,n=>setProgress(.2*n/training.length));
   setMessage('Reading held-out images…');
   const b=await readFolder(holdout,abort.signal,n=>setProgress(.2+.2*n/holdout.length));
   const labels=validateSplits(a,b);
   const count=(s:Sample[],label:string)=>s.filter(x=>x.label===label).length;
   setCounts(labels.map(label=>({label,train:count(a,label),test:count(b,label)})));
   setMessage('Training local baseline…');
   const result=await trainBaseline(a,b,epochs,abort.signal,(e,loss)=>{setHistory(h=>[...h,loss]);setProgress(.4+.6*e/epochs);setMessage('Epoch '+e+' / '+epochs);});
   setMetrics(result);setMessage('Completed — measured on the supplied holdout.');setProgress(1);
  }catch(e){setError(abort.signal.aborted?'Run cancelled.':e instanceof Error?e.message:String(e));setMessage('Run stopped.');}
  finally{setBusy(false);controller.current=null;}
 }
 function download(){
  if(!metrics)return;
  const blob=new Blob([JSON.stringify({method:'Educational RGB histogram softmax baseline',epochs,counts,loss:history,holdout:metrics,limitations:'Exact duplicate checks only; no independent-scene verification or operational validation.'},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='dataset-lab-evaluation.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const stages=[{name:'Dataset',detail:'Import & validate',done:counts.length>0,active:!counts.length},{name:'Training',detail:'Fit local baseline',done:!!metrics,active:busy&&counts.length>0},{name:'Evaluation',detail:'Independent holdout',done:!!metrics,active:!!metrics}];
 const maxLoss=Math.max(.001,...history);
 return <main className="dataset-lab"><ResearchNavigation view="datasets" status="Browser-only baseline"/>
 <div className="lab-body"><div className="lab-intro"><div><p className="lab-kicker">RESEARCH WORKSPACE <span>/</span> EXPERIMENTS</p><h1>Dataset Lab<span>.</span></h1><p>Build, train and evaluate an educational image classifier in your browser.</p></div><div className="lab-tag"><Icon name="lock" size={16}/> Data stays on this device</div></div>
 <ArchivedModelEvidence/>
 <ResearchDraftControls draftKey="datasets" draft={{epochs,train:training,test:holdout}} disabled={busy} onRelease={!metrics&&!history.length&&!counts.length?onRelease:undefined} onRestore={d=>{setTraining(d.train);setHoldout(d.test);setEpochs(d.epochs);storeEpochs("datasets",d.epochs,100);reset();}}/>
 <div className="lab-pipeline" aria-label="Experiment stages">{stages.map((s,i)=><div className={'lab-step '+(s.done?'done':s.active?'active':'')} key={s.name}><span className="lab-step-num">{s.done?<Icon name="check" size={16}/>:('0'+(i+1))}</span><div><strong>{s.name}</strong><small>{s.detail}</small></div></div>)}</div>
 <div className="lab-workspace"><section className="lab-card lab-datasets"><div className="lab-section-top"><div><p className="lab-overline">01 · DATA INPUT</p><h2>Dataset preparation</h2></div><Icon name="layers"/></div><p>Keep training and evaluation images in separate folders, each organized by class.</p>
 <div className="lab-grid"><FolderPicker id="training" title="Training set" description="Learn class patterns" files={training} disabled={busy} onPick={f=>{setTraining(f);reset();}}/><FolderPicker id="holdout" title="Holdout set" description="Measure on unseen images" files={holdout} disabled={busy} onPick={f=>{setHoldout(f);reset();}}/></div>
 {counts.length>0&&<div className="lab-summary"><h3>Validated class distribution</h3><div className="lab-table-scroll"><table><thead><tr><th>Class</th><th>Training</th><th>Holdout</th></tr></thead><tbody>{counts.map(c=><tr key={c.label}><td>{c.label}</td><td>{c.train}</td><td>{c.test}</td></tr>)}</tbody></table></div></div>}
 <div className="lab-footnote"><Icon name="check" size={15}/> Exact-byte duplicate checks · independent-scene review still required</div></section>
 <section className="lab-card lab-config"><div className="lab-section-top"><div><p className="lab-overline">02 · CONFIGURATION</p><h2>Training setup</h2></div><Icon name="layers"/></div><div className="lab-model"><span>MODEL</span><strong>Softmax baseline</strong><small>24 RGB histogram features · educational</small></div><label className="lab-epoch">Epochs <input type="number" min="1" max="100" value={epochs} disabled={busy} onChange={e=>{const value=Number(e.target.value);setEpochs(value);reset();storeEpochs("datasets",value,100);}}/></label><div className="lab-spec"><span>Classes</span><b>2–10</b><span>Images / split</span><b>Up to 2,000</b><span>Size / split</span><b>Up to 200 MB</b></div><button className="lab-primary" disabled={busy||!ready||!validEpoch} onClick={run}><Icon name="play" size={17}/>{busy?'Training in progress':'Validate & train'}</button>{busy&&<button className="lab-cancel" onClick={()=>controller.current?.abort()}>Cancel run</button>}<div className="lab-progress-head"><span>Run progress</span><b>{Math.round(progress*100)}%</b></div><progress max={1} value={progress}/><p role="status" className="lab-run-message">{message}</p>{error&&<p role="alert" className="lab-error">{error}</p>}</section></div>
 <section className="lab-card lab-performance"><div className="lab-section-top"><div><p className="lab-overline">03 · TRAINING TELEMETRY</p><h2>Training loss</h2></div><span className="lab-state">{history.length} / {epochs} epochs</span></div><div className="lab-loss"><strong>{history.length?history.at(-1)?.toFixed(4):'—'}</strong><span>Latest cross-entropy</span></div>
 <div className="lab-plot"><svg className="lab-chart" viewBox="0 0 760 160" preserveAspectRatio="none" role="img" aria-label="Training cross entropy by epoch">{[12,48,84,120,156].map(y=><line key={y} x1="0" x2="760" y1={y} y2={y} stroke="#283b4d" strokeDasharray="4 5"/>)}{history.length>0&&<polyline fill="none" stroke="#6be1d6" strokeWidth="2.5" vectorEffect="non-scaling-stroke" points={history.map((v,i)=>[(i/Math.max(1,epochs-1))*748+6,150-(v/maxLoss)*136].join(',')).join(' ')}/>}</svg>{!history.length&&<div className="lab-plot-empty"><Icon name="chart" size={25}/><span>Loss curve appears during a training run</span></div>}</div><div className="lab-axis"><span>Epoch 1</span><span>Epoch {epochs}</span></div></section>
 <section className="lab-card"><div className="lab-section-top"><div><p className="lab-overline">04 · HOLDOUT RESULTS</p><h2>Model evaluation</h2></div><button className="lab-export" disabled={!metrics} onClick={download}><Icon name="download" size={16}/> Export JSON</button></div><p>{metrics?'Measured on '+metrics.count+' held-out images.':'Complete a run to unlock measured evaluation results.'}</p><div className="lab-metrics">{[['Accuracy',metrics?.accuracy],['Macro precision',metrics?.precision],['Macro recall',metrics?.recall],['Macro F1',metrics?.f1]].map(([label,value])=><div key={String(label)}><span>{label}</span><strong>{typeof value==='number'?pct(value):'—'}</strong><small>Held-out evaluation</small></div>)}</div>
 {metrics&&<><h3>Confusion matrix</h3><div className="lab-table-scroll"><table><thead><tr><th>Actual / predicted</th>{metrics.labels.map(l=><th key={l}>{l}</th>)}</tr></thead><tbody>{metrics.matrix.map((row,i)=><tr key={metrics.labels[i]}><th>{metrics.labels[i]}</th>{row.map((n,j)=><td key={j} className={i===j?'lab-diagonal':''}>{n}</td>)}</tr>)}</tbody></table></div></>}
 <p>Results apply only to the supplied split, not generalization or production readiness.</p></section>
 <BrowserReportArchive kind="baseline" reports={metrics?evaluationSummary("baseline",epochs,metrics):[]}/><aside className="lab-notice"><Icon name="lock"/><div><strong>Research boundaries</strong><p>Use benign classroom image collections, such as fruit or flowers. This is a global color-histogram baseline, not deep vision training. No object localization, live-feed integration or server uploads.</p></div></aside>
 </div></main>;
}
