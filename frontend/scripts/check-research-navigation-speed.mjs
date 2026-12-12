import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'research-shell-test-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<100;i++){try{const r=await fn();if(r)return r;}catch(e){if(!/context|navigat|Uncaught|Cannot find/i.test(String(e)))throw e;}await sleep(300);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 const origin=process.env.RESEARCH_ORIGIN||'http://127.0.0.1:4176';
 const views=['presentation','evidence','historical','archive','intake','datasets','torch','presentation','evidence','historical'];
 await send('Page.navigate',{url:origin+'/?view='+views[0]});
 await wait(()=>evaluate('!!document.querySelector("[data-research-panel]:not([hidden]) > main")'));
 let previous=await evaluate('performance.timeOrigin');
 const results=[];
 for(const view of views.slice(1)){
  const before=performance.now();
  await evaluate('document.querySelector('+JSON.stringify('[data-research-panel]:not([hidden]) .research-nav-links a[href="?view='+view+'"]')+').click()');
  const state=await wait(()=>evaluate('('+function(expected){const a=document.querySelector('[data-research-panel]:not([hidden]) .research-nav-links a[aria-current=page]');const main=document.querySelector('[data-research-panel]:not([hidden]) > main');return location.search==='?view='+expected&&a?.getAttribute('href')==='?view='+expected&&main?.querySelector('h1')?{origin:performance.timeOrigin,heading:main.querySelector('h1').textContent}:null}.toString()+')('+JSON.stringify(view)+')'));
  results.push({view,ms:Math.round(performance.now()-before),reloaded:state.origin!==previous});previous=state.origin;
 }
 console.log('NAVIGATION_TIMINGS',JSON.stringify(results));
 console.log('DOCUMENT_RELOADS',results.filter(r=>r.reloaded).length);
 if(results.some(r=>r.reloaded))throw Error('Research navigation reloaded the document');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();proc.kill();}
