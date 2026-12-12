import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { VesselCategory } from '../types';

/**
 * Procedural representative ship models, one template per AIS category.
 *
 * The hull is lofted from cross-sections (flat transom, parallel middle body,
 * raked/flared bow, sheer rise, bulwarks, deck camber) with vertex-color
 * paint bands: red anti-fouling below the waterline, black boot-top, topside
 * color above. Proportions follow typical real vessels per category; the
 * scene then scales each ship by its reported AIS length/beam. These are
 * representative models, not replicas of individual vessels, and are not to
 * geographic scale. Templates are built once and cloned per vessel, sharing
 * geometries and materials; radar bars carry `userData.spinner`.
 */

export const SHARED_SHIP_MATERIALS = new Set<THREE.Material>();

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, roughness = 0.52, metalness = 0.22): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    matCache.set(key, m);
    SHARED_SHIP_MATERIALS.add(m);
  }
  return m;
}
const basicCache = new Map<number, THREE.MeshBasicMaterial>();
function basic(color: number): THREE.MeshBasicMaterial {
  let m = basicCache.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color });
    basicCache.set(color, m);
    SHARED_SHIP_MATERIALS.add(m);
  }
  return m;
}

const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25, side: THREE.DoubleSide });
SHARED_SHIP_MATERIALS.add(hullMat);
const glassMat = mat(0x0e1822, 0.14, 0.55);
const whiteMat = mat(0xe9edf0, 0.42, 0.14);
const darkSteel = () => mat(0x2b333c, 0.5, 0.35);

function markShared<T extends THREE.BufferGeometry>(g: T): T {
  g.userData.shared = true;
  return g;
}
const rboxGeo = markShared(new RoundedBoxGeometry(1, 1, 1, 2, 0.06));
const cylGeo = markShared(new THREE.CylinderGeometry(1, 1, 1, 16));
const sphGeo = markShared(new THREE.SphereGeometry(1, 12, 9));
const capsuleGeo = markShared(new THREE.CapsuleGeometry(0.5, 1, 3, 10));

function rbox(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(rboxGeo, m);
  o.scale.set(w, h, d);
  o.position.set(x, y, z);
  return o;
}
function cyl(r: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, axis: 'y' | 'x' | 'z' = 'y'): THREE.Mesh {
  const o = new THREE.Mesh(cylGeo, m);
  o.scale.set(r, h, r);
  o.position.set(x, y, z);
  if (axis === 'x') o.rotation.z = Math.PI / 2;
  else if (axis === 'z') o.rotation.x = Math.PI / 2;
  return o;
}
function sph(sx: number, sy: number, sz: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(sphGeo, m);
  o.scale.set(sx, sy, sz);
  o.position.set(x, y, z);
  return o;
}
/** Capsule lying along Z (lifeboats, bulbous bow). */
function capsuleZ(r: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(capsuleGeo, m);
  o.scale.set(2 * r, (len + 2 * r) / 2, 2 * r);
  o.rotation.x = Math.PI / 2;
  o.position.set(x, y, z);
  return o;
}

interface HullSpec {
  len: number;
  wid: number;
  freeboard: number; // deck height above waterline (y=0)
  draft: number; // keel depth below waterline
  topside: number;
  deck: number;
  bulwark: number;
}

const SPECS: Record<VesselCategory, HullSpec> = {
  cargo: { len: 3.4, wid: 0.58, freeboard: 0.34, draft: 0.3, topside: 0x22303c, deck: 0x59655e, bulwark: 0.09 },
  tanker: { len: 3.4, wid: 0.62, freeboard: 0.36, draft: 0.33, topside: 0x5c2a20, deck: 0x6e4636, bulwark: 0.09 },
  passenger: { len: 3.2, wid: 0.66, freeboard: 0.4, draft: 0.27, topside: 0xd9e0e6, deck: 0xc7cfd6, bulwark: 0.07 },
  fishing: { len: 1.9, wid: 0.54, freeboard: 0.27, draft: 0.19, topside: 0x2e6b5e, deck: 0x7a6a55, bulwark: 0.14 },
  other: { len: 2.7, wid: 0.62, freeboard: 0.32, draft: 0.26, topside: 0x3d4a57, deck: 0x5d6a72, bulwark: 0.09 },
  unknown: { len: 2.7, wid: 0.62, freeboard: 0.32, draft: 0.26, topside: 0x4a545e, deck: 0x5d6a72, bulwark: 0.09 },
};

type Pt = readonly [number, number];
function interpPts(pts: readonly Pt[], u: number): number {
  if (u <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (u <= pts[i][0]) {
      const [u1, v1] = pts[i - 1];
      const [u2, v2] = pts[i];
      const t = (u - u1) / Math.max(u2 - u1, 1e-6);
      return v1 + (v2 - v1) * t;
    }
  }
  return pts[pts.length - 1][1];
}

const HB_PTS: readonly Pt[] = [[0, 0.8], [0.08, 0.95], [0.2, 1], [0.55, 1], [0.75, 0.96], [0.87, 0.8], [0.94, 0.55], [0.985, 0.27], [1, 0.05]];
const KEEL_PTS: readonly Pt[] = [[0, 0.28], [0.1, 0.06], [0.3, 0], [0.7, 0.02], [0.85, 0.2], [0.93, 0.52], [0.98, 0.8], [1, 0.96]];
const SHEER_PTS: readonly Pt[] = [[0, 0.45], [0.15, 0], [0.72, 0], [0.9, 0.5], [1, 1]];
const EXP_PTS: readonly Pt[] = [[0, 0.85], [0.25, 0.62], [0.7, 0.68], [0.9, 1.15], [1, 1.8]];

/** Lofted hull + deck + bulwarks in one smoothed, vertex-painted geometry. */
function buildHullGeometry(spec: HullSpec): THREE.BufferGeometry {
  const { len, wid, freeboard, draft } = spec;
  const US = [0, 0.05, 0.1, 0.18, 0.28, 0.4, 0.52, 0.64, 0.74, 0.82, 0.88, 0.93, 0.97, 1];
  const RING_N = 11; // points per cross-section, starboard deck edge -> keel -> port deck edge
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const topsideC = new THREE.Color(spec.topside);
  const bootC = new THREE.Color(0x151a1f);
  const antiC = new THREE.Color(0x77281a);
  const deckC = new THREE.Color(spec.deck);
  const bulwarkC = topsideC.clone().multiplyScalar(0.85);
  const push = (x: number, y: number, z: number, c: THREE.Color): number => {
    positions.push(x, y, z);
    colors.push(c.r, c.g, c.b);
    return positions.length / 3 - 1;
  };
  const hullColorAt = (y: number): THREE.Color => (y < 0.005 ? antiC : y < 0.09 ? bootC : topsideC);

  interface Station {
    z: number;
    hb: number;
    deckY: number;
    ring: number[];
    deck: number[]; // [starboard, centre, port]
    bulwarkS: [number, number]; // [bottom, top] starboard
    bulwarkP: [number, number];
  }
  const stations: Station[] = [];

  for (const u of US) {
    const z = -len / 2 + u * len;
    const hb = (wid / 2) * interpPts(HB_PTS, u);
    const keelY = -draft + interpPts(KEEL_PTS, u) * draft;
    const deckY = freeboard + interpPts(SHEER_PTS, u) * (freeboard * 0.32);
    const exp = interpPts(EXP_PTS, u);
    const ring: number[] = [];
    for (let k = 0; k < RING_N; k++) {
      const phi = (Math.PI * k) / (RING_N - 1);
      const x = hb * Math.cos(phi);
      const y = deckY - (deckY - keelY) * Math.pow(Math.sin(phi), exp);
      const paint = hullColorAt(y).clone();
      const streak = 0.92 + 0.07 * Math.sin(u * 71 + k * 4.3);
      const grime = 1 - 0.14 * Math.exp(-Math.pow((y - 0.1) * 15, 2));
      paint.multiplyScalar(streak * grime);
      ring.push(push(x, y, z, paint));
    }
    const deck = [
      push(hb * 0.99, deckY, z, deckC),
      push(0, deckY + 0.018, z, deckC),
      push(-hb * 0.99, deckY, z, deckC),
    ];
    const bulwarkS: [number, number] = [
      push(hb * 0.995, deckY - 0.02, z, bulwarkC),
      push(hb * 0.965, deckY + spec.bulwark, z, bulwarkC),
    ];
    const bulwarkP: [number, number] = [
      push(-hb * 0.995, deckY - 0.02, z, bulwarkC),
      push(-hb * 0.965, deckY + spec.bulwark, z, bulwarkC),
    ];
    stations.push({ z, hb, deckY, ring, deck, bulwarkS, bulwarkP });
  }

  const quad = (a: number, b: number, c: number, d: number) => {
    indices.push(a, b, c, a, c, d);
  };
  for (let i = 0; i < stations.length - 1; i++) {
    const s = stations[i];
    const n = stations[i + 1];
    for (let k = 0; k < RING_N - 1; k++) quad(s.ring[k], n.ring[k], n.ring[k + 1], s.ring[k + 1]);
    // deck strips: starboard-centre, centre-port
    quad(s.deck[0], n.deck[0], n.deck[1], s.deck[1]);
    quad(s.deck[1], n.deck[1], n.deck[2], s.deck[2]);
    // bulwarks
    quad(s.bulwarkS[0], n.bulwarkS[0], n.bulwarkS[1], s.bulwarkS[1]);
    quad(s.bulwarkP[0], n.bulwarkP[0], n.bulwarkP[1], s.bulwarkP[1]);
  }
  // transom fan across the stern section
  const s0 = stations[0];
  const centre = push(0, (s0.deckY - draft) / 2, s0.z, topsideC);
  for (let k = 0; k < RING_N - 1; k++) indices.push(centre, s0.ring[k + 1], s0.ring[k]);
  // stern bulwark quad
  quad(s0.bulwarkS[0], s0.bulwarkP[0], s0.bulwarkP[1], s0.bulwarkS[1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return markShared(geo);
}

function radarMast(g: THREE.Group, x: number, y: number, z: number, hgt: number): void {
  g.add(cyl(0.03, hgt, darkSteel(), x, y + hgt / 2, z));
  const radar = rbox(0.34, 0.045, 0.09, whiteMat, x, y + hgt + 0.03, z);
  radar.userData.spinner = true;
  g.add(radar);
  g.add(rbox(0.05, 0.09, 0.05, whiteMat, x, y + hgt - 0.06, z));
}

function navLights(g: THREE.Group, y: number, z: number, halfWidth: number): void {
  g.add(sph(0.032, 0.032, 0.032, basic(0xff3b30), -halfWidth, y, z)); // port red
  g.add(sph(0.032, 0.032, 0.032, basic(0x2eff6a), halfWidth, y, z)); // starboard green
}

/** Bulbous bow, raised forecastle, windlass, bow mast with masthead light. */
function addBow(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb, draft } = spec;
  g.add(capsuleZ(wid * 0.085, wid * 0.3, mat(0x77281a, 0.62, 0.2), 0, -draft * 0.42, len / 2));
  g.add(rbox(wid * 0.8, 0.07, len * 0.15, mat(spec.deck, 0.8, 0.08), 0, fb + 0.115, len * 0.385));
  g.add(rbox(wid * 0.42, 0.09, len * 0.04, darkSteel(), 0, fb + 0.19, len * 0.4));
  for (const sx of [-1, 1]) g.add(cyl(0.045, wid * 0.15, darkSteel(), sx * wid * 0.13, fb + 0.24, len * 0.4, 'x'));
  g.add(cyl(0.022, 0.52, darkSteel(), 0, fb + 0.36, len * 0.44));
  g.add(rbox(0.3, 0.03, 0.03, darkSteel(), 0, fb + 0.52, len * 0.44));
  g.add(sph(0.035, 0.035, 0.035, basic(0xfff6d8), 0, fb + 0.64, len * 0.44));
}

/** Tiered aft accommodation + bridge + funnel + radar mast (cargo/tanker/other). */
function addAccommodation(g: THREE.Group, spec: HullSpec, z: number, funnelColor: number, scale = 1): void {
  const { len, wid, freeboard: fb } = spec;
  g.add(rbox(wid * 0.84 * scale, 0.2, len * 0.11, whiteMat, 0, fb + 0.1, z));
  g.add(rbox(wid * 0.78 * scale, 0.18, len * 0.1, whiteMat, 0, fb + 0.29, z - len * 0.008));
  g.add(rbox(wid * 0.7 * scale, 0.05, 0.02, glassMat, 0, fb + 0.16, z + len * 0.056));
  g.add(rbox(wid * 0.96 * scale, 0.2, len * 0.105, whiteMat, 0, fb + 0.47, z + len * 0.01));
  g.add(rbox(wid * 0.975 * scale, 0.09, len * 0.107, glassMat, 0, fb + 0.51, z + len * 0.012)); // wrap-around bridge glass
  g.add(rbox(wid * 0.9 * scale, 0.04, len * 0.11, whiteMat, 0, fb + 0.59, z));
  g.add(rbox(wid * 0.34, 0.26, len * 0.06, mat(funnelColor, 0.45, 0.25), 0, fb + 0.72, z - len * 0.085));
  g.add(rbox(wid * 0.355, 0.07, len * 0.065, mat(0x14181d, 0.5, 0.3), 0, fb + 0.865, z - len * 0.085));
  radarMast(g, 0, fb + 0.61, z + len * 0.02, 0.34);
  navLights(g, fb + 0.47, z + len * 0.06, wid * 0.49 * scale);
}

const CONTAINER_COLORS = [0x51626e, 0x3f6b4f, 0x8a5a34, 0x40597a, 0x9c5a6e, 0x6e6e66];
function buildCargo(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  addBow(g, spec);
  g.add(rbox(wid * 0.86, 0.08, len * 0.52, mat(0x39434b, 0.7, 0.2), 0, fb + 0.04, 0)); // hatch coaming
  for (let i = 0; i < 4; i++) {
    const zc = -len * 0.19 + i * len * 0.128;
    for (const sx of [-1, 1]) {
      const ci = (i + (sx > 0 ? 1 : 0)) % CONTAINER_COLORS.length;
      g.add(rbox(wid * 0.4, 0.22, len * 0.115, mat(CONTAINER_COLORS[ci], 0.62, 0.2), sx * wid * 0.215, fb + 0.19, zc));
      if (i !== 2) {
        const c2 = (ci + 3) % CONTAINER_COLORS.length;
        g.add(rbox(wid * 0.4, 0.2, len * 0.115, mat(CONTAINER_COLORS[c2], 0.62, 0.2), sx * wid * 0.215, fb + 0.4, zc));
      }
    }
  }
  addAccommodation(g, spec, -len * 0.36, 0x2456a6);
}

function buildTanker(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  addBow(g, spec);
  const deckMat = mat(spec.deck, 0.75, 0.15);
  g.add(rbox(wid * 0.16, 0.05, len * 0.6, mat(0x9aa4ab, 0.75, 0.1), 0, fb + 0.1, len * 0.06)); // centre walkway
  for (let i = 0; i < 5; i++) {
    const zc = -len * 0.22 + i * len * 0.145;
    g.add(rbox(wid * 0.8, 0.09, len * 0.11, deckMat, 0, fb + 0.045, zc)); // tank hatches
    if (i < 4) g.add(rbox(wid * 0.05, 0.12, 0.03, darkSteel(), 0, fb + 0.09, zc + len * 0.072)); // pipe supports
  }
  g.add(cyl(0.035, len * 0.68, darkSteel(), 0, fb + 0.2, len * 0.04, 'z')); // deck pipeline
  const mz = len * 0.1;
  g.add(rbox(wid * 0.46, 0.05, len * 0.07, darkSteel(), 0, fb + 0.14, mz)); // manifold platform
  for (const xo of [-1, 0, 1]) g.add(cyl(0.028, 0.24, mat(0xb4bdc4, 0.4, 0.5), xo * wid * 0.11, fb + 0.28, mz));
  g.add(cyl(0.03, wid * 0.4, mat(0xb4bdc4, 0.4, 0.5), 0, fb + 0.38, mz, 'x'));
  g.add(cyl(0.02, 0.5, darkSteel(), 0, fb + 0.3, -len * 0.2)); // vapour mast
  g.add(sph(0.04, 0.04, 0.04, basic(0xff5040), 0, fb + 0.57, -len * 0.2));
  addAccommodation(g, spec, -len * 0.375, 0x8c3324, 0.95);
}

function buildPassenger(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  addBow(g, spec);
  const tier = (wScale: number, h: number, lScale: number, y: number, z: number, band = true) => {
    g.add(rbox(wid * wScale, h, len * lScale, whiteMat, 0, y, z));
    if (band) g.add(rbox(wid * (wScale + 0.035), h * 0.42, len * (lScale - 0.06), glassMat, 0, y + h * 0.14, z));
  };
  tier(0.92, 0.22, 0.8, fb + 0.11, -len * 0.02);
  tier(0.85, 0.19, 0.7, fb + 0.315, -len * 0.03);
  tier(0.76, 0.18, 0.58, fb + 0.5, -len * 0.035);
  tier(0.82, 0.17, 0.2, fb + 0.675, len * 0.22); // bridge deck
  g.add(rbox(wid * 0.78, 0.04, len * 0.22, whiteMat, 0, fb + 0.78, len * 0.22));
  radarMast(g, 0, fb + 0.8, len * 0.3, 0.28);
  navLights(g, fb + 0.68, len * 0.32, wid * 0.44);
  // streamlined funnel (elliptical cylinder) with black top
  const funnel = new THREE.Mesh(cylGeo, mat(0x1d3a5f, 0.42, 0.25));
  funnel.scale.set(wid * 0.17, 0.36, len * 0.055);
  funnel.position.set(0, fb + 0.82, -len * 0.33);
  g.add(funnel);
  const funnelTop = new THREE.Mesh(cylGeo, mat(0x14181d, 0.5, 0.3));
  funnelTop.scale.set(wid * 0.175, 0.09, len * 0.058);
  funnelTop.position.set(0, fb + 1.03, -len * 0.33);
  g.add(funnelTop);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      g.add(capsuleZ(0.05, 0.26, mat(0xe8720c, 0.5, 0.1), sx * wid * 0.485, fb + 0.27, -len * 0.28 + i * len * 0.19));
    }
  }
}

function buildFishing(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  addBow(g, spec);
  const wheelhouseZ = len * 0.08;
  g.add(rbox(wid * 0.8, 0.34, len * 0.2, whiteMat, 0, fb + 0.17, wheelhouseZ));
  g.add(rbox(wid * 0.83, 0.11, len * 0.21, glassMat, 0, fb + 0.27, wheelhouseZ));
  g.add(rbox(wid * 0.86, 0.05, len * 0.23, whiteMat, 0, fb + 0.365, wheelhouseZ));
  radarMast(g, 0, fb + 0.39, wheelhouseZ, 0.3);
  g.add(cyl(0.06, 0.3, darkSteel(), 0, fb + 0.3, -len * 0.06)); // funnel
  const boom = cyl(0.025, 0.7, darkSteel(), 0, fb + 0.42, len * 0.24);
  boom.rotation.x = 0.85; // derrick leaning toward the bow
  g.add(boom);
  g.add(rbox(wid * 0.6, 0.1, len * 0.18, mat(0x5d6a72, 0.7, 0.2), 0, fb + 0.05, -len * 0.02)); // fish hold hatch
  const drumZ = -len * 0.26;
  g.add(cyl(0.17, wid * 0.64, mat(0xb45a26, 0.6, 0.3), 0, fb + 0.2, drumZ, 'x')); // net drum
  for (const sx of [-1, 1]) g.add(cyl(0.2, 0.03, darkSteel(), sx * wid * 0.33, fb + 0.2, drumZ, 'x'));
  for (const sx of [-1, 1]) {
    const leg = cyl(0.028, 0.62, darkSteel(), sx * wid * 0.36, fb + 0.28, -len * 0.43);
    leg.rotation.x = -0.42; // stern A-frame gantry
    g.add(leg);
  }
  g.add(cyl(0.025, wid * 0.72, darkSteel(), 0, fb + 0.55, -len * 0.47, 'x'));
  for (let i = 0; i < 3; i++) {
    g.add(sph(0.07, 0.07, 0.07, mat(0xe8720c, 0.5, 0.1), (i - 1) * wid * 0.16, fb + 0.07, -len * 0.38));
  }
}

function buildOther(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  addBow(g, spec);
  const hatchMat = mat(0x707a82, 0.7, 0.2);
  g.add(rbox(wid * 0.8, 0.16, len * 0.2, hatchMat, 0, fb + 0.08, len * 0.24));
  g.add(rbox(wid * 0.8, 0.16, len * 0.2, hatchMat, 0, fb + 0.08, len * 0.02));
  const craneZ = -len * 0.13;
  g.add(cyl(0.07, 0.4, darkSteel(), 0, fb + 0.2, craneZ)); // deck crane pedestal
  const boom = rbox(0.06, 0.75, 0.09, mat(0xc8ccd0, 0.55, 0.3), 0, fb + 0.62, craneZ - len * 0.09);
  boom.rotation.x = -0.65;
  g.add(boom);
  addAccommodation(g, spec, -len * 0.33, 0x3a4a5c, 0.9);
}

/** Deck fittings, guard rails, and subtle hull markings; shared by category. */
function addDeckDetail(g: THREE.Group, spec: HullSpec): void {
  const { len, wid, freeboard: fb } = spec;
  const rail = mat(0x9fa9ab, 0.58, 0.4);
  const bollard = mat(0x29353b, 0.7, 0.3);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const u = 0.12 + i * 0.064;
      const x = side * wid * 0.46 * interpPts(HB_PTS, u);
      const z = (u - 0.5) * len;
      g.add(cyl(0.009, 0.12, rail, x, fb + 0.12, z));
    }
    for (const h of [0.13, 0.19]) {
      g.add(cyl(0.009, len * 0.67, rail, side * wid * 0.44, fb + h, -len * 0.045, 'z'));
    }
    for (const z of [-len * 0.43, len * 0.34]) {
      g.add(cyl(0.023, 0.09, bollard, side * wid * 0.29, fb + 0.07, z));
      g.add(cyl(0.034, 0.02, bollard, side * wid * 0.29, fb + 0.12, z));
    }
  }
}

/** Bake non-moving meshes per material, reducing the number of draw calls. */
function batchStaticMeshes(g: THREE.Group): void {
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();
  for (const obj of g.children) {
    if (!(obj instanceof THREE.Mesh) || obj.userData.spinner || Array.isArray(obj.material)) continue;
    const bucket = buckets.get(obj.material) ?? [];
    bucket.push(obj);
    buckets.set(obj.material, bucket);
  }
  for (const [material, meshes] of buckets) {
    if (meshes.length < 2) continue;
    const parts = meshes.map(mesh => {
      mesh.updateMatrix();
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      return geo.applyMatrix4(mesh.matrix);
    });
    const merged = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    if (!merged) continue;
    meshes.forEach(mesh => g.remove(mesh));
    g.add(new THREE.Mesh(markShared(merged), material));
  }
}

function buildTemplate(category: VesselCategory): THREE.Group {
  const spec = SPECS[category];
  const g = new THREE.Group();
  g.add(new THREE.Mesh(buildHullGeometry(spec), hullMat));
  switch (category) {
    case 'cargo':
      buildCargo(g, spec);
      break;
    case 'tanker':
      buildTanker(g, spec);
      break;
    case 'passenger':
      buildPassenger(g, spec);
      break;
    case 'fishing':
      buildFishing(g, spec);
      break;
    default:
      buildOther(g, spec);
  }
  addDeckDetail(g, spec);
  batchStaticMeshes(g);
  return g;
}

const templates = new Map<VesselCategory, THREE.Group>();

export function buildShipModel(category: VesselCategory): THREE.Group {
  let t = templates.get(category);
  if (!t) {
    t = buildTemplate(category);
    templates.set(category, t);
  }
  const clone = t.clone(true) as THREE.Group;
  const spinners: THREE.Object3D[] = [];
  clone.traverse((o) => {
    if (o.userData.spinner) spinners.push(o);
  });
  clone.userData.spinners = spinners;
  return clone;
}
