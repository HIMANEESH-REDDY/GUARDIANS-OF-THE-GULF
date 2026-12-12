import { performance } from 'node:perf_hooks';
import { PlaneGeometry } from 'three';
import { createWaterUpdater } from '../src/three/illustrativeWater.ts';
const a=new PlaneGeometry(5000,5000,180,180),b=a.clone(),update=createWaterUpdater(b);
const baseline=t=>{const p=a.attributes.position;for(let i=0;i<p.count;i++)p.setZ(i,.18*Math.sin(p.getX(i)*.08+t)+.13*Math.sin(p.getY(i)*.11-t*.8));p.needsUpdate=true;a.computeVertexNormals();};
function run(fn){const start=performance.now();for(let i=0;i<120;i++)fn(i/60);return (performance.now()-start)/120;}
for(let i=0;i<40;i++){baseline(i/60);update(i/60);}
const before=[],after=[];for(let r=0;r<5;r++){if(r%2){after.push(run(update));before.push(run(baseline));}else{before.push(run(baseline));after.push(run(update));}}
const median=x=>[...x].sort((a,b)=>a-b)[2];
console.log(JSON.stringify({vertices:a.attributes.position.count,framesPerTrial:120,trials:5,baselineMs:before,optimizedMs:after,medianBeforeMs:median(before),medianAfterMs:median(after),reductionPercent:100*(1-median(after)/median(before))}));
a.dispose();b.dispose();
