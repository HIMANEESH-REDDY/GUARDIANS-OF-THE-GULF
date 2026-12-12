import * as THREE from 'three';

// Simplified illustrative coastlines (lon,lat pairs). Recognizable at globe scale; not navigational data.
export const LAND_POLYGONS: [number, number][][] = [
  // North America
  [[-168, 66], [-150, 70], [-128, 70], [-115, 68], [-100, 69], [-90, 69], [-82, 66], [-79, 62], [-77, 57], [-70, 58], [-64, 52], [-60, 47], [-66, 44], [-70, 42], [-74, 39], [-75, 35], [-79, 33], [-81, 31], [-80, 27], [-82, 28], [-85, 30], [-89, 30], [-94, 29], [-97, 26], [-97, 23], [-94, 18], [-90, 21], [-87, 21], [-88, 14], [-83, 9], [-79, 9], [-83, 15], [-92, 15], [-97, 16], [-105, 20], [-110, 23], [-114, 29], [-117, 33], [-122, 37], [-124, 42], [-124, 47], [-130, 53], [-138, 58], [-150, 60], [-158, 58], [-165, 60], [-168, 66]],
  // South America
  [[-77, 8], [-72, 12], [-64, 11], [-55, 6], [-50, 0], [-44, -3], [-35, -8], [-37, -13], [-39, -18], [-40, -22], [-46, -24], [-49, -29], [-53, -34], [-57, -38], [-62, -39], [-65, -41], [-65, -45], [-67, -49], [-69, -52], [-68, -55], [-71, -54], [-73, -50], [-73, -44], [-72, -37], [-71, -30], [-70, -23], [-70, -18], [-75, -15], [-77, -12], [-79, -8], [-80, -4], [-80, 1], [-77, 4], [-77, 8]],
  // Africa
  [[-17, 15], [-16, 11], [-13, 8], [-8, 5], [2, 6], [6, 4], [9, 4], [13, 0], [12, -6], [13, -12], [12, -18], [14, -23], [15, -28], [17, -32], [20, -35], [26, -34], [31, -30], [32, -26], [35, -21], [36, -16], [39, -11], [40, -6], [42, -1], [46, 2], [48, 5], [51, 11], [48, 11], [43, 12], [40, 15], [38, 20], [34, 24], [33, 28], [32, 31], [25, 32], [20, 32], [15, 32], [11, 34], [10, 37], [3, 37], [-2, 35], [-6, 35], [-9, 32], [-10, 29], [-14, 24], [-16, 20], [-17, 15]],
  // Eurasia (single coastal outline: Iberia -> Arctic -> Pacific -> SE Asia -> India -> Arabia -> Mediterranean)
  [[-9, 37], [-9, 43], [-4, 44], [-1, 46], [-5, 49], [0, 50], [4, 52], [7, 54], [8, 57], [12, 56], [18, 56], [21, 55], [24, 58], [21, 60], [18, 60], [12, 64], [7, 63], [5, 60], [5, 58], [10, 59], [18, 69], [28, 71], [40, 67], [55, 68], [68, 69], [80, 73], [95, 76], [105, 77], [118, 73], [130, 71], [145, 72], [160, 70], [175, 66], [178, 65], [170, 60], [162, 56], [156, 51], [150, 49], [142, 50], [141, 44], [140, 39], [135, 35], [129, 33], [126, 38], [122, 38], [121, 33], [119, 28], [115, 23], [110, 20], [109, 15], [107, 11], [104, 9], [100, 7], [99, 10], [97, 15], [94, 17], [91, 22], [89, 22], [87, 21], [84, 19], [80, 15], [80, 13], [78, 9], [76, 10], [73, 16], [72, 20], [68, 23], [66, 25], [61, 25], [57, 26], [56, 27], [58, 23], [56, 20], [52, 15], [48, 14], [44, 12], [43, 13], [39, 20], [35, 28], [36, 34], [33, 36], [30, 36], [27, 37], [23, 36], [22, 37], [19, 40], [18, 40], [16, 38], [16, 40], [14, 42], [12, 44], [8, 44], [3, 43], [3, 40], [0, 39], [-2, 37], [-6, 37], [-9, 37]],
  // Britain, Japan, Indonesia / Philippines, New Guinea
  [[-5, 50], [-3, 53], [-4, 56], [-6, 58], [-2, 58], [0, 54], [1, 51], [-5, 50]],
  [[130, 31], [132, 33], [136, 34], [139, 35], [140, 37], [141, 40], [141, 43], [143, 44], [140, 42], [139, 38], [135, 34], [131, 32], [130, 31]],
  [[95, 5], [98, 2], [102, -2], [105, -5], [103, -5], [99, -1], [96, 2], [95, 5]],
  [[105, -6], [109, -6], [113, -7], [114, -8], [110, -8], [106, -8], [105, -6]],
  [[109, 1], [111, 3], [115, 4], [117, 2], [116, -2], [112, -3], [109, 0], [109, 1]],
  [[131, -1], [136, -2], [141, -3], [146, -6], [150, -9], [147, -9], [141, -8], [135, -4], [132, -3], [131, -1]],
  [[120, 18], [122, 16], [121, 12], [122, 8], [120, 10], [119, 14], [120, 18]],
  [[131, 2], [133, 3], [134, 1], [132, 1], [131, 2]],
  // Australia + NZ + Madagascar + Greenland
  [[114, -22], [113, -26], [115, -32], [118, -35], [122, -34], [127, -32], [132, -32], [135, -35], [137, -35], [140, -38], [145, -38], [149, -37], [151, -34], [153, -30], [153, -26], [151, -23], [149, -20], [146, -19], [143, -15], [142, -11], [141, -13], [141, -17], [139, -17], [136, -15], [135, -12], [132, -11], [129, -12], [126, -14], [122, -17], [118, -20], [114, -22]],
  [[167, -45], [171, -42], [173, -39], [175, -37], [178, -38], [174, -41], [172, -44], [169, -47], [167, -46], [167, -45]],
  [[44, -16], [47, -14], [50, -16], [49, -20], [47, -24], [45, -25], [44, -21], [44, -16]],
  [[-46, 61], [-42, 65], [-35, 68], [-26, 70], [-21, 74], [-24, 78], [-35, 80], [-48, 79], [-54, 74], [-54, 69], [-52, 64], [-46, 61]],
  // Caribbean / Central America isthmus detail + Sri Lanka
  [[-85, 11], [-83, 9], [-79, 9], [-77, 8], [-80, 9], [-83, 10], [-85, 12], [-85, 11]],
  [[80, 10], [81, 9], [82, 8], [81, 6], [80, 8], [80, 10]],
];

function pointInPolygon(lon: number, lat: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isLand(lon: number, lat: number): boolean {
  return LAND_POLYGONS.some((p) => pointInPolygon(lon, lat, p));
}

/** Conversion matching three.js SphereGeometry UVs (verified against its vertex formula). */
export function latLonToVec3(lat: number, lon: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const theta = THREE.MathUtils.degToRad(90 - lat);
  const phi = THREE.MathUtils.degToRad(lon + 180);
  out.set(
    -radius * Math.cos(phi) * Math.sin(theta),
    radius * Math.cos(theta),
    radius * Math.sin(phi) * Math.sin(theta),
  );
  return out;
}

export function lonLatToXY(lon: number, lat: number, w: number, h: number): [number, number] {
  return [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
}

/** Draw order-independent land polygons onto a context using equirectangular mapping. */
function drawLand(ctx: CanvasRenderingContext2D, w: number, h: number) {
  for (const poly of LAND_POLYGONS) {
    ctx.beginPath();
    poly.forEach(([lon, lat], i) => {
      const [x, y] = lonLatToXY(lon, lat, w, h);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

let cachedEarth: HTMLCanvasElement | null = null;
let cachedMask: HTMLCanvasElement | null = null;

export function getEarthCanvas(): HTMLCanvasElement {
  if (cachedEarth) return cachedEarth;
  const w = 2048;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#0a2c44');
  grad.addColorStop(0.5, '#062338');
  grad.addColorStop(1, '#0a2c44');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // graticule
  ctx.strokeStyle = 'rgba(127,212,217,0.07)';
  ctx.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) {
    const [x] = lonLatToXY(lon, 0, w, h);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = lonLatToXY(0, lat, w, h);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  ctx.fillStyle = '#274b3f';
  ctx.strokeStyle = 'rgba(150,220,190,0.55)';
  ctx.lineWidth = 1.6;
  drawLand(ctx, w, h);
  // polar caps hint
  ctx.fillStyle = 'rgba(220,238,244,0.85)';
  ctx.fillRect(0, 0, w, 10);
  ctx.fillRect(0, h - 16, w, 16);
  cachedEarth = c;
  return c;
}

export function getOceanMaskCanvas(): HTMLCanvasElement {
  if (cachedMask) return cachedMask;
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff'; // ocean = 1
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  drawLand(ctx, w, h);
  cachedMask = c;
  return c;
}

export const REGION_LABELS: { name: string; lat: number; lon: number }[] = [
  { name: 'INDIAN OCEAN', lat: -18, lon: 84 },
  { name: 'ARABIAN SEA', lat: 14, lon: 64 },
  { name: 'BAY OF BENGAL', lat: 14, lon: 90 },
  { name: 'SOUTH CHINA SEA', lat: 13, lon: 114 },
  { name: 'PACIFIC OCEAN', lat: 2, lon: -155 },
  { name: 'ATLANTIC OCEAN', lat: 8, lon: -32 },
  { name: 'SOUTHERN OCEAN', lat: -52, lon: 90 },
  { name: 'MEDITERRANEAN SEA', lat: 35, lon: 18 },
];

export function wrapLon(lon: number): number {
  let l = lon;
  while (l > 180) l -= 360;
  while (l < -180) l += 360;
  return l;
}

export function lerpLatLon(aLat: number, aLon: number, bLat: number, bLon: number, t: number): [number, number] {
  let dLon = bLon - aLon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return [aLat + (bLat - aLat) * t, wrapLon(aLon + dLon * t)];
}
