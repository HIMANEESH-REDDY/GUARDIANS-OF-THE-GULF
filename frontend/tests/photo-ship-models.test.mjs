import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {photoShipPlan,photoModelCandidates,MAX_PHOTO_MODELS} from '../src/components/photoShipModels.ts';
import {photoObservations,reconcilePhotoObservations} from '../src/components/photoObservations.ts';
const obs={id:'x',category:'cargo',source:'fixture',observedAt:'2026-01-01T12:00:00Z',synthetic:false};
const now=Date.parse(obs.observedAt);
const record=(id,options={})=>photoObservations([{obs:{...obs,id,...options},longitude:75,latitude:8,interpolated:false}],null,'live',now)[0];
test('every class resolves to a bundled textured GLB with the expected length',()=>{
 for(const category of ['cargo','tanker','fishing','passenger','other','unknown']){
  const plan=photoShipPlan({...obs,category,lengthM:120});
  const b=readFileSync(new URL('../public/visuals/'+plan.file,import.meta.url));
  assert.equal(b.toString('ascii',0,4),'glTF');assert.equal(b.readUInt32LE(4),2);assert.equal(b.readUInt32LE(8),b.length);
  const gltf=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
  assert.ok(gltf.textures.length>0);assert.ok(gltf.images.every(i=>i.bufferView!==undefined));
  const primitive=gltf.meshes[0].primitives[0],pos=gltf.accessors[primitive.attributes.POSITION];
  assert.ok(Math.abs((pos.max[2]-pos.min[2])*plan.scale-120)<.0001);
 }
});
test('valid heading wins over course; unavailable AIS heading falls back to valid course',()=>{
 assert.equal(photoShipPlan({...obs,headingDeg:0,courseDeg:45}).headingRad,-Math.PI/2);
 assert.equal(photoShipPlan({...obs,headingDeg:511,courseDeg:90}).headingRad,0);
 assert.equal(photoShipPlan({...obs,headingDeg:511,courseDeg:360}).heading,null);
});
test('bad dimensions use estimates; explicit lengths remain physically scaled',()=>{
 const p=photoShipPlan({...obs,lengthM:NaN,draughtM:-1});assert.equal(p.lengthM,180);assert.equal(p.reportedLength,false);
 const q=photoShipPlan({...obs,lengthM:210,draughtM:8});assert.equal(q.lengthM,210);assert.ok(Number.isFinite(q.heightM));assert.equal(q.reportedLength,true);
});
test('selection prioritised within a capped nearby mesh budget; far ships keep markers',()=>{
 const items=Array.from({length:40},(_,i)=>({...record(String(i)),selected:i===39}));
 const ids=photoModelCandidates(items,r=>Number(r.id)*100,true);
 assert.equal(ids.length,MAX_PHOTO_MODELS);assert.equal(ids[0],'39');assert.equal(new Set(ids).size,ids.length);
 assert.deepEqual(photoModelCandidates(items,()=>20000,true),[]);assert.deepEqual(photoModelCandidates(items,()=>0,false),[]);
});
test('model metadata updates even when position is unchanged',()=>{
 const map=new Map(),calls=[];const sync=r=>reconcilePhotoObservations(map,[r],()=>({}),()=>calls.push('update'),()=>{});
 sync(record('x',{lengthM:100,headingDeg:0}));sync(record('x',{lengthM:100,headingDeg:90}));sync(record('x',{lengthM:100,headingDeg:90}));
 assert.deepEqual(calls,['update']);assert.equal(map.get('x').record.model.heading,90);
});
