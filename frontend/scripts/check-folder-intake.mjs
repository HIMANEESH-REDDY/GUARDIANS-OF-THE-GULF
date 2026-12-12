import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const dir=process.argv[2];
if(!dir)throw Error('Supply a local folder path.');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'intake-check-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1280,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<400;i++){const r=await fn();if(r)return r;await sleep(300);}throw Error('Timed out');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true});return r.result.value;}
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:(process.env.RESEARCH_ORIGIN||'http://127.0.0.1:4175')+'/?view=intake'});await wait(()=>evaluate('!!document.querySelector("#universal-folder")'));
 const {root}=await send('DOM.getDocument');const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#universal-folder'});
 await send('DOM.setFileInputFiles',{nodeId,files:[dir]});
 await wait(()=>evaluate('[...document.querySelectorAll("button")].some(b=>b.textContent==="Cancel scan")'));
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="Cancel scan").click()');
 await wait(()=>evaluate('document.querySelector("[role=alert]")?.textContent==="Scan cancelled."'));
 await sleep(500);
 if(await evaluate('!!document.querySelector(".intake-results")'))throw Error('Cancelled report appeared');
 console.log('INTAKE_CANCEL=PASS');
 await send('Page.reload');
 await wait(()=>evaluate('!!document.querySelector("#universal-folder")'));
 const nextRoot=await send('DOM.getDocument');const nextInput=await send('DOM.querySelector',{nodeId:nextRoot.root.nodeId,selector:'#universal-folder'});
 await send('DOM.setFileInputFiles',{nodeId:nextInput.nodeId,files:[dir]});
 await wait(()=>evaluate('document.body.innerText.includes("03 / RECOMMENDED WORKFLOW")||!!document.querySelector("[role=alert]")'));
 const result=await evaluate('({text:document.querySelector(".lab-body").innerText,overflow:document.documentElement.scrollWidth>innerWidth})');
 console.log(result.text);
 if(!result.text.includes('Array metadata review')||!result.text.includes('1.15 GB')||!result.text.includes('Readable\n72')||result.overflow)throw Error('Intake verification mismatch');
 const download=path.join(profile,'downloads');fs.mkdirSync(download,{recursive:true});await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:download});
 await evaluate('document.querySelector(".ia-export").click()');
 const filename=await wait(()=>fs.readdirSync(download).find(x=>x.endsWith('.json')));
 const report=JSON.parse(fs.readFileSync(path.join(download,filename),'utf8'));
 if(report.files!==72||report.quality.hashed!==72||report.quality.hashSkipped!==0||report.quality.duplicateFiles!==0)throw Error('Full hash/export mismatch');
 console.log('FULL_HASH_COVERAGE=PASS 72/72');console.log('INTAKE_EXPORT=PASS');
 console.log('BROWSER_INTAKE=PASS');
}catch(e){console.error(e.message);process.exitCode=2;}finally{ws?.close();proc.kill();}
