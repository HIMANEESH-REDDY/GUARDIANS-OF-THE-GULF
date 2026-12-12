import type { CorrelationRecord, SarAnalysisResult, VesselObservation } from '../types';

const EARTH_RADIUS_KM = 6371.0;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface CorrelationOptions {
  distanceToleranceKm: number;
  timeToleranceMinutes: number;
}

/**
 * Spatial-temporal correlation between SAR vessel detections and AIS observations.
 * Unmatched SAR detections are labeled as requiring manual review and are NEVER
 * automatically described as illegal fishing or confirmed wrongdoing.
 */
export function correlateSarDetectionsWithAis(
  analysis: SarAnalysisResult | null,
  vessels: VesselObservation[],
  options: CorrelationOptions,
): CorrelationRecord[] {
  if (!analysis || analysis.detections.length === 0) return [];

  const acqIso = analysis.metadata.acquisitionTimestamp;
  const acqMs = acqIso ? Date.parse(acqIso) : NaN;
  const hasValidAcqTime = Number.isFinite(acqMs);

  const validTimedVessels = vessels.filter((v) => Number.isFinite(Date.parse(v.observedAt)));

  return analysis.detections.map((det) => {
    if (typeof det.latitude !== 'number' || typeof det.longitude !== 'number') {
      return {
        id: `corr-${det.id}`,
        sarDetectionId: det.id,
        sarAcquisitionTime: acqIso,
        detectionConfidence: det.confidence,
        matchStatus: 'Insufficient Data',
        reason:
          'Detection lacks geographic coordinates (upload lacked georeferencing metadata or bounding box).',
        isDemo: analysis.isDemo,
      };
    }

    if (!hasValidAcqTime || validTimedVessels.length === 0) {
      return {
        id: `corr-${det.id}`,
        sarDetectionId: det.id,
        sarAcquisitionTime: acqIso,
        latitude: det.latitude,
        longitude: det.longitude,
        detectionConfidence: det.confidence,
        matchStatus: 'Insufficient Data',
        reason: !hasValidAcqTime
          ? 'SAR acquisition timestamp is missing — cannot verify temporal alignment with AIS reports.'
          : 'No timestamped AIS observations are currently loaded to compare against this SAR detection.',
        isDemo: analysis.isDemo,
      };
    }

    let bestMatch: { vessel: VesselObservation; distKm: number; timeMin: number; score: number } | null =
      null;
    let nearestAny: { vessel: VesselObservation; distKm: number; timeMin: number } | null = null;

    for (const v of validTimedVessels) {
      const distKm = haversineKm(det.latitude, det.longitude, v.latitude, v.longitude);
      const timeMin = Math.abs(Date.parse(v.observedAt) - acqMs) / 60_000;

      if (!nearestAny || distKm < nearestAny.distKm) {
        nearestAny = { vessel: v, distKm, timeMin };
      }

      if (distKm <= options.distanceToleranceKm && timeMin <= options.timeToleranceMinutes) {
        const normScore =
          distKm / Math.max(options.distanceToleranceKm, 0.1) +
          timeMin / Math.max(options.timeToleranceMinutes, 1);
        if (!bestMatch || normScore < bestMatch.score) {
          bestMatch = { vessel: v, distKm, timeMin, score: normScore };
        }
      }
    }

    if (bestMatch) {
      return {
        id: `corr-${det.id}`,
        sarDetectionId: det.id,
        sarAcquisitionTime: acqIso,
        latitude: det.latitude,
        longitude: det.longitude,
        detectionConfidence: det.confidence,
        matchedVesselId: bestMatch.vessel.id,
        matchedVesselName: bestMatch.vessel.name ?? bestMatch.vessel.id,
        matchedMmsi: bestMatch.vessel.mmsi,
        distanceDifferenceKm: Math.round(bestMatch.distKm * 100) / 100,
        timeDifferenceMinutes: Math.round(bestMatch.timeMin * 10) / 10,
        matchStatus: 'Matched (Consistent)',
        reason: `Correlated with AIS report ${bestMatch.vessel.name ?? bestMatch.vessel.id}${bestMatch.vessel.mmsi ? ` (MMSI ${bestMatch.vessel.mmsi})` : ''} within ${(Math.round(bestMatch.distKm * 100) / 100).toFixed(2)} km and ${Math.round(bestMatch.timeMin)} min.`,
        isDemo: analysis.isDemo || bestMatch.vessel.synthetic,
      };
    }

    const nearestInfo = nearestAny
      ? ` Nearest AIS vessel (${nearestAny.vessel.name ?? nearestAny.vessel.id}) was ${nearestAny.distKm.toFixed(1)} km away (${Math.round(nearestAny.timeMin)} min offset).`
      : '';

    return {
      id: `corr-${det.id}`,
      sarDetectionId: det.id,
      sarAcquisitionTime: acqIso,
      latitude: det.latitude,
      longitude: det.longitude,
      detectionConfidence: det.confidence,
      distanceDifferenceKm: nearestAny ? Math.round(nearestAny.distKm * 100) / 100 : undefined,
      timeDifferenceMinutes: nearestAny ? Math.round(nearestAny.timeMin * 10) / 10 : undefined,
      matchStatus: 'Unmatched SAR (Potential AIS-Dark)',
      reason: `No AIS transmission found within ${options.distanceToleranceKm} km and ±${options.timeToleranceMinutes} min.${nearestInfo} Requires manual verification (receiver coverage gaps or unequipped craft may explain unmatched returns).`,
      isDemo: analysis.isDemo,
    };
  });
}
