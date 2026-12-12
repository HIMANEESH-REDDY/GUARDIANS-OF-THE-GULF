import type {VesselObservation} from '../types.ts';
import type {PhotoObservation} from './photoObservations.ts';

// Original bundled class assets, glTF +Y up, +Z forward (as used by coastalShips).
// Dimensions are the local Z extents and minimum Y from the shipped GLB accessors.
const assets = {
 cargo: {file:'cargo.glb', length:1.89955735206604, keel:-.3508199155330658, nominal:180, draft:8},
 tanker: {file:'tanker.glb', length:1.9039286375045776, keel:-.31588494777679443, nominal:200, draft:10},
 fishing: {file:'fishing.glb', length:1.909074068069458, keel:-.679129958152771, nominal:30, draft:3},
 passenger: {file:'passenger.glb', length:1.8935524225234985, keel:-.763835072517395, nominal:240, draft:7},
 other: {file:'other.glb', length:1.898460865020752, keel:-.3058432936668396, nominal:100, draft:5},
} as const;
const valid=(n:number|undefined,min:number,max:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
export function photoShipPlan(o:VesselObservation){
 const category=o.category in assets && Object.hasOwn(assets,o.category)?o.category as keyof typeof assets:'other';
 const a=assets[category];
 const reportedLength=valid(o.lengthM,3,500);
 const lengthM=reportedLength?o.lengthM!:a.nominal;
 const scale=lengthM/a.length;
 const draft=valid(o.draughtM,.2,30)?o.draughtM:a.draft;
 const heading=valid(o.headingDeg,0,359.999)?o.headingDeg:valid(o.courseDeg,0,359.999)?o.courseDeg:null;
 return {file:a.file,lengthM,scale,heightM:-a.keel*scale-Math.min(draft,lengthM*.2),heading,
  // Cesium model forward is corrected from glTF +Z to local +X (east).
  headingRad:((heading??0)-90)*Math.PI/180,reportedLength};
}
export type PhotoShipPlan=ReturnType<typeof photoShipPlan>;
export const MAX_PHOTO_MODELS=24;
export const PHOTO_MODEL_RANGE_M=18000;
// Only nearby observations receive a mesh; distant and failed models retain their point.
export function photoModelCandidates(records:readonly PhotoObservation[],distance:(r:PhotoObservation)=>number,enabled:boolean){
 if(!enabled)return [];
 return records.map(r=>({r,d:distance(r)})).filter(({d})=>Number.isFinite(d)&&d>=0&&d<=PHOTO_MODEL_RANGE_M)
  .sort((a,b)=>Number(b.r.selected)-Number(a.r.selected)||a.d-b.d||a.r.id.localeCompare(b.r.id)).slice(0,MAX_PHOTO_MODELS).map(({r})=>r.id);
}
