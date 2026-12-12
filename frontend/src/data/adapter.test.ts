import { describe, expect, it } from 'vitest';
import { isValidObservation, mergeObservations } from './adapter';
import { applyOpenWatersEvent, deriveStaleReviews, ituTypeToCategory, parseOpenWatersGeoJSON, WORLD_BOXES } from './live';
import { buildDemoSnapshot } from './demo';
import type { VesselObservation } from '../types';

const base: VesselObservation = {
  id: 'v1',
  category: 'cargo',
  latitude: 10,
  longitude: 70,
  observedAt: '2026-12-09T10:00:00Z',
  source: 'test',
  synthetic: false,
};

describe('adapter boundary', () => {
  it('rejects invalid coordinates / timestamps / categories', () => {
    expect(isValidObservation(base)).toBe(true);
    expect(isValidObservation({ ...base, latitude: 999 })).toBe(false);
    expect(isValidObservation({ ...base, longitude: -999 })).toBe(false);
    expect(isValidObservation({ ...base, observedAt: 'nope' })).toBe(false);
    expect(isValidObservation({ ...base, category: 'spaceship' as never })).toBe(false);
    expect(isValidObservation({ ...base, id: '' })).toBe(false);
  });

  it('merge rejects older records that would overwrite newer ones', () => {
    const newer = mergeObservations([base], [{ ...base, latitude: 11, observedAt: '2026-12-09T09:00:00Z' }]);
    expect(newer[0].latitude).toBe(10);
    const updated = mergeObservations([base], [{ ...base, latitude: 12, observedAt: '2026-12-09T11:00:00Z' }]);
    expect(updated[0].latitude).toBe(12);
  });

  it('demo fixtures: all synthetic, valid, tracks sorted, includes a stale gap vessel', () => {
    const snap = buildDemoSnapshot(Date.parse('2026-12-09T12:00:00Z'));
    expect(snap.vessels.length).toBeGreaterThanOrEqual(20);
    expect(snap.vessels.every((v) => v.synthetic && isValidObservation(v))).toBe(true);
    for (const pts of Object.values(snap.tracks)) {
      const times = pts.map((p) => Date.parse(p.observedAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
    const gap = snap.vessels.find((v) => v.name === 'SILK ROUTE')!;
    const ageH = (Date.parse('2026-12-09T12:00:00Z') - Date.parse(gap.observedAt)) / 3_600_000;
    expect(ageH).toBeGreaterThan(8);
    expect(snap.reviews.some((r) => r.kind === 'reporting_gap' && r.synthetic)).toBe(true);
  });
});

describe('Open Waters live adapter', () => {
  it('worldwide boxes each fit the anonymous 100 sq° cap', () => {
    expect(WORLD_BOXES.length).toBeGreaterThanOrEqual(24);
    for (const [minLat, minLon, maxLat, maxLon] of WORLD_BOXES) {
      expect((maxLat - minLat) * (maxLon - minLon)).toBeLessThanOrEqual(100);
      expect(minLat).toBeGreaterThanOrEqual(-90);
      expect(maxLat).toBeLessThanOrEqual(90);
    }
  });

  it('maps ITU ship types to categories', () => {
    expect(ituTypeToCategory(79)).toBe('cargo');
    expect(ituTypeToCategory(85)).toBe('tanker');
    expect(ituTypeToCategory(60)).toBe('passenger');
    expect(ituTypeToCategory(30)).toBe('fishing');
    expect(ituTypeToCategory(0)).toBe('unknown');
    expect(ituTypeToCategory(undefined)).toBe('unknown');
  });

  it('parses GeoJSON snapshot features (real sample shape)', () => {
    const vessels = parseOpenWatersGeoJSON({
      type: 'FeatureCollection',
      features: [
        {
          id: 538004647,
          geometry: { type: 'Point', coordinates: [79.85353, 6.959133333333333] },
          properties: {
            mmsi: 538004647, name: 'AP SLANO', type: 79, imo: 9556404, flag: 'MH',
            destination: 'LKCMB', eta: '12-01 00:00', callsign: 'V7YF3', length: 184, beam: 32,
            draught: 10.2, nav_status: 5, sog: 0, cog: 236, heading: 79,
            seen: '2026-12-09T18:00:16Z', source: 'aishub', kind: 'vessel',
          },
        },
        { id: 1, geometry: null, properties: { mmsi: 1 } }, // no position -> skipped
      ],
    });
    expect(vessels).toHaveLength(1);
    expect(vessels[0]).toMatchObject({
      id: 'ow-538004647', name: 'AP SLANO', category: 'cargo', imo: '9556404', flag: 'MH',
      destination: 'LKCMB', lengthM: 184, synthetic: false,
    });
    expect(isValidObservation(vessels[0])).toBe(true);
  });

  it('SSE position events merge, preserve statics, and reject out-of-order', () => {
    const cache = new Map();
    applyOpenWatersEvent(cache, { type: "event", mmsi: 636020949, msg_type: "PositionReport", time: "2026-12-09T17:54:00Z", lat: 6.98478, lon: 79.682966, source: "aishub" });
    const stat = applyOpenWatersEvent(cache, {
      type: 'event', mmsi: 636020949, msg_type: 'ShipStaticData', time: '2026-12-09T17:55:09Z',
      lat: 6.98478, lon: 79.682966, source: 'aishub',
      message: { Name: 'MSC MANASA F', Type: 79, ImoNumber: 9238882, CallSign: '5LBN5', Destination: 'INTRV', Dimension: { A: 135, B: 18, C: 12, D: 13 } },
    });
    expect(stat).toMatchObject({ name: 'MSC MANASA F', category: 'cargo', imo: '9238882', lengthM: 153, beamM: 25 });
    const pos = applyOpenWatersEvent(cache, {
      type: 'event', mmsi: 636020949, msg_type: 'PositionReport', time: '2026-12-09T17:57:50Z',
      lat: 6.98665, lon: 79.68842, source: 'aishub',
      message: { Sog: 7.7, Cog: 72, TrueHeading: 68, NavigationalStatus: 0 },
    });
    expect(pos).toMatchObject({ name: 'MSC MANASA F', speedKnots: 7.7, courseDeg: 72, headingDeg: 68 });
    const stale = applyOpenWatersEvent(cache, {
      type: 'event', mmsi: 636020949, msg_type: 'PositionReport', time: '2026-12-09T17:56:00Z',
      lat: 6.0, lon: 79.0, source: 'aishub', message: { Sog: 1 },
    });
    expect(stale).toBeNull();
    expect(applyOpenWatersEvent(cache, { type: 'event', mmsi: 1, msg_type: 'BaseStationReport' })).toBeNull();
  });

  it('derives stale-underway review candidates labeled as local rules', () => {
    const now = Date.parse('2026-12-09T18:00:00Z');
    const reviews = deriveStaleReviews(
      [
        { id: 'ow-1', category: 'cargo', latitude: 6, longitude: 79, observedAt: '2026-12-09T08:00:00Z', speedKnots: 12, source: 'Open Waters AIS (aishub)', synthetic: false },
        { id: 'ow-2', category: 'cargo', latitude: 6, longitude: 79, observedAt: '2026-12-09T08:00:00Z', speedKnots: 0, source: 'x', synthetic: false },
      ],
      now,
    );
    expect(reviews).toHaveLength(1);
    expect(reviews[0].vesselId).toBe('ow-1');
    expect(reviews[0].summary).toContain('not evidence of wrongdoing');
  });
});
