export interface MarineConditions {
  waveHeightM?: number;
  wavePeriodS?: number;
  waveDirectionDeg?: number;
  swellHeightM?: number;
  currentVelocityKmh?: number;
  /** ISO hour this reading describes (model time, GMT). */
  time: string;
  latitude: number;
  longitude: number;
}

export const MARINE_ATTRIBUTION = 'Sea conditions: Open-Meteo Marine forecast model (open-meteo.com), CC BY 4.0 — model forecast, not measured buoys';

const cache = new Map<string, MarineConditions>();

/**
 * Real marine forecast for a point from Open-Meteo Marine (keyless, CORS-enabled).
 * Picks the hourly slot nearest to `atMs`. Forecast model values — labeled as such in the UI.
 */
export async function fetchMarineConditions(lat: number, lon: number, atMs: number): Promise<MarineConditions> {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)},${Math.floor(atMs / 3_600_000)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const url =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
    `&hourly=wave_height,wave_period,wave_direction,swell_wave_height,ocean_current_velocity&forecast_days=3&timezone=GMT`;
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Marine forecast failed (${res.status})`);
  const json = (await res.json()) as {
    latitude: number;
    longitude: number;
    hourly?: {
      time?: string[];
      wave_height?: (number | null)[];
      wave_period?: (number | null)[];
      wave_direction?: (number | null)[];
      swell_wave_height?: (number | null)[];
      ocean_current_velocity?: (number | null)[];
    };
  };
  const h = json.hourly;
  if (!h?.time?.length) throw new Error('Marine forecast returned no hourly data');
  let best = 0;
  let bestDiff = Infinity;
  h.time.forEach((t, i) => {
    const d = Math.abs(Date.parse(`${t}:00Z`) - atMs);
    if (d < bestDiff) {
      bestDiff = d;
      best = i;
    }
  });
  const pick = (arr?: (number | null)[]) => {
    const v = arr?.[best];
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };
  const out: MarineConditions = {
    waveHeightM: pick(h.wave_height),
    wavePeriodS: pick(h.wave_period),
    waveDirectionDeg: pick(h.wave_direction),
    swellHeightM: pick(h.swell_wave_height),
    currentVelocityKmh: pick(h.ocean_current_velocity),
    time: h.time[best],
    latitude: json.latitude,
    longitude: json.longitude,
  };
  if (cache.size > 60) cache.clear();
  cache.set(key, out);
  return out;
}
