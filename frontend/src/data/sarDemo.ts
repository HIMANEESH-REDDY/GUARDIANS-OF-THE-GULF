import type { SarAnalysisResult, SarDetection, SarGeoBounds, SarUploadMetadata } from '../types';

/**
 * Generates a realistic synthetic SAR backscatter SVG preview (data URL)
 * for clearly-labeled DEMO MODE exploration when no external SAR model server is running.
 */
export function buildDemoSarImageUrl(width = 640, height = 420): string {
  const targets = [
    { x: 148, y: 122, rx: 10, ry: 4, rot: -22 },
    { x: 294, y: 184, rx: 12, ry: 5, rot: 14 },
    { x: 432, y: 146, rx: 9, ry: 4, rot: 38 },
    { x: 512, y: 296, rx: 11, ry: 4, rot: -10 },
  ];

  const speckleDots: string[] = [];
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 420; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const op = (0.04 + rand() * 0.14).toFixed(2);
    speckleDots.push(`<rect x="${x}" y="${y}" width="2" height="2" fill="#9fb6c9" opacity="${op}"/>`);
  }

  const shipSignatures = targets
    .map(
      (t) =>
        `<g transform="translate(${t.x} ${t.y}) rotate(${t.rot})">
          <ellipse cx="0" cy="0" rx="${t.rx + 8}" ry="${t.ry + 6}" fill="#7fd4d9" opacity="0.18"/>
          <ellipse cx="0" cy="0" rx="${t.rx}" ry="${t.ry}" fill="#e6f4fa" opacity="0.92"/>
          <ellipse cx="0" cy="0" rx="${Math.max(3, t.rx - 4)}" ry="${Math.max(2, t.ry - 2)}" fill="#ffffff"/>
        </g>`,
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="sea" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#07111c"/>
        <stop offset="60%" stop-color="#0d1d2d"/>
        <stop offset="100%" stop-color="#091522"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sea)"/>
    <path d="M0,${height - 55} Q160,${height - 95} 340,${height - 62} T${width},${height - 40} L${width},${height} L0,${height} Z" fill="#172736" opacity="0.72"/>
    ${speckleDots.join('')}
    ${shipSignatures}
    <text x="14" y="24" fill="#7fd4d9" font-family="monospace" font-size="11" opacity="0.85">DEMO SAR SCENE · SENTINEL-1 IW GRD (ILLUSTRATIVE)</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const DEMO_SAR_BOUNDS: SarGeoBounds = {
  minLat: 6.7,
  minLon: 79.55,
  maxLat: 7.25,
  maxLon: 80.15,
};

function projectPixelToGeo(
  cx: number,
  cy: number,
  width: number,
  height: number,
  bounds?: SarGeoBounds,
): { latitude?: number; longitude?: number } {
  if (!bounds) return {};
  const lon = bounds.minLon + (cx / width) * (bounds.maxLon - bounds.minLon);
  const lat = bounds.maxLat - (cy / height) * (bounds.maxLat - bounds.minLat);
  return {
    latitude: Math.round(lat * 10000) / 10000,
    longitude: Math.round(lon * 10000) / 10000,
  };
}

/**
 * Generates illustrative DEMO MODE detections for either the built-in sample scene
 * or a user-uploaded image when explicitly running in DEMO MODE.
 */
export function buildDemoSarAnalysis(
  imageUrl: string,
  metadata: SarUploadMetadata,
): SarAnalysisResult {
  const width = metadata.width || 640;
  const height = metadata.height || 420;
  const bounds = metadata.bounds;

  const anchorRatios = [
    { xRatio: 0.21, yRatio: 0.27, wRatio: 0.055, hRatio: 0.05, conf: 0.89, label: 'DEMO target A' },
    { xRatio: 0.44, yRatio: 0.42, wRatio: 0.06, hRatio: 0.055, conf: 0.84, label: 'DEMO target B' },
    { xRatio: 0.65, yRatio: 0.33, wRatio: 0.05, hRatio: 0.048, conf: 0.78, label: 'DEMO target C' },
    { xRatio: 0.78, yRatio: 0.68, wRatio: 0.055, hRatio: 0.05, conf: 0.66, label: 'DEMO target D' },
  ];

  const detections: SarDetection[] = anchorRatios.map((a, idx) => {
    const x = Math.round(a.xRatio * width);
    const y = Math.round(a.yRatio * height);
    const w = Math.max(18, Math.round(a.wRatio * width));
    const h = Math.max(16, Math.round(a.hRatio * height));
    const geo = projectPixelToGeo(x + w / 2, y + h / 2, width, height, bounds);
    return {
      id: `demo-sar-det-${idx + 1}`,
      confidence: a.conf,
      bbox: { x, y, width: w, height: h, unit: 'px' },
      latitude: geo.latitude,
      longitude: geo.longitude,
      label: a.label,
      notes: 'Illustrative DEMO detection only — not produced by a trained SAR neural network.',
    };
  });

  const hasGeo = Boolean(bounds);
  return {
    analysisId: `demo-sar-${Date.now()}`,
    status: hasGeo ? 'completed' : 'missing_metadata',
    numberOfDetections: detections.length,
    detections,
    imageUrl,
    metadata,
    analyzedAt: new Date().toISOString(),
    isDemo: true,
    statusMessage: hasGeo
      ? 'DEMO MODE — 4 illustrative sample detections generated (not live SAR ML inference).'
      : 'DEMO MODE — 4 illustrative detections generated; supply bounding box for geographic coordinates.',
  };
}

export function getBuiltInDemoSarRequest(): { imageUrl: string; metadata: SarUploadMetadata } {
  return {
    imageUrl: buildDemoSarImageUrl(640, 420),
    metadata: {
      acquisitionTimestamp: new Date(Date.now() - 45 * 60_000).toISOString(),
      region: 'Colombo Approach / Indian Ocean (DEMO)',
      source: 'Illustrative Sentinel-1 IW GRD Sample',
      bounds: DEMO_SAR_BOUNDS,
      fileFormat: 'SVG / Sample Scene',
      fileName: 'S1A_IW_GRDH_DEMO_COLOMBO.png',
      fileSizeBytes: 184320,
      width: 640,
      height: 420,
    },
  };
}
