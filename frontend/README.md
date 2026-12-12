# Follow-up patch

Run `VERIFY.bat` on Windows to verify dependencies, tests and the production build. See `VALIDATION.md` for current limits and manual checks.

# STARFORGE — Maritime Intelligence Frontend

Interactive 3D maritime monitoring MVP for Team Guardians of the Gulf: a real-time
Three.js globe with photographic Earth textures, drifting clouds and animated shader
ocean, geographically placed vessel models, AIS-gap review workflow, DEMO/REPLAY
timeline, and local-only draft reporting.

**Data honesty:** the default feed is **live AIS via Open Waters**
(`ais.openwaters.io`, anonymous browser tier — REST snapshot + SSE stream).
Switchable in Settings to the explicitly labeled synthetic demo feed or an
optional team backend API. Nothing is ever silently switched between feeds,
and no statistics are hardcoded — every count is computed from current data.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
```

Windows PowerShell (if script execution is blocked): use `npm.cmd install`, `npm.cmd run dev`, etc.

```bash
npm run typecheck  # tsc --noEmit
npm test           # vitest (adapter validation / merge / fixture sanity)
npm run build      # production build -> dist/
npm run preview    # serve the production build
```

## Live feeds (default)

- **Vessels — Open Waters AIS** (`src/data/live.ts`): real AIS from
  `https://ais.openwaters.io/v1/vessels` (GeoJSON snapshot) and `/v1/stream`
  (SSE live updates), no token needed, CORS open. The anonymous tier caps the
  subscribed area at 100 sq° total, so the UI subscribes to one area at a time
  (Settings → Live coverage area: Sri Lanka·S India, Malacca Strait, Bay of
  Bengal, Gulf of Aden, Persian Gulf) and labels coverage everywhere. Per-vessel
  48 h tracks come from `/v1/vessels/{mmsi}/track` on first selection.
  Attribution from the provider is shown in the status strip; each record keeps
  its per-source name. Licensing is per-source (see
  <https://openwaters.io/ais/#license>) — note the upstream aisstream.io feed
  shuts down 31 Dec 2026 per the provider, so coverage/terms may change.
- **Sea conditions — Open-Meteo Marine** (`src/data/marine.ts`): keyless,
  CORS-enabled forecast (wave height/period/direction, swell, current) for the
  selected vessel's reported position. Model forecast data, CC BY 4.0, labeled
  in the vessel panel. The 3D wave rendering itself remains illustrative.
- **Imagery — threejs.org example textures** (NASA Blue Marble-derived day map,
  specular, normal, clouds; CORS-enabled). The procedural canvas globe remains
  as an offline fallback. If the CDN is unreachable, the app still works.

## Optional team backend

Set `VITE_MARITIME_API_URL` (see `.env.example` — never put secrets in frontend code).
`ApiMaritimeAdapter` then calls the proposed contract:

- `GET /api/vessels` → `{ vessels, reviews, tracks, latestObservedAt }` (types in `src/types.ts`)
- `GET /api/status` → `{ mode, source, latestObservedAt, receivedAt, message }`
- Optional 30 s polling merges updates by stable ID; older records never overwrite newer ones.

If the endpoint fails, the app shows an explicit OFFLINE/error screen with retry —
it does **not** fall back to demo data. Coordinates, timestamps, categories and IDs
are validated at the adapter boundary; invalid records are rejected.

## Architecture

| File | Role |
|---|---|
| `src/types.ts` | Shared contract (`VesselObservation`, `ReviewItem`, `TrackPoint`, adapters) |
| `src/data/live.ts` | Open Waters live AIS adapter (REST + SSE + tracks, area presets) |
| `src/data/marine.ts` | Open-Meteo marine forecast for the selected position |
| `src/data/demo.ts` | Deterministic synthetic fixtures (30 vessels, tracks, gap scenario) |
| `src/data/adapter.ts` | `DemoMaritimeAdapter` + `ApiMaritimeAdapter`, validation, merge-by-ID |
| `src/geo.ts` | Simplified illustrative coastlines, equirectangular textures, lat/lon→3D |
| `src/three/GlobeScene.tsx` | Three.js globe: custom water shader, procedural ship models, tracks, labels, camera flights, LOD markers, benchmark instancing |
| `src/components/Panels.tsx` | Fleet explorer, vessel detail, review inbox, report builder |
| `src/components/Map2D.tsx` | 2D fallback map (also auto-suggested on WebGL failure) |
| `src/App.tsx` | Feed states (DEMO/LIVE/REPLAY/OFFLINE), timeline replay, layout, settings |

Ship models are original procedural models built in code (`src/three/shipModels.ts`):
lofted hulls with painted waterline bands, bulbous bow, bulwarks and per-category
superstructures, scaled per vessel by reported AIS length/beam. Earth imagery is
loaded at runtime from threejs.org (NASA Blue Marble-derived) with a procedural
canvas fallback; live data carries provider attribution in the UI. Ship models
are representative, enlarged for readability, **not to geographic scale**;
the 3D wave rendering is illustrative (the panel's sea conditions are the real,
labeled forecast feed).

## Verified (this build)

- `tsc --noEmit` clean; `vitest` 7/7 pass; production build passes (819 kB JS, 226 kB gzip — mostly Three.js).
- Browser-tested against the production preview: globe/Indian-Ocean/Global/North-up/Angled
  camera flights, fleet search + filters, click/fly-to vessel selection, follow, track
  display with gap breaks, alerts tab (status/notes/alternatives), report preview +
  copy/download (nothing transmitted), replay enter/play/return, offline simulation +
  retry, 2D fallback map, quality + benchmark markers (100/1,000), mobile fleet sheet.
- **Live mode verified against the real API:** Sri Lanka box returned 125 real vessels
  (36 fresh); selected EVA HONGKONG showed IMO/flag/destination/draught/nav-status from
  its static report plus live sea conditions (waves 1.4 m); SSE stream merged updates
  (Malacca area switch climbed past the 150-vessel snapshot cap, now gated at 260 modeled);
  ship models rebuilt with extruded hulls, bridges/windows, containers, tank piping,
  lifeboats, rotating radar, and length/beam scaling from reported AIS dimensions;
  demo mode regression-checked (30 vessels, track points visible). No console errors.
  Screenshots in `screenshots/`.
- **Performance honesty:** the in-app FPS counter measured only ~1–8 FPS during
  automated testing in a software-rendered (SwiftShader) Edge session at ~1920px —
  that environment is fill-rate bound and is **not** representative of a GPU laptop.
  Target hardware must be measured with Settings → benchmark markers (100 / 1,000 / 5,000
  instanced markers) and the live FPS readout before claiming any frame-rate target.

## Known limitations

- Coastlines are simplified illustrative polygons (used for the procedural fallback
  and water masking); the photographic texture underneath is real imagery.
- Live AIS is terrestrial-receiver coverage via Open Waters' anonymous tier
  (≤100 sq° per request/stream): single-area mode models the freshest 250
  vessels (stream gated at 260); default **Worldwide mode** polls 32 major
  shipping-area boxes in rotation (20-vessel per-box quota, 640 modeled) —
  open-ocean gaps have no receiver coverage, and no satellite AIS is included.
  Per-source license terms apply — keep attribution with any exported data.
- Demo tracks are synthetic; replay interpolation is visual only and always labeled.
  Replay is disabled in Live mode (per-vessel tracks load on selection instead).
- Review notes/statuses persist only in-session until a backend stores them.
- Settings popover closes via its toggle button (no outside-click dismiss).
- Current build was verified in Chromium/Edge; Safari/Firefox are unverified.

### High-detail visuals
Locally bundled NASA Earth Observatory / NASA Goddard Space Flight Center Blue Marble imagery (8192×4096; lower 4096/2048 variants for GPU memory and quality tiers), from https://commons.wikimedia.org/wiki/File:Whole_world_-_land_and_oceans.jpg. This is historical composite shaded-topography imagery, not live satellite data or an elevation mesh. Five representative textured civilian GLB models from Mint (CC0 1.0): cargo container ship, oil tanker, cruise ship, fishing trawler and bulk carrier. Source URLs, SHA-256 digests and original byte sizes are in public/visuals/manifest.json. Mint's models are generated illustrative assets, not exact vessel replicas. High-detail assets load only for the selected vessel at close zoom on medium/high quality; procedural models and markers remain the fallbacks. Model orientations and waterlines are approximate. Nonselected full models are capped by quality (14/24/42); all observed positions remain unchanged. No new runtime dependency was added. 

Quality-first mode: High is now the default. Land uses NASA Earth Observatory GEBCO-derived elevation raster (0–6400 m), a tessellated globe with vertically exaggerated displacement (approximately 6x at high quality) and closer selected-vessel camera. Terrain and ship models are illustrative, not navigation-grade. Source: https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/. Standard static hosting serves these assets; rendering remains on the client GPU. Lower quality remains selectable.

Vessel-specific models: selected ships reconstruct from textured class meshes using validated AIS length/beam and estimated waterline from draught; procedural fallback uses the same beam-to-length ratio. Exact GLBs require a curated local IMO-checksummed registry entry with source and license; registry currently empty. Model provenance is shown separately from source observations; no photos or exact replicas are asserted. Missing dimensions are estimates only. 

Visual declutter: distant contacts use course-oriented ship pictograms; closer non-overlapping contacts use 3D hulls, with textured detail for nearby visible ships. Overlapping icons are hidden rather than displaced; all observations remain in the fleet list. Waterline follows the illustrative wave shader with reduced global radial displacement. Coastal source inaccuracies and model sizes remain approximate; AIS coordinates are never snapped to water.

3D coastal geography: separate MapLibre view of public OpenStreetMap buildings and Mapzen elevation tiles, with provider attribution and estimated heights for missing values. Not photogrammetry. The globe ocean uses finer capillary waves and roughness-based highlights; water remains illustrative. No live vessel overlays in the coastal map. 

Unified coastal scenery: MapLibre 3D building extrusions and terrain share the same map with an animated water material clipped to the provider water polygons. Reduced motion disables animation. This is not full photogrammetry or a 3D ocean simulation; the existing globe remains available. External tile services require connectivity. No live vessel overlays were added to this view.

Coastal ship rendering: existing display observations only; locally bundled class GLBs fitted to reported/estimated dimensions, with procedural fallback. Models use approximate physical scale at close zoom and do not extrapolate reported positions. The coastal renderer displays only visible vessels at zoom 12+ with a 32-model limit. Photorealistic architecture remains unconfigured: Google Photorealistic 3D Tiles requires an approved browser-restricted API key, billing/quota controls, a compatible renderer, and required Google and tile-data attribution. No provider credentials are added or requested by the app. Existing OpenStreetMap extrusions remain the default.

### Photogrammetry: textured vessels
The licensed Cesium mode now includes the original five local GLB class models. Connect using an authorized token, select an AIS observation and choose **Inspect textured ship** to fly to a close-up; **Hide 3D ships** disables the models without hiding observation markers. The model request budget is 24 nearby vessels within 18 km of the camera; the count is requests, not confirmed rendered meshes. Heading uses valid AIS heading, then course, otherwise a default north orientation. Length uses valid reported length, otherwise a class estimate. Uniform scaling preserves original asset proportions, not actual reported beam. The approximate ellipsoidal height is not verified against the photogrammetric water surface or tidal datum. The meshes are representative, not identity-verified vessel replicas. Existing markers and provenance remain visible regardless of GLB loading success.

See [AIS-VALIDATION.md](AIS-VALIDATION.md) for current AIS reliability changes and actual network validation. Run CHECK-AIS.bat before installing frontend dependencies.
