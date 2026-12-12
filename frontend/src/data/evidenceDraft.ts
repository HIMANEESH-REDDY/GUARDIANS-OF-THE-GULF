import {demoArchive,parseArchive,type ArchiveCase} from './evidenceFusion';
import {curatedArchive,margaraArchive} from './curatedArchive';
import type {EvidenceFilter} from './evidenceSearch';

export const DRAFT_KEY='starforge.evidence.draft.v1';
const MAX_BYTES=2_000_000;
export type EvidenceDraft={archive:ArchiveCase;query:string;filter:EvidenceFilter};
const filters=['all','supported','disputed','contradicted','context'];
function validateSettings(query:unknown,filter:unknown): {query:string;filter:EvidenceFilter} {
  if(typeof query!=='string'||query.length>4000||typeof filter!=='string'||!filters.includes(filter))throw Error('Invalid draft settings.');
  return {query,filter:filter as EvidenceFilter};
}
function bounded(text:string){if(new TextEncoder().encode(text).length>MAX_BYTES)throw Error('Draft exceeds 2 MB. Export JSON instead.');return text;}
export function encodeEvidenceDraft(draft:EvidenceDraft):string{
  const settings=validateSettings(draft.query,draft.filter);
  const builtin=draft.archive===demoArchive?'demo':draft.archive===curatedArchive?'cosco':draft.archive===margaraArchive?'margara':null;
  return bounded(JSON.stringify({version:1,...settings,...(builtin?{builtin}:{archive:parseArchive(JSON.stringify(draft.archive))})}));
}
export function decodeEvidenceDraft(text:string):EvidenceDraft{
  const x=JSON.parse(bounded(text));
  if(!x||typeof x!=='object'||x.version!==1)throw Error('Unsupported evidence draft.');
  const settings=validateSettings(x.query,x.filter);
  let archive:ArchiveCase;
  if('builtin' in x){
    if('archive' in x)throw Error('Ambiguous draft.');
    if(x.builtin==='demo')archive=demoArchive;
    else if(x.builtin==='cosco')archive=curatedArchive;
    else if(x.builtin==='margara')archive=margaraArchive;
    else throw Error('Unknown built-in archive.');
  }else archive=parseArchive(JSON.stringify(x.archive));
  return {archive,...settings};
}
