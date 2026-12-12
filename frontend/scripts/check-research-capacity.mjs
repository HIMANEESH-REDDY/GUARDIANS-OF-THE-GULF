import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
const base=process.env.RESEARCH_TEST_ORIGIN||'http://127.0.0.1:4176';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'research-capacity-'));
const browser=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws,seq=0;const pending=new Map();
async function wait(fn,limit=160){for(let i=0;i<limit;i++){try{const r=await fn();if(r)return r;}catch{}await sleep(250);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},90000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text+' '+JSON.stringify(r.exceptionDetails.exception));return r.result.value;}
const panel='[data-research-panel]:not([hidden])';
async function go(view){await evaluate("document.querySelector('.research-shell-nav a[href=\"?view="+view+"\"]').click()");await wait(()=>evaluate("document.querySelector('[data-research-panel]:not([hidden]) main h1')&&document.querySelector('.research-shell-nav a[aria-current=page]')?.getAttribute('href')==='?view="+view+"'"));}
async function memory(){
 await send('HeapProfiler.collectGarbage');await sleep(1000);
 const metrics=Object.fromEntries((await send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
 const dom=await send('Memory.getDOMCounters');
 let privateBytes=null,workingSetBytes=null;
 try{
 const ps="\$root="+browser.pid+"; \$all=Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\"; \$ids=@(\$root); for(\$i=0;\$i -lt 8;\$i++){\$ids+=@(\$all | Where-Object {\$ids -contains \$_.ParentProcessId -and \$ids -notcontains \$_.ProcessId} | ForEach-Object ProcessId)}; \$p=Get-Process -Id (\$ids | Select-Object -Unique) -ErrorAction SilentlyContinue; @{privateBytes=(\$p | Measure-Object PrivateMemorySize64 -Sum).Sum;workingSetBytes=(\$p | Measure-Object WorkingSet64 -Sum).Sum}|ConvertTo-Json -Compress";
 const data=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',ps],{encoding:'utf8',timeout:12000}));privateBytes=data.privateBytes;workingSetBytes=data.workingSetBytes;
 }catch(e){console.log('OS_MEMORY_UNAVAILABLE',String(e.message).slice(0,200));}
 return {heap:metrics.JSHeapUsedSize,nodes:dom.nodes,documents:dom.documents,privateBytes,workingSetBytes};
}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Performance.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:base+'/?view=datasets'});await wait(()=>evaluate("!!document.querySelector('#training')"));
 const estimate=await evaluate('navigator.storage.estimate()');console.log('QUOTA_BEFORE',JSON.stringify(estimate));
 // Storage-only synthetic fixtures: a PNG prefix with padding, never used for training.
 const result=await evaluate(`(async()=>{const c=document.createElement('canvas');c.width=16;c.height=16;const ctx=c.getContext('2d');ctx.fillStyle='green';ctx.fillRect(0,0,16,16);const png=await new Promise(r=>c.toBlob(r,'image/png'));const pad=new Uint8Array(8*1024*1024-png.size-4);for(const [id,folder] of [['training','train'],['holdout','test']]){const dt=new DataTransfer();for(let i=0;i<25;i++){const marker=new Uint8Array([folder==='train'?1:2,i,17,255]);const f=new File([png,pad,marker],i+'.png',{type:'image/png'});Object.defineProperty(f,'webkitRelativePath',{value:folder+'/fruit/'+i+'.png'});dt.items.add(f);}const input=document.getElementById(id);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}return [...document.querySelectorAll('#training,#holdout')].flatMap(i=>[...i.files]).reduce((n,f)=>n+f.size,0);})()`);
 assert.equal(result,400*1024*1024);console.log('SELECTED_BYTES',result);
 await wait(()=>evaluate("document.querySelector('.research-draft').textContent.includes('400.00 MiB')"));
 await go('intake');const before=await memory();console.log('MEMORY_RETAINED',JSON.stringify(before));
 await go('datasets');await evaluate("[...document.querySelectorAll('.research-draft button')].find(b=>b.textContent==='Save draft and release module').click()");
 await wait(()=>evaluate("!document.querySelector('[data-research-panel=datasets]') && !!document.querySelector('[data-research-panel=intake]:not([hidden])')"),360);
 const after=await memory();console.log('MEMORY_RELEASED',JSON.stringify(after));
 console.log('MEMORY_DELTA',JSON.stringify({heap:before.heap-after.heap,nodes:before.nodes-after.nodes,privateBytes:before.privateBytes===null||after.privateBytes===null?null:before.privateBytes-after.privateBytes,workingSetBytes:before.workingSetBytes===null||after.workingSetBytes===null?null:before.workingSetBytes-after.workingSetBytes}));
 const stored=await evaluate(`(async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('starforge-local-research-drafts',1);q.onsuccess=()=>r(q.result);q.onerror=j});try{const d=await new Promise((r,j)=>{const q=db.transaction('drafts').objectStore('drafts').get('datasets');q.onsuccess=()=>r(q.result);q.onerror=j});let bytes=0,valid=0;for(const [split,marker] of [[d.train,1],[d.test,2]])for(let i=0;i<split.length;i++){const row=split[i];bytes+=row.file.size;const tail=new Uint8Array(await row.file.slice(-4).arrayBuffer());if(tail[0]===marker&&tail[1]===i&&tail[2]===17&&tail[3]===255)valid++;}return {bytes,valid,train:d.train.length,test:d.test.length};}finally{db.close()}})()`);
 assert.deepEqual(stored,{bytes:400*1024*1024,valid:50,train:25,test:25});console.log('STORAGE_400_MIB_PASS',JSON.stringify(stored));
 await go('datasets');await evaluate("[...document.querySelectorAll('.research-draft button')].find(b=>b.textContent==='Restore local draft').click()");
 await wait(()=>evaluate("document.querySelector('[data-draft-message]')?.textContent==='Draft restored.'"),360);
 assert.equal(await evaluate("document.querySelectorAll('.lab-file-info')[0].querySelector('b').textContent"),'25');assert.equal(await evaluate("document.querySelectorAll('.lab-file-info')[1].querySelector('b').textContent"),'25');
 console.log('RESTORE_AFTER_RELEASE=PASS');
 await evaluate("[...document.querySelectorAll('.research-draft button')].find(b=>b.textContent==='Clear saved draft').click()");await wait(()=>evaluate("document.querySelector('[data-draft-message]')?.textContent==='Saved draft cleared.'"));console.log('CLEAR=PASS');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();browser.kill();await sleep(1500);try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});console.log('PROFILE_CLEANED');}catch(e){console.log('PROFILE_CLEANUP_FAILED',e.message);}}
