import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'studio-catalog-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=900,650','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<100;i++){try{const r=await fn();if(r)return r;}catch(e){if(!/context|navigat|Uncaught|Cannot find/i.test(String(e)))throw e;}await sleep(250);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
const files=['container-panamax.glb','offshore-supply.glb','cargo.glb','tanker.glb','fishing.glb','passenger.glb','other.glb'];
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:'http://127.0.0.1:4189/?view=ships'});
 await wait(()=>evaluate("document.querySelector('select[aria-label=\"Ship model\"]')?.options.length===7"));
 for(let i=0;i<files.length;i++){
   await evaluate("(()=>{const s=document.querySelector('select[aria-label=\"Ship model\"]');s.value='"+i+"';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
   await wait(()=>evaluate("document.querySelector('canvas[data-model-loaded]')?.dataset.modelLoaded==="+JSON.stringify(files[i])));
   const state=await evaluate("(()=>{const c=document.querySelector('canvas[data-model-loaded]');return {width:c.width,height:c.height,canvases:document.querySelectorAll('canvas').length}})()");
   assert(state.width>0&&state.height>0);assert.equal(state.canvases,1);
   console.log('MODEL_LOADED',files[i],JSON.stringify(state));
 }
 console.log('STUDIO_CATALOG_BROWSER=PASS');
}catch(e){console.error(e);process.exitCode=1;}finally{ws?.close();proc.kill();}
