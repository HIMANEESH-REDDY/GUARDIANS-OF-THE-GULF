import BrowserReportArchive from './BrowserReportArchive';
import ResearchNavigation from './ResearchNavigation';
import {useRef,useState,useEffect} from 'react';
import {inventory,readNpyHeader} from '../data/folderIntake';
import './datasetLab.css';
import {inspectQuality} from '../data/intakeQuality';
import IntakeAnalytics,{type IntakeReport} from './IntakeAnalytics';
type Report=IntakeReport;
export default function FolderIntake(){
 const [report,setReport]=useState<Report|null>(null),[busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[error,setError]=useState('');
 const runId=useRef(0);
 useEffect(()=>()=>{runId.current++;},[]);
 async function scan(files:File[]){
  const id=++runId.current;setReport(null);setError('');setProgress(0);
  if(!files.length)return;
  if(files.length>20000){setError('Select a folder with at most 20,000 files.');return;}
  setBusy(true);
  try{
   const summary=inventory(files);
   const arrays=files.filter(f=>f.name.toLowerCase().endsWith('.npy'));
   const headers={checked:0,readable:0,consistent:0,unsupported:0,types:{} as Record<string,number>};
   for(const f of arrays){
    if(id!==runId.current)return;
    headers.checked++;
    try{const h=await readNpyHeader(f);headers.readable++;if(h.consistent)headers.consistent++;const key=h.dtype+' / rank '+h.rank;headers.types[key]=(headers.types[key]??0)+1;}
    catch{headers.unsupported++;}
    setProgress(.35*headers.checked/Math.max(1,arrays.length));
   }
   const quality=await inspectQuality(files,()=>id===runId.current,n=>{if(id===runId.current)setProgress(.35+.65*n);}); if(id===runId.current){setReport({...summary,headers,quality,auditedAt:new Date().toISOString()});setProgress(1);}
  }catch(e){if(id===runId.current)setError(String(e));}
  finally{if(id===runId.current)setBusy(false);}
 }
 function cancel(){runId.current++;setBusy(false);setProgress(0);setError('Scan cancelled.');}
 function download(){if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='folder-intake-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <main className="dataset-lab"><ResearchNavigation view="intake" status="On-device inspection"/>
 <div className="lab-body"><div className="lab-intro"><div><p className="lab-kicker">RESEARCH WORKSPACE / UNIVERSAL INTAKE</p><h1>Dataset Intake<span>.</span></h1><p>Choose a folder. Inspect its structure before selecting a research workflow.</p></div><span className="lab-tag">Local only · No server upload</span></div>
 <section className="lab-card"><p className="lab-overline">01 / SELECT SOURCE</p><h2>Import any folder</h2><p>Images, arrays, tables, annotations and other file formats are inventoried automatically. Files are not modified.</p><label className={'lab-drop '+(busy?'is-disabled':'')} htmlFor="universal-folder"><strong>{busy?'Inspecting folder…':'Choose dataset folder'}</strong><span>Select an entire directory, including subfolders</span></label><input id="universal-folder" className="lab-file" aria-label="Choose dataset folder" type="file" multiple ref={e=>e?.setAttribute('webkitdirectory','')} disabled={busy} onChange={e=>{void scan(Array.from(e.target.files??[]));e.target.value='';}}/>
 {busy&&<><progress max={1} value={progress}/><button onClick={cancel}>Cancel scan</button></>}{error&&<p role="alert" className="lab-error">{error}</p>}</section>
 {report&&<IntakeAnalytics report={report} onExport={download}/>}<BrowserReportArchive kind="intake" reports={report?[{kind:"intake",files:report.files,bytes:report.bytes,hashed:report.quality.hashed,duplicateFiles:report.quality.duplicateFiles,emptyFiles:report.quality.emptyFiles}]:[]}/>
 <a className="lab-back" href="?view=archive">View the earlier verified archive audit</a></div></main>;
}
