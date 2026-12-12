// Bounded transport smoke test. Outputs aggregate counts only; no vessel identifiers or positions.
import {OpenWatersAdapter} from '../src/data/live.ts';
const Native = globalThis.EventSource;
let opened=0, errors=0, frames=0, validPositionFrames=0, updates=0, laterFrames=0;
const start=Date.now();
if(!Native) throw Error('Use Node with --experimental-eventsource');
globalThis.EventSource=class extends Native {
 constructor(url,opts){super(url,opts);
 this.addEventListener('open',()=>opened++);
 this.addEventListener('error',()=>errors++);
 this.addEventListener('message',e=>{frames++;try{const x=JSON.parse(e.data);if(x.type==='event'&&/PositionReport/.test(x.msg_type??'')&&Number.isFinite(Date.parse(x.time))){validPositionFrames++;if(Date.now()-start>=15000)laterFrames++;}}catch{}});
 }
};
const adapter=new OpenWatersAdapter([5,72,15,82]);
let stop;
try {
 await adapter.getSnapshot();
 stop=adapter.subscribe(()=>updates++);
 await new Promise(r=>setTimeout(r,35000));
 const status=await adapter.getStatus();
 console.log(JSON.stringify({durationSeconds:Math.round((Date.now()-start)/1000),opened,errors,frames,validPositionFrames,laterFrames,adapterUpdates:updates,mode:status.mode},null,2));
 if(!opened||!validPositionFrames||!laterFrames)process.exitCode=2;
} finally {stop?.();}
