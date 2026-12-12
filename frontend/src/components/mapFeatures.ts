import type { DisplayVessel } from '../types';
export function vesselFeatures(vessels:DisplayVessel[],selectedId:string|null){
 return {type:'FeatureCollection' as const,features:vessels.filter(v=>Number.isFinite(v.longitude)&&Math.abs(v.longitude)<=180&&Number.isFinite(v.latitude)&&Math.abs(v.latitude)<85).map(v=>({type:'Feature' as const,geometry:{type:'Point' as const,coordinates:[v.longitude,v.latitude]},properties:{id:v.obs.id,label:v.obs.name||v.obs.id,selected:v.obs.id===selectedId,synthetic:v.obs.synthetic,observedAt:v.obs.observedAt}}))};
}
