import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { installCoastalWater } from './coastalWater';
import { coastalShips } from './coastalShips';
import type { DisplayVessel } from '../types';
import type { ViewRequest } from '../three/GlobeScene';
import type { MarineConditions } from '../data/marine';
import { vesselFeatures } from './mapFeatures';

interface Props {onClose:()=>void;onFail:()=>void;onSelect:(id:string)=>void; reducedMotion?:boolean;vessels?:DisplayVessel[];selectedId?:string|null;viewRequest?:ViewRequest|null;marine?:MarineConditions; demo?:boolean;}
const imagery = import.meta.env.VITE_SATELLITE_TILE_URL?.trim() || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const imageryCredit = import.meta.env.VITE_SATELLITE_ATTRIBUTION?.trim() || 'Imagery: Esri, Maxar, Earthstar Geographics and the GIS User Community';
export default function CoastalMap({onClose,onFail,onSelect,reducedMotion=false,vessels=[],selectedId=null,viewRequest,marine,demo=false}:Props) {
 const data=useRef({vessels,selectedId,reducedMotion,marine});data.current={vessels,selectedId,reducedMotion,marine};
 const actions=useRef({onSelect,onFail});actions.current={onSelect,onFail};
 const mapRef=useRef<maplibregl.Map|null>(null);
 const ref=useRef<HTMLDivElement>(null);
 const [ready,setReady]=useState(false);
 const [satellite,setSatellite]=useState(true);
 const [water,setWater]=useState(true);
 const [status,setStatus]=useState('Connecting to map sources…');
 const [terrain,setTerrain]=useState(!demo);
 const [camera,setCamera]=useState({zoom:5,bearing:0,pitch:48});
 const [error,setError]=useState(false);
 useEffect(()=>{
  if(!ref.current)return;
  setReady(false);setError(false);setTerrain(!demo);
  let map:maplibregl.Map;
  let stopped=false;
  try {map=new maplibregl.Map({container:ref.current,style:demo?{version:8,sources:{},layers:[{id:'demo-ocean',type:'background',paint:{'background-color':'#163c50'}}]}:'https://tiles.openfreemap.org/styles/bright',center:[76,10],zoom:5,pitch:48,bearing:0,maxPitch:75,maxZoom:19});}
  catch {setStatus('WebGL unavailable. Use the globe or fallback map.');setError(true);return;}
  mapRef.current=map;
  map.addControl(new maplibregl.NavigationControl(),'top-right');
  map.addControl(new maplibregl.ScaleControl({maxWidth:120,unit:'metric'}),'bottom-left');
  map.on('moveend',()=>setCamera({zoom:map.getZoom(),bearing:map.getBearing(),pitch:map.getPitch()}));
  map.on('load',()=>{
    if(stopped)return;
    try{
      const source=Object.entries(map.getStyle().sources).find(([,s])=>s.type==='vector')?.[0];
      const labels=map.getStyle().layers.find(l=>l.type==='symbol')?.id;
      map.addSource('sf-satellite',{type:'raster',tiles:[imagery],tileSize:256,maxzoom:19,attribution:imageryCredit});
      // Imagery sits above the base cartography but under labels and extruded geometry.
      map.addLayer({id:'sf-satellite',type:'raster',source:'sf-satellite',paint:{'raster-opacity':1,'raster-fade-duration':250}},labels);
      for(const layer of map.getStyle().layers){
        if(layer.type==='symbol'){
          if(map.getLayoutProperty(layer.id,'text-field')!==undefined){map.setPaintProperty(layer.id,'text-color','#f3f6fb');map.setPaintProperty(layer.id,'text-halo-color','#142331');map.setPaintProperty(layer.id,'text-halo-width',1.25);}
        }
      }
      const waterLayer=map.getStyle().layers.find(layer=>layer.id==='water');
      if(waterLayer?.type==='fill'){
        map.addLayer({...waterLayer,id:'sf-water-overlay',minzoom:12},labels);
        const installed=installCoastalWater(map,()=>data.current.reducedMotion,()=>data.current.marine,'sf-water-overlay');
        if(installed)map.setPaintProperty('sf-water-overlay','fill-opacity',.78);
      }
      if(source){
       for(const id of ['building','building-top'])if(map.getLayer(id))map.setLayoutProperty(id,'visibility','none');
       map.addLayer({id:'starforge-buildings',source,'source-layer':'building',type:'fill-extrusion',minzoom:13,paint:{
        'fill-extrusion-color':['interpolate',['linear'],['coalesce',['get','render_height'],10],0,'#aab3bc',40,'#d9d2c3',150,'#d6e4ef'],
        'fill-extrusion-height':['coalesce',['get','render_height'],10],
        'fill-extrusion-base':['coalesce',['get','render_min_height'],0],
        'fill-extrusion-opacity':1}},labels);
      }
      map.addSource('coast-dem',{type:'raster-dem',tiles:['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],encoding:'terrarium',tileSize:256,maxzoom:15,attribution:'Elevation: Mapzen / AWS Open Data'});
      if(!demo)map.setTerrain({source:'coast-dem',exaggeration:1.05});
      map.addSource('sf-vessels',{type:'geojson',data:vesselFeatures(data.current.vessels,data.current.selectedId)});
      map.addLayer({id:'sf-vessel-halo',type:'circle',source:'sf-vessels',paint:{'circle-radius':['case',['get','selected'],12,5],'circle-color':['case',['get','selected'],'#e4fbff','#60dbea'],'circle-opacity':.26}});
      map.addLayer({id:'sf-vessel-points',type:'circle',source:'sf-vessels',paint:{'circle-radius':['case',['get','selected'],5,3],'circle-color':['case',['get','selected'],'#ffffff','#66e5ee'],'circle-stroke-width':1.2,'circle-stroke-color':'#0c2230'}});
      if(map.getStyle().glyphs)map.addLayer({id:'sf-vessel-labels',type:'symbol',source:'sf-vessels',minzoom:6,layout:{'text-field':['get','label'],'text-size':11,'text-offset':[0,1.1],'text-anchor':'top'},paint:{'text-color':'#e9f9ff','text-halo-color':'#0b2131','text-halo-width':1.3}});
      map.addLayer(coastalShips(()=>data.current));
      map.getCanvas().dataset.coastInitialized='true';
      map.on('click','sf-vessel-points',e=>{const id=e.features?.[0]?.properties?.id;if(typeof id==='string')actions.current.onSelect(id);});
      map.on('mouseenter','sf-vessel-points',()=>{map.getCanvas().style.cursor='pointer';});
      map.on('mouseleave','sf-vessel-points',()=>{map.getCanvas().style.cursor='';});
      setReady(true);setStatus('Map initialized · streaming imagery and elevation');
    }catch(e){setStatus('3D layer initialization failed: '+String(e));setError(true);}
  });
  map.on('error',()=>{if(!stopped){setStatus('Some map resources failed. Try the ocean globe or map style.');setError(true);}});
  const timer=window.setTimeout(()=>{if(!stopped&&!map.isStyleLoaded()){setStatus('Map style did not load. Check internet or use fallback.');setError(true);}},18000);
  const lost=()=>{setStatus('WebGL context lost. Use fallback map.');setError(true);};map.getCanvas().addEventListener('webglcontextlost',lost);
  return ()=>{stopped=true;window.clearTimeout(timer);map.getCanvas().removeEventListener('webglcontextlost',lost);mapRef.current=null;map.remove();};
 },[demo]);
 useEffect(()=>{const m=mapRef.current;if(!ready||!m)return;(m.getSource('sf-vessels') as GeoJSONSource|undefined)?.setData(vesselFeatures(vessels,selectedId));m.triggerRepaint();},[ready,vessels,selectedId,reducedMotion,marine]);
 useEffect(()=>{const m=mapRef.current;if(ready&&m?.getLayer('sf-satellite'))m.setLayoutProperty('sf-satellite','visibility',satellite?'visible':'none');},[ready,satellite]);
 useEffect(()=>{const m=mapRef.current;if(ready&&m?.getLayer('sf-water-overlay'))m.setLayoutProperty('sf-water-overlay','visibility',water?'visible':'none');},[ready,water]);
 useEffect(()=>{const m=mapRef.current;if(ready&&m)m.setTerrain(terrain?{source:'coast-dem',exaggeration:1.05}:null);},[ready,terrain]);
 useEffect(()=>{const m=mapRef.current;if(!ready||!m||!viewRequest)return;const v=data.current.vessels.find(v=>v.obs.id===viewRequest.vesselId);const duration=data.current.reducedMotion?0:1100;
   if(viewRequest.view==='vessel'&&v)m.easeTo({center:[v.longitude,Math.max(-84,Math.min(84,v.latitude))],zoom:15,pitch:65,duration});
   else if(viewRequest.view==='indian')m.easeTo({center:[76,10],zoom:5,pitch:48,bearing:0,duration});
   else if(viewRequest.view==='global')m.easeTo({center:[0,15],zoom:2,pitch:0,bearing:0,duration});
   else if(viewRequest.view==='north')m.easeTo({bearing:0,pitch:0,duration});
   else if(viewRequest.view==='angled')m.easeTo({pitch:65,bearing:-25,duration});
 },[ready,viewRequest]);
 return <div className="coastal-view"><div ref={ref} className="coastal-map"/><div className="atlas-map-tools"><div className="atlas-eyebrow">STARFORGE / GEOSPATIAL</div><strong>Satellite theater</strong><span>{status}</span><div className="atlas-buttons"><button aria-pressed={satellite} onClick={()=>setSatellite(s=>!s)}>Satellite</button><button aria-pressed={terrain} onClick={()=>setTerrain(s=>!s)}>Elevation</button><button aria-pressed={water} onClick={()=>setWater(s=>!s)}>Water</button></div><small>{demo?'Demo satellite imagery with independent ship rendering; buildings unavailable in this mode.':'Zoom 13+ for extruded buildings; 12+ for ship meshes.'} Terrain and water are not live images.</small>{error&&<button onClick={()=>actions.current.onFail()}>Open fallback map</button>}<button onClick={onClose}>Ocean globe / GPU waves</button></div><div className="atlas-camera">Z {camera.zoom.toFixed(1)} · {Math.round(camera.bearing)}° heading · {Math.round(camera.pitch)}° pitch</div></div>;
}
