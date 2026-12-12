import ResearchNavigation from './ResearchNavigation';
import { useEffect, useRef, useState } from 'react';
import { presentationReports, contradictionExample } from '../data/judgePresentation';
import './judgePresentation.css';

type Report=typeof presentationReports[number];
const steps=[
  {title:'Research objective',time:'20 sec'},
  {title:'Documented outcomes',time:'50 sec'},
  {title:'Contrasting case',time:'40 sec'},
  {title:'Contradictions',time:'30 sec'},
  {title:'Review report',time:'40 sec'},
];
function CaseReport({report, printable=false}:{report:Report; printable?:boolean}) {
  return <article className="jp-case">
    <div className="jp-eyebrow">{report.scope}</div>
    <h2>{report.title}</h2>
    <div className="jp-metrics">
      <div><span>Records</span><strong>{report.recordCount}</strong></div>
      <div><span>Propositions</span><strong>{report.groups.length}</strong></div>
      <div><span>Original snapshots</span><strong>{report.sources.length?report.captured+'/'+report.sources.length:'N/A'}</strong></div>
      <div><span>Alternate publications</span><strong>{report.additional.length}</strong></div>
    </div>
    {report.groups.map(g=><div className="jp-claim" key={g.claim}>
      <h3>{g.claim}</h3><span className="jp-status">{g.state}</span>
      <p>{g.explanation}</p>
      <details className="jp-detail" open={printable||undefined}><summary>Evidence references ({g.records.length})</summary>
      {g.records.map(r=><div key={r.id} className="jp-record"><strong>{r.id} · {r.publisher}</strong><span>{r.published} · {r.stance}</span><p>{r.note}</p>{report.sources.some(s=>s.url===r.reference)?<a href={r.reference} target="_blank" rel="noopener noreferrer">Official publication</a>:<span>{r.reference}</span>}</div>)}</details>
    </div>)}
    {!!report.sources.length&&<div className="jp-source-list"><h3>Source coverage</h3>{report.sources.map(s=><div key={s.id}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.id}</a><span>{s.status==='captured'?'Captured · SHA-256 recorded':'Original snapshot missing'}</span></div>)}{report.additional.map(s=><div key={s.id}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.id}</a><span>Alternate publication, not original</span></div>)}</div>}
    <p className="jp-limit">{report.limitations} Independent review: {report.independentReview}.</p>
  </article>;
}

export default function JudgePresentation(){
  const [step,setStep]=useState(0);
  const scroll=useRef<HTMLElement>(null);
  useEffect(()=>{scroll.current?.scrollTo({top:0,behavior:'instant'});},[step]);
  const params=new URLSearchParams(window.location.search);params.set('view','evidence');
  const evidenceUrl=window.location.pathname+'?'+params.toString();
  return <main ref={scroll} className="jp" aria-labelledby="jp-title">
    <ResearchNavigation view="presentation" status="Historical briefing"/>
    <header className="jp-header"><div><div className="jp-eyebrow">STARFORGE / Historical research</div><h1 id="jp-title">Evidence intelligence briefing</h1><p>Offline demonstration · historical documents only</p></div><a href={evidenceUrl}>Open evidence workspace</a></header>
    <div className="jp-body">
      <nav aria-label="Presentation steps" className="jp-nav">{steps.map((s,i)=><button key={s.title} aria-current={i===step?'step':undefined} onClick={()=>setStep(i)}><span className="jp-number">{String(i+1).padStart(2,'0')}</span><span>{s.title}<small>{s.time}</small></span></button>)}</nav>
      <div className="jp-content">
        <div className="jp-step-header"><span>STEP {step+1} / {steps.length}</span><span>Suggested speaking time: {steps[step].time}</span></div>
        {step===0&&<article className="jp-intro"><div className="jp-eyebrow">The problem</div><h2>Evidence should be traceable, not assumed.</h2><p>Historical maritime environmental records can describe the same event from different perspectives. STARFORGE organizes those documents, preserves conflicting statements and keeps legal findings separate from environmental observations.</p><div className="jp-metrics"><div><span>Historical cases</span><strong>2</strong></div><div><span>Evidence records</span><strong>{presentationReports.reduce((n,r)=>n+r.recordCount,0)}</strong></div></div><p className="jp-limit">This is a historical document-review prototype. It does not infer current vessel activity or determine criminal liability.</p></article>}
        {step===1&&<CaseReport report={presentationReports[0]}/>}
        {step===2&&<CaseReport report={presentationReports[1]}/>}
        {step===3&&<><p className="jp-limit">The following example is synthetic and deliberately contradictory. It is not a real maritime incident.</p><CaseReport report={contradictionExample}/></>}
        {step===4&&<article className="jp-intro"><h2>Historical review report</h2><p>Print a self-contained report of the two historical archives, source references, explanations and unresolved limitations. The separate synthetic example is labeled as such.</p><button className="jp-primary" onClick={()=>window.print()}>Print / Save as PDF</button><p className="jp-limit">No independent expert review or illegal-activity classification accuracy is claimed.</p></article>}
        <footer className="jp-controls"><button disabled={step===0} onClick={()=>setStep(s=>Math.max(0,s-1))}>Previous</button><button className="jp-primary" onClick={()=>setStep(s=>s===steps.length-1?0:s+1)}>{step===steps.length-1?'Restart demo':'Next step'}</button></footer>
      </div>
    </div>
    <div className="jp-print"><h1>STARFORGE — Historical evidence review</h1><p>Historical research only. Independent review not performed. No automated legal determination or current vessel assessment.</p>{presentationReports.map(r=><CaseReport key={r.title} report={r} printable/>)}<h2>Separate synthetic illustration</h2><CaseReport report={contradictionExample} printable/></div>
  </main>;
}
