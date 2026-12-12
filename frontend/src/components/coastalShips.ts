import * as THREE from 'three';
import { MercatorCoordinate, type Map as MapLibreMap, type CustomLayerInterface } from 'maplibre-gl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { demoDetailFile, orientDetailAsset } from '../three/demoDetailAssets';
import { buildShipModel, SHARED_SHIP_MATERIALS } from '../three/shipModels';
import { modelPlan } from '../three/vesselModelPlan';
import type { DisplayVessel } from '../types';

export function coastalShips(read:()=>{vessels:DisplayVessel[];selectedId:string|null;reducedMotion:boolean}):CustomLayerInterface {
 const scene=new THREE.Scene(),camera=new THREE.Camera();
 scene.add(new THREE.HemisphereLight(0xd9edff,0x49555d,2.1));
 const sun=new THREE.DirectionalLight(0xfff4dc,2.5);sun.position.set(100,160,-80);scene.add(sun);
 const objects=new Map<string,{group:THREE.Group;key:string}>();
 const assets=new Map<string,Promise<THREE.Group>>();
 const loaded=new Set<THREE.Group>();
 let map:MapLibreMap,renderer:THREE.WebGLRenderer|undefined,removed=false;
 function asset(file:string){
   let promise=assets.get(file);
   if(!promise){promise=new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'visuals/'+file).then(g=>{
     if(removed){disposeAsset(g.scene);throw Error('layer removed');}
     const oriented=orientDetailAsset(g.scene,file);loaded.add(oriented);return oriented;
   });assets.set(file,promise);}
   return promise;
 }
 function disposeAsset(g:THREE.Group){
  const geos=new Set<THREE.BufferGeometry>(),mats=new Set<THREE.Material>(),textures=new Set<THREE.Texture>();
  g.traverse(o=>{if(o instanceof THREE.Mesh){geos.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material]){mats.add(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)textures.add(v);}}});
  geos.forEach(g=>g.dispose());mats.forEach(m=>{if(!SHARED_SHIP_MATERIALS.has(m))m.dispose()});textures.forEach(t=>t.dispose());
 }
 function fit(model:THREE.Group,v:DisplayVessel,texture:boolean){
   const p=modelPlan(v.obs),b=new THREE.Box3().setFromObject(model),sz=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
   const z=p.lengthM/Math.max(sz.z,.001),x=p.beamM/Math.max(sz.x,.001),y=z;
   // The class meshes use an approximate waterline; the reported draught does not prove actual hull shape.
   const waterline=texture?b.min.y+Math.min(sz.y*.55,Math.max(sz.y*.06,p.draughtM/y)):0;
   model.scale.set(x,y,z);model.position.set(-c.x*x,-waterline*y,-c.z*z);
   return model;
 }
 return {
  id:'coastal-ship-models',type:'custom',renderingMode:'3d',
  onAdd(m,gl){map=m;renderer=new THREE.WebGLRenderer({canvas:m.getCanvas(),context:gl as WebGL2RenderingContext,antialias:true});renderer.autoClear=false;renderer.outputColorSpace=THREE.SRGBColorSpace;},
  render(_gl,args){
   if(!renderer||removed)return;
   const {vessels,selectedId,reducedMotion}=read(),z=map.getZoom(),center=map.getCenter(),bounds=map.getBounds();
   const origin=MercatorCoordinate.fromLngLat(center,0),unit=origin.meterInMercatorCoordinateUnits();
   const candidates=z<12?[]:vessels.filter(v=>Number.isFinite(v.latitude)&&Number.isFinite(v.longitude)&&Math.abs(v.latitude)<85&&bounds.contains([v.longitude,v.latitude]))
      .sort((a,b)=>Number(b.obs.id===selectedId)-Number(a.obs.id===selectedId)).slice(0,32);
   const keep=new Set(candidates.map(v=>v.obs.id));
   for(const [id,obj] of objects)if(!keep.has(id)){scene.remove(obj.group);objects.delete(id);}
   for(const v of candidates){
     const p=modelPlan(v.obs),id=v.obs.id;
     let obj=objects.get(id);
     if(!obj||obj.key!==p.key){
       if(obj)scene.remove(obj.group);
       const group=new THREE.Group();group.add(fit(buildShipModel(v.obs.category),v,false));scene.add(group);
       const current={group,key:p.key};objects.set(id,current);obj=current;
       // Reuse the shipped civilian class GLB assets; there is no external ship lookup.
       const fallback=(v.obs.category==='unknown'?'other':v.obs.category)+'.glb';
       const file=demoDetailFile(v.obs.category,v.obs.synthetic)??fallback;
       asset(file).catch(e=>{if(file===fallback||removed)throw e;return asset(fallback);}).then(template=>{
         if(removed||objects.get(id)!==current)return;
         group.clear();group.add(fit(template.clone(true),v,true));group.userData.textured=true;map.triggerRepaint();
       }).catch(()=>{});
     }
     const point=MercatorCoordinate.fromLngLat([v.longitude,v.latitude],0);
     obj.group.position.set((point.x-origin.x)/unit,0,(point.y-origin.y)/unit);
     const scale=point.meterInMercatorCoordinateUnits()/unit;
     obj.group.scale.setScalar(scale);
     const heading=v.obs.headingDeg??v.obs.courseDeg??0;
     obj.group.rotation.set(0,Math.PI-THREE.MathUtils.degToRad(heading),0);
     // No extrapolation or changed geographic position; only a small illustrative rocking animation.
     if(!reducedMotion){obj.group.rotation.z=Math.sin(performance.now()*.001+v.longitude)*.012;}
   }
   camera.projectionMatrix.fromArray(args.modelViewProjectionMatrix).multiply(new THREE.Matrix4().makeTranslation(origin.x,origin.y,0))
    .multiply(new THREE.Matrix4().makeScale(unit,-unit,unit)).multiply(new THREE.Matrix4().makeRotationX(Math.PI/2));
   camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
   renderer.resetState();renderer.render(scene,camera);
   map.getCanvas().dataset.coastalShipModels=String(candidates.length);
   map.getCanvas().dataset.coastalTexturedShips=String([...objects.values()].filter(o=>o.group.userData.textured).length);
   if(!reducedMotion&&candidates.length)map.triggerRepaint();
  },
  onRemove(){removed=true;scene.clear();objects.clear();loaded.forEach(disposeAsset);loaded.clear();assets.clear();renderer?.dispose();renderer=undefined;}
 };
}

