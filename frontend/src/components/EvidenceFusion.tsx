import { useEffect, useMemo, useRef, useState } from 'react';
import { consolidate, demoArchive, parseArchive, type ArchiveCase } from '../data/evidenceFusion';
import './historicalBenchmark.css';
import CaseExplanation from './CaseExplanation';
import ResearchNavigation from './ResearchNavigation';
import {filterEvidence,type EvidenceFilter} from '../data/evidenceSearch';
import {DRAFT_KEY,encodeEvidenceDraft,decodeEvidenceDraft} from '../data/evidenceDraft';
import sourceManifest from '../data/historicalSourceManifest.json';
import alternateManifest from '../data/historicalAlternateManifest.json';
import stateManifest from '../data/historicalStateManifest.json';
import { curatedArchive, margaraArchive, curatedArchives } from '../data/curatedArchive';
export default function EvidenceFusion() {
  const [archive,setArchive]=useState<ArchiveCase>(demoArchive);
  const [error,setError]=useState('');
  const [draftMessage,setDraftMessage]=useState('');
  const importSequence=useRef(0);
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<EvidenceFilter>('all');
  const [jump,setJump]=useState<{id:string}|null>(null);
  const clearFilters=()=>{setQuery('');setFilter('all');};
  const recordIds=useMemo(()=>new Map(archive.records.map((r,i)=>[r.id,'ef-record-'+i])),[archive]);
  const jumpToRecord=(id:string)=>{clearFilters();setJump({id});};
  useEffect(()=>{if(!jump)return;const target=document.getElementById(recordIds.get(jump.id)??'');if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'center'});}setJump(null);},[jump,recordIds]);
  const navigate=(view?: string)=>{const params=new URLSearchParams(window.location.search); if(view)params.set('view',view);else params.delete('view');return window.location.pathname+(params.size?'?'+params.toString():'');};
  const selectArchive=(next:ArchiveCase)=>{importSequence.current++;setArchive(next);setError('');clearFilters();setJump(null);};
  const groups=useMemo(()=>consolidate(archive.records),[archive]);
  const visibleGroups=useMemo(()=>filterEvidence(groups,query,filter),[groups,query,filter]);
  const curated=curatedArchives.some(a=>archive===a);
  const sources=curated?sourceManifest.sources.filter(s=>archive.records.some(r=>r.reference===s.url)):[];
  const alternatives=curated?[...alternateManifest.sources,...stateManifest.sources].filter(s=>sources.some(x=>x.id===s.relatedSourceId)):[];
  function saveDraft(){try{localStorage.setItem(DRAFT_KEY,encodeEvidenceDraft({archive,query,filter}));setDraftMessage('Evidence draft saved on this device.');}catch(e){setDraftMessage('Save failed: '+(e instanceof Error?e.message:'Storage unavailable'));}}
  function restoreDraft(){try{const text=localStorage.getItem(DRAFT_KEY);if(text===null){setDraftMessage('No saved evidence draft.');return;}const draft=decodeEvidenceDraft(text);selectArchive(draft.archive);setQuery(draft.query);setFilter(draft.filter);setDraftMessage('Evidence draft restored.');}catch{setDraftMessage('Saved draft could not be restored. Current archive unchanged.');}}
  function clearDraft(){try{localStorage.removeItem(DRAFT_KEY);setDraftMessage('Saved evidence draft cleared.');}catch{setDraftMessage('Unable to clear saved draft.');}}
  function download() {
    const blob=new Blob([JSON.stringify({archive,independentExpertReview:'Pending',reviewPolicy:'Deferred for hackathon MVP',sourceSnapshots:sources,alternatePublications:alternatives,sourceReview:curated?'Official publisher pages manually reviewed 2026-12-12':'Not independently verified',claims:groups,limitations:'Declared origins are not independently verified. No automated legal determination.'},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='starforge-archive-review.json'; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <main className="historical-benchmark evidence-fusion" aria-labelledby="ef-title">
    <ResearchNavigation view="evidence" status="Historical documents"/>
    <header className="hb-header"><div><p className="hb-kicker">STARFORGE / Research archive</p><h1 id="ef-title">Evidence fusion</h1></div><nav className="ef-actions"><a className="hb-button" href={navigate()}>Back to dashboard</a></nav></header>
    <p className="hb-warning"><strong>Historical document review only</strong><br/>Source claims and declared origins are not independently authenticated. This workspace does not assess current vessels or determine illegality.</p>
    <section><h2>{archive.title}</h2><p>{curated?'CURATED HISTORICAL ARCHIVE - official pages manually reviewed 2026-12-12':archive.synthetic?'SYNTHETIC EXAMPLE - not real evidence':'USER-SUPPLIED ARCHIVE - unverified'}</p><p>{archive.records.length} source records / {groups.length} claim groups</p>
    <button type="button" className="hb-button" onClick={()=>selectArchive(curatedArchive)}>Load documented historical case</button> <button type="button" className="hb-button" onClick={()=>selectArchive(margaraArchive)}>Load coral restoration case</button><p>{curated?sources.filter(s=>s.status==='captured').length+' / '+sources.length+' source snapshots captured and hash-checked on the development machine.':null}</p><p>{alternatives.length?alternatives.length+' separately captured alternate official publications; original missing snapshots remain missing.':null}</p><p>Source review is not cryptographic authentication or independent legal review. A missing legal outcome is not proof of innocence or wrongdoing.</p><label>Import historical archive JSON <input type="file" accept=".json,application/json" onChange={async e=>{const file=e.currentTarget.files?.[0]; e.currentTarget.value=''; if(!file)return; const sequence=++importSequence.current; try {if(file.size>2_000_000)throw Error('Maximum file size is 2 MB.'); const next=parseArchive(await file.text());if(sequence===importSequence.current){setArchive(next);setError('');clearFilters();setJump(null);}}catch(err){if(sequence===importSequence.current)setError(err instanceof Error?err.message:'Invalid archive');}}}/></label>
    {error&&<p role="alert">{error}</p>} <button type="button" className="hb-button" onClick={download}>Export review JSON</button> <button type="button" className="hb-button" onClick={()=>selectArchive(demoArchive)}>Reset example</button></section>
    <section aria-labelledby="ef-draft-title"><h2 id="ef-draft-title">Local evidence draft</h2><p>Save the selected archive and filters explicitly on this browser. Imported documents may contain private information; save only material you are permitted to retain. Nothing is uploaded. Reset example does not delete the saved draft.</p><div className="ef-actions"><button className="hb-button" onClick={saveDraft}>Save evidence draft</button><button className="hb-button" onClick={restoreDraft}>Restore evidence draft</button><button className="hb-button" onClick={clearDraft}>Clear saved evidence draft</button></div><p aria-live="polite" data-evidence-draft-message>{draftMessage}</p></section>
    <CaseExplanation archive={archive} curated={curated} captured={sources.filter(s=>s.status==="captured").length} originals={sources.length} alternatives={alternatives.length} onRecordSelect={jumpToRecord}/>
    <section className="ef-filter" aria-label="Evidence browsing"><h2>Browse source records</h2><div className="ef-filter-controls"><label>Search evidence<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Record ID, publisher, claim or keyword"/></label><label>Proposition status<select value={filter} onChange={e=>setFilter(e.target.value as EvidenceFilter)}><option value="all">All groups</option><option value="supported">Supported</option><option value="disputed">Disputed</option><option value="contradicted">Contradicted</option><option value="context">Context only</option></select></label><button className="hb-button" onClick={clearFilters}>Clear filters</button></div><p role="status">Showing {visibleGroups.length} of {groups.length} claim groups.</p><p>Matching groups retain every source record, including contradictions. Summary and JSON export always cover the complete archive.</p></section>
    <div className="hb-grid">{visibleGroups.map(group=><section key={group.claim}><h2>{group.claim}</h2><p><strong>{group.state}</strong></p><p>{group.supportingOrigins} supporting / {group.contradictingOrigins} contradicting declared origins. Counts do not establish accuracy.</p>
    {group.records.map(r=><article key={r.id} id={recordIds.get(r.id)} tabIndex={-1} className="ef-source-record"><h3>{r.publisher} - {r.stance}</h3><p className="ef-record-id">Record {r.id}</p><p>{r.published} / {curated?<a href={r.reference} target="_blank" rel="noopener noreferrer">Official source</a>:r.reference}</p>{curated&&<p>Snapshot: {sources.find(s=>s.url===r.reference)?.status==='captured'?'Captured; SHA-256 recorded':'Not captured'}</p>}{curated&&alternatives.filter(s=>s.relatedSourceId===sources.find(x=>x.url===r.reference)?.id).map(s=><p key={s.id}><a href={s.url} target='_blank' rel='noopener noreferrer'>Alternate official publication</a> - SHA-256 recorded; not the original source.</p>)}<p>Declared origin: {r.origin}</p><p>{r.note}</p></article>)}</section>)}</div>
    {!groups.length&&<p>No records supplied. No finding can be made.</p>}{groups.length>0&&!visibleGroups.length&&<p>No matching claim groups. Clear filters to see the archive.</p>}
    <section><h2>Review limitations</h2><p>Independent expert review is deferred for the hackathon MVP; this is not a validated legal classifier.</p><p>Claim grouping uses exact normalized text; origin independence is supplied, not verified. Contradictions remain unresolved. No automated legal conclusion or risk score is produced.</p></section>
  </main>;
}
