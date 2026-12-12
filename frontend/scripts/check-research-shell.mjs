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
 const views=['presentation','evidence','historical','archive','intake','datasets','torch'];
 const origin=process.env.RESEARCH_ORIGIN||'http://127.0.0.1:4176';
 const link=view=>JSON.stringify('[data-research-panel]:not([hidden]) .research-nav-links a[href="?view='+view+'"]');
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:origin+'/?view=presentation'});
  for(const view of views){
   if(view!=='presentation'){
    await wait(()=>evaluate('!!document.querySelector('+link(view)+')'));
    await evaluate('document.querySelector('+link(view)+').click()');
   }
   const result=await wait(()=>evaluate('('+function(expected){const active=document.querySelector('[data-research-panel]:not([hidden]) .research-nav-links a[aria-current=page]');const main=document.querySelector('[data-research-panel]:not([hidden]) > main');if(new URLSearchParams(location.search).get('view')!==expected||!active||active.getAttribute('href')!=='?view='+expected||!main)return null;const nav=document.querySelector('[data-research-panel]:not([hidden]) .research-nav-links');const body=document.querySelector('[data-research-panel]:not([hidden])');return {links:nav.querySelectorAll('a').length,active:nav.querySelectorAll('[aria-current=page]').length,overflow:document.documentElement.scrollWidth>innerWidth+1,navOverflow:nav.scrollWidth>nav.clientWidth+1,bodyHeight:body.clientHeight,mainHeight:main.clientHeight,heading:main.querySelector('h1')?.textContent}}.toString()+')('+JSON.stringify(view)+')'));
   if(result.links!==9||result.active!==1||result.overflow||result.navOverflow||!result.heading)throw Error(JSON.stringify({width,view,result}));
   console.log('NAV_PASS',width,view,JSON.stringify(result));
  }
 }
 await send('Page.navigate',{url:origin+'/?view=archive'});
 await wait(()=>evaluate('!!document.querySelector("[data-research-panel]:not([hidden]) > main")&&location.search==="?view=archive"'));
 await evaluate('document.querySelector('+link('intake')+').click()');
 await wait(()=>evaluate('!!document.querySelector("#universal-folder")&&location.search==="?view=intake"'));
 await evaluate('history.back()');
 await wait(()=>evaluate('location.search==="?view=archive"&&document.querySelector("[data-research-panel]:not([hidden]) .research-nav-links a[aria-current=page]")?.getAttribute("href")==="?view=archive"'));
 console.log('NAV_BACK_PASS');console.log('RESEARCH_SHELL_BROWSER_PASS');
}catch(e){console.error(e);process.exitCode=2;}finally{ws?.close();proc.kill();}
