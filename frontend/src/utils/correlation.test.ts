import { describe, expect, it } from 'vitest';
import type { SarAnalysisResult, VesselObservation } from '../types';
import { correlateSarDetectionsWithAis, haversineKm } from './correlation';

const baseSar: SarAnalysisResult = {
  analysisId: 'sar-test-1',
  status: 'completed',
  numberOfDetections: 3,
  detections: [
    { id: 'det-matched', confidence: 0.91, bbox: { x: 10, y: 10, width: 20, height: 20 }, latitude: 7.0, longitude: 79.8 },
    { id: 'det-unmatched', confidence: 0.85, bbox: { x: 50, y: 50, width: 20, height: 20 }, latitude: 9.5, longitude: 81.2 },
    { id: 'det-nogeo', confidence: 0.72, bbox: { x: 90, y: 90, width: 20, height: 20 } },
  ],
  imageUrl: 'data:image/png;base64,iVBOR',
  metadata: {
    acquisitionTimestamp: '2026-12-12T10:00:00Z',
    fileFormat: 'PNG',
    fileName: 'scene.png',
    fileSizeBytes: 1024,
  },
  analyzedAt: '2026-12-12T10:05:00Z',
  isDemo: false,
  statusMessage: 'Completed',
};

const vessels: VesselObservation[] = [
  {
    id: 'v-1',
    name: 'SILK ROUTE',
    mmsi: '563019482',
    category: 'cargo',
    latitude: 7.01,
    longitude: 79.81,
    observedAt: '2026-12-12T10:15:00Z',
    source: 'test',
    synthetic: false,
  },
];

describe('SAR-AIS spatial-temporal correlation', () => {
  it('computes realistic haversine distance', () => {
    const km = haversineKm(7.0, 79.8, 7.01, 79.81);
    expect(km).toBeGreaterThan(1.0);
    expect(km).toBeLessThan(2.0);
  });

  it('classifies matched, unmatched, and missing-metadata detections accurately', () => {
    const records = correlateSarDetectionsWithAis(baseSar, vessels, {
      distanceToleranceKm: 5,
      timeToleranceMinutes: 60,
    });
    expect(records).toHaveLength(3);
    expect(records[0].matchStatus).toBe('Matched (Consistent)');
    expect(records[0].matchedVesselName).toBe('SILK ROUTE');

    expect(records[1].matchStatus).toBe('Unmatched SAR (Potential AIS-Dark)');
    expect(records[1].reason).toContain('manual verification');

    expect(records[2].matchStatus).toBe('Insufficient Data');
  });

  it('marks detections as Insufficient Data when SAR timestamp is missing', () => {
    const noTime: SarAnalysisResult = {
      ...baseSar,
      metadata: { ...baseSar.metadata, acquisitionTimestamp: undefined },
    };
    const records = correlateSarDetectionsWithAis(noTime, vessels, {
      distanceToleranceKm: 5,
      timeToleranceMinutes: 60,
    });
    expect(records[0].matchStatus).toBe('Insufficient Data');
  });
});
