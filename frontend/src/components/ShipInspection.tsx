import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {createWaterUpdater} from '../three/illustrativeWater';
import {studioMotion,approachMotion} from '../three/studioMotion';
import ResearchNavigation from './ResearchNavigation';
import {studioShips as ships,frameStudioShip} from '../three/studioShips';
function dispose(g:THREE.Object3D){const geo=new Set<THREE.BufferGeometry>(),mat=new Set<THREE.Material>(),tex=new Set<THREE.Texture>();g.traverse(o=>{if(o instanceof THREE.Mesh){geo.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material]){mat.add(m);for(const v of Object.values(m))if(v instanceof THREE.Texture)tex.add(v)}}});tex.forEach(t=>t.dispose());mat.forEach(m=>m.dispose());geo.forEach(g=>g.dispose());}
export default function ShipInspection(){
 const [choice,setChoice]=useState(0),[status,setStatus]=useState('Loading model'),[wire,setWire]=useState(false);
 const [motion,setMotion]=useState(()=>!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 const motionRef=useRef(motion);motionRef.current=motion;
 const ref=useRef<HTMLDivElement>(null),ship=ships[choice],wireRef=useRef(wire);wireRef.current=wire;
 useEffect(()=>{
  if(!ref.current)return;const host=ref.current;let r:THREE.WebGLRenderer;
  try{r=new THREE.WebGLRenderer({antialias:true});}catch{setStatus('WebGL unavailable');return;}
  setStatus('Loading model');r.setPixelRatio(Math.min(devicePixelRatio,2));r.outputColorSpace=THREE.SRGBColorSpace;r.toneMapping=THREE.ACESFilmicToneMapping;r.toneMappingExposure=1.1;host.appendChild(r.domElement);
  const s=new THREE.Scene();s.background=new THREE.Color(0x8ca9bd);s.fog=new THREE.FogExp2(0x8ca9bd,.0008);
  const camera=new THREE.PerspectiveCamera(40,1,.5,5000);camera.position.set(ship.length*.8,ship.length*.4,ship.length*.8);
  const controls=new OrbitControls(camera,r.domElement);controls.enableDamping=true;controls.target.set(0,ship.length*.04,0);controls.minDistance=ship.length*.2;controls.maxDistance=ship.length*3;
  const pmrem=new THREE.PMREMGenerator(r),room=new RoomEnvironment(),env=pmrem.fromScene(room);s.environment=env.texture;room.dispose();pmrem.dispose();
  s.add(new THREE.HemisphereLight(0xe6f5ff,0x374b56,1.6));const sun=new THREE.DirectionalLight(0xfff4df,2.5);sun.position.set(300,500,200);s.add(sun);
  const water=new THREE.Mesh(new THREE.PlaneGeometry(5000,5000,180,180),new THREE.MeshStandardMaterial({color:0x175b70,metalness:.35,roughness:.27,transparent:true,opacity:.91}));water.rotation.x=-Math.PI/2;s.add(water);
  let model:THREE.Group|undefined,dead=false,frame=0;const updateWater=createWaterUpdater(water.geometry);let appliedWire:boolean|undefined;
  const pivot=new THREE.Group();s.add(pivot);let elapsed=0,amount=motionRef.current?1:0,last=performance.now(),lastWater=-1;
  new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'visuals/'+ship.file).then(({scene})=>{
    if(dead){dispose(scene);return;}
    try{model=frameStudioShip(scene,ship);}catch(err){dispose(scene);throw err;}
    pivot.add(model);r.domElement.dataset.modelLoaded=ship.file;setStatus('3D mesh loaded');
  }).catch(()=>{if(!dead)setStatus('Model failed to load');});
  const resize=()=>{const w=host.clientWidth,h=Math.max(1,host.clientHeight);r.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()};const ro=new ResizeObserver(resize);ro.observe(host);resize();
  const tick=()=>{if(dead)return;const now=performance.now(),dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;
   amount=approachMotion(amount,motionRef.current,dt);elapsed+=dt*amount;if(elapsed!==lastWater){updateWater(elapsed);lastWater=elapsed;}
   const pose=studioMotion(elapsed,ship.length,amount);pivot.position.set(pose.sway,pose.heave,0);pivot.rotation.set(pose.pitch,0,pose.roll);
   r.domElement.dataset.motionState=amount===0?'paused':motionRef.current?'animated':'settling';
   r.domElement.dataset.motionPose=[pose.sway,pose.heave,pose.pitch,pose.roll].map(v=>v.toFixed(6)).join(',');
   if(model&&appliedWire!==wireRef.current){model.traverse(o=>{if(o instanceof THREE.Mesh)for(const m of Array.isArray(o.material)?o.material:[o.material])if(m instanceof THREE.MeshStandardMaterial)m.wireframe=wireRef.current;});appliedWire=wireRef.current;}controls.update();r.render(s,camera);frame=requestAnimationFrame(tick);};tick();
  return()=>{dead=true;cancelAnimationFrame(frame);ro.disconnect();controls.dispose();if(model)dispose(model);dispose(water);env.dispose();r.dispose();r.forceContextLoss();r.domElement.remove();};
 },[ship]);
 return <div style={{height:'100dvh',background:'#101d29',color:'#e8f4fa',display:'flex',flexDirection:'column'}}>
 <ResearchNavigation view="ships" status="Illustrative models"/>
 <header style={{display:'flex',alignItems:'center',gap:16,padding:'14px 22px',flexWrap:'wrap'}}><a href="./" style={{color:'#98e0ee'}}>Back to map</a><strong>STARFORGE / VESSEL STUDIO</strong><span>{ships.length} illustrative models</span><select aria-label="Ship model" value={choice} onChange={e=>setChoice(Number(e.target.value))}>{ships.map((s,i)=><option value={i} key={s.file}>{s.name}</option>)}</select><label><input type="checkbox" checked={wire} onChange={e=>setWire(e.target.checked)}/> Wireframe</label><label><input type="checkbox" checked={motion} onChange={e=>setMotion(e.target.checked)}/> Illustrative motion</label></header>
 <div ref={ref} style={{flex:1,minHeight:0,position:'relative'}}/>
 <footer style={{padding:'12px 22px',display:'flex',gap:18,flexWrap:'wrap'}}><strong>{ship.name}</strong><span>{ship.normalized ? 'Normalized display scale - physical dimensions unverified' : `Approx. ${ship.length} m x ${ship.beam} m`}</span><span role="status">{status}</span><span>Illustrative waterline · not an identity-matched vessel</span><span>Local animation only - no measured motion</span><a href={ship.source} target="_blank" rel="noreferrer" style={{color:'#98e0ee'}}>Asset source / {ship.license}</a></footer>
 </div>;
}
