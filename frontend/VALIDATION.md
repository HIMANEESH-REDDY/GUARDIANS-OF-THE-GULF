# Follow-up validation

This patch retains the uploaded project's MapLibre and Three.js renderers, all original assets, the AIS adapter and the analyst panels. Cesium mode now receives the same filtered observation dataset and updates markers incrementally without reconnecting terrain. It supports selection, a focus camera, timestamp/source labels, freshness and demo/replay/offline distinctions. Markers are not physical ship models in Cesium mode; textured class meshes remain in the original renderers. Altitude is a display offset, not a measurement. Google terrain is not live imagery.

## Executed here
- Node fixture tests: 11/11 passed (4 existing + 7 new).
- TypeScript parser: no syntax diagnostics; this is not a typecheck.
- `npm run build`: failed before bundling, missing `vitest/globals` due to dependencies unavailable.
- npm registry and Cesium hostname resolution failed; AIS host resolution timed out. No live AIS data, live tile render, GPU ocean render, or browser interaction was verified.
- All 11 bundled visual assets retained unchanged. No credentials included.

## Windows acceptance
Double-click VERIFY.bat with Node 22+ installed and network access. It fails fast on dependency, typecheck, test, or build failures, and starts the production preview only after all pass. Open Settings, choose explicit Demo first and then an authorized live feed. In 3D photo tiles, enter your restricted authorized Cesium ion client token. Confirm the tile status, visible vessel markers, selection, focus, source attribution and observation timestamps. Check live feed separately with no demo fallback. Switch to the Three.js globe and confirm rendered waves and model visibility. Record screenshots and provider errors. Do not claim live coverage or GPU visual quality until these checks pass. Provider credentials and charges are the user's decision; no paid calls made by this patch.

## Textured Cesium model patch
- 16/16 dependency-free tests passed (11 previous + 5 new). Includes embedded texture metadata, GLB header and measured length scaling, heading fallback, bounded model selection and metadata updates.
- 26 TypeScript files parsed without syntax diagnostics.
- Production build attempted and failed with TS2688 (missing installed vitest/globals). No full typecheck or browser rendering claimed.
- Manual checks after running VERIFY.bat: connect authorized photogrammetry, choose a demo observation, inspect textured ship, check model and marker picking, compare heading with reported course, verify approximate waterline, toggle ships, pan away and return, switch modes, and check for console/model download errors. Repeat with authorized live AIS. No live connectivity or GPU visual evidence collected in this patch.
