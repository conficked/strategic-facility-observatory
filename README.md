# Strategic Facility Observatory (`$0`-Stack Tip-and-Cue)

A **$0-cost, reproducible, multi-sensor tip-and-cue monitoring pipeline** that detects persistent physical infrastructure changes across strategic facilities while deterministically rejecting seasonal, weather, orbit-geometry, agricultural, water-level, quarry, and snow false positives.

## Architecture & Concurrency Split

| Layer | Environment | Responsibilities |
| --- | --- | --- |
| **Repo, Pipeline, CI/CD & Verification UI** | **GitHub / Antigravity** | AOI registry schema, 9 verified open-data feed clients, 6 deterministic false-positive rejection gates, Evidence Packet builder, pytest/ruff CI, and zero-backend MapLibre GL + Deck.gl GitHub Pages viewer. |
| **Heavy Raster Batch Compute** | **Google Colab** | Multi-year Sentinel-1/2 COG extraction, ±30-day DOY climatology baselines per orbit, 10-AOI threshold sweeps, precision/recall scoreboard, and 256×256 WebP chip triad rendering (`notebooks/colab_benchmark_runner.ipynb`). |
| **Data & Handoff Hub** | **Google Drive** | `Strategic Facility Observatory/` workspace containing `01_AOI_Registry/aoi_registry_starter.geojson`, `02_Validation_Benchmarks/`, and `04_Sample_Chips_and_Reports/`. |

## 6 Deterministic False-Positive Rejection Gates

Every gate lives as a pure, unit-tested function in `src/observatory/gates/`:

1. **Orbit & Incidence Separation (`orbit_split.py`)** — Strictly groups Sentinel-1 scenes by `(orbit_direction, relative_orbit)` and incidence angle spread.
2. **Optical Cloud, Shadow, Haze & Snow Mask (`masks.py`)** — Masks Sentinel-2 L2A `SCL` classes `{0,1,2,3,7,8,9,10,11}`, requires `>= 70%` valid pixels, and hard-suppresses optical alerts when `NDSI > 0.40` snow fraction exceeds `15%` (rejects `aoi_10_donner_pass`).
3. **Water & Tidal Mask (`masks.py`)** — Computes `NDWI` frequency across the baseline stack and suppresses oscillating shoreline drawdown/tidal clutter (rejects `aoi_09_lake_mead`).
4. **Terrain Slope & Quarry Context (`masks.py`)** — Computes latitude-adjusted Copernicus DEM GLO-30 slope (`> 20°` layover/shadow flag) and cross-tags OSM `landuse=quarry` / `industrial=mine` polygons (rejects `aoi_07_bingham_mine`).
5. **Robust Seasonal Z-Score (`seasonal_zscore.py`)** — Compares against a ±30-day circular DOY baseline from prior years via median & MAD (`|Z_t| >= 3.0`), suppressing periodic crop cycles (rejects `aoi_08_imperial_ag`).
6. **Multi-Pass Persistence & Cross-Sensor Confirmation (`seasonal_zscore.py`)** — Holds single-pass spikes as `TRANSIENT_WATCH`; requires `>= 2` consecutive orbit-matched SAR passes OR `1 SAR + 1 optical/NTL/FIRMS` corroboration for `VERIFIED_CHANGE`.

## Verified 2026–2027 Open-Data Feeds

- **CDSE STAC (`cdse_stac.py`)**: Defaults to SFEOS STAC (`https://stac.opensearch.dataspace.copernicus.eu/v1`) ahead of the Jan 12, 2027 migration, configurable via `CDSE_STAC_URL`, with legacy fallback.
- **Earth Search v1/v2 (`earth_search.py`)**: Zero-auth AWS Open Data Sentinel-2 L2A & Copernicus DEM COG fallback.
- **ASF Vertex SAR (`asf_vertex.py`)**: 250 req/min rate throttle, `%20`-encoded closed lon-lat WKT polygons, free search + optional Earthdata Login download.
- **NASA FIRMS (`firms.py`)**: Area API with 5,000 transactions / 10-min tracking (`FIRMS_MAP_KEY`).
- **VIIRS Black Marble VNP46A2 v2.0 (`viirs_ntl.py`)**: Float radiance (no gas-flare saturation) filtered strictly to `Mandatory_Quality_Flag == 0`.
- **USGS ComCat (`usgs_quakes.py`)**: Mandatory `/count` preflight against the 20,000-event hard cap + 1 req/s serial throttle.
- **OpenSky Network (`opensky.py`)**: OAuth2 `client_credentials` Bearer auth (Basic Auth retired) with `X-Rate-Limit-Remaining` tracking.
- **Copernicus DEM GLO-30 (`cop_dem.py`)**: Unsigned S3 (`s3://copernicus-dem-30m/`, `eu-central-1`) tile resolver + latitude-adjusted slope calculation.
- **OSM Overpass (`osm_overpass.py`)**: Mandatory app-identifying `User-Agent` (April 2026 HTTP 406 compliance), SHA-256 disk cache, 30 s HTTP 429 backoff, and `overpass.private.coffee` mirror fallback.

## Quickstart

### Python Pipeline & Tests

```bash
pip install -e ".[dev]"
python -m observatory.packet_builder
pytest -v
ruff check src tests
```

### Static Verification Frontend (`web/`)

```bash
cd web
npm install
npm run dev       # local dev server
npm run build     # syncs data/ artifacts into public/data/ and emits static dist/
```

The static build publishes automatically to **GitHub Pages** via `.github/workflows/deploy-pages.yml` on pushes to `main`.
