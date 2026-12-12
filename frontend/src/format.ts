export function fmtUtc(iso: string | undefined): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

export function fmtAge(observedAt: string | undefined, refMs: number): string {
  if (!observedAt) return 'Unknown age';
  const t = Date.parse(observedAt);
  if (Number.isNaN(t)) return 'Unknown age';
  const mins = Math.max(0, Math.floor((refMs - t) / 60_000));
  if (mins < 1) return '<1 min ago';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${mins % 60}m ago`;
  return `${Math.floor(h / 24)}d ${h % 24}h ago`;
}

export type Freshness = 'fresh' | 'delayed' | 'stale' | 'unknown';

export function freshnessOf(observedAt: string | undefined, refMs: number): Freshness {
  if (!observedAt) return 'unknown';
  const t = Date.parse(observedAt);
  if (Number.isNaN(t)) return 'unknown';
  const mins = (refMs - t) / 60_000;
  if (mins < 30) return 'fresh';
  if (mins < 120) return 'delayed';
  return 'stale';
}

export function fmtPos(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(3)}° ${lon >= 0 ? 'E' : 'W'}`;
}

export function missing(v: string | number | undefined): string {
  return v === undefined || v === '' ? 'Not supplied' : String(v);
}
