import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';

const base = process.env.RESEARCH_TEST_ORIGIN || 'http://127.0.0.1:4176';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'research-nav-'));
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'], {stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); let ws,seq=0; const pending=new Map();
async function wait(fn){for(let i=0;i<100;i++){const result=await fn();if(result)return result;await sleep(200);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 async function page(view){await send('Page.navigate',{url:base+'/?view='+view});await wait(async()=>{try{return await evaluate("document.querySelector('.research-nav a[aria-current=page]')?.getAttribute('href')==='?view="+view+"'")}catch{return false}});}
 async function captureReport(selector){
  return evaluate(`(async()=>{let blob;const original=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return original.call(URL,b)};try{document.querySelector(${JSON.stringify(selector)}).click();return JSON.parse(await blob.text())}finally{URL.createObjectURL=original}})()`);
 }

 async function save(kind){
  const sel='[data-report-kind='+kind+']';
  await wait(()=>evaluate("!document.querySelector('"+sel+" button').disabled"));
  assert.equal(await evaluate("fetch('/api/research/browser-reports/"+kind+"').then(r=>r.json()).then(rows=>rows.length)"),0,'Report saved before explicit user action');
  console.log('EXPLICIT_CONSENT=PASS',kind);
  await evaluate("document.querySelector('"+sel+" button').click()");
  await wait(()=>evaluate("document.querySelector('"+sel+" [data-report-count]')?.textContent==='1 saved summaries'"));
  await send('Page.reload');
  await wait(async()=>{try{return await evaluate("document.querySelector('"+sel+" [data-report-count]')?.textContent==='1 saved summaries'")}catch{return false}});
  const rows=await evaluate("fetch('/api/research/browser-reports/"+kind+"').then(r=>r.json())");
  assert.equal(rows.length,1);assert.equal(rows[0].source,'browser-reported');
  assert.equal(rows[0].summary.kind,kind);
  const exported=await evaluate(`(async()=>{let blob;const original=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return original.call(URL,b)};try{document.querySelector('${sel} button:nth-child(2)').click();return JSON.parse(await blob.text())}finally{URL.createObjectURL=original}})()`);
  assert.deepEqual(exported,rows);
  console.log('ARCHIVE_SAVE_RELOAD_EXPORT=PASS',kind);
 }
 await page('datasets');
 await evaluate(`(async()=>{for(const [id,n] of [['training',2],['holdout',1]]){const dt=new DataTransfer();for(const label of ['fruit','leaves'])for(let i=0;i<n;i++){const c=document.createElement('canvas');c.width=16;c.height=16;const ctx=c.getContext('2d');ctx.fillStyle=label==='fruit'?'rgb('+(220+i*10+(id==='holdout'?5:0))+',0,0)':'rgb(0,'+(220+i*10+(id==='holdout'?5:0))+',0)';ctx.fillRect(0,0,16,16);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const f=new File([blob],i+'.png',{type:'image/png'});Object.defineProperty(f,'webkitRelativePath',{value:id+'/'+label+'/'+i+'.png'});dt.items.add(f);}const input=document.getElementById(id);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}return true;})()`);
 await wait(()=>evaluate('!document.querySelector(".lab-primary").disabled'));await evaluate('document.querySelector(".lab-primary").click()');
 await wait(()=>evaluate('document.querySelector(".lab-run-message")?.textContent.includes("Completed")'));
 const fullBaseline=await captureReport('.lab-export');
 assert.equal(fullBaseline.holdout.count,2);assert.equal(fullBaseline.counts.length,2);assert.equal(fullBaseline.loss.length,fullBaseline.epochs);
 console.log('BASELINE_FULL_EXPORT=PASS');
 await save('baseline');
 await page('intake');
 await evaluate(`(()=>{const f=new File(['classroom inventory fixture'],'sample.txt',{type:'text/plain'});Object.defineProperty(f,'webkitRelativePath',{value:'classroom/sample.txt'});const dt=new DataTransfer();dt.items.add(f);const input=document.getElementById('universal-folder');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
 await wait(()=>evaluate('!!document.querySelector(".ia-export")'));
 const fullIntake=await captureReport('.ia-export');
 assert.equal(fullIntake.files,1);assert.equal(fullIntake.quality.hashed,1);
 console.log('INTAKE_FULL_EXPORT=PASS');
 await save('intake');
 await page('torch');
 await evaluate(`localStorage.setItem('research-lab.completed.v1',JSON.stringify([{id:'fixture-local-only',createdAt:'2026-01-01T00:00:00Z',epochs:1,loss:[0.5],metrics:{labels:['fruit','leaves'],matrix:[[1,0],[0,1]],count:2,accuracy:1,precision:1,recall:1,f1:1},counts:[{label:'fruit',train:2,test:1},{label:'leaves',train:2,test:1}],engine:'Compact CNN / CPU'}]))`);
 await send('Page.reload');await wait(()=>evaluate("!!document.querySelector('[data-report-kind=legacy]')"));
 const legacyOriginal=await evaluate("JSON.parse(localStorage.getItem('research-lab.completed.v1'))");
 const fullLegacy=await captureReport('section.lab-card:has(+ [data-report-kind=legacy]) button');
 assert.deepEqual(fullLegacy,legacyOriginal);
 console.log('LEGACY_FULL_EXPORT=PASS');
 await save('legacy');
 assert.equal(await evaluate("JSON.parse(localStorage.getItem('research-lab.completed.v1')).length"),1);
 assert.equal(await evaluate("fetch('/api/research/experiments').then(r=>r.json()).then(a=>a.length)"),0);
 console.log('LEGACY_ORIGINAL_PRESERVED=PASS');
 console.log('BROWSER_REPORT_ARCHIVE=PASS');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();browser.kill();await sleep(1000);try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300})}catch(e){console.log('PROFILE_CLEANUP_FAILED',e.message)}}
