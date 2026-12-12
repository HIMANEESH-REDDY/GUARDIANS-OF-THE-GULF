import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const base=process.env.RESEARCH_TEST_ORIGIN||'http://127.0.0.1:4176';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'research-restart-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser,ws,seq=0;
const pending=new Map();
async function wait(fn,limit=160){for(let i=0;i<limit;i++){try{const r=await fn();if(r)return r;}catch{}await sleep(250);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
async function launch(){
 fs.rmSync(path.join(profile,'DevToolsActivePort'),{force:true});
 browser=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
}
async function close(){
 const process=browser;const done=new Promise(r=>process.once('exit',r));
 try{await send('Browser.close');}catch{}
 await Promise.race([done,sleep(10000)]);
 assert(process.exitCode!==null||process.signalCode!==null,'Browser did not exit');
 ws?.close();browser=null;
}
async function page(view){await send('Page.navigate',{url:base+'/?view='+view});await wait(()=>evaluate("document.querySelector('[data-research-panel]:not([hidden]) main h1')&&document.querySelector('.research-shell-nav a[aria-current=page]')?.getAttribute('href')==='?view="+view+"'"));}
async function button(label){await evaluate("[...document.querySelectorAll('.research-draft button')].find(b=>b.textContent==="+JSON.stringify(label)+").click()");}
async function message(value){await wait(()=>evaluate("document.querySelector('[data-draft-message]')?.textContent.includes("+JSON.stringify(value)+")"));}
async function pick(view,epoch){
 await evaluate(`(async()=>{const c=document.createElement('canvas');c.width=32;c.height=32;const ctx=c.getContext('2d');for(const [i,folder] of ['train','test'].entries()){ctx.fillStyle=i?'orange':'green';ctx.fillRect(0,0,32,32);const png=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();const f=new File([png],folder+'.png',{type:'image/png'});Object.defineProperty(f,'webkitRelativePath',{value:folder+'/fruit/'+folder+'.png'});dt.items.add(f);const input=document.querySelectorAll('input[type=file]')[i];input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}const e=document.querySelector('input[type=number]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'${epoch}');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
 await wait(()=>evaluate("document.querySelector('.research-draft').textContent.includes('2 files')"));
}
try{
 await launch();
 await page('datasets');await pick('datasets',37);
 await button('Save local draft');await message('Draft saved on this device.');
 // Inject the quota estimate only in this test page; do not change the real profile quota.
 await evaluate("Object.defineProperty(navigator.storage,'estimate',{configurable:true,value:async()=>({quota:1024,usage:1024})})");
 await button('Save local draft');await message('Insufficient browser storage headroom');
 console.log('LOW_QUOTA_REJECTED=PASS');
 await page('torch');await pick('torch',19);await button('Save local draft');await message('Draft saved on this device.');
 const oldPid=browser.pid;await close();console.log('FIRST_BROWSER_EXIT=PASS',oldPid);
 await launch();assert.notEqual(browser.pid,oldPid);console.log('SECOND_BROWSER_STARTED=PASS',browser.pid);
 for(const [view,epoch] of [['datasets',37],['torch',19]]){
   await page(view);assert.equal(await evaluate("document.querySelector('input[type=number]').value"),String(epoch));
   await button('Restore local draft');await message('Draft restored.');
   assert(await evaluate("document.querySelector('.research-draft').textContent.includes('2 files')"));
   const stored=await evaluate(`(async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('starforge-local-research-drafts',1);q.onsuccess=()=>r(q.result);q.onerror=j});try{const d=await new Promise((r,j)=>{const q=db.transaction('drafts').objectStore('drafts').get('${view}');q.onsuccess=()=>r(q.result);q.onerror=j});return {epochs:d.epochs,train:d.train[0].relativePath,test:d.test[0].relativePath,bytes:d.train[0].file.size+d.test[0].file.size}}finally{db.close()}})()`);
   assert.equal(stored.epochs,epoch);assert.equal(stored.train,'train/fruit/train.png');assert.equal(stored.test,'test/fruit/test.png');assert(stored.bytes>0);console.log('RESTART_RESTORE_PASS',view,JSON.stringify(stored));
   await button('Clear saved draft');await message('Saved draft cleared.');
 }
 await close();console.log('RESTART_RECOVERY=PASS');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();browser?.kill();await sleep(1000);try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});console.log('PROFILE_CLEANED');}catch(e){console.log('PROFILE_CLEANUP_FAILED',e.message);}}
