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
const views=['overview','intake','datasets','torch','archive','historical','evidence','presentation','ships'];
const visible='[data-research-panel]:not([hidden])';
async function check(view){
  await wait(async()=>{try{return await evaluate("document.querySelector('"+visible+" .research-nav a[aria-current=page]')?.getAttribute('href') === '?view="+view+"'")}catch{return false}});
  const state=await evaluate("(()=>{const panel=document.querySelector('"+visible+"');const nav=panel.querySelector('.research-nav');return {active:nav.querySelectorAll('a[aria-current=page]').length,links:nav.querySelectorAll('a').length,main:!!panel.querySelector('main h1'),visible:document.querySelectorAll('"+visible+"').length,inactive:[...document.querySelectorAll('[data-research-panel][hidden]')].every(p=>p.inert&&getComputedStyle(p).display==='none'),width:document.documentElement.clientWidth,scroll:nav.scrollWidth,navWidth:nav.clientWidth}})()");
  assert.equal(state.active,1);assert.equal(state.links,views.length);assert.equal(state.main,true);assert.equal(state.visible,1);assert(state.inactive);assert(state.scroll<=state.navWidth+1,'Navigation overflow');
  console.log('PASS',view,state.width+'px');
}
async function go(view){await evaluate("document.querySelector('"+visible+" .research-nav a[href=\"?view="+view+"\"]').click()");await check(view);}

try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:base+'/?view=intake'});await check('intake');
  await evaluate('window.researchNavSentinel=123');
  await go('overview');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=overview] [data-benchmark-samples]').textContent"),'804');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=overview] [data-benchmark-accuracy]').textContent"),'99.88%');
  await evaluate("document.querySelector('.sf-overview-toggle').click()");
  assert.equal(await evaluate("document.querySelector('.sf-overview-toggle').getAttribute('aria-expanded')"),'false');
  await evaluate("document.querySelector('.sf-overview-toggle').click()");
  await go('intake');
  assert.equal(await evaluate("!!document.querySelector('[data-research-panel=overview]')"),false);
  await go('datasets');
  await evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const f=new File([blob],'sample.png',{type:'image/png'});Object.defineProperty(f,'webkitRelativePath',{value:'train/fruit/sample.png'});const dt=new DataTransfer();dt.items.add(f);const input=document.querySelector('#training');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));const epoch=document.querySelector('[data-research-panel="datasets"] input[type=number]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(epoch,'37');epoch.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
  await wait(()=>evaluate("document.querySelector('[data-research-panel=datasets] .lab-file-info b').textContent==='1'"));
  await go('torch');await go('archive');await go('historical');
  assert.equal(await evaluate("!!document.querySelector('[data-research-panel=archive]')"),false);
  await evaluate('history.back()');await check('archive');
  assert.equal(await evaluate("!!document.querySelector('[data-research-panel=historical]')"),false);
  await go('datasets');
  assert.equal(await evaluate('window.researchNavSentinel'),123,'Document was reloaded');
  assert.equal(await evaluate("document.querySelector('#training').files.length"),1);
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] .lab-file-info b').textContent"),'1');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] input[type=number]').value"),'37');
  const draftButton=label=>evaluate("Array.from(document.querySelectorAll('[data-research-panel=datasets] .research-draft button')).find(b=>b.textContent==="+JSON.stringify(label)+").click()");
  const draftMessage=message=>wait(()=>evaluate("document.querySelector('[data-research-panel=datasets] [data-draft-message]')?.textContent==="+JSON.stringify(message)));
  await draftButton('Save local draft');await draftMessage('Draft saved on this device.');
  await send('Page.reload');await check('datasets');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] input[type=number]').value"),'37');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] .lab-file-info b').textContent"),'0');
  await draftButton('Restore local draft');await draftMessage('Draft restored.');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] .lab-file-info b').textContent"),'1');
  assert.equal(await evaluate("document.querySelector('[data-research-panel=datasets] .lab-file-info b').closest('.lab-file-info').children[1].textContent.trim()"),'1 classes');
  await draftButton('Clear saved draft');await draftMessage('Saved draft cleared.');
  await draftButton('Restore local draft');await draftMessage('No saved draft.');
  console.log('DRAFT_RESTORE_CLEAR_AND_READONLY_RELEASE=PASS',width);
 }

 console.log('RESEARCH_NAVIGATION=PASS');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();browser.kill();}
