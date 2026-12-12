import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FeedHealth, retryDelay, validPositionTime} from '../src/data/feedHealth.ts';
import {OpenWatersAdapter, parseOpenWatersGeoJSON, applyOpenWatersEvent} from '../src/data/live.ts';
const now=Date.now(), time=new Date(now-1000).toISOString();
const feature=(seen=time)=>({type:'Feature',id:123456789,geometry:{type:'Point',coordinates:[75,9]},properties:{kind:'vessel',seen,mmsi:123456789,sog:4,type:70}});
const collection=features=>({type:'FeatureCollection',features});
const response=features=>new Response(JSON.stringify(collection(features)),{status:200});
const event=(msg_type,timeValue=time)=>({type:'event',mmsi:123456789,msg_type,time:timeValue,lat:9,lon:75,message:{Name:'Fixture',Sog:4}});
test('missing, malformed and future timestamps are rejected, never fabricated',()=>{
  assert.equal(validPositionTime(undefined),undefined);assert.equal(validPositionTime('bad'),undefined);assert.equal(validPositionTime(new Date(now+120000).toISOString()),undefined);
  const missing=feature();delete missing.properties.seen;
  assert.equal(parseOpenWatersGeoJSON(collection([missing,null,feature('bad'),feature()])).length,1);
});
test('static frames cannot invent positions or refresh their age',()=>{
  const cache=new Map();assert.equal(applyOpenWatersEvent(cache,event('ShipStaticData')),null);
  const pos=applyOpenWatersEvent(cache,event('PositionReport'));assert.equal(pos.observedAt,time);
  const stat=applyOpenWatersEvent(cache,event('ShipStaticData',new Date(now).toISOString()));assert.equal(stat.observedAt,time);assert.equal(stat.name,'Fixture');
  assert.equal(applyOpenWatersEvent(cache,event('PositionReport',new Date(now-5000).toISOString())),null);
});
test('transport starts offline, succeeds, detects expiry and recovers',()=>{
  let clock=now;const health=new FeedHealth(()=>clock);assert.equal(health.status().mode,'offline');health.success('REST');assert.equal(health.status().mode,'live');clock+=91000;assert.equal(health.status().mode,'offline');health.success('REST');assert.equal(health.status().mode,'live');health.failure('HTTP 429');assert.equal(health.status().mode,'offline');health.success('SSE');assert.equal(health.status().mode,'live');
});
test('retry interval is bounded',()=>assert.deepEqual([1,2,3,4,5,30].map(retryDelay),[15000,30000,60000,120000,120000,120000]));
test('snapshot HTTP error is visible and subsequent valid snapshot recovers; empty is not fake data',async()=>{
  const original=globalThis.fetch;const adapter=new OpenWatersAdapter([5,72,15,82]);
  try {globalThis.fetch=async()=>new Response('',{status:429});await assert.rejects(adapter.getSnapshot(),/429/);assert.equal((await adapter.getStatus()).mode,'offline');
    globalThis.fetch=async()=>response([]);assert.equal((await adapter.getSnapshot()).vessels.length,0);assert.equal((await adapter.getStatus()).mode,'live');
    globalThis.fetch=async()=>response([feature()]);const snap=await adapter.getSnapshot();assert.equal(snap.vessels.length,1);assert.equal(snap.latestObservedAt,time);assert.equal(snap.vessels[0].synthetic,false);
  } finally {globalThis.fetch=original;}
});
test('invalid payload and invalid timestamped collection are errors',async()=>{
  const original=globalThis.fetch;const adapter=new OpenWatersAdapter([5,72,15,82]);try{globalThis.fetch=async()=>new Response('{}');await assert.rejects(adapter.getSnapshot(),/Invalid AIS/);globalThis.fetch=async()=>response([feature('bad')]);await assert.rejects(adapter.getSnapshot(),/no valid timestamped/);}finally{globalThis.fetch=original;}
});
test('regional REST fallback runs after SSE error and unsubscribe stops polling',async()=>{
  const originalFetch=globalThis.fetch, originalES=globalThis.EventSource;let es,calls=0;class FakeES{constructor(){es=this;}close(){this.closed=true;}}
  globalThis.EventSource=FakeES;globalThis.fetch=async()=>{calls++;return response([feature()]);};const adapter=new OpenWatersAdapter([5,72,15,82]);let stop;
  try {await adapter.getSnapshot();let updates=0;stop=adapter.subscribe(()=>updates++);es.onerror();await new Promise(r=>setTimeout(r,1250));assert.ok(updates>0);assert.ok(calls>=2);assert.equal((await adapter.getStatus()).mode,'live');stop();assert.equal(es.closed,true);const prev=calls;await new Promise(r=>setTimeout(r,30));assert.equal(calls,prev);}finally{stop?.();globalThis.fetch=originalFetch;globalThis.EventSource=originalES;}
});
