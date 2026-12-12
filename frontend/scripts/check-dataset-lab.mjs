import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dataset-lab-test-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<50;i++){const r=await fn();if(r)return r;await sleep(300);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:'http://127.0.0.1:4175/?view=datasets'});await wait(()=>evaluate('!!document.querySelector("#training")'));
 await evaluate(`(async()=>{for(const [id,n] of [['training',2],['holdout',1]]){const dt=new DataTransfer();for(const label of ['red','green'])for(let i=0;i<n;i++){const c=document.createElement('canvas');c.width=16;c.height=16;const ctx=c.getContext('2d');ctx.fillStyle=label==='red'?'rgb('+ (220+i*10+(id==='holdout'?5:0))+',0,0)':'rgb(0,'+(220+i*10+(id==='holdout'?5:0))+',0)';ctx.fillRect(0,0,16,16);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const file=new File([blob],i+'.png',{type:'image/png'});Object.defineProperty(file,'webkitRelativePath',{value:id+'/'+label+'/'+i+'.png'});dt.items.add(file);}const input=document.getElementById(id);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}return true;})()`);
 await wait(()=>evaluate('!document.querySelector(".lab-primary").disabled'));await evaluate('document.querySelector(".lab-primary").click()');
 await wait(()=>evaluate('document.querySelector("[role=status]")?.textContent.includes("Completed")||!!document.querySelector(".lab-error")'));
 const outcome=await evaluate('({status:document.querySelector("[role=status]").textContent,error:document.querySelector(".lab-error")?.textContent??null,metrics:[...document.querySelectorAll(".lab-metrics strong")].map(x=>x.textContent)})');console.log(JSON.stringify(outcome));
 if(outcome.error||outcome.metrics.length!==4||outcome.metrics[0]!=='100.0%')throw Error('Unexpected synthetic-fixture outcome');
 console.log('BROWSER_TRAINING=PASS (four synthetic training images, two holdout images)');
}catch(e){console.error(e.message);process.exitCode=2;}finally{ws?.close();proc.kill();}
