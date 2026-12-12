import ResearchNavigation from './ResearchNavigation';
import audit from '../data/historicalAudit.json';
import './datasetLab.css';
const number=(n:number)=>n.toLocaleString('en-US');
export default function HistoricalReview(){
 const checks=[['NPY header readability',audit.readableHeaders,audit.arrays],['Payload length consistency',audit.sizeConsistent,audit.arrays],['SHA-256 file coverage',audit.hashed,audit.arrays]];
 function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(audit,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='historical-archive-audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <main className="dataset-lab"><ResearchNavigation view="archive" status="Offline evidence"/>
 <div className="lab-body"><div className="lab-intro"><div><p className="lab-kicker">RESEARCH WORKSPACE / DATA QUALITY</p><h1>Historical dataset review<span>.</span></h1><p>Read-only integrity and documentation review for the supplied archive.</p></div><button className="lab-tag" onClick={download}>Export audit JSON</button></div>
 <section className="lab-card"><div className="lab-section-top"><div><p className="lab-overline">SOURCE ARCHIVE</p><h2>{audit.archive}</h2></div><span className="lab-state">Static audit snapshot</span></div><p>Audited {new Date(audit.auditedAt).toISOString().replace('T',' ').slice(0,19)} UTC</p>
 <div className="lab-metrics">{[['Array files',number(audit.arrays)],['Archive size',(audit.bytes/1e9).toFixed(2)+' GB'],['Readable headers',number(audit.readableHeaders)+'/'+number(audit.arrays)],['Exact duplicates',number(audit.duplicateFiles)]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong><small>Measured from supplied files</small></div>)}</div></section>
 <div className="lab-workspace"><section className="lab-card"><p className="lab-overline">01 / INTEGRITY</p><h2>File-level checks</h2><p>Headers and byte lengths checked without interpreting array content.</p>{checks.map(([label,passed,total])=><div key={String(label)}><div className="lab-progress-head"><span>{label}</span><b>{passed} / {total}</b></div><progress max={Number(total)||1} value={Number(passed)}/></div>)}<div className="lab-model"><span>READ ERRORS</span><strong>{audit.errors}</strong><small>Exact duplicate groups: {audit.duplicateGroups}</small></div><h3>Array metadata</h3><table><thead><tr><th>Rank</th><th>Data type</th><th>Files</th></tr></thead><tbody>{audit.types.map(t=><tr key={t.rank+t.dtype}><td>{t.rank}</td><td>{t.dtype}</td><td>{t.count}</td></tr>)}</tbody></table></section>
 <section className="lab-card"><p className="lab-overline">02 / DOCUMENTATION</p><h2>Evidence gaps</h2><div className="lab-model"><span>DOCUMENTATION FILES</span><strong>{audit.documentationFiles}</strong></div><div className="lab-model"><span>LABELS</span><strong>{audit.labelStatus}</strong><small>No class annotations established.</small></div><div className="lab-model"><span>PROVENANCE</span><strong>{audit.provenanceStatus}</strong><small>Publisher and license not established.</small></div><div className="lab-model"><span>BENCHMARK</span><strong>Unavailable</strong><small>{audit.benchmarkStatus}</small></div></section></div>
 <aside className="lab-notice"><div><strong>Scope and limitations</strong><p>{audit.scope} Byte-level uniqueness does not establish independent samples or exclude near-duplicates. No image-level classification, locations, model training, or live detection is part of this page.</p></div></aside>
 </div></main>;
}
