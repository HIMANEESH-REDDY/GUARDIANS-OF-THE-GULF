// Local settings only: no file names, paths, or raw image bytes are persisted.
export function loadEpochs(key: string, fallback: number, maximum: number): number {
  try {
    const raw = localStorage.getItem('starforge.research.epochs.' + key);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 1 && value <= maximum ? value : fallback;
  } catch { return fallback; }
}
export function storeEpochs(key: string, value: number, maximum: number): boolean {
  if (!Number.isInteger(value) || value < 1 || value > maximum) return false;
  try {
    localStorage.setItem('starforge.research.epochs.' + key, String(value));
    return true;
  } catch { return false; }
}
