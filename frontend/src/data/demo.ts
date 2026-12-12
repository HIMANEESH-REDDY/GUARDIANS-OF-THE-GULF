import type { MaritimeSnapshot, ReviewItem, TrackPoint, VesselCategory, VesselObservation } from '../types';
import { isLand, lerpLatLon } from '../geo';

// Deterministic synthetic fixtures. Every record is labeled synthetic: true (DEMO).
// Ages are relative to page load so freshness states are honest at view time.

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MIN = 60_000;
const HOUR = 60 * MIN;

const LANES: [number, number][][] = [
  [[1.3, 103.8], [6.0, 88], [6.2, 80], [9, 62], [12.5, 45], [15, 42], [20, 38], [29.9, 32.5]], // Singapore -> Suez
  [[19.1, 72.9], [16, 68], [12.5, 45], [11, 52], [6, 60], [-5, 72], [-18, 84], [-26, 95]], // Mumbai -> south
  [[13.1, 80.3], [10, 86], [6, 95], [3, 101], [1.3, 103.8]], // Chennai -> Singapore
  [[22.3, 89], [15, 92], [8, 96], [2, 103]], // Kolkata -> Singapore
  [[-6.2, 39.3], [-12, 47], [-24, 55], [-33, 40], [-35, 20]], // east Africa south
  [[25.2, 55.3], [22, 60], [16, 64], [10, 70], [6, 79.8]], // Gulf -> Colombo
  [[5.9, 80.2], [1, 90], [-8, 100], [-18, 110], [-30, 76], [-38, 55]], // Colombo -> Fremantle-ish / south ocean
  [[-0.5, 100], [10, 109], [15, 114], [12, 122], [8, 130]], // Indonesia -> Pacific side
];

const NAMES: [string, VesselCategory, string][] = [
  ['MERIDIAN STAR', 'cargo', 'SL'],
  ['OCEANIC TRADER', 'cargo', 'PA'],
  ['GULF HORIZON', 'tanker', 'LR'],
  ['CORAL ISLANDER', 'passenger', 'MH'],
  ['DEEP HARVEST', 'fishing', 'IN'],
  ['SILK ROUTE', 'cargo', 'SG'],
  ['ARABIAN PEARL', 'tanker', 'AE'],
  ['MONSOON EXPRESS', 'cargo', 'IN'],
  ['SAFFRON WAVE', 'cargo', 'IN'],
  ['ANDAMAN', 'fishing', 'IN'],
  ['CAPE MERIDIAN', 'cargo', 'ZA'],
  ['STRAITS SENTINEL', 'other', 'SG'],
  ['PACIFIC DRIFT', 'cargo', 'JP'],
  ['VOSTOK HARVEST', 'fishing', 'RU'],
  ['NORTHERN LIGHT', 'passenger', 'NO'],
  ['DESERT ROSE', 'tanker', 'SA'],
  ['KAVERI', 'cargo', 'IN'],
  ['MANIPUR', 'cargo', 'IN'],
  ['REEF RUNNER', 'fishing', 'AU'],
  ['UNKNOWN CONTACT 07', 'unknown', ''],
  ['EQUATORIAL', 'cargo', 'ID'],
  ['HOUSTON STAR', 'cargo', 'US'],
  ['ATLANTIC MERIDIAN', 'cargo', 'GB'],
  ['SAHARA', 'tanker', 'MT'],
];

function bearingDeg(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLon = ((bLon - aLon) * Math.PI) / 180;
  const lat1 = (aLat * Math.PI) / 180;
  const lat2 = (bLat * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function courseOffset(lat: number, lon: number, courseDeg: number, distNm: number): [number, number] {
  const br = (courseDeg * Math.PI) / 180;
  const dLat = (distNm * Math.cos(br)) / 60;
  const dLon = (distNm * Math.sin(br)) / (60 * Math.cos((lat * Math.PI) / 180));
  return [lat - dLat, lon - dLon]; // backward along course
}

export function buildDemoSnapshot(nowMs: number = Date.now()): MaritimeSnapshot {
  const rand = mulberry32(20261209);
  const vessels: VesselObservation[] = [];
  const tracks: Record<string, TrackPoint[]> = {};

  NAMES.forEach(([name, category, flag], i) => {
    const lane = LANES[i % LANES.length];
    const seg = Math.floor(rand() * (lane.length - 1));
    const t = rand();
    const [lat, lon] = lerpLatLon(lane[seg][0], lane[seg][1], lane[seg + 1][0], lane[seg + 1][1], t);
    // Nudge out of (simplified) land polygons so fixtures sit in the sea.
    let la = lat + (rand() - 0.5) * 1.4;
    let lo = lon + (rand() - 0.5) * 1.4;
    if (isLand(lo, la)) {
      // deterministic spiral search for the nearest ocean point (within ~5°)
      outer: for (let r = 0.8; r <= 5; r += 0.8) {
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2;
          const candLat = lat + Math.sin(ang) * r;
          const candLon = lon + Math.cos(ang) * r;
          if (!isLand(candLon, candLat)) {
            la = candLat;
            lo = candLon;
            break outer;
          }
        }
      }
    }
    const course = bearingDeg(lat, lon, lane[seg + 1][0], lane[seg + 1][1]);
    const speed = category === 'fishing' ? 4 + rand() * 4 : category === 'passenger' ? 16 + rand() * 4 : 9 + rand() * 7;
    // One vessel is the synthetic reporting-gap scenario: last report ~9h ago.
    const isGapVessel = name === 'SILK ROUTE';
    const ageMinutes = isGapVessel ? 9 * 60 + 12 : 2 + rand() * 170;
    const observedMs = nowMs - ageMinutes * MIN;
    const isUnknown = category === 'unknown';

    const obs: VesselObservation = {
      id: `demo-${i + 1}`,
      name,
      mmsi: isUnknown ? undefined : String(370000000 + Math.floor(rand() * 9999999)),
      imo: isUnknown || i % 3 ? undefined : `IMO ${9000000 + Math.floor(rand() * 999999)}`,
      category,
      flag: flag || undefined,
      latitude: la,
      longitude: lo,
      speedKnots: isUnknown ? undefined : Math.round(speed * 10) / 10,
      courseDeg: isUnknown ? undefined : Math.round(course),
      headingDeg: isUnknown || i % 4 === 0 ? undefined : Math.round(course + (rand() - 0.5) * 6),
      observedAt: new Date(observedMs).toISOString(),
      receivedAt: new Date(observedMs + 12_000).toISOString(),
      source: 'DemoMaritimeAdapter (synthetic)',
      synthetic: true,
    };
    vessels.push(obs);

    // Track: hourly points walking backwards along course from latest obs.
    const pts: TrackPoint[] = [];
    const stepNm = speed * 1; // 1 hour steps
    for (let h = 14; h >= 0; h--) {
      const [tLat, tLon] = h === 0 ? [la, lo] : courseOffset(la, lo, course, stepNm * h);
      if (isLand(tLon, tLat)) break;
      pts.push({
        latitude: tLat,
        longitude: tLon,
        observedAt: new Date(observedMs - h * HOUR).toISOString(),
        speedKnots: obs.speedKnots,
        courseDeg: obs.courseDeg,
      });
    }
    tracks[obs.id] = pts;
  });

  // A few extra sparse global vessels so zoomed-out globe has context (still demo-labeled).
  const globals: [string, VesselCategory, number, number, number][] = [
    ['NORTH ATLANTIC', 'cargo', 38, -38, 80],
    ['GULF STREAM', 'tanker', 31, -72, 45],
    ['SOUTH PACIFIC', 'cargo', -22, -145, 95],
    ['ALASKA RUN', 'fishing', 55, -165, 25],
    ['MED EXPRESS', 'passenger', 37, 22, 10],
    ['HUGO', 'cargo', -33, 18, 110],
  ];
  globals.forEach(([name, category, lat, lon, age], gi) => {
    const course = 60 + gi * 37;
    const observedMs = nowMs - age * MIN;
    const obs: VesselObservation = {
      id: `demo-g${gi + 1}`,
      name,
      mmsi: String(210000000 + gi * 111111),
      category,
      latitude: lat,
      longitude: lon,
      speedKnots: 11,
      courseDeg: course,
      observedAt: new Date(observedMs).toISOString(),
      receivedAt: new Date(observedMs + 20000).toISOString(),
      source: 'DemoMaritimeAdapter (synthetic)',
      synthetic: true,
    };
    vessels.push(obs);
    const pts: TrackPoint[] = [];
    for (let h = 10; h >= 0; h--) {
      const [tLat, tLon] = courseOffset(lat, lon, course, 11 * h);
      pts.push({ latitude: tLat, longitude: tLon, observedAt: new Date(observedMs - h * HOUR).toISOString(), speedKnots: 11, courseDeg: course });
    }
    tracks[obs.id] = pts;
  });

  const gapVessel = vessels.find((v) => v.name === 'SILK ROUTE')!;
  const reviews: ReviewItem[] = [
    {
      id: 'demo-review-gap-1',
      vesselId: gapVessel.id,
      kind: 'reporting_gap',
      summary:
        'Reporting gap: last received observation is over 9 hours old while the preceding track showed regular reports. No later observations are available in this demo feed.',
      confidence: 0.62,
      observedAt: gapVessel.observedAt,
      source: gapVessel.source,
      evidenceRefs: [`track:${gapVessel.id}`, `obs:${gapVessel.id}@${gapVessel.observedAt}`],
      status: 'new',
      synthetic: true,
      alternativeExplanations: [
        'AIS receiver / terrestrial coverage gap in this area',
        'Satellite AIS latency or missed pass (if satellite-fed)',
        'Transponder switched off or equipment fault',
        'Vessel outside the demo feed coverage — not evidence of wrongdoing',
      ],
      notes: '',
    },
    {
      id: 'demo-review-inconsistent-1',
      vesselId: vessels.find((v) => v.name === 'UNKNOWN CONTACT 07')?.id,
      kind: 'inconsistent_observation',
      summary: 'Single contact with category "unknown", no MMSI, speed or course supplied by the source. Inclusion reason: thin metadata.',
      observedAt: vessels.find((v) => v.name === 'UNKNOWN CONTACT 07')!.observedAt,
      source: 'DemoMaritimeAdapter (synthetic)',
      evidenceRefs: ['obs:demo-20'],
      status: 'reviewing',
      synthetic: true,
      alternativeExplanations: ['Partial AIS message', 'Receiver-side decode issue', 'Small craft without full AIS fit'],
      notes: '',
    },
    {
      id: 'demo-review-gap-2',
      vesselId: vessels.find((v) => v.name === 'ARABIAN PEARL')?.id,
      kind: 'reporting_gap',
      summary: 'Shorter gap (about 2.5 hours since last report) flagged by demo rules for analyst review.',
      confidence: 0.35,
      observedAt: vessels.find((v) => v.name === 'ARABIAN PEARL')!.observedAt,
      source: 'DemoMaritimeAdapter (synthetic)',
      evidenceRefs: ['track:demo-7'],
      status: 'new',
      synthetic: true,
      alternativeExplanations: ['Normal reporting interval variance', 'Coverage edge', 'Equipment fault'],
      notes: '',
    },
  ];

  const latestObservedAt = vessels.reduce((m, v) => (v.observedAt > m ? v.observedAt : m), vessels[0].observedAt);
  return { vessels, reviews, tracks, latestObservedAt };
}
