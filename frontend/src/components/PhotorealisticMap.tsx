import {useEffect,useRef,useState} from 'react';
import type {DataMode,DisplayVessel} from '../types';
import {photoObservations,reconcilePhotoObservations,type PhotoObservation} from './photoObservations';
import {photoModelCandidates,MAX_PHOTO_MODELS} from './photoShipModels';
const VERSION='1.138';
const BASE=`https://cesium.com/downloads/cesiumjs/releases/${VERSION}/Build/Cesium/`;
let loading:Promise<any>|undefined;
function loadCesium():Promise<any>{
 const w=window as any;if(w.Cesium)return Promise.resolve(w.Cesium);
 if(!loading){loading=new Promise((resolve,reject)=>{
  w.CESIUM_BASE_URL=BASE;
  const css=document.createElement('link');css.rel='stylesheet';css.href=BASE+'Widgets/widgets.css';document.head.append(css);
  const script=document.createElement('script');script.src=BASE+'Cesium.js';script.async=true;
  const fail=(message:string)=>{window.clearTimeout(timer);script.remove();css.remove();reject(new Error(message));};
  const timer=window.setTimeout(()=>fail('Cesium download timed out'),20000);
  script.onload=()=>{window.clearTimeout(timer);if(w.Cesium)resolve(w.Cesium);else fail('Cesium did not initialize');};script.onerror=()=>fail('Cesium download failed');document.head.append(script);
 }).catch(e=>{loading=undefined;throw e;});}return loading;
}
type Props={onClose:()=>void;onSelect:(id:string)=>void;vessels:DisplayVessel[];selectedId:string|null;mode:DataMode;modeLabel:string;nowMs:number;attribution?:string;showLabels:boolean};
export default function PhotorealisticMap(props:Props){
 const host=useRef<HTMLDivElement>(null);const session=useRef<{C:any;viewer:any;records:Map<string,{record:PhotoObservation;handle:any}>;models:Map<string,{record:PhotoObservation;handle:any}>}|null>(null);
 const current=useRef(props);current.current=props;
 const [token,setToken]=useState(import.meta.env.VITE_CESIUM_ION_TOKEN ?? '');const [active,setActive]=useState(false);const [ready,setReady]=useState(false);const [status,setStatus]=useState('Optional licensed photogrammetry.');const [run,setRun]=useState(0);
 const [modelsEnabled,setModelsEnabled]=useState(true);const [modelCount,setModelCount]=useState(0);
 const [overlayCount,setOverlayCount]=useState(0);const [overlayError,setOverlayError]=useState(false);
 useEffect(()=>{if(!run||!host.current)return;let dead=false;let viewer:any;let tiles:any;let handler:any;let tileTimer:number|undefined;let loaded=false;let restoreToken:(()=>void)|undefined;
  setActive(true);setReady(false);setStatus('Loading Cesium and requesting Google tiles…');
  (async()=>{try{const C=await loadCesium();if(dead)return;const previous=C.Ion.defaultAccessToken;C.Ion.defaultAccessToken=token.trim();restoreToken=()=>{C.Ion.defaultAccessToken=previous;};
   viewer=new C.Viewer(host.current,{globe:false,geocoder:C.IonGeocoderType.GOOGLE,baseLayerPicker:false,animation:false,timeline:false,sceneModePicker:false,navigationHelpButton:false,homeButton:false,selectionIndicator:false,infoBox:false,requestRenderMode:true});
   tiles=await C.createGooglePhotorealistic3DTileset({usingOnlyWithGoogleGeocoder:true});if(dead){if(!tiles.isDestroyed())tiles.destroy();return;}
   tiles.initialTilesLoaded.addEventListener(()=>{if(!dead){loaded=true;window.clearTimeout(tileTimer);setStatus('Photorealistic tiles rendered. Imagery is not live.');}});
   tiles.tileFailed.addEventListener(()=>{if(!dead)setStatus(loaded?'Some tiles failed; other tiles have rendered.':'Tile request failed; check authorized access and coverage.');});
   viewer.scene.primitives.add(tiles);
   viewer.scene.camera.setView({destination:C.Cartesian3.fromDegrees(79.85,6.95,22000),orientation:{heading:0,pitch:C.Math.toRadians(-55),roll:0}});
   session.current={C,viewer,records:new Map(),models:new Map()};
   handler=new C.ScreenSpaceEventHandler(viewer.scene.canvas);handler.setInputAction((event:any)=>{const picked=viewer.scene.pick(event.position);const id=picked?.id?.id;if(typeof id==='string'&&id.startsWith('ais:'))current.current.onSelect(id.slice(4));if(typeof id==='string'&&id.startsWith('ship:'))current.current.onSelect(id.slice(5));},C.ScreenSpaceEventType.LEFT_CLICK);
   setReady(true);setStatus('Tileset connected; waiting for visible tiles.');tileTimer=window.setTimeout(()=>{if(!dead&&!loaded)setStatus('No visible tile load confirmed. Check connectivity, coverage or credentials.');},25000);
  }catch{if(!dead){setStatus('Photogrammetry unavailable. Check authorized token, network and WebGL support.');setActive(false);setReady(false);session.current=null;if(handler&&!handler.isDestroyed())handler.destroy();if(viewer&&!viewer.isDestroyed())viewer.destroy();restoreToken?.();restoreToken=undefined;}}})();
  return()=>{dead=true;window.clearTimeout(tileTimer);session.current=null;if(handler&&!handler.isDestroyed())handler.destroy();if(viewer&&!viewer.isDestroyed())viewer.destroy();restoreToken?.();};
 // Connection uses the token entered when Connect was pressed; updates do not reconnect.
 },[run]);
 useEffect(()=>{const s=session.current;if(!ready||!s)return;const {C,viewer,records}=s;
  const position=(r:PhotoObservation)=>C.Cartesian3.fromDegrees(r.longitude,r.latitude,12);
  const color=(r:PhotoObservation)=>C.Color.fromCssColorString(r.selected?'#ffffff':r.state.includes('DEMO')?'#f2bd73':r.state==='RECENT'?'#59dce9':'#a0a9b8');
  const label=(r:PhotoObservation)=>`${r.name}\n${r.state}`;
  const recordsNow=photoObservations(props.vessels,props.selectedId,props.mode,props.nowMs);
  try{reconcilePhotoObservations(records,recordsNow,r=>viewer.entities.add({id:`ais:${r.id}`,position:position(r),point:{pixelSize:r.selected?12:7,color:color(r),outlineColor:C.Color.fromCssColorString('#0c1e2a'),outlineWidth:2},label:{text:label(r),font:'12px sans-serif',fillColor:C.Color.WHITE,showBackground:true,backgroundColor:C.Color.fromCssColorString('#0a1c2c').withAlpha(.82),pixelOffset:new C.Cartesian2(0,-18),show:props.showLabels||r.selected, distanceDisplayCondition:new C.DistanceDisplayCondition(0,2000000)}}),(e,r)=>{e.position=position(r);e.point.color=color(r);e.point.pixelSize=r.selected?12:7;e.label.text=label(r);},e=>viewer.entities.remove(e));
   for(const {record,handle} of records.values())handle.label.show=props.showLabels||record.selected;
   viewer.scene.requestRender();setOverlayCount(records.size);setOverlayError(false);
  }catch{setOverlayError(true);setOverlayCount(records.size);}
 },[ready,props.vessels,props.selectedId,props.mode,props.nowMs,props.showLabels]);
 useEffect(()=>{const s=session.current;if(!ready||!s)return;const {C,viewer,models}=s;
  const records=photoObservations(props.vessels,props.selectedId,props.mode,props.nowMs);
  const position=(r:PhotoObservation)=>C.Cartesian3.fromDegrees(r.longitude,r.latitude,r.model.heightM);
  const orientation=(r:PhotoObservation)=>C.Transforms.headingPitchRollQuaternion(position(r),new C.HeadingPitchRoll(r.model.headingRad,0,0));
  const options=(r:PhotoObservation)=>({uri:import.meta.env.BASE_URL+'visuals/'+r.model.file,scale:r.model.scale,minimumPixelSize:0,runAnimations:false,incrementallyLoadTextures:false,shadows:C.ShadowMode.DISABLED});
  const sync=()=>{if(viewer.isDestroyed())return;try{
   const ids=new Set(photoModelCandidates(records,r=>C.Cartesian3.distance(viewer.camera.positionWC,position(r)),modelsEnabled));
   reconcilePhotoObservations(models,records.filter(r=>ids.has(r.id)),r=>viewer.entities.add({id:`ship:${r.id}`,position:position(r),orientation:orientation(r),model:options(r)}),(e,r)=>{e.position=position(r);e.orientation=orientation(r);e.model.uri=options(r).uri;e.model.scale=r.model.scale;},e=>viewer.entities.remove(e));
   setModelCount(models.size);viewer.scene.requestRender();
  }catch{setOverlayError(true);setModelCount(models.size);}};
  sync();const unsubscribe=viewer.camera.moveEnd.addEventListener(sync);return()=>unsubscribe();
 },[ready,props.vessels,props.selectedId,props.mode,props.nowMs,modelsEnabled]);
 const selected=props.vessels.find(v=>v.obs.id===props.selectedId);
 function focus(close=false){const s=session.current;if(!s||!selected)return;const {C,viewer}=s;
  if(close){const record=photoObservations([selected],props.selectedId,props.mode,props.nowMs)[0];if(!record)return;setModelsEnabled(true);const center=C.Cartesian3.fromDegrees(record.longitude,record.latitude,record.model.heightM);viewer.camera.flyToBoundingSphere(new C.BoundingSphere(center,Math.max(20,record.model.lengthM*.65)),{offset:new C.HeadingPitchRange(C.Math.toRadians(35),C.Math.toRadians(-28),Math.max(100,record.model.lengthM*2.8)),duration:1.3});}
  else viewer.camera.flyTo({destination:C.Cartesian3.fromDegrees(selected.longitude,selected.latitude,12000),orientation:{heading:0,pitch:-Math.PI/2,roll:0},duration:1.3});}
 return <div className="atlas-photo"><div className="photo-host" ref={host}/><div className="atlas-map-tools"><div className="atlas-eyebrow">STARFORGE / PHOTOGRAMMETRY</div><strong>Photorealistic terrain</strong><span role="status">{status}</span>{!active&&<><label>Restricted Cesium ion access token<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} placeholder="Authorized public client token"/></label><button disabled={!token.trim()} onClick={()=>setRun(n=>n+1)}>Connect licensed tiles</button></>}
 {ready&&<><div className="photo-observation-status"><strong>AIS observations · {overlayCount}</strong><span>{props.modeLabel}</span>{overlayError&&<span role="alert">Overlay update failed. Some markers may be outdated.</span>}{selected&&<span>{selected.obs.name||selected.obs.id} · {selected.obs.observedAt}</span>}</div><button disabled={!selected} onClick={()=>focus()}>Focus selected vessel</button><button disabled={!selected} onClick={()=>focus(true)}>Inspect textured ship</button><button aria-pressed={modelsEnabled} onClick={()=>setModelsEnabled(v=>!v)}>{modelsEnabled?'Hide 3D ships':'Show 3D ships'}</button><small>{modelCount}/{MAX_PHOTO_MODELS} nearby model requests · original AIS points remain visible. Models are representative class meshes, not verified photographs. Length uses reported AIS when valid, otherwise a class estimate; water level and orientation are approximate.</small></>}
 <button onClick={props.onClose}>Return to satellite map</button><small>{props.attribution||'AIS source not yet available.'} · Markers represent reported positions, not photographs. Requires authorized Google tiles through Cesium ion; charges may apply. Token is not stored to disk.</small></div></div>;
}
