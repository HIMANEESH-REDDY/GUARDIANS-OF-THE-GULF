# Starforge — satellite theater upgrade

Based directly on the supplied Starforge-Maritime.zip. Original Three.js globe, textured GLBs, demo fixtures, Open Waters adapter, report/review panels and original tests retained. No new npm dependencies.

## Run on Windows

Use Node.js 22+; extract the ZIP and double-click START.bat. Alternatively run `npm ci` then `npm run dev`. Open the Vite address shown in the terminal. Use Dashboard to restore the existing analyst panels, Satellite for MapLibre, 3D photo tiles for the optional Cesium view. Default AIS area is Sri Lanka/South India (rather than worldwide) to reduce startup requests. Demo requires explicit selection. Map remains usable while feed loads or fails. Use Focus vessel to zoom to a selected observation.

## Renderers and external dependencies

- Satellite theater: MapLibre with Esri World Imagery (configurable in .env), OpenFreeMap vector geometry, Mapzen Terrarium elevation, building extrusions, and the existing class-specific GLB models. Sources must be accessible and authorized; verify provider terms and attribution for your use. Some building heights are estimates. Models are representative, not vessel photographs.
- Ocean globe: retains the existing Three.js GPU wave shader. Coastal water is an animated texture, with visual strength/period informed by the selected vessel's forecast when available; not a measured sea surface or CFD.
- 3D photo tiles: explicit opt-in, dynamically loads CesiumJS 1.138, uses Google geocoder with the Google photorealistic tileset via Cesium ion. Requires authorized restricted client access token and applicable provider account/terms; may incur charges. Token not saved to disk by this app. No credentials bundled. Follow-up patch adds observation markers in this mode (see VALIDATION.md). Initial tile load and failures are labeled.
- Map fallback uses the bundled Earth imagery. Live Open Waters and marine requests remain dependent on internet/provider availability. No simulated data is relabeled live.

## Validation in this environment

- TypeScript parser: 23 source files; 0 syntax errors. This is not a typecheck or build.
- `node --experimental-strip-types --test tests/map-features.test.mjs`: 4/4 passed. Checks position preservation, coordinate validity, empty input, and immutable source data.
- `npm ci`: stalled and timed out; registry DNS/network not available in this environment. `npm run typecheck`: failed with missing vitest/globals because dependencies are not installed. Full Vitest suite, production build, browser/GPU, external providers, credential flow, and rendered visual quality are unverified. Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` before using this in a demo. No production-ready claim.

## Native Cesium textured ships
Added a separate Cesium ModelGraphics entity per nearby observation while retaining the original AIS marker. Local GLB assets are unchanged. Added close-up camera, model toggle, bounded nearby-model requests, scale and heading logic, and five tests. No exact hull identity, beam reconstruction, waterline calibration, or browser-rendering claim.
