import type { VesselObservation, VesselCategory } from '../types';

export interface ExactAsset { imo: string; file: string; source: string; license: string; verified: true; }
// Curated, identity-verified assets only. Empty until an actual asset is checked.
export const EXACT_ASSETS: readonly ExactAsset[] = [];
export const CLASS_LENGTH: Record<VesselCategory, number> = {cargo:3.4,tanker:3.4,passenger:3.2,fishing:1.9,other:2.7,unknown:2.7};
const nominal: Record<VesselCategory, readonly [number,number,number]> = {
  cargo:[180,28,8],tanker:[200,32,10],passenger:[240,32,7],fishing:[30,8,3],other:[100,17,5],unknown:[100,17,5],
};
const valid = (n: number|undefined,min:number,max:number): n is number => typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
export function validIMO(value: string|undefined): boolean {
  if (!value || !/^\d{7}$/.test(value) || value==='0000000') return false;
  return [...value.slice(0,6)].reduce((s,d,i)=>s+Number(d)*(7-i),0)%10===Number(value[6]);
}
export function modelPlan(o: VesselObservation, registry: readonly ExactAsset[]=EXACT_ASSETS) {
  const [l,b,d]=nominal[o.category];
  const length=valid(o.lengthM,3,500)?o.lengthM:undefined;
  const beam=valid(o.beamM,1,100)?o.beamM:undefined;
  const draught=valid(o.draughtM,0.2,30)?o.draughtM:undefined;
  const exact=!o.synthetic&&validIMO(o.imo)?registry.find(a=>a.verified===true&&a.imo===o.imo&&/^exact\/[a-zA-Z0-9_-]+\.glb$/.test(a.file)&&/^https:\/\//.test(a.source)&&a.license.trim()):undefined;
  const lengthM=length??l;
  const beamM=beam??b;
  const draughtM=draught??d;
  const measured=Number(length!==undefined)+Number(beam!==undefined)+Number(draught!==undefined);
  const key=JSON.stringify([o.id,o.synthetic,o.category,o.imo,length,beam,draught,exact?.file]);
  return {key,exact,lengthM,beamM,draughtM,measured,reportedLength:length,reportedBeam:beam,reportedDraught:draught,
    category:o.category,kind:exact?'verified asset':measured?'AIS-dimension reconstruction':'class estimate',
    // Keep the current readable globe scale; dimensions apply to the visual model, not geographic distances.
    lengthScale:Math.max(.25,Math.min(3.0,lengthM/l)),
    beamScale:Math.max(.25,Math.min(3.0,beamM/b)),
    aspect:beamM/lengthM};
}
export type ModelPlan=ReturnType<typeof modelPlan>;
export type ModelStatus={key:string; kind:'verified asset'|'AIS-dimension reconstruction'|'class estimate'; rendering:'textured'|'procedural'; source?:string; license?:string};

