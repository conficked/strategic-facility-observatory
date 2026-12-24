# Strategic Facility Observatory — Engineering Handoff

**Last Updated:** 2026-12-24  
**Repository:** `https://github.com/conficked/strategic-facility-observatory` (branch `main`, HEAD `cb1b008` prior to this doc)  
**Live GitHub Pages App:** `https://conficked.github.io/strategic-facility-observatory/`  
**Google Drive Hub Folder:** `Strategic Facility Observatory` (`1A1rZGnMWTupulVMuqvy26aVSPh4KeYtV`)  
**Original Kickoff Spec:** `ANTIGRAVITY_KICKOFF.md` (`https://docs.google.com/document/d/1Oehu_PREUTU544RAKIzXo8uvyYInXobHmq8cswRdMog/edit`)

---

## 1. Project Goal & Design Bar
Build a **\$0-cost, zero-API-key, reproducible global strategic facility monitoring & verification workstation** (Python multi-sensor pipeline + Colab notebook + static React/MapLibre/Deck.gl web app deployed via GitHub Pages).

### User Preferences & Non-Negotiables
- **Aesthetic:** Institutional **Palantir Foundry / Gaia / Blueprint** workstation — crisp docked layout, dark graphite chrome (`#0a0d12` / `#0f131a`), sharp data density, self-documenting visuals.
- **Explicit Anti-Patterns:** **NO** spooky/OSINT vibes, **NO** neon/glow gimmicks, **NO** floating translucent glass-card "AI map-guy slopplication" layouts, **NO** unlabeled visual elements (e.g., giant cylinders or unexplained arcs).
- **Quality Bar:** Real high-resolution open satellite data, fast 60fps rendering, smooth continuous timeline scrubbing that **visibly transforms the actual 3D globe** anywhere on Earth, and rich per-facility detail.

---

## 2. Immediate Open Bug (Start Here!)

> **Status 2026-12-24: fixed on branch `fix/wayback-timeline-swap` (PR pending merge).**
> Measured root cause (headless Chromium, Queen Creek z14.5, terrain on and off, `web/e2e/`):
> 1. `applyWaybackRasterInPlace()` bailed whenever `map.isStyleLoaded()` was false, i.e. whenever any tile was in flight, and its `styledata` fallback never fires on tile loads, so the swap was dropped. Terrain was not the cause: it failed the same way with terrain off.
> 2. `setTiles()` alone was not enough: in-flight tiles from the previous year are not aborted, so late responses overwrite the new year. Tiles now go through `web/src/imageryProtocol.ts`, which re-fetches any response that finishes after the slider moved.
> 3. Returning to 2026 after a style rebuild left the old year on screen (the overlay removal path assumed the base source was 2026).
> Old code: 2 of 18 scrub stops showed the right year across three latency settings. New code: 18 of 18. Also shipped: "Changed here" timeline (Esri local-change tilemap walk), terrain auto-off below z7, 100 ms slider throttle. Evidence in `docs/e2e/`.

### Bug: 2014–2026 Timeline Slider Does Not Visually Swap Tiles on the 3D Globe
**Repro reported by user:** Jump to `Queen Creek, AZ` (a city with massive residential buildout since 2014) and scrub `#globe-timeline-slider` across `2014 → 2026`. The date badge and coordinate HUD update (`WB 2014-12-30` etc.), **but the satellite imagery on the 3D globe does not visually update.**

### Verified Ground-Truth Diagnosis
1. **Esri Wayback tiles ARE valid and distinct for Queen Creek, AZ** (verified directly via HTTP at `z=14, x=3111, y=6585`):
   - `2014-12-30` (`rid=5844`): `HTTP 200`, `19,955 B`
   - `2018-12-14` (`rid=23448`): `HTTP 200`, `34,908 B`
   - `2022-12-14` (`rid=45134`): `HTTP 200`, `26,999 B`
   - `2026-12-17` (`rid=12718`): `HTTP 200`, `25,045 B`
2. **Root Cause in `web/src/App.tsx` (`applyWaybackRasterInPlace`, lines ~640–710):**
   - `applyWaybackRasterInPlace()` checks `if (!map.isStyleLoaded() || !map.getLayer('wayback-raster')) return;`. In MapLibre GL JS v5, `map.isStyleLoaded()` returns `false` whenever *any* source (such as `aws-terrarium` DEM or `openfreemap` vector tiles) has in-flight tiles, causing the in-place swap to silently bail out or defer onto a `styledata` event that also fires while tiles are still loading.
   - Furthermore, when MapLibre GL v5 has `style.terrain` enabled, raster layers are draped onto cached 3D terrain render-to-texture tiles (`SourceCache` / `Terrain`). Dynamically adding a new `wayback-yr-*` layer on top of `wayback-raster` does not reliably invalidate the terrain drape cache across all zoom levels.
3. **Recommended Fix Strategy for Next Session:**
   - Replace `addSource`/`addLayer` stacking with **MapLibre GL v5's native `(map.getSource('wayback-imagery') as maplibregl.RasterTileSource).setTiles([tileUrl])`** (and test with `terrain` ON and OFF in headless Chromium / Playwright!).
   - Do **not** gate `setTiles()` on `map.isStyleLoaded()` — check `map.getSource('wayback-imagery')` directly (wait on `map.once('load', ...)` only if the source isn't created yet).
   - Also note: for Esri Wayback specifically, the Wayback release archive contains **200 releases (2014–2026)**, and Esri publishes a **local-changes metadata API** (`wayback.maptiles.arcgis.com` / `metadata.maptiles.arcgis.com` or `waybackconfig.json` release IDs) that tells you which exact Wayback release actually changed imagery at a given `(lat, lon, z)`! Integrating Esri's local-change detection (similar to how Esri's official Wayback app filters "Only versions with local changes") would be a massive UX upgrade so every tick on the slider guarantees a real imagery change at the user's current viewport.
   - Verify visually with Playwright screenshots of Queen Creek, AZ (`33.2487, -111.6343`, `z=14.5`) at `2014`, `2018`, and `2026` — comparing pixel diffs (`canvas` / PNG diff) to prove the imagery actually changed on screen!

---

## 3. Secondary Improvements Queued for Next Sessions
1. **Rendering & Zoom-Out Speed Polish (Continued):**
   - Commit `cb1b008` already fixed the biggest bottlenecks (removed darkened `terrain-hillshade`, capped Terrarium DEM to `maxzoom: 11`, capped reference labels to `maxzoom: 10`, raised OpenFreeMap vector `minzoom` to `12–13`, unlocked `24` parallel tile streams, enabled `cancelPendingTileRequestsWhileZooming: true`, eliminated 60fps React re-renders via direct DOM `coordHudRef`, memoized panels, and split Vite vendor chunks).
   - **Next speed ideas to explore:**
     - Test disabling `style.terrain` automatically below `z=6` (flat smooth globe at planetary zoom, auto-enable 3D DEM terrain when zooming in past `z=7` — removes 100% of DEM overhead during global spin/zoom!).
     - Inspect Deck.gl `MapboxOverlay({ interleaved: false })` vs `interleaved: true` or conditionally skipping `GeoJsonLayer` / `ScatterplotLayer` picking while dragging/zooming (`picking` during mouse drag costs GPU readback).
     - Cache the 13 annual Wayback layers or use `setTiles()` with debounced slider input (`80–120ms` debounce on drag, immediate on `pointerup` / tick click) so rapid dragging doesn't flood tile requests.
2. **Higher Per-AOI Visual & Data Detail:**
   - Replace or supplement flat OpenFreeMap extruded boxes with **Overture Maps 3D Buildings (PMTiles)** or **richer per-building hover/click inspection** (`map.queryRenderedFeatures` on `buildings-3d` to show building height, class, name, footprint area on hover/click!).
   - Allow **on-demand live Sentinel-2 / Copernicus DEM / Overpass querying** for any searched custom target (not just the 10 pre-baked benchmark AOIs), or let a Colab/GitHub Actions workflow add new AOIs cleanly to the registry.
   - Add an **interactive distance / area measurement tool** directly on the 3D globe (classic Foundry Gaia capability).
3. **Sync Updated Evidence Packets back to Google Drive** (optional):
   - Local `data/evidence_packets/*.json` were enriched with 7-year Sentinel-2 frames and real Copernicus DEM 30m profiles; Drive folder `02_Validation_Benchmarks/evidence_packets/` (`1Cp8hPL5tgt5AtkS4UIO-DvL9yqEKmNjR`) still holds the earlier pass.

---

## 4. Architecture & Codebase Map

### Repository Layout (`/home/antigravity/strategic-facility-observatory`)
```text
├── .github/workflows/
│   ├── ci.yml                              # Python pytest + ruff + JSON schema check + Web tsc/vite build
│   └── deploy-pages.yml                    # Builds web/ with VITE_BASE_PATH and deploys to GitHub Pages
├── schemas/
│   ├── aoi_registry.schema.json            # GeoJSON FeatureCollection schema for benchmark AOIs
│   └── evidence_packet.schema.json         # Strict schema for Evidence Packets
├── src/observatory/
│   ├── config.py, registry.py, packet_builder.py
│   ├── feeds/                              # 9 open-data clients (CDSE STAC, Earth Search, ASF Vertex,
│   │                                       # FIRMS, VIIRS NTL, USGS Quakes, OpenSky, Cop DEM, OSM Overpass)
│   ├── gates/                              # 6 deterministic false-positive rejection gates:
│   │                                       # orbit_split.py, masks.py, seasonal_zscore.py
│   ├── ingest_drive.py                     # Idempotent Drive reference feed ingestion -> Evidence Packets
│   ├── chip_extractor.py                   # Sentinel-2 baseline/latest/diff chip generator (uses rasterio)
│   ├── timeseries_extractor.py             # 7-year (2020-2026) S2 L2A band + Cop DEM GLO-30 extractor (rasterio)
│   └── global_intel_builder.py             # 13-yr Wayback manifest, 99 S2 ΔNDBI/ΔNDVI change polygons,
│                                           # 26-site Global Catalog, OSM inventories, maritime corridors,
│                                           # live USGS/EONET snapshot (uses rasterio)
├── tests/                                  # 18 passing pytest tests (NO rasterio import — CI installs .[dev])
├── notebooks/colab_benchmark_runner.ipynb  # Reproducible Colab runner (also in Drive)
├── data/
│   ├── aoi_registry_starter.geojson        # 10 benchmark AOIs (6 positive + 4 hard-negative calibration sites)
│   ├── evidence_packets/                   # 10 packets + index.json (6 TP, 0 FP, 4 TN, 0 FN; 100% P/R)
│   ├── reference_feeds/                    # 7 ingested Drive feeds + real_timeseries_10aois.json
│   ├── sample_chips/                       # Baseline/latest/diff WebP chips for 10 benchmark AOIs
│   ├── timeseries_chips/                   # 70 real Sentinel-2 L2A WebP frames (7 yrs × 10 AOIs, ~2.4 MB)
│   └── map_layers/                         # Compact frontend layers (~1 MB total):
│       ├── wayback_releases.json           # 13 annual Esri World Imagery Wayback URLs (2014–2026)
│       ├── s2_change_polygons.geojson      # 99 real 2020->2026 S2 ΔNDBI & ΔNDVI vector polygons
│       ├── global_facilities_catalog.json  # 26 global sites (10 benchmark + 16 global horizon) + OSM counts
│       ├── aoi_structures_summary.json     # Per-site OSM structural inventories & clickable landmarks
│       ├── global_corridors.json           # 10 maritime chokepoints + 11 geodesic corridors
│       ├── global_live_snapshot.json       # 1,500 USGS M2.5+ 30d quakes + 129 NASA EONET live events
│       ├── usgs_quakes_layer.json          # 1,940 12-month AOI-local USGS earthquakes
│       └── osm_features_layer.json         # 210 AOI-local OSM features
└── web/
    ├── index.html                          # CDN preconnects (Esri, OpenFreeMap, AWS, Wayback)
    ├── vite.config.ts                      # Dynamic VITE_BASE_PATH + vendor manualChunks (maplibre/deckgl/react)
    ├── scripts/sync-data.mjs               # Syncs ../data/ -> web/public/data/ (gitignored) on every build
    └── src/
        ├── App.tsx                         # MapLibre GL v5 3D Globe + Dual-Canvas Split Curtain + Deck.gl stack
        ├── types.ts                        # Complete TypeScript data contracts
        ├── styles.css                      # Docked 100vh dark graphite Foundry workstation theme
        └── components/
            ├── FeedHealthBar.tsx           # 40px top bar + ArcGIS World Geocoder / lat-lon omnibox + Feeds popover
            ├── AoiSidebar.tsx              # 26-site explorer + 8 3D/planetary layer toggles w/ inline color swatches
            ├── EvidenceDrawer.tsx          # 4-tab benchmark dossier + Global Horizon / Custom Recon dossier
            ├── MapLegend.tsx               # Collapsible dynamic SVG map legend
            ├── HoverTooltip.tsx            # Pointer-following edge-clamped hover tooltip card
            ├── PortfolioMatrix.tsx         # Sortable 26-site cross-facility table + CSV export
            └── SignalAnalytics.tsx         # KPIs, 2020-2026 ΔNDBI curves, Cop DEM slope audit, hard-neg attribution
```

---

## 5. Data Sources & Endpoint Notes (All `\$0`, Zero API Keys, CORS Verified)
| Data Layer | Endpoint / Source | CORS | Notes |
|---|---|---|---|
| **Current 2026 0.3m Satellite** | `server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` | `*` | Fastest global CDN; used for `2026` |
| **2014–2025 0.3m Historical** | `wayback.maptiles.arcgis.com/.../tile/{rid}/{z}/{y}/{x}` (manifest from `s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json`) | `*` | 200 total releases; 13 annual selected in `wayback_releases.json` |
| **Global 3D Buildings & Vectors** | `https://tiles.openfreemap.org/planet` (`building`, `aeroway`, `transportation`) | `*` | Requires non-default `User-Agent` from Python scripts; works directly in browser |
| **3D Elevation Terrain** | `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` | `*` | Capped at `maxzoom: 11` for speed (tiles are 80–113 KB each) |
| **Live Global Seismic (30d)** | `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_month.geojson` | `*` | Refreshed live in browser + cached fallback snapshot |
| **Live Planetary Events** | `https://eonet.gsfc.nasa.gov/api/v3/events/geojson?status=open&limit=120` | `*` | Wildfires, volcanoes, severe storms, sea ice |
| **Global Nighttime Lights** | `gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png` | `*` | Toggleable overlay |
| **Global Search / Geocoder** | `geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates` | Echoes `Origin` | Nominatim & Photon returned HTTP 403 for browser `Origin`; ArcGIS World Geocoder works cleanly |
| **Sentinel-2 L2A COGs** | `earth-search.aws.element84.com/v1` (`sentinel-cogs.s3.us-west-2.amazonaws.com`) | `*` | Used by Python extractors via HTTP range reads (`AWS_NO_SIGN_REQUEST=YES`) |
| **Copernicus DEM GLO-30** | `copernicus-dem-30m.s3.eu-central-1.amazonaws.com` | `*` | Direct public S3 COGs |
| **Overpass OSM Mirror** | `https://maps.mail.ru/osm/tools/overpass/api/interpreter` | `*` | Fallback when `overpass-api.de` is unreachable |

---

## 6. Build, Test, & Deploy Commands

### Python Pipeline & Tests
```bash
# Install dev deps (CI runs without [geo]/rasterio, so NEVER import rasterio in ingest_drive.py or tests/)
pip install -e ".[dev]"
pytest -v
ruff check src tests

# Optional geo extractors (requires rasterio & pyproj)
pip install -e ".[geo]"
python3 -m observatory.timeseries_extractor     # Re-extract 70 S2 frames + Cop DEM profiles
python3 -m observatory.global_intel_builder     # Re-extract Wayback manifest, 99 S2 polygons, 26-site catalog
python3 -m observatory.ingest_drive             # Re-fuse all evidence packets
```

### Frontend Dev & Build
```bash
cd web
npm install
npm run dev          # Local dev server (runs sync-data first via npm run sync-data if needed)
npm run build        # Runs sync-data.mjs -> tsc --noEmit -> vite build
npm run preview      # Preview production bundle locally
```

### Deployment
- Pushing to `main` automatically runs:
  1. **CI** (`.github/workflows/ci.yml`): Ruff, JSON Schema validation on registry + all 10 packets, `pytest` (18 tests), and `tsc --noEmit && vite build`.
  2. **Deploy Pages** (`.github/workflows/deploy-pages.yml`): Builds with `VITE_BASE_PATH=/strategic-facility-observatory/` and publishes to `https://conficked.github.io/strategic-facility-observatory/`.

---

## 7. Google Drive Reference IDs (For Context)
- Root Folder (`Strategic Facility Observatory/`): `1A1rZGnMWTupulVMuqvy26aVSPh4KeYtV`
- `00_Specs_and_Handoff/`: `1Wbbdbfbmwh8gDk83NLasr6rMAx0Cwj1Q` (`ANTIGRAVITY_KICKOFF.md`: `1Oehu_PREUTU544RAKIzXo8uvyYInXobHmq8cswRdMog`, Sheet `AOI_and_Feed_Registry`: `1R0E3_oOEUEoVum_qZnVops6CBKcVloMQ6L552AwfGLA`)
- `01_AOI_Registry/`: `1QpVXMT5stCFI5SvTK9-9U3c_hiecvfE2`
- `02_Validation_Benchmarks/`: `16HYl7RjQZugSOY17BfCy6q9E0mUJS1GC` (`evidence_packets/`: `1Cp8hPL5tgt5AtkS4UIO-DvL9yqEKmNjR`, `colab_benchmark_runner.ipynb`: `1C0oRkaYAlYP2Ir2eUq5UDTgXk08qmjfh`)
- `03_Reference_Feeds/`: `1t1xeKA7Z_eu4X64q-APEcz_3_UJeM8yS` (all 7 live feeds already ingested into `data/reference_feeds/`)
- `04_Sample_Chips_and_Reports/`: `1fpCxvsLlHN9-85XGZBIt-1TBIcy5P5L4`

---

## 8. Suggested First Prompt for a Fresh Claude Session
> Read `HANDOFF.md` in this repo (`conficked/strategic-facility-observatory`). Start by fixing Section 2 ("2014–2026 Timeline Slider Does Not Visually Swap Tiles on the 3D Globe") using MapLibre GL v5's `RasterTileSource.setTiles()` (and verifying with a real headless browser visual pixel-diff test over Queen Creek, AZ `33.2487, -111.6343` at `2014`, `2018`, and `2026` with 3D terrain enabled). Then integrate Esri Wayback's local-change release detection and auto-toggle 3D DEM terrain below zoom 7 for ultra-fast global zoom/pan.
