import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torch-lab-test-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<100;i++){const r=await fn();if(r)return r;await sleep(300);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:'http://127.0.0.1:4176/?view=torch'});await wait(()=>evaluate('document.body.innerText.includes("Local CPU connected")'));
 await evaluate(`(async()=>{for(const [id,n,start] of [['Training set',6,0],['Holdout set',2,6]]){const dt=new DataTransfer();for(const label of ['leaves','fruit'])for(let i=start;i<start+n;i++){const c=document.createElement('canvas');c.width=48;c.height=48;const ctx=c.getContext('2d');ctx.fillStyle=label==='leaves'?'#287846':'#e6b423';ctx.fillRect(0,0,48,48);ctx.fillStyle=label==='leaves'?'#164722':'#aa460a';ctx.fillRect(i+1,i+2,14,17);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const file=new File([blob],i+'.png',{type:'image/png'});Object.defineProperty(file,'webkitRelativePath',{value:(start?'holdout':'training')+'/'+label+'/'+i+'.png'});dt.items.add(file);}const input=[...document.querySelectorAll('input[type=file]')].find(x=>x.getAttribute('aria-label')===id);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));}return true;})()`);
 await wait(()=>evaluate('!document.querySelector(".lab-primary").disabled'));await evaluate('document.querySelector(".lab-primary").click()');
 await wait(()=>evaluate('document.querySelector("[role=status]")?.textContent.includes("Completed")||!!document.querySelector(".lab-error")'));
 const outcome=await evaluate('({status:document.querySelector("[role=status]").textContent,metrics:[...document.querySelectorAll(".lab-metrics strong")].map(x=>x.textContent),matrix:!!document.querySelector(".lab-diagonal")})');console.log(JSON.stringify(outcome));if(!outcome.status.includes('Completed')||!outcome.matrix||outcome.metrics.some(x=>!x.endsWith('%')))throw Error('No measured outcome');
  await wait(()=>evaluate('!!document.querySelector(".exp-select select")'));
 await send('Page.reload');await wait(()=>evaluate('!!document.querySelector(".exp-select select")'));
 console.log('HISTORY_RELOAD=PASS');
 const download=path.join(profile,'downloads');fs.mkdirSync(download,{recursive:true});await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:download});
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="Export selected experiment JSON").click()');
 const file=await wait(()=>fs.readdirSync(download).find(x=>x.endsWith('.json')));
 const exported=JSON.parse(fs.readFileSync(path.join(download,file),'utf8'));
 if(exported.metrics.count!==4||exported.loss.length!==8)throw Error('Incorrect export');
 console.log('HISTORY_EXPORT=PASS');
 const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('torch-lab-check.png',Buffer.from(shot.data,'base64'));console.log('BROWSER_CNN=PASS');
}catch(e){console.error(e.message);process.exitCode=2;}finally{ws?.close();proc.kill();}
