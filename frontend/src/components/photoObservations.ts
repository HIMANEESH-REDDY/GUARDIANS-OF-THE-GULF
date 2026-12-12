import type { DisplayVessel, DataMode } from '../types.ts';
import {photoShipPlan,type PhotoShipPlan} from './photoShipModels.ts';
export type PhotoObservation = {id:string;name:string;longitude:number;latitude:number;observedAt:string;state:string;selected:boolean;source:string;model:PhotoShipPlan};
// Positions are observations, never predicted motion. Keep the replay and synthetic labels even if the feed changes.
export function photoObservations(vessels:readonly DisplayVessel[],selectedId:string|null,mode:DataMode,now:number):PhotoObservation[]{
 const records=new Map<string,PhotoObservation>();
 for(const v of vessels){
  const o=v.obs;
  if(!o.id||!Number.isFinite(v.longitude)||Math.abs(v.longitude)>180||!Number.isFinite(v.latitude)||Math.abs(v.latitude)>90)continue;
  const time=Date.parse(o.observedAt),age=now-time;
  const freshness=!Number.isFinite(time)||age< -60000?'UNKNOWN':age<1800000?'RECENT':age<7200000?'DELAYED':'STALE';
  const state=[o.synthetic||mode==='demo'?'DEMO':null,mode==='replay'?'REPLAY':null,v.interpolated?'INTERPOLATED':null,mode==='offline'?'OFFLINE':null,!(o.synthetic||mode==='demo'||mode==='replay')?freshness:null].filter(Boolean).join(' · ');
  const next={id:o.id,name:o.name||o.id,longitude:v.longitude,latitude:v.latitude,observedAt:o.observedAt,state,selected:o.id===selectedId,source:o.source,model:photoShipPlan(o)};
  const prior=records.get(o.id);if(!prior||!Number.isFinite(Date.parse(prior.observedAt))||time>=Date.parse(prior.observedAt))records.set(o.id,next);
 }
 return [...records.values()];
}
// A stable, incremental reconciliation; removed or filtered observations disappear.
export function reconcilePhotoObservations<T>(existing:Map<string,{record:PhotoObservation;handle:T}>,records:readonly PhotoObservation[],add:(record:PhotoObservation)=>T,update:(handle:T,record:PhotoObservation)=>void,remove:(handle:T)=>void){
 const keep=new Set(records.map(r=>r.id));
 for(const [id,entry] of existing)if(!keep.has(id)){remove(entry.handle);existing.delete(id);}
 for(const record of records){const entry=existing.get(record.id);if(!entry){existing.set(record.id,{record,handle:add(record)});}else if(JSON.stringify(entry.record)!==JSON.stringify(record)){update(entry.handle,record);entry.record=record;}}
}
