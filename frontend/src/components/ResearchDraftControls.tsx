import {useRef,useState} from 'react';
import {saveDraft,readDraft,deleteDraft,DRAFT_LIMITS,draftBytes,type DraftKey,type ResearchDraft} from '../data/researchDraft';
export default function ResearchDraftControls({draftKey,draft,disabled,onRestore,onRelease}:{draftKey:DraftKey;draft:ResearchDraft;disabled:boolean;onRestore:(draft:ResearchDraft)=>void;onRelease?:()=>void}){
 const limits=DRAFT_LIMITS[draftKey];
 const [working,setWorking]=useState(false),[message,setMessage]=useState('');
 const latest=useRef({draft,disabled,onRelease});
 latest.current={draft,disabled,onRelease};
 async function act(operation:'save'|'restore'|'delete'|'release'){
   if(working||disabled)return;
   setWorking(true);setMessage('');
   try{
     if(operation==='release'){
       if(!onRelease)return;
       await saveDraft(draftKey,draft);
       const current=latest.current;
       if(current.disabled||!current.onRelease||current.draft.epochs!==draft.epochs||current.draft.train!==draft.train||current.draft.test!==draft.test){setMessage('Draft saved, but newer work remains open.');return;}
       current.onRelease();return;
     }
     if(operation==='save'){await saveDraft(draftKey,draft);setMessage('Draft saved on this device.');}
     else if(operation==='delete'){await deleteDraft(draftKey);setMessage('Saved draft cleared.');}
     else {const saved=await readDraft(draftKey);if(!saved){setMessage('No saved draft.');return;}onRestore(saved);setMessage('Draft restored.');}
   }catch(e){setMessage(e instanceof Error?e.message:'Local draft operation failed.');}
   finally{setWorking(false);}
 }
 return <section className="lab-card research-draft"><h2>Local draft</h2><p>Epoch settings are saved automatically. Explicitly save selected benign classroom or environmental images to this browser profile (up to {limits.filesPerSplit.toLocaleString()} files per split, {limits.bytesPerSplit/1048576} MiB per split and {limits.totalBytes/1048576} MiB combined, subject to browser quota). Images remain on this device. Save and release closes the module after a successful save; reopen it and restore the draft. Restore replaces current selections; clear removes the saved copy, not your original files.</p>
 <p>Current selection: {draft.train.length+draft.test.length} files, {(draftBytes(draft)/1048576).toFixed(2)} MiB.</p>
 <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
 <button disabled={disabled||working} onClick={()=>void act('save')}>Save local draft</button>
 {onRelease&&<button disabled={disabled||working} onClick={()=>void act('release')}>Save draft and release module</button>}
 <button disabled={disabled||working} onClick={()=>void act('restore')}>Restore local draft</button>
 <button disabled={disabled||working} onClick={()=>void act('delete')}>Clear saved draft</button>
 </div><p aria-live="polite" data-draft-message>{message}</p></section>;
}
