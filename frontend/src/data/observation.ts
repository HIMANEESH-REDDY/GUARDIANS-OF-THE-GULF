import type { VesselObservation } from '../types';

const CATEGORIES = new Set(['cargo', 'tanker', 'fishing', 'passenger', 'other', 'unknown']);

export function isValidObservation(v: Partial<VesselObservation> | null | undefined): v is VesselObservation {
  if (!v || typeof v.id !== 'string' || v.id.length === 0) return false;
  if (typeof v.latitude !== 'number' || !Number.isFinite(v.latitude) || v.latitude < -90 || v.latitude > 90) return false;
  if (typeof v.longitude !== 'number' || !Number.isFinite(v.longitude) || v.longitude < -180 || v.longitude > 180) return false;
  if (typeof v.observedAt !== 'string' || Number.isNaN(Date.parse(v.observedAt))) return false;
  if (typeof v.category !== 'string' || !CATEGORIES.has(v.category)) return false;
  if (typeof v.source !== 'string' || v.source.length === 0) return false;
  return true;
}

