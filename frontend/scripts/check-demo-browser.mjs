import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'starforge-demo-'));
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const proc=spawn(edge,['--headless=new','--disable-gpu-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,'--window-size=1280,800','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws,seq=0;const pending=new Map(),requests=new Set(),failures=[];
async function waitFor(fn,ms=12000){const end=Date.now()+ms;while(Date.now()<end){let v=await fn();if(v)return v;await sleep(350);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},10000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
async function click(label){return evaluate('(()=>{const b=[...document.querySelectorAll("button")].find(x=>x.textContent.trim()=== '+JSON.stringify(label)+');if(!b)return false;b.click();return true})()');}
async function state(){return evaluate('({canvases:[...document.querySelectorAll("canvas")].map(x=>({...x.dataset})),demo:document.body.innerText.includes("DEMO"),buttons:[...document.querySelectorAll("button")].map(x=>x.textContent.trim()).filter(x=>/Focus|Dashboard|Map only|Ocean globe|MERIDIAN|View vessel/.test(x)).slice(0,20)})');}
try{
 const port=await waitFor(()=>{try{return fs.readFileSync(path.join(dir,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}if(m.method==='Network.responseReceived'&&m.params.response.url.endsWith('.glb'))requests.add(m.params.response.url.split('/').pop()+':'+m.params.response.status);if(m.method==='Runtime.exceptionThrown')failures.push(m.params.exceptionDetails.text);};
 await send('Page.enable');await send('Network.enable');await send('Runtime.enable');
 await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 console.log('CDP_READY');
 await send('Page.navigate',{url:'http://127.0.0.1:4174/?feed=demo'});
 await waitFor(()=>evaluate('document.body.innerText.includes("DEMO")'),20000);
 console.log('DEMO_READY',JSON.stringify(await state()));
 await waitFor(()=>click('Focus vessel'),15000);
 await sleep(8000);const near=await state();console.log('COAST_NEAR',JSON.stringify(near),'GLBS',JSON.stringify([...requests]));
 const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('demo-coast-check.png',Buffer.from(shot.data,'base64'));
 await click('Indian Ocean');await sleep(2000);console.log('COAST_FAR',JSON.stringify(await state()));
 await click('Ocean globe / GPU waves');await sleep(2000);await click('Focus vessel');await sleep(6000);
 const globe=await state();console.log('GLOBE_NEAR',JSON.stringify(globe),'GLBS',JSON.stringify([...requests]));
 const globeShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('demo-globe-check.png',Buffer.from(globeShot.data,'base64'));
 console.log('EXCEPTIONS',JSON.stringify(failures));
 if(!near.canvases.some(x=>Number(x.coastalTexturedShips)>0)||!globe.canvases.some(x=>x.detailAsset))process.exitCode=2;
} catch(e){console.error('BROWSER_CHECK',e.message);process.exitCode=2;} finally{ws?.close();proc.kill();}
