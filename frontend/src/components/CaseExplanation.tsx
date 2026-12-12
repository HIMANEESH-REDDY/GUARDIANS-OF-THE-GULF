import { explainArchive, explainClaim } from '../data/archiveExplanation';
import { consolidate, type ArchiveCase } from '../data/evidenceFusion';
import './caseExplanation.css';

export default function CaseExplanation({archive, curated, captured, originals, alternatives, onRecordSelect}:{
  archive:ArchiveCase; curated:boolean; captured:number; originals:number; alternatives:number; onRecordSelect:(id:string)=>void;
}) {
  const summary=explainArchive(archive);
  const groups=consolidate(archive.records);
  return <section className="ce-overview" aria-labelledby="ce-title">
    <header className="ce-header"><div><p className="hb-kicker">Research / Case explanation</p><h2 id="ce-title">Evidence at a glance</h2></div>
    <span className="ce-tag">{archive.synthetic?'Illustrative':curated?'Curated historical documents':'Unverified import'}</span></header>
    <div className="ce-metrics">
      <article><span>Evidence records</span><strong>{summary.recordCount}</strong></article>
      <article><span>Referenced documents</span><strong>{summary.publicationCount}</strong></article>
      <article><span>Supported propositions</span><strong>{summary.supported}</strong></article>
      <article><span>Disputed / contradicted</span><strong>{summary.disputed} / {summary.contradicted}</strong></article>
    </div>
    <p className="ce-period">Publication range: {summary.firstPublication ?? 'None'} to {summary.lastPublication ?? 'None'}. These are publication dates, not event timestamps.</p>
    <div className="ce-layout">
      <div><h3>Documented propositions</h3>{groups.length===0?<p>No supplied evidence.</p>:groups.map(g=><article key={g.claim} className="ce-claim">
        <h4>{g.claim}</h4><p>{explainClaim(g)}</p><small>Record references: {g.records.map(r=>r.id).join(', ')}</small><div className="ef-record-links">{g.records.map(r=><button key={r.id} type="button" className="hb-button" onClick={()=>onRecordSelect(r.id)}>Open record {r.id}</button>)}</div>
      </article>)}</div>
      <aside><h3>Evidence limitations</h3><dl className="ce-limits"><dt>Original source snapshots</dt><dd>{curated?captured+' of '+originals+' captured':'Not assessed'}</dd><dt>Alternate publications</dt><dd>{curated?alternatives:'Not assessed'}</dd><dt>Independent review</dt><dd>Not performed</dd><dt>Legal determination by system</dt><dd>None</dd></dl>
      <p>Source counts describe supplied documents, not probabilities or proof. No finding about current activity is made.</p></aside>
    </div>
  </section>;
}
