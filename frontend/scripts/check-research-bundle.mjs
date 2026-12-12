import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.vite/manifest.json'), 'utf8'));
const entry = Object.keys(manifest).find(k => manifest[k].isEntry);
assert(entry, 'Build with vite build --manifest first');
function closure(key, seen = new Set()) {
  if (seen.has(key)) return seen;
  assert(manifest[key], 'Missing manifest entry: ' + key);
  seen.add(key);
  for (const dep of manifest[key].imports ?? []) closure(dep, seen);
  return seen;
}
for (const route of [entry, 'src/components/ResearchOverview.tsx', 'src/components/DatasetLab.tsx', 'src/components/FolderIntake.tsx', 'src/components/TorchLab.tsx']) {
  const keys = [...closure(route)];
  const bytes = keys.reduce((sum, k) => sum + fs.statSync(path.join(root, manifest[k].file)).size, 0);
  assert(bytes <= 300000, route + ' exceeds 300 kB static JS budget: ' + bytes);
  assert(keys.every(k => !/CoastalMap|RoomEnvironment/.test(k)), route + ' includes deferred 3D code');
  console.log('PASS', route, bytes + ' bytes');
}
