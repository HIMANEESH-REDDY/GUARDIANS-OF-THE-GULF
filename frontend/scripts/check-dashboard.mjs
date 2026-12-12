import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'guardians-layout-'));
const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'--window-size=1440,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws,seq=0;const pending=new Map();
async function wait(fn){for(let i=0;i<50;i++){const result=await fn();if(result)return result;await sleep(300);}throw Error('wait timeout');}
function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'));},15000);pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true});return r.result.value;}
const layout='(()=>{const box=s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),display:getComputedStyle(e).display}};return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,brand:box(".brand-mark svg"),stage:box(".stage"),left:box(".side.left"),right:box(".side.right"),footer:box(".bottombar"),cards:document.querySelectorAll(".stats-grid>div").length,demo:document.body.innerText.includes("DEMO"),dashboard:!document.querySelector(".app").classList.contains("map-only")}})()';
try{
 const port=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{return null}});
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*://ais.openwaters.io/*']});
 await send('Page.navigate',{url:'http://127.0.0.1:4175/?feed=demo'});
 await wait(()=>evaluate('document.querySelectorAll(".stats-grid>div").length===4'));
 await sleep(1500);
 const desktop=await evaluate(layout);console.log('DESKTOP',JSON.stringify(desktop));
 if(!desktop.demo||!desktop.dashboard||!desktop.brand||desktop.cards!==4||desktop.documentWidth>desktop.viewport||desktop.stage.width<300)throw Error('desktop layout check failed');
 try{const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('dashboard-desktop-check.png',Buffer.from(shot.data,'base64'));console.log('SCREENSHOT saved');}catch(e){console.log('SCREENSHOT',e.message);}
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await send('Page.reload');await wait(()=>evaluate('!!document.querySelector(".stage")'));await sleep(1000);
 const mobile=await evaluate(layout);console.log('MOBILE',JSON.stringify(mobile));if(!mobile.demo||!mobile.dashboard||mobile.documentWidth>mobile.viewport||mobile.stage.width<240)throw Error('mobile layout check failed');
 console.log('LAYOUT_CHECK=PASS');
}catch(e){console.error(e.message);process.exitCode=2;}finally{ws?.close();proc.kill();}
