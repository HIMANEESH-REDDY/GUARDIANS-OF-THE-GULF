import type { DisplayVessel, MapSarDetection } from '../types';

export function vesselFeatures(vessels: DisplayVessel[], selectedId: string | null) {
  return {
    type: 'FeatureCollection' as const,
    features: vessels
      .filter(
        (v) =>
          Number.isFinite(v.longitude) &&
          Math.abs(v.longitude) <= 180 &&
          Number.isFinite(v.latitude) &&
          Math.abs(v.latitude) < 85,
      )
      .map((v) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [v.longitude, v.latitude] },
        properties: {
          id: v.obs.id,
          label: v.obs.name || v.obs.id,
          selected: v.obs.id === selectedId,
          synthetic: v.obs.synthetic,
          observedAt: v.obs.observedAt,
        },
      })),
  };
}

export function sarDetectionFeatures(
  detections: MapSarDetection[],
  selectedSarId: string | null,
) {
  return {
    type: 'FeatureCollection' as const,
    features: detections
      .filter(
        (d) =>
          Number.isFinite(d.longitude) &&
          Math.abs(d.longitude) <= 180 &&
          Number.isFinite(d.latitude) &&
          Math.abs(d.latitude) < 85,
      )
      .map((d) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [d.longitude, d.latitude] },
        properties: {
          id: d.id,
          sarAnalysisId: d.sarAnalysisId,
          label: `${d.id} (${Math.round(d.confidence * 100)}%)`,
          status: d.correlationStatus,
          selected: `${d.sarAnalysisId}:${d.id}` === selectedSarId || d.id === selectedSarId,
          insideMpa: Boolean(d.insideMpa),
          mpaName: d.mpaName ?? '',
        },
      })),
  };
}
