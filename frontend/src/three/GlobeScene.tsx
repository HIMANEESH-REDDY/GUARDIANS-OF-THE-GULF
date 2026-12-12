import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { demoDetailFile, orientDetailAsset } from './demoDetailAssets';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getEarthCanvas, getOceanMaskCanvas, isLand, latLonToVec3, REGION_LABELS } from '../geo';
import type { DisplayVessel, Layers, Quality, TrackPoint, VesselCategory } from '../types';
import { buildShipModel, SHARED_SHIP_MATERIALS } from './shipModels';
import { modelPlan, CLASS_LENGTH, type ModelPlan, type ModelStatus } from './vesselModelPlan';
import { SEA_RADIUS, WAVE_AMPLITUDE, visualWave, overlaps, shipIconTexture } from './shipVisuals';

export type GlobeView = 'indian' | 'global' | 'north' | 'angled' | 'vessel';
export interface ViewRequest {
  view: GlobeView;
  vesselId?: string;
  nonce: number;
}

export interface HoverInfo {
  id: string;
  x: number;
  y: number;
  name: string;
}

interface Props {
  vessels: DisplayVessel[];
  tracks: Record<string, TrackPoint[]>;
  selectedId: string | null;
  layers: Layers;
  quality: Quality;
  reducedMotion: boolean;
  follow: boolean;
  viewRequest: ViewRequest | null;
  stressCount: number;
  onSelect: (id: string | null) => void;
  onHover: (h: HoverInfo | null) => void;
  onFps: (fps: number) => void;
  onFail: () => void;
  onModelStatus?: (status: ModelStatus) => void;
}

const R = 100;
const visualUrl = (name: string) => import.meta.env.BASE_URL + 'visuals/' + name;
// Verified identity asset, otherwise reconstruct the class mesh using measured particulars.
const detailCache = new Map<string, Promise<THREE.Group>>();
function loadDetail(plan: ModelPlan, exact = !!plan.exact, demoFile?: string): Promise<THREE.Group> {
  const category = plan.category === 'unknown' ? 'other' : plan.category;
  const file = exact && plan.exact ? plan.exact.file : demoFile ?? category + '.glb';
  const cached=detailCache.get(file);
  if(cached)return cached;
  const promise=new GLTFLoader().loadAsync(visualUrl(file)).then(({scene})=>{
    scene.traverse(o=>{
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.userData.shared=true;
      (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>SHARED_SHIP_MATERIALS.add(m));
    });
    return orientDetailAsset(scene,file);
  }).catch(e=>{detailCache.delete(file);throw e});
  detailCache.set(file,promise);
  return promise;
}
function reconstruct(template: THREE.Group, plan: ModelPlan, exact: boolean): THREE.Group {
  const scene=template.clone(true);
  const bounds=new THREE.Box3().setFromObject(scene);
  const size=bounds.getSize(new THREE.Vector3()), center=bounds.getCenter(new THREE.Vector3());
  const len=CLASS_LENGTH[plan.category], base=len/Math.max(size.z,0.001);
  // Outer marker scale already accounts for dimensions. Compensate it so the
  // reconstructed hull's beam/length ratio matches the reported particulars.
  const xScale=exact?base:len*plan.aspect*plan.lengthScale/(Math.max(size.x,0.001)*plan.beamScale);
  const yScale=base;
  const hullDepth=plan.reportedDraught && !exact
    ? Math.min(size.y*0.55,Math.max(size.y*0.06,plan.draughtM/plan.lengthM*size.z))
    : size.y*0.22;
  const wrapper=new THREE.Group();
  const transform=new THREE.Group();
  transform.scale.set(xScale,yScale,base);
  transform.position.set(-center.x*xScale,-(bounds.min.y+hullDepth)*yScale,-center.z*base);
  transform.add(scene);wrapper.add(transform);
  return wrapper;
}

const CATEGORY_COLORS: Record<VesselCategory, number> = {
  cargo: 0x4da3ff,
  tanker: 0xff9f43,
  fishing: 0x3ddc97,
  passenger: 0xf5f6fa,
  other: 0xb8c0cc,
  unknown: 0xff5c6c,
};

function shipOrientation(lat: number, lon: number, courseDeg: number | undefined): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const pos = latLonToVec3(lat, lon, SEA_RADIUS);
  const up = pos.clone().normalize();
  const worldY = new THREE.Vector3(0, 1, 0);
  let north = worldY.clone().sub(up.clone().multiplyScalar(worldY.dot(up)));
  if (north.lengthSq() < 1e-6) north.set(0, 0, -1);
  north.normalize();
  const east = new THREE.Vector3().crossVectors(north, up).normalize();
  const br = THREE.MathUtils.degToRad(courseDeg ?? 0);
  const forward = north.clone().multiplyScalar(Math.cos(br)).add(east.clone().multiplyScalar(Math.sin(br))).normalize();
  // Model axes: +Z forward, +Y up. x = up x forward keeps a right-handed basis.
  const xAxis = new THREE.Vector3().crossVectors(up, forward).normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, up).normalize();
  const m = new THREE.Matrix4().makeBasis(xAxis, up, zAxis);
  return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(m) };
}

function makeLabelSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = '600 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = 'rgba(220,242,248,0.95)';
  ctx.fillText(text.split('').join(' '), 320, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.85 }));
  sp.scale.set(34, 5.1, 1);
  return sp;
}

const WATER_VERT = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uTime;
  uniform float uAmp;
  varying vec2 vUv;
  varying vec3 vPos;
  varying vec3 vNormalW;
  void main() {
    vUv = uv;
    float ocean = smoothstep(0.4,0.8,texture2D(uMask, uv).r);
    vec3 p = position;
    float wave = sin(dot(p,vec3(0.72,0.21,0.38))+uTime*1.15)*0.55
               + sin(dot(p,vec3(-0.38,0.58,0.81))-uTime*0.87)*0.30
               + sin(dot(p,vec3(1.33,-0.74,0.19))+uTime*1.8)*0.15;
    p += normal * wave * uAmp * ocean;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform sampler2D uMask;
  uniform sampler2D uMaskPoly;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform int uOctaves;
  varying vec2 vUv;
  varying vec3 vPos;
  varying vec3 vNormalW;
  void main() {
    float water = texture2D(uMask, vUv).r;
    if (water < 0.48 || texture2D(uMaskPoly, vUv).r < 0.45) discard;
    vec3 radial = normalize(vNormalW);
    vec3 p = vPos;
    vec3 eye = cameraPosition - p;
    float distanceToEye = length(eye);
    vec3 viewDir = normalize(eye);
    float detail = 1.0-smoothstep(18.0,125.0,distanceToEye);
    vec3 gradient = vec3(0.0);
    float micro=0.0;
    float crests = 0.0;
    for (int i=0;i<4;i++) {
      if(i>=uOctaves) break;
      float k=float(i);
      vec3 direction=normalize(vec3(cos(k*2.37+0.4),sin(k*1.83+0.7),cos(k*1.16+2.0)));
      float freq=pow(2.15,k)*0.85;
      float phase=dot(p,direction)*freq + uTime*(0.75+k*0.41);
      float a=0.18/pow(1.55,k);
      gradient += direction*cos(phase)*a;
      crests += pow(max(0.0,sin(phase)),12.0)*a;
    }
    // Fine crossed capillary waves break up broad, artificial white bands.
    for(int j=0;j<5;j++){
      float f=float(j);vec3 d=normalize(vec3(cos(f*2.13+0.7),sin(f*1.71+0.6),cos(f*1.39+1.1)));
      float phase=dot(p,d)*(17.0+f*13.0)+uTime*(1.2+f*.4);
      float fade=1.0-smoothstep(.4,2.2,fwidth(phase));
      gradient+=d*cos(phase)*.025*fade;micro+=sin(phase)*fade*.2;
    }
    gradient -= radial*dot(gradient,radial);
    vec3 n=normalize(radial-gradient*(0.11+detail*0.48));
    vec3 light=normalize(uSunDir);
    float day=smoothstep(-0.18,0.45,dot(radial,light));
    float facing=clamp(dot(n,viewDir),0.0,1.0);
    float fresnel=0.025+0.975*pow(1.0-facing,5.0);
    float broad=0.5+0.16*sin(dot(p,vec3(0.13,0.28,-0.18)))+micro*.05;
    vec3 deep=mix(vec3(0.003,0.025,0.055),vec3(0.008,0.075,0.115),broad);
    vec3 coast=vec3(0.018,0.16,0.17);
    deep=mix(deep,coast,(1.0-smoothstep(0.5,0.92,water))*0.6);
    vec3 sky=mix(vec3(0.025,0.085,0.16),vec3(0.34,0.57,0.76),day);
    vec3 col=mix(deep*(0.38+0.95*day),sky,fresnel);
    vec3 halfDir=normalize(light+viewDir);
    float nh=max(dot(n,halfDir),0.0);
    float rough=mix(.17,.075,detail);
    float a2=rough*rough;
    float denom=nh*nh*(a2-1.0)+1.0;
    float spec=a2/max(3.14159*denom*denom,.001);
    float glint=min(spec*.024,.65)*day;
    col+=vec3(1.0,.91,.77)*glint;
    float foam=smoothstep(0.19,0.32,crests)*detail*0.18*day;
    col=mix(col,vec3(0.55,0.73,0.77),foam);
    gl_FragColor=vec4(col,1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Illustrative wake: soft V-shaped turbulent foam, not a measured trajectory.
const WAKE_MAT = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: { uTime: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader: `
    uniform float uTime;
    varying vec2 vUv;
    void main(){
      float y=1.0-vUv.y;
      float x=abs(vUv.x-0.5);
      float arm=(x-y*0.44-0.025)*17.0; float arms=exp(-arm*arm);
      float core=exp(-pow(x*10.0,2.0))*0.55;
      float ripples=0.5+0.5*sin(y*85.0-uTime*5.0+sin(vUv.x*35.0)*1.5);
      float fade=(1.0-y)*(1.0-y)*smoothstep(0.0,0.08,y);
      gl_FragColor=vec4(0.76,0.91,0.94,(arms+core)*fade*(0.25+0.6*ripples)*0.7);
      #include <colorspace_fragment>
    }`,
});
SHARED_SHIP_MATERIALS.add(WAKE_MAT);

export default function GlobeScene(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const shipGroups = useRef(new Map<string, THREE.Group>());
  const proxiesRef = useRef<THREE.Mesh[]>([]);
  const sceneRef = useRef<{
    scene: THREE.Scene;
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    waterMat: THREE.ShaderMaterial;
    landMesh: THREE.Mesh;
    waterMesh: THREE.Mesh;
    group: THREE.Group;
    labelsGroup: THREE.Group;
    updateShipTransforms: () => void;
  } | null>(null);

  const idsSig = props.vessels.map((v) => `${v.obs.id}:${v.obs.category}`).join('|');

  // ---- scene setup (once) ----
  useEffect(() => {
    const container = containerRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      propsRef.current.onFail();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D globe. Use the fleet list to select vessels by keyboard.');
    const canvas = renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      propsRef.current.onFail();
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020a14);
    const camera = new THREE.PerspectiveCamera(46, 1, 1, 4000);
    const startPos = latLonToVec3(12, -30, 520);
    camera.position.copy(startPos);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = R + 6;
    controls.maxDistance = 900;
    controls.enablePan = false; // globe-centric pan would fight orbit target; zoom+orbit cover navigation

    scene.add(new THREE.AmbientLight(0xbdd8e6, 1.15));
    const sunPos = new THREE.Vector3(260, 150, 190);
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
    sun.position.copy(sunPos);
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(0x8fb8cc, 0x1a2733, 0.5));
    {
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.35;
      pmrem.dispose();
    }

    const group = new THREE.Group();
    scene.add(group);

    const earthTex = new THREE.CanvasTexture(getEarthCanvas());
    earthTex.colorSpace = THREE.SRGBColorSpace;
    earthTex.anisotropy = 4;
    const landMat = new THREE.MeshStandardMaterial({ map: earthTex, roughness: 0.95, metalness: 0.0 });
    const landMesh = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), landMat);
    group.add(landMesh);

    const maskTex = new THREE.CanvasTexture(getOceanMaskCanvas());
    const waterMat = new THREE.ShaderMaterial({
      uniforms: {
        uMask: { value: maskTex },
        uMaskPoly: { value: maskTex },
        uTime: { value: 0 },
        uAmp: { value: 0.22 },
        uSunDir: { value: sunPos.clone().normalize() },
        uOctaves: { value: 3 },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
    });
    const waterMesh = new THREE.Mesh(new THREE.SphereGeometry(R + 0.35, 96, 72), waterMat);
    group.add(waterMesh);

    // Real Earth imagery (threejs.org examples textures, CORS-enabled). The procedural
    // canvas globe/mask above stays as the fallback until/unless these load.
    const loadedTextures: THREE.Texture[] = [];
    let cloudsMesh: THREE.Mesh | null = null;
    let disposed = false;
    let imageryKey = '';
    let terrainTexture: THREE.Texture | null = null;
    let requestedTerrain = '';
    const terrainLoader = new THREE.TextureLoader();
    const updateTerrain = (q: Quality) => {
      const max = renderer.capabilities.maxTextureSize;
      const name = q === 'high' && max >= 8192 ? 'earth-8k.jpg' : q !== 'low' && max >= 4096 ? 'earth-4096.jpg' : 'earth-2048.jpg';
      if (requestedTerrain === name) return;
      requestedTerrain = name;
      terrainLoader.load(visualUrl(name), t => {
        if (disposed || requestedTerrain !== name) { t.dispose(); return; }
        t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
        const previous = terrainTexture; terrainTexture=t; imageryKey=name;
        landMat.map=t; landMat.needsUpdate=true; previous?.dispose();
        canvas.dataset.terrain = imageryKey;
      }, undefined, () => { if (!disposed && requestedTerrain === name) canvas.dataset.terrain = imageryKey || 'fallback'; });
    };
    updateTerrain(propsRef.current.quality);
    const elevationLoader = new THREE.TextureLoader();
    elevationLoader.load(visualUrl('earth-elevation-4096.png'), t => {
      if (disposed) { t.dispose(); return; }
      t.colorSpace = THREE.NoColorSpace;
      loadedTextures.push(t);
      landMat.displacementMap = t;
      landMat.displacementScale = propsRef.current.quality === 'high' ? 0.60 : propsRef.current.quality === 'medium' ? 0.24 : 0;
      landMat.needsUpdate = true;
      canvas.dataset.elevation = 'NASA GEBCO relief';
    }, undefined, () => { if (!disposed) canvas.dataset.elevation = 'flat fallback'; });
    {
      const loader = new THREE.TextureLoader();
      const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const load = (url: string, apply: (t: THREE.Texture) => void) => {
        loader.load(
          url,
          (t) => {
            if (disposed) { t.dispose(); return; }
            t.anisotropy = maxAniso;
            loadedTextures.push(t);
            apply(t);
          },
          undefined,
          () => {
            /* offline/CDN failure: procedural fallback remains */
          },
        );
      };
      load('https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg', (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        if (!terrainTexture) { landMat.map = t; landMat.needsUpdate = true; }
      });
      load('https://threejs.org/examples/textures/planets/earth_normal_2048.jpg', (t) => {
        landMat.normalMap = t;
        landMat.normalScale.set(0.45, 0.45);
        landMat.needsUpdate = true;
      });
      load('https://threejs.org/examples/textures/planets/earth_specular_2048.jpg', (t) => {
        // Specular map: ocean bright / land dark — a measured coastline mask for the water shader.
        waterMat.uniforms.uMask.value = t;
        waterMat.uniforms.uMaskPoly.value = t;
      });
      load('https://threejs.org/examples/textures/planets/earth_clouds_1024.png', (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        cloudsMesh = new THREE.Mesh(
          new THREE.SphereGeometry(R + 0.9, 48, 36),
          new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 1, metalness: 0, opacity: 0.45 }),
        );
        group.add(cloudsMesh);
      });
    }

    // Atmosphere rim
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.14, 48, 32),
      new THREE.ShaderMaterial({
        vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: `varying vec3 vN; varying vec3 vW; void main(){ vec3 v = normalize(cameraPosition - vW); float f = pow(1.0 - abs(dot(normalize(vN), v)), 3.5); gl_FragColor = vec4(vec3(0.25, 0.62, 0.8) * f, f); }`,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    scene.add(atmo);

    // Stars
    {
      const n = 700;
      const posArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(1600);
        posArr.set([v.x, v.y, v.z], i * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9fc4d8, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.7 })));
    }

    const labelsGroup = new THREE.Group();
    for (const r of REGION_LABELS) {
      const sp = makeLabelSprite(r.name);
      sp.position.copy(latLonToVec3(r.lat, r.lon, R + 2));
      labelsGroup.add(sp);
    }
    group.add(labelsGroup);

    const shipsGroup = new THREE.Group();
    group.add(shipsGroup);
    const tracksGroup = new THREE.Group();
    group.add(tracksGroup);
    const stressGroup = new THREE.Group();
    group.add(stressGroup);

    // Collision-free model placement (recomputed ~4x/sec): in priority order
    // (selected > freshest > fastest), a vessel keeps its 3D model only if it
    // doesn't intersect an already-accepted model at the current exaggerated
    // scale. Losers render as markers at their exact position — coordinates
    // are never altered, models simply yield (standard map decluttering).
    const declutter = new Map<string, boolean>(); // vesselId -> keep full model?
    let lastDeclutterAt = 0;
    const detailFailures = new Set<string>();
    const iconDeclutter = new Map<string, boolean>();
    let lastModelStatus = '';
    const reportModel = (status: ModelStatus) => {
      const sig=JSON.stringify(status);
      if(sig!==lastModelStatus){lastModelStatus=sig;propsRef.current.onModelStatus?.(status);}
    };
    let lastQuality: Quality | undefined;
    let frameIndex = 0;
    const recomputeDeclutter = (now: number) => {
      if (now - lastDeclutterAt < 250) return;
      lastDeclutterAt = now;
      const p = propsRef.current;
      const targetIsSurface = controls.target.length() > 1;
      const dist = targetIsSurface ? camera.position.distanceTo(controls.target) : camera.position.length();
      const sBase = targetIsSurface
        ? THREE.MathUtils.clamp(dist / 80, 0.55, 4.2)
        : THREE.MathUtils.clamp(dist / 85, 0.55, 4.5);
      const items = p.vessels
        .map((v) => ({ v, g: shipGroups.current.get(v.obs.id) }))
        .filter((x): x is { v: DisplayVessel; g: THREE.Group } => !!x.g);
      items.sort((a, b) => {
        const as = a.v.obs.id === p.selectedId ? 1 : 0;
        const bs = b.v.obs.id === p.selectedId ? 1 : 0;
        if (as !== bs) return bs - as;
        const t = Date.parse(b.v.obs.observedAt) - Date.parse(a.v.obs.observedAt);
        if (t !== 0) return t;
        return (b.v.obs.speedKnots ?? 0) - (a.v.obs.speedKnots ?? 0);
      });
      const accepted: { pos: THREE.Vector3; r: number }[] = [];
      let acceptedModels = 0;
      const budget = p.quality === 'low' ? 20 : p.quality === 'high' ? 120 : 60;
      iconDeclutter.clear();
      declutter.clear();
      camera.updateMatrixWorld();
      const screen: {x:number;y:number;r:number}[]=[];
      const width=canvas.clientWidth||1,height=canvas.clientHeight||1;
      for (const { v, g } of items) {
        const ls = (g.userData.lenScale as number | undefined) ?? 1;
        const ds = (g.userData.densityScale as number | undefined) ?? 1;
        const r = 1.9 * sBase * ls * ds;
        const collides = accepted.some((a) => g.position.distanceTo(a.pos) < a.r + r);
        const projected=g.position.clone().project(camera);
        const onFront=g.position.dot(camera.position)>R*R;
        const visible=onFront&&Math.abs(projected.x)<1.15&&Math.abs(projected.y)<1.15;
        const selected=v.obs.id===p.selectedId;
        const distance=camera.position.distanceTo(g.position);
        const far=distance>230;
        const pixelRadius=Math.max(9, r*height/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*distance));
        const point={x:(projected.x+1)*width/2,y:(1-projected.y)*height/2,r:pixelRadius};
        const keep=visible && (selected || (!far&&!collides&&acceptedModels<budget&&!screen.some(a=>overlaps(a,point))));
        declutter.set(v.obs.id, keep);
        if(keep){accepted.push({pos:g.position,r});acceptedModels++;screen.push(point);iconDeclutter.set(v.obs.id,false);}
        else if(visible){
          const icon={...point,r:11};
          const show=!screen.some(a=>overlaps(a,icon));
          iconDeclutter.set(v.obs.id,show);
          if(show)screen.push(icon);
        }else iconDeclutter.set(v.obs.id,false);
      }
    };

    const updateShipTransforms = () => {
      const p = propsRef.current;
      const focusIsVessel = controls.target.length() > 1;
      for (const v of p.vessels) {
        const g = shipGroups.current.get(v.obs.id);
        if (!g) continue;
        const showMarker=declutter.get(v.obs.id)===false;
        const showIcon=showMarker&&iconDeclutter.get(v.obs.id)===true;
        const model = g.userData.model as THREE.Group;
        const marker = g.userData.marker as THREE.Object3D;
        const ring = g.userData.ring as THREE.Object3D;
        const plan=modelPlan(v.obs);
        const selected=v.obs.id===p.selectedId;
        const distance=camera.position.distanceTo(g.position);
        const close=distance<110 || (selected&&focusIsVessel&&camera.position.distanceTo(controls.target)<150);
        const demoFile=demoDetailFile(v.obs.category,v.obs.synthetic);
        const wantDetail=!showMarker&&close&&(v.obs.synthetic ? selected||p.quality!=='low'&&distance<75 : p.quality!=='low'&&(selected||p.quality==='high'&&distance<75));
        let detail=g.userData.detail as THREE.Group|undefined;
        if(g.userData.detailKey!==plan.key){
          if(detail)g.remove(detail);
          g.userData.detail=undefined;g.userData.detailKey=plan.key;
          g.userData.detailPending=false;g.userData.detailExact=false;detail=undefined;
        }
        if(wantDetail&&!detail&&!g.userData.detailPending&&!detailFailures.has(plan.key)){
          g.userData.detailPending=true;
          let exact=!!plan.exact;
          loadDetail(plan,exact,demoFile).catch(e=>{
            if(!exact&&!demoFile)throw e;
            exact=false;return loadDetail(plan,false);
          }).then(template=>{
            if(disposed||shipGroups.current.get(v.obs.id)!==g||g.userData.detailKey!==plan.key)return;
            const clone=reconstruct(template,plan,exact);clone.visible=false;
            g.add(clone);g.userData.detail=clone;g.userData.detailExact=exact;
            canvas.dataset.detailAsset=exact?'verified':v.obs.category;
          }).catch(()=>{detailFailures.add(plan.key)}).finally(()=>{
            if(g.userData.detailKey===plan.key)g.userData.detailPending=false;
          });
        }
        model.visible=!showMarker&&!(wantDetail&&detail);
        if(detail)detail.visible=wantDetail;
        if(selected){
          const exactVisible=!!(wantDetail&&detail&&g.userData.detailExact);
          reportModel({key:plan.key,kind:exactVisible?'verified asset':plan.measured?'AIS-dimension reconstruction':'class estimate',
            rendering:wantDetail&&detail?'textured':'procedural',
            ...(exactVisible&&plan.exact?{source:plan.exact.source,license:plan.exact.license}:{})});
        }
        marker.visible = showIcon;
        (g.userData.proxy as THREE.Mesh).visible = !showMarker || showIcon;
        g.userData.pickable = !showMarker || showIcon;
        const wake = g.userData.wake as THREE.Mesh;
        wake.visible = !showMarker && p.layers.wakes && !v.interpolated && (v.obs.speedKnots ?? 0) > 2;
        ring.visible = v.obs.id === p.selectedId && !showMarker;
      }
    };

    sceneRef.current = { scene, renderer, camera, controls, waterMat, landMesh, waterMesh, group, labelsGroup, updateShipTransforms };
    (sceneRef.current as never as Record<string, THREE.Object3D>)['shipsGroup'] = shipsGroup;
    (sceneRef.current as never as Record<string, THREE.Object3D>)['tracksGroup'] = tracksGroup;
    (sceneRef.current as never as Record<string, THREE.Object3D>)['stressGroup'] = stressGroup;

    const tween = { active: false, t0: 0, dur: 2600, fromPos: camera.position.clone(), toPos: latLonToVec3(18, 82, 335), fromTg: new THREE.Vector3(), toTg: new THREE.Vector3() };
    if (!propsRef.current.reducedMotion) tween.active = true;
    else {
      camera.position.copy(tween.toPos);
      controls.target.copy(tween.toTg);
    }
    (sceneRef.current as never as Record<string, unknown>)['tween'] = tween;
    // NOTE: do not cancel tweens from OrbitControls 'start' — it fires for non-canvas
    // interactions in some embeddings and killed the first fly-to. Cancel on real canvas input below.

    const resize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Picking
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastFollowPos: THREE.Vector3 | null = null;
    const pick = (clientX: number, clientY: number): string | null => {
      const rect = canvas.getBoundingClientRect();
      pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(proxiesRef.current.filter(m=>m.parent?.userData.pickable===true && m.parent.position.dot(camera.position)>R*R), false);
      return hits.length ? (hits[0].object.userData.vesselId as string) : null;
    };
    const onDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
      tween.active = false; // user grab cancels any camera flight (intro or fly-to)
    };
    const onWheel = () => {
      tween.active = false;
    };
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const id = pick(e.clientX, e.clientY);
      propsRef.current.onSelect(id);
      if (!id) propsRef.current.onHover(null);
    };
    let hoverAt = 0;
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - hoverAt < 60) return;
      hoverAt = now;
      const id = pick(e.clientX, e.clientY);
      if (!id) {
        propsRef.current.onHover(null);
        return;
      }
      const p = propsRef.current;
      const v = p.vessels.find((x) => x.obs.id === id);
      const g = shipGroups.current.get(id);
      if (!v || !g) return;
      const world = new THREE.Vector3();
      g.getWorldPosition(world);
      const proj = world.clone().project(camera);
      const rect = canvas.getBoundingClientRect();
      propsRef.current.onHover({
        id,
        x: rect.left + (proj.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-proj.y * 0.5 + 0.5) * rect.height,
        name: v.obs.name ?? id,
      });
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('wheel', onWheel, { passive: true });

    let raf = 0;
    let frames = 0;
    let fpsAt = performance.now();
    const clock = new THREE.Clock();
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const dt = clock.getDelta();
      const p = propsRef.current;
      if (lastQuality !== p.quality) { lastQuality=p.quality; updateTerrain(p.quality); landMat.displacementScale=p.quality==='high'?0.60:p.quality==='medium'?0.24:0; }
      if (!p.reducedMotion) waterMat.uniforms.uTime.value += Math.min(dt,0.05);
      WAKE_MAT.uniforms.uTime.value = waterMat.uniforms.uTime.value;
      if (cloudsMesh) { if (!p.reducedMotion) cloudsMesh.rotation.y += dt * 0.0045; (cloudsMesh.material as THREE.MeshStandardMaterial).opacity = 0.45 * THREE.MathUtils.smoothstep(camera.position.length() - R, 12, 100); }
      waterMat.uniforms.uAmp.value = WAVE_AMPLITUDE[p.quality] * (p.reducedMotion ? 0.3 : 1);

      const tw = (sceneRef.current as never as Record<string, typeof tween>)['tween'];
      if (tw.active) {
        const k = Math.min(1, Math.max(0, (performance.now() - tw.t0) / tw.dur));
        const e = ease(k);
        camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
        controls.target.lerpVectors(tw.fromTg, tw.toTg, e);
        if (k >= 1) tw.active = false;
      }

      // Follow selected vessel: translate camera by vessel delta, keep target on vessel.
      if (p.follow && p.selectedId) {
        const g = shipGroups.current.get(p.selectedId);
        if (g) {
          const wp = new THREE.Vector3();
          g.getWorldPosition(wp);
          if (lastFollowPos) {
            const delta = wp.clone().sub(lastFollowPos);
            camera.position.add(delta);
          }
          lastFollowPos = wp.clone();
          controls.target.copy(wp);
        }
      } else {
        lastFollowPos = null;
      }

      // Scale ships for readability at current zoom (models are NOT to geographic scale).
      // When orbiting a vessel point, scale by distance-to-target so dense anchorages
      // don't collapse into one overlapping scribble.
      const targetIsSurface = controls.target.length() > 1;
      const dist = targetIsSurface ? camera.position.distanceTo(controls.target) : camera.position.length();
      const s = targetIsSurface
        ? THREE.MathUtils.clamp(dist / 80, 0.55, 4.2)
        : THREE.MathUtils.clamp(dist / 85, 0.55, 4.5);
      for (const g of shipGroups.current.values()) {
        const anchor=g.userData.anchor as THREE.Vector3|undefined;
        if(anchor){const h=visualWave(anchor.x,anchor.y,anchor.z,waterMat.uniforms.uTime.value,waterMat.uniforms.uAmp.value);g.position.copy(anchor).multiplyScalar((SEA_RADIUS+h)/SEA_RADIUS);}
        const ls = (g.userData.lenScale as number | undefined) ?? 1;
        const bs = (g.userData.beamScale as number | undefined) ?? 1;
        const ds = (g.userData.densityScale as number | undefined) ?? 1;
        g.scale.set(s * bs * ds, s * ds, s * ls * ds);
        // Keep icons at a fixed readable screen size independent of model dimensions.
        const marker = g.userData.marker as THREE.Sprite | undefined;
        if (marker) {
          const worldHeight=2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*camera.position.distanceTo(g.position);
          const unit=worldHeight/Math.max(canvas.clientHeight,1);
          marker.scale.set(unit*13/Math.max(s*bs*ds,.001),unit*20/Math.max(s*ds,.001),1);
          // Project bow to screen for a readable course-aligned icon.
          const a=g.position.clone().project(camera);
          const forward=new THREE.Vector3(0,0,1).applyQuaternion(g.quaternion);
          const b=g.position.clone().add(forward).project(camera);
          marker.material.rotation=Math.atan2(-(b.x-a.x)*canvas.clientWidth,(b.y-a.y)*canvas.clientHeight);
          marker.position.y=.36/Math.max(s*ds,.001);
        }
        if (!p.reducedMotion && (g.userData.model as THREE.Group).visible) {
          for (const sp of (g.userData.spinners as THREE.Object3D[]) ?? []) sp.rotation.y += dt * 1.4;
        }
        const ring = g.userData.ring as THREE.Mesh | undefined;
        if (ring && ring.visible) {
          const pulse = p.reducedMotion ? 1 : 1 + Math.sin(performance.now() / 300) * 0.12;
          ring.scale.setScalar(pulse);
        }
      }
      recomputeDeclutter(performance.now());
      if (++frameIndex % 3 === 0) updateShipTransforms();
      labelsGroup.visible = p.layers.labels;
      controls.update();
      if (!document.hidden) renderer.render(scene, camera);

      frames++;
      const now = performance.now();
      if (now - fpsAt >= 1000) {
        propsRef.current.onFps(Math.round((frames * 1000) / (now - fpsAt)));
        frames = 0;
        fpsAt = now;
      }
      void dt;
    };
    tween.t0 = performance.now();
    animate();

    return () => {
      disposed=true;
      terrainTexture?.dispose();
      scene.environment?.dispose();
      loadedTextures.forEach((t) => t.dispose());
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('wheel', onWheel);
      controls.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
        const m = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) m.forEach((x) => { if (!SHARED_SHIP_MATERIALS.has(x)) x.dispose(); });
        else if (m && !SHARED_SHIP_MATERIALS.has(m)) m.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
      shipGroups.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- build / remove ship groups when the vessel set changes ----
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const shipsGroup = (ctx as never as Record<string, THREE.Group>)['shipsGroup'];
    const currentIds = new Set(props.vessels.map((v) => v.obs.id));
    const sharedMats = SHARED_SHIP_MATERIALS;
    for (const [id, g] of shipGroups.current) {
      if (!currentIds.has(id) || props.vessels.find(v=>v.obs.id===id)?.obs.category!==g.userData.category) {
        shipsGroup.remove(g);
        g.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
          const m = mesh.material as THREE.Material | undefined;
          if (m && !sharedMats.has(m)) m.dispose(); // shared palette materials stay alive for the fleet
        });
        shipGroups.current.delete(id);
      }
    }
    for (const v of props.vessels) {
      if (shipGroups.current.has(v.obs.id)) continue;
      const group = new THREE.Group();
      const model = buildShipModel(v.obs.category);
      group.add(model);
      // Screen-space ship silhouette, never an octahedron.
      const marker=new THREE.Sprite(new THREE.SpriteMaterial({map:shipIconTexture(),color:CATEGORY_COLORS[v.obs.category],transparent:true,alphaTest:.2,depthWrite:false}));
      marker.position.y=.36;
      marker.visible = false;
      group.add(marker);
      // selection ring
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(2.1, 2.45, 40),
        new THREE.MeshBasicMaterial({ color: 0xffb84d, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.08;
      ring.visible = false;
      group.add(ring);
      // wake (visual only, not evidence)
      const wake = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 4.8),
        WAKE_MAT,
      );
      wake.rotation.x = -Math.PI / 2;
      wake.position.set(0, 0.08, -3.8);
      wake.visible = false;
      group.add(wake);
      // invisible-but-raycastable hit proxy
      const proxy = new THREE.Mesh(
        new THREE.SphereGeometry(2.4, 8, 6),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      proxy.userData.vesselId = v.obs.id;
      proxy.position.y = 0.5;
      group.add(proxy);
      proxiesRef.current.push(proxy);
      group.userData = { category:v.obs.category, model, marker, ring, wake, proxy, spinners: (model.userData.spinners as THREE.Object3D[]) ?? [], lenScale: 1, beamScale: 1 };
      shipGroups.current.set(v.obs.id, group);
      shipsGroup.add(group);
    }
    proxiesRef.current = [...shipGroups.current.values()].map((g) => g.userData.proxy as THREE.Mesh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsSig]);

  // ---- per-frame display positions (cheap; no rebuild) ----
  useEffect(() => {
    for (const v of props.vessels) {
      const g = shipGroups.current.get(v.obs.id);
      if (!g) continue;
      const course = v.interpolated ? v.obs.courseDeg : v.obs.courseDeg ?? v.obs.headingDeg;
      const { pos, quat } = shipOrientation(v.latitude, v.longitude, course);
      g.userData.anchor=pos.clone();
      g.position.copy(pos);
      g.quaternion.copy(quat);
      // Relative size from reported dimensions when the source supplies them (live AIS).
      const plan=modelPlan(v.obs);
      g.userData.lenScale=plan.lengthScale;
      g.userData.beamScale=plan.beamScale;
      // Fit even the procedural fallback to the reported beam-to-length ratio.
      const model=g.userData.model as THREE.Group;
      const nominalBounds=(g.userData.modelBounds ??= new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())) as THREE.Vector3;
      model.scale.x=nominalBounds.z*plan.aspect*plan.lengthScale/(Math.max(nominalBounds.x,0.001)*plan.beamScale);
      const wake = g.userData.wake as THREE.Mesh;
      wake.visible = props.layers.wakes && !v.interpolated && (v.obs.speedKnots ?? 0) > 2;
      const marker = g.userData.marker as THREE.Sprite;
      marker.material.color.setHex(
        v.obs.id === props.selectedId ? 0xffb84d : CATEGORY_COLORS[v.obs.category],
      );
    }
    // Density shrink: models near other vessels (anchorages, lanes) scale down so
    // hulls stop intersecting into a blob. Selected vessel keeps at least 60%.
    {
      const groups = [...shipGroups.current.entries()];
      for (const [id, g] of groups) {
        let minD2 = 9;
        for (const [oid, o] of groups) {
          if (oid === id) continue;
          const d2 = g.position.distanceToSquared(o.position);
          if (d2 < minD2) minD2 = d2;
          if (minD2 <= .09) break;
        }
        const ds = THREE.MathUtils.clamp(Math.sqrt(minD2) / 3, 0.15, 1);
        g.userData.densityScale = id === props.selectedId ? Math.max(ds, 0.85) : ds;
      }
    }
    sceneRef.current?.updateShipTransforms();
  }, [props.vessels, props.selectedId, props.layers.wakes, props.layers.clusters]);

  // ---- tracks for selected vessel (gaps are drawn as breaks, never connected) ----
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const tracksGroup = (ctx as never as Record<string, THREE.Group>)['tracksGroup'];
    tracksGroup.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    tracksGroup.clear();
    const id = props.selectedId;
    if (!id || !props.layers.tracks) return;
    const track = props.tracks[id];
    if (!track || track.length < 2) return;
    const positions: number[] = [];
    for (let i = 1; i < track.length; i++) {
      const dtH = (Date.parse(track[i].observedAt) - Date.parse(track[i - 1].observedAt)) / 3_600_000;
      if (dtH > 3 || track[i].gapBefore) continue; // gap: do not connect
      const a = latLonToVec3(track[i - 1].latitude, track[i - 1].longitude, R + 0.8);
      const b = latLonToVec3(track[i].latitude, track[i].longitude, R + 0.8);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    tracksGroup.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x7fd4d9, transparent: true, opacity: 0.85 })));
    // Point markers so the trail reads at globe zoom (1px lines alone disappear).
    const pointPos: number[] = [];
    for (const p of track) {
      const v = latLonToVec3(p.latitude, p.longitude, R + 0.85);
      pointPos.push(v.x, v.y, v.z);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pointPos, 3));
    tracksGroup.add(
      new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xaee9ee, size: 3.5, sizeAttenuation: false, transparent: true, opacity: 0.95, depthWrite: false })),
    );
    // direction arrows + gap marker
    for (let i = 1; i < track.length; i++) {
      const dtH = (Date.parse(track[i].observedAt) - Date.parse(track[i - 1].observedAt)) / 3_600_000;
      const mid = track[Math.floor(i / 2)] && i % 4 === 0 ? track[i] : null;
      if (mid && dtH <= 3 && !track[i].gapBefore) {
        const { pos, quat } = shipOrientation(mid.latitude, mid.longitude, mid.courseDeg);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.2, 8), new THREE.MeshBasicMaterial({ color: 0x7fd4d9 }));
        cone.position.copy(pos);
        cone.quaternion.copy(quat);
        cone.rotateX(Math.PI / 2);
        cone.scale.setScalar(0.8);
        tracksGroup.add(cone);
      }
      if (dtH > 3 || track[i].gapBefore) {
        const p = latLonToVec3(track[i - 1].latitude, track[i - 1].longitude, R + 0.9);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.1, 1.45, 32),
          new THREE.MeshBasicMaterial({ color: 0xffb84d, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
        );
        ring.position.copy(p);
        ring.lookAt(p.clone().multiplyScalar(2));
        tracksGroup.add(ring);
      }
    }
  }, [props.selectedId, props.tracks, props.layers.tracks]);

  // ---- quality: pixel ratio, water octaves, sphere density ----
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const q = props.quality;
    ctx.waterMat.uniforms.uOctaves.value = q === 'low' ? 2 : q === 'high' ? 4 : 3;
    const seg = q === 'low' ? 48 : q === 'high' ? 256 : 96;
    ctx.waterMesh.geometry.dispose();
    const waterSeg = q === 'high' ? 256 : Math.min(144, Math.round(seg * 1.5));
    ctx.waterMesh.geometry = new THREE.SphereGeometry(R + 0.35, waterSeg, Math.round(waterSeg * 0.75));
    ctx.landMesh.geometry.dispose();
    ctx.landMesh.geometry = new THREE.SphereGeometry(R, seg, Math.round(seg * 0.75));
    ctx.renderer.setPixelRatio(q === 'low' ? 1 : q === 'high' ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1.25));
    const container = containerRef.current;
    if (container && container.clientWidth > 0) ctx.renderer.setSize(container.clientWidth, container.clientHeight);
  }, [props.quality]);

  // ---- stress benchmark markers (instanced) ----
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const stressGroup = (ctx as never as Record<string, THREE.Group>)['stressGroup'];
    stressGroup.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    stressGroup.clear();
    const n = props.stressCount;
    if (n <= 0) return;
    const inst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.55, 1.6, 6),
      new THREE.MeshBasicMaterial({ color: 0x66d9e8 }),
      n,
    );
    const m4 = new THREE.Matrix4();
    const q4 = new THREE.Quaternion();
    const up = new THREE.Vector3();
    let placed = 0;
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    let guard = 0;
    while (placed < n && guard++ < n * 30) {
      const lat = -58 + rnd() * 125;
      const lon = -180 + rnd() * 360;
      if (isLand(lon, lat)) continue;
      const pos = latLonToVec3(lat, lon, R + 0.7);
      up.copy(pos).normalize();
      q4.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
      m4.compose(pos, q4, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(placed++, m4);
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    stressGroup.add(inst);
  }, [props.stressCount]);

  // ---- camera view requests ----
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !props.viewRequest) return;
    const tw = (ctx as never as Record<string, never>)['tween'] as unknown as {
      active: boolean; t0: number; dur: number;
      fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTg: THREE.Vector3; toTg: THREE.Vector3;
    } | undefined;
    const { camera, controls } = ctx;
    const go = (toPos: THREE.Vector3, toTg: THREE.Vector3, dur = 1400) => {
      if (!tw) {
        camera.position.copy(toPos);
        controls.target.copy(toTg);
        return;
      }
      tw.fromPos.copy(camera.position);
      tw.toPos.copy(toPos);
      tw.fromTg.copy(controls.target);
      tw.toTg.copy(toTg);
      tw.t0 = performance.now();
      tw.dur = dur;
      tw.active = true;
      // minDistance is measured from the orbit target: globe-center views keep 106, vessel views allow close-ups.
      controls.minDistance = toTg.length() > 1 ? 6 : R + 6;
    };
    const vr = props.viewRequest;
    if (props.follow && vr.view !== 'vessel') {
      // follow handled per-frame; nothing to tween
      return;
    }
    if (vr.view === 'global') go(latLonToVec3(14, -20, 470), new THREE.Vector3(), 1600);
    else if (vr.view === 'north') go(latLonToVec3(82, 0, 300), new THREE.Vector3(), 1600);
    else if (vr.view === 'angled') go(latLonToVec3(6, 76, 150), new THREE.Vector3(), 1600);
    else if (vr.view === 'vessel' && vr.vesselId) {
      const v = propsRef.current.vessels.find((x) => x.obs.id === vr.vesselId);
      if (!v) return;
      const surface = latLonToVec3(v.latitude, v.longitude, R);
      const camPos = latLonToVec3(v.latitude + 3, v.longitude - 5, R + 24);
      go(camPos, surface, 1200); // orbit target = vessel point so the ship stays centered
    } else {
      // indian overview / reset
      go(latLonToVec3(18, 82, 335), new THREE.Vector3(), 1600);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.viewRequest?.nonce]);

  return <div ref={containerRef} className="globe-canvas" />;
}
