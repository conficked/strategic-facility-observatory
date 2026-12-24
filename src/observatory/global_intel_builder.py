"""Global Strategic Observatory Intelligence & Vector Detail Extractor.

Builds high-resolution global and per-AOI spatial datasets for the 3D workstation:
1. Verified 13-year (2014-2026) Esri World Imagery Wayback sub-meter tile manifest.
2. Real Sentinel-2 L2A (2020 vs 2026) per-pixel ΔNDBI & ΔNDVI vector change polygons
   draped directly over crisp sub-meter 3D satellite imagery.
3. Expanded 26-site Global Strategic Facilities Catalog (10 validated benchmark AOIs +
   16 global horizon sites across 6 continents) with optimal 3D camera presets.
4. High-detail per-site OSM structural inventory (buildings, footprint area, aprons,
   runways, piers, dry docks, substations, rail spurs) from Overpass.
5. Global Strategic Maritime Chokepoints & geodesic logistics corridors.
6. Live snapshot of USGS Global M2.5+ 30-day seismicity and NASA EONET v3 global events.
"""

from __future__ import annotations

import json
import math
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from typing import Any

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import shapes
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds as window_from_bounds

from observatory.config import DATA_DIR, DEFAULT_AOI_REGISTRY
from observatory.registry import load_aoi_registry

MAP_LAYERS_DIR = DATA_DIR / "map_layers"
REFERENCE_FEEDS_DIR = DATA_DIR / "reference_feeds"
UA = "StrategicFacilityObservatory/2.0"

GDAL_ENV = {
    "AWS_NO_SIGN_REQUEST": "YES",
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF",
    "GDAL_HTTP_TIMEOUT": "25",
}


GLOBAL_HORIZON_SITES: list[dict[str, Any]] = [
    {
        "id": "gh_01_starbase",
        "name": "Starbase Orbital Launch Complex",
        "country": "United States",
        "region": "North America",
        "category": "spaceport",
        "tier": "global_horizon",
        "center_lat": 25.9972,
        "center_lon": -97.1561,
        "bbox": [-97.192, 25.978, -97.136, 26.012],
        "camera": {"zoom": 14.5, "pitch": 56, "bearing": -24},
        "compare_years": [2019, 2026],
        "summary": "High-cadence heavy-lift orbital launch and megabay production complex; rapid buildout from coastal flats since 2019.",
    },
    {
        "id": "gh_02_giga_berlin",
        "name": "Tesla Gigafactory Berlin-Brandenburg",
        "country": "Germany",
        "region": "Europe",
        "category": "industrial_buildout",
        "tier": "global_horizon",
        "center_lat": 52.3988,
        "center_lon": 13.7964,
        "bbox": [13.770, 52.384, 13.822, 52.412],
        "camera": {"zoom": 14.2, "pitch": 52, "bearing": 18},
        "compare_years": [2019, 2026],
        "summary": "Greenfield European EV & battery megafactory cleared from managed pine forest beginning early 2020 with rail freight spur.",
    },
    {
        "id": "gh_03_tsmc_fab18",
        "name": "TSMC Fab 18 (3nm/5nm)",
        "country": "Taiwan",
        "region": "Indo-Pacific",
        "category": "semiconductor_fab",
        "tier": "global_horizon",
        "center_lat": 23.1128,
        "center_lon": 120.2683,
        "bbox": [120.246, 23.098, 120.292, 23.128],
        "camera": {"zoom": 14.4, "pitch": 54, "bearing": -15},
        "compare_years": [2018, 2026],
        "summary": "Primary global leading-edge 5nm/3nm EUV logic fab campus in Southern Taiwan Science Park; multi-phase gigafab expansion.",
    },
    {
        "id": "gh_04_samsung_pyeongtaek",
        "name": "Samsung Pyeongtaek Megafab",
        "country": "South Korea",
        "region": "Indo-Pacific",
        "category": "semiconductor_fab",
        "tier": "global_horizon",
        "center_lat": 37.0398,
        "center_lon": 127.0615,
        "bbox": [127.038, 37.024, 127.086, 37.056],
        "camera": {"zoom": 14.1, "pitch": 55, "bearing": 22},
        "compare_years": [2017, 2026],
        "summary": "World's largest semiconductor manufacturing complex (P1–P4 cleanroom halls) with dedicated high-voltage substations.",
    },
    {
        "id": "gh_05_intel_ohio",
        "name": "Intel Ohio One Silicon Heartland",
        "country": "United States",
        "region": "North America",
        "category": "semiconductor_fab",
        "tier": "global_horizon",
        "center_lat": 40.1235,
        "center_lon": -82.7495,
        "bbox": [-82.778, 40.106, -82.720, 40.141],
        "camera": {"zoom": 14.0, "pitch": 50, "bearing": -12},
        "compare_years": [2021, 2026],
        "summary": "1,000-acre greenfield US semiconductor manufacturing site converted from agricultural parcels starting 2022.",
    },
    {
        "id": "gh_06_tuas_megaport",
        "name": "Singapore Tuas Mega Port",
        "country": "Singapore",
        "region": "Indo-Pacific",
        "category": "maritime_logistics",
        "tier": "global_horizon",
        "center_lat": 1.2515,
        "center_lon": 103.6215,
        "bbox": [103.586, 1.208, 103.658, 1.292],
        "camera": {"zoom": 12.8, "pitch": 52, "bearing": 28},
        "compare_years": [2018, 2026],
        "summary": "Massive automated deepwater container terminal built via multi-finger coastal land reclamation on the Malacca Strait.",
    },
    {
        "id": "gh_07_rotterdam_maasvlakte",
        "name": "Port of Rotterdam (Maasvlakte 2)",
        "country": "Netherlands",
        "region": "Europe",
        "category": "maritime_logistics",
        "tier": "global_horizon",
        "center_lat": 51.9582,
        "center_lon": 4.0205,
        "bbox": [3.955, 51.925, 4.085, 51.992],
        "camera": {"zoom": 12.9, "pitch": 50, "bearing": -18},
        "compare_years": [2016, 2026],
        "summary": "Europe's premier deepwater container, energy, and offshore-wind staging complex built into the North Sea.",
    },
    {
        "id": "gh_08_chancay_megaport",
        "name": "Chancay Deepwater Megaport",
        "country": "Peru",
        "region": "South America",
        "category": "maritime_logistics",
        "tier": "global_horizon",
        "center_lat": -11.5892,
        "center_lon": -77.2745,
        "bbox": [-77.302, -11.610, -77.246, -11.568],
        "camera": {"zoom": 14.0, "pitch": 55, "bearing": 35},
        "compare_years": [2020, 2026],
        "summary": "New South American Pacific deepwater container terminal and 2.7 km breakwater constructed from bare coastline since 2021.",
    },
    {
        "id": "gh_09_suez_expansion",
        "name": "Suez Canal Southern Bypass",
        "country": "Egypt",
        "region": "Middle East / Africa",
        "category": "maritime_logistics",
        "tier": "global_horizon",
        "center_lat": 30.1295,
        "center_lon": 32.5665,
        "bbox": [32.520, 30.085, 32.615, 30.175],
        "camera": {"zoom": 12.8, "pitch": 48, "bearing": -10},
        "compare_years": [2015, 2026],
        "summary": "Critical global maritime artery connecting the Red Sea and Mediterranean; dual-lane widening and southern sector dredging.",
    },
    {
        "id": "gh_10_yokosuka_naval",
        "name": "Yokosuka Naval Base",
        "country": "Japan",
        "region": "Indo-Pacific",
        "category": "maritime_shipyard",
        "tier": "global_horizon",
        "center_lat": 35.2915,
        "center_lon": 139.6712,
        "bbox": [139.650, 35.276, 139.694, 35.308],
        "camera": {"zoom": 14.6, "pitch": 56, "bearing": -30},
        "compare_years": [2018, 2026],
        "summary": "Primary Western Pacific carrier-capable dry-dock and naval maintenance complex on Tokyo Bay.",
    },
    {
        "id": "gh_11_al_udeid",
        "name": "Al Udeid Air Base",
        "country": "Qatar",
        "region": "Middle East / Africa",
        "category": "airbase_aviation",
        "tier": "global_horizon",
        "center_lat": 25.1173,
        "center_lon": 51.3150,
        "bbox": [51.275, 25.085, 51.355, 25.150],
        "camera": {"zoom": 13.4, "pitch": 50, "bearing": 14},
        "compare_years": [2018, 2026],
        "summary": "Dual-runway strategic aviation and regional air operations hub with expansive heavy-lift aprons and hardened shelters.",
    },
    {
        "id": "gh_12_vandenberg_sfb",
        "name": "Vandenberg Space Force Base",
        "country": "United States",
        "region": "North America",
        "category": "spaceport",
        "tier": "global_horizon",
        "center_lat": 34.7420,
        "center_lon": -120.5724,
        "bbox": [-120.625, 34.620, -120.515, 34.770],
        "camera": {"zoom": 13.3, "pitch": 54, "bearing": -22},
        "compare_years": [2018, 2026],
        "summary": "Primary US West Coast polar-orbit launch complex (SLC-4E / SLC-6) and long-runway aerospace test range.",
    },
    {
        "id": "gh_13_kourou_csg",
        "name": "Guiana Space Centre (Kourou)",
        "country": "French Guiana",
        "region": "South America",
        "category": "spaceport",
        "tier": "global_horizon",
        "center_lat": 5.2392,
        "center_lon": -52.7685,
        "bbox": [-52.810, 5.205, -52.735, 5.275],
        "camera": {"zoom": 13.6, "pitch": 52, "bearing": 16},
        "compare_years": [2018, 2026],
        "summary": "Equatorial European spaceport featuring the ELA-4 Ariane 6 launch complex, mobile gantry, and integration halls.",
    },
    {
        "id": "gh_14_neom_line",
        "name": "NEOM The Line Earthworks",
        "country": "Saudi Arabia",
        "region": "Middle East / Africa",
        "category": "mega_infrastructure",
        "tier": "global_horizon",
        "center_lat": 28.1065,
        "center_lon": 35.2915,
        "bbox": [35.220, 28.070, 35.365, 28.145],
        "camera": {"zoom": 12.7, "pitch": 56, "bearing": -18},
        "compare_years": [2021, 2026],
        "summary": "Linear desert mega-excavation, foundation trenching, and workforce staging corridors clearly visible across multi-year imagery.",
    },
    {
        "id": "gh_15_escondida_mine",
        "name": "Escondida Copper Mine",
        "country": "Chile",
        "region": "South America",
        "category": "critical_minerals",
        "tier": "global_horizon",
        "center_lat": -24.2695,
        "center_lon": -69.0715,
        "bbox": [-69.125, -24.315, -69.015, -24.225],
        "camera": {"zoom": 13.0, "pitch": 58, "bearing": 25},
        "compare_years": [2018, 2026],
        "summary": "World's highest-output copper mine at 3,100m elevation in the Atacama Desert; dramatic 3D terraced open-pit topography.",
    },
    {
        "id": "gh_16_plaquemines_lng",
        "name": "Plaquemines LNG Export Terminal",
        "country": "United States",
        "region": "North America",
        "category": "energy_lng",
        "tier": "global_horizon",
        "center_lat": 29.6075,
        "center_lon": -89.8985,
        "bbox": [-89.930, 29.588, -89.865, 29.628],
        "camera": {"zoom": 14.0, "pitch": 52, "bearing": -20},
        "compare_years": [2021, 2026],
        "summary": "20 MTPA Gulf Coast LNG liquefaction & marine export complex constructed rapidly along the Mississippi River since 2022.",
    },
]


MARITIME_CHOKEPOINTS: list[dict[str, Any]] = [
    {"id": "cp_hormuz", "name": "Strait of Hormuz", "lat": 26.566, "lon": 56.250, "volume": "~20M bbl/d oil & LNG"},
    {"id": "cp_malacca", "name": "Strait of Malacca", "lat": 2.500, "lon": 101.200, "volume": "~90k vessels/yr"},
    {"id": "cp_suez", "name": "Suez Canal", "lat": 30.455, "lon": 32.350, "volume": "~12% global trade"},
    {"id": "cp_bab", "name": "Bab el-Mandeb", "lat": 12.600, "lon": 43.330, "volume": "Red Sea–Indian Ocean gate"},
    {"id": "cp_panama", "name": "Panama Canal", "lat": 9.080, "lon": -79.680, "volume": "~5% global maritime trade"},
    {"id": "cp_taiwan", "name": "Taiwan Strait", "lat": 24.200, "lon": 119.500, "volume": "~48% global container fleet"},
    {"id": "cp_gibraltar", "name": "Strait of Gibraltar", "lat": 35.970, "lon": -5.500, "volume": "Atlantic–Mediterranean gate"},
    {"id": "cp_bosphorus", "name": "Turkish Straits", "lat": 41.120, "lon": 29.070, "volume": "Black Sea grain & energy"},
    {"id": "cp_giuk", "name": "GIUK Gap", "lat": 62.500, "lon": -15.000, "volume": "North Atlantic maritime corridor"},
    {"id": "cp_cape", "name": "Cape of Good Hope", "lat": -34.500, "lon": 18.470, "volume": "Primary Suez reroute corridor"},
]

GLOBAL_CORRIDOR_ARCS: list[dict[str, Any]] = [
    {"name": "Indo-Pacific → Europe (Suez)", "from": [103.62, 1.25], "to": [32.56, 30.13], "kind": "maritime"},
    {"name": "Suez → North Sea (Rotterdam)", "from": [32.56, 30.13], "to": [4.02, 51.96], "kind": "maritime"},
    {"name": "East Asia → Malacca", "from": [121.74, 31.35], "to": [103.62, 1.25], "kind": "maritime"},
    {"name": "Taiwan Semiconductor Corridor", "from": [120.27, 23.11], "to": [-112.16, 33.78], "kind": "supply"},
    {"name": "Trans-Pacific South (Chancay → Shanghai)", "from": [-77.27, -11.59], "to": [121.74, 31.35], "kind": "maritime"},
    {"name": "Gulf LNG → Europe", "from": [-89.90, 29.61], "to": [4.02, 51.96], "kind": "energy"},
    {"name": "Persian Gulf → Indo-Pacific Energy", "from": [56.25, 26.57], "to": [103.62, 1.25], "kind": "energy"},
    {"name": "Atlantic Naval Corridor", "from": [-76.44, 36.99], "to": [-5.50, 35.97], "kind": "maritime"},
    {"name": "Indian Ocean Logistics (Diego Garcia)", "from": [72.41, -7.31], "to": [56.25, 26.57], "kind": "aviation"},
    {"name": "Suez Reroute (Cape of Good Hope)", "from": [103.62, 1.25], "to": [18.47, -34.50], "kind": "maritime"},
    {"name": "Cape of Good Hope → Europe", "from": [18.47, -34.50], "to": [4.02, 51.96], "kind": "maritime"},
]


def _http_get_json(url: str, timeout: int = 20) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def build_wayback_manifest() -> dict[str, Any]:
    """Fetch Esri World Imagery Wayback config and select clean annual sub-meter releases 2014-2026."""
    wb = _http_get_json("https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json", timeout=20)
    by_yr: dict[int, list[tuple[str, str, str]]] = {}
    for rid, meta in wb.items():
        title = meta.get("itemTitle", "")
        m = re.search(r"(20\d\d-\d\d-\d\d)", title)
        if not m:
            continue
        dt = m.group(1)
        yr = int(dt[:4])
        if 2014 <= yr <= 2026:
            tmpl = meta.get("itemURL", "")
            # Convert Esri {level}/{row}/{col} to MapLibre {z}/{y}/{x}
            xyz = tmpl.replace("{level}", "{z}").replace("{row}", "{y}").replace("{col}", "{x}")
            by_yr.setdefault(yr, []).append((dt, str(rid), xyz))

    releases = []
    for yr in sorted(by_yr):
        by_yr[yr].sort(key=lambda x: x[0])
        # Choose late-year (highest date) release for each year
        dt, rid, xyz = by_yr[yr][-1]
        releases.append(
            {
                "year": yr,
                "date": dt,
                "release_id": rid,
                "tile_url": xyz,
                "release_count_in_year": len(by_yr[yr]),
            }
        )

    out = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "source": "Esri World Imagery Wayback (Maxar / Airbus / Earthstar Geographics)",
        "total_wayback_releases": len(wb),
        "annual_releases": releases,
    }
    (MAP_LAYERS_DIR / "wayback_releases.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return out


def _read_s2_band(url: str, bbox: tuple[float, float, float, float], size: int, resampling: Resampling) -> np.ndarray | None:
    with rasterio.Env(**GDAL_ENV), rasterio.open(url) as src:
        w, s, e, n = transform_bounds("EPSG:4326", src.crs, *bbox)
        if e <= src.bounds.left or w >= src.bounds.right or n <= src.bounds.bottom or s >= src.bounds.top:
            return None
        win = window_from_bounds(w, s, e, n, transform=src.transform)
        return src.read(1, window=win, out_shape=(size, size), resampling=resampling, boundless=True, fill_value=0)


def _fetch_s2_item_assets(scene_id: str) -> dict[str, str]:
    url = f"https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/{scene_id}"
    item = _http_get_json(url, timeout=15)
    assets = item.get("assets", {})
    out = {}
    for k in ("nir", "swir16", "red", "scl"):
        v = assets.get(k)
        if isinstance(v, dict) and v.get("href"):
            out[k] = v["href"]
    return out


def _polygon_area_ha(coords_ring: list[list[float]], center_lat: float) -> float:
    """Compute approximate geodesic polygon area in hectares via local equirectangular projection."""
    if len(coords_ring) < 3:
        return 0.0
    m_per_deg_lat = 111320.0
    m_per_deg_lon = 111320.0 * math.cos(math.radians(center_lat))
    xs = [c[0] * m_per_deg_lon for c in coords_ring]
    ys = [c[1] * m_per_deg_lat for c in coords_ring]
    area2 = 0.0
    for i in range(len(xs) - 1):
        area2 += xs[i] * ys[i + 1] - xs[i + 1] * ys[i]
    return abs(area2) * 0.5 / 10000.0


def _extract_aoi_change_polygons(aoi_id: str, aoi_name: str, bbox: tuple[float, float, float, float], center_lat: float, f0: dict[str, Any], f1: dict[str, Any]) -> list[dict[str, Any]]:
    """Compute real 2020->2026 ΔNDBI & ΔNDVI vector change polygons directly from Sentinel-2 L2A bands."""
    size = 160
    a0 = _fetch_s2_item_assets(f0["scene_id"])
    a1 = _fetch_s2_item_assets(f1["scene_id"])
    req_keys = ("nir", "swir16", "red", "scl")
    if not all(k in a0 for k in req_keys) or not all(k in a1 for k in req_keys):
        return []

    nir0 = _read_s2_band(a0["nir"], bbox, size, Resampling.bilinear)
    swir0 = _read_s2_band(a0["swir16"], bbox, size, Resampling.bilinear)
    red0 = _read_s2_band(a0["red"], bbox, size, Resampling.bilinear)
    scl0 = _read_s2_band(a0["scl"], bbox, size, Resampling.nearest)

    nir1 = _read_s2_band(a1["nir"], bbox, size, Resampling.bilinear)
    swir1 = _read_s2_band(a1["swir16"], bbox, size, Resampling.bilinear)
    red1 = _read_s2_band(a1["red"], bbox, size, Resampling.bilinear)
    scl1 = _read_s2_band(a1["scl"], bbox, size, Resampling.nearest)

    if any(x is None for x in (nir0, swir0, red0, scl0, nir1, swir1, red1, scl1)):
        return []

    assert nir0 is not None and swir0 is not None and red0 is not None and scl0 is not None
    assert nir1 is not None and swir1 is not None and red1 is not None and scl1 is not None

    # Valid clear land pixels (exclude clouds 3,8,9,10, snow 11, nodata 0,1)
    bad = {0, 1, 3, 8, 9, 10, 11}
    valid = (~np.isin(scl0, list(bad))) & (~np.isin(scl1, list(bad)))

    eps = 1e-6
    n0, s0, r0 = nir0.astype(np.float32), swir0.astype(np.float32), red0.astype(np.float32)
    n1, s1, r1 = nir1.astype(np.float32), swir1.astype(np.float32), red1.astype(np.float32)

    ndbi0 = (s0 - n0) / (s0 + n0 + eps)
    ndbi1 = (s1 - n1) / (s1 + n1 + eps)
    ndvi0 = (n0 - r0) / (n0 + r0 + eps)
    ndvi1 = (n1 - r1) / (n1 + r1 + eps)

    dndbi = np.where(valid, ndbi1 - ndbi0, 0.0)
    dndvi = np.where(valid, ndvi1 - ndvi0, 0.0)

    # Box blur 3x3 smoothing to eliminate isolated 1-pixel speckle
    def smooth3(arr: np.ndarray) -> np.ndarray:
        p = np.pad(arr, 1, mode="edge")
        return (
            p[:-2, :-2] + p[:-2, 1:-1] + p[:-2, 2:]
            + p[1:-1, :-2] + p[1:-1, 1:-1] + p[1:-1, 2:]
            + p[2:, :-2] + p[2:, 1:-1] + p[2:, 2:]
        ) / 9.0

    dndbi_s = smooth3(dndbi)
    dndvi_s = smooth3(dndvi)

    # Built-up / impervious expansion mask (ΔNDBI >= +0.16 and not pure snow/water)
    built_mask = (dndbi_s >= 0.16).astype(np.uint8)
    # Earthworks / vegetation clearing mask (ΔNDVI <= -0.28 and not already in built_mask)
    clear_mask = ((dndvi_s <= -0.28) & (built_mask == 0)).astype(np.uint8)

    w, s, e, n = bbox
    tf = transform_from_bounds(w, s, e, n, size, size)

    features: list[dict[str, Any]] = []
    for mask_arr, change_type, metric_arr in [
        (built_mask, "built_up_expansion", dndbi_s),
        (clear_mask, "earthworks_clearing", dndvi_s),
    ]:
        for geom, val in shapes(mask_arr, mask=mask_arr == 1, transform=tf):
            if val != 1:
                continue
            coords = geom.get("coordinates", [])
            if not coords:
                continue
            ring = coords[0]
            ha = _polygon_area_ha(ring, center_lat)
            if ha < 1.2:  # Filter tiny sub-hectare noise
                continue
            # Simplify coordinates to 5 decimal places (~1.1m precision) to keep GeoJSON compact
            clean_coords = [[[round(pt[0], 5), round(pt[1], 5)] for pt in r] for r in coords]
            # Approximate mean metric at polygon centroid
            lons = [pt[0] for pt in ring]
            lats = [pt[1] for pt in ring]
            clon = sum(lons) / len(lons)
            clat = sum(lats) / len(lats)
            col = min(size - 1, max(0, int((clon - w) / (e - w) * size)))
            row = min(size - 1, max(0, int((n - clat) / (n - s) * size)))
            peak_val = round(float(metric_arr[row, col]), 3)
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "aoi_id": aoi_id,
                        "aoi_name": aoi_name,
                        "change_type": change_type,
                        "area_ha": round(ha, 2),
                        "delta_value": peak_val,
                        "baseline_date": f0["date"],
                        "latest_date": f1["date"],
                        "baseline_scene": f0["scene_id"],
                        "latest_scene": f1["scene_id"],
                    },
                    "geometry": {"type": "Polygon", "coordinates": clean_coords},
                }
            )

    # Sort largest polygons first, keep top 18 per AOI for crisp clarity
    features.sort(key=lambda x: x["properties"]["area_ha"], reverse=True)
    return features[:18]


def build_s2_change_polygons() -> dict[str, Any]:
    """Generate real 2020->2026 Sentinel-2 structural change vector polygons for all 10 benchmark AOIs."""
    ts_data = json.loads((REFERENCE_FEEDS_DIR / "real_timeseries_10aois.json").read_text(encoding="utf-8"))
    aois = {a.id: a for a in load_aoi_registry(DEFAULT_AOI_REGISTRY)}
    all_features: list[dict[str, Any]] = []
    summary_by_aoi: dict[str, dict[str, Any]] = {}

    def _job(aoi_id: str) -> tuple[str, list[dict[str, Any]]]:
        entry = ts_data["aois"].get(aoi_id, {})
        frames = entry.get("frames", [])
        aoi = aois[aoi_id]
        if len(frames) < 2:
            return aoi_id, []
        feats = _extract_aoi_change_polygons(aoi_id, aoi.name, aoi.bbox, aoi.center_lat, frames[0], frames[-1])
        return aoi_id, feats

    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {pool.submit(_job, aid): aid for aid in aois}
        for fut in as_completed(futs):
            aid = futs[fut]
            try:
                _, feats = fut.result()
                all_features.extend(feats)
                built_ha = sum(f["properties"]["area_ha"] for f in feats if f["properties"]["change_type"] == "built_up_expansion")
                clear_ha = sum(f["properties"]["area_ha"] for f in feats if f["properties"]["change_type"] == "earthworks_clearing")
                summary_by_aoi[aid] = {
                    "polygon_count": len(feats),
                    "built_up_change_ha": round(built_ha, 2),
                    "clearing_change_ha": round(clear_ha, 2),
                    "total_change_ha": round(built_ha + clear_ha, 2),
                }
                print(f"  [S2 ΔPolygons] {aid}: {len(feats)} polygons ({built_ha:.1f} ha built-up, {clear_ha:.1f} ha clearing)")
            except Exception as exc:
                print(f"  [S2 ΔPolygons] {aid} WARN: {exc}")
                summary_by_aoi[aid] = {"polygon_count": 0, "built_up_change_ha": 0.0, "clearing_change_ha": 0.0, "total_change_ha": 0.0}

    fc = {
        "type": "FeatureCollection",
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "source": "Sentinel-2 L2A (B08/B11/B04/SCL) 2020->2026",
        "summary_by_aoi": summary_by_aoi,
        "features": all_features,
    }
    (MAP_LAYERS_DIR / "s2_change_polygons.geojson").write_text(json.dumps(fc), encoding="utf-8")
    return fc


def _query_overpass_summary(site_id: str, bbox: list[float]) -> dict[str, Any]:
    """Query fast Overpass mirror for structural breakdown inside an AOI bbox."""
    w, s, e, n = bbox
    q = f"""[out:json][timeout:18];
(
  way["building"]({s},{w},{n},{e});
  way["aeroway"]({s},{w},{n},{e});
  way["power"]({s},{w},{n},{e});
  way["railway"]({s},{w},{n},{e});
  way["man_made"]({s},{w},{n},{e});
  way["industrial"]({s},{w},{n},{e});
  way["landuse"~"industrial|military|quarry|port"]({s},{w},{n},{e});
);
out tags center;"""
    data = urllib.parse.urlencode({"data": q}).encode("utf-8")
    req = urllib.request.Request(
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
        data=data,
        headers={"User-Agent": UA},
    )
    with urllib.request.urlopen(req, timeout=22) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    els = payload.get("elements", [])
    counts = {
        "buildings": 0,
        "aeroways": 0,
        "power_nodes": 0,
        "rail_segments": 0,
        "man_made": 0,
        "industrial_zones": 0,
    }
    landmarks: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for el in els:
        tags = el.get("tags", {})
        if "building" in tags:
            counts["buildings"] += 1
        if "aeroway" in tags:
            counts["aeroways"] += 1
        if "power" in tags:
            counts["power_nodes"] += 1
        if "railway" in tags:
            counts["rail_segments"] += 1
        if "man_made" in tags:
            counts["man_made"] += 1
        if "industrial" in tags or tags.get("landuse") in {"industrial", "military", "quarry", "port"}:
            counts["industrial_zones"] += 1

        name = tags.get("name") or tags.get("name:en")
        center = el.get("center")
        if name and center and name not in seen_names and len(landmarks) < 8:
            seen_names.add(name)
            kind = (
                tags.get("aeroway")
                or tags.get("power")
                or tags.get("man_made")
                or tags.get("industrial")
                or tags.get("building")
                or tags.get("landuse")
                or "structure"
            )
            landmarks.append(
                {
                    "name": name,
                    "kind": str(kind),
                    "lat": round(float(center["lat"]), 5),
                    "lon": round(float(center["lon"]), 5),
                }
            )

    return {
        "site_id": site_id,
        "total_mapped_elements": len(els),
        "counts": counts,
        "named_landmarks": landmarks,
    }


def build_global_catalog_and_structures(change_summary: dict[str, Any]) -> dict[str, Any]:
    """Assemble the 26-site Global Strategic Facilities Catalog + Overpass structural summaries."""
    benchmark_aois = load_aoi_registry(DEFAULT_AOI_REGISTRY)
    sites: list[dict[str, Any]] = []

    region_map = {
        "Russia": "Europe / Eurasia",
        "British Indian Ocean Territory": "Indo-Pacific",
        "China": "Indo-Pacific",
        "United States": "North America",
    }

    for a in benchmark_aois:
        is_steep = a.id in {"aoi_07_bingham_mine", "aoi_10_donner_pass"}
        sites.append(
            {
                "id": a.id,
                "name": a.name,
                "country": a.country,
                "region": region_map.get(a.country, "Global"),
                "category": a.category,
                "tier": "benchmark_verified",
                "role": a.role,
                "center_lat": a.center_lat,
                "center_lon": a.center_lon,
                "bbox": list(a.bbox),
                "camera": {"zoom": 13.8 if not is_steep else 13.0, "pitch": 56 if is_steep else 48, "bearing": -18 if is_steep else 12},
                "compare_years": [2020, 2026],
                "summary": a.notes,
                "s2_change_summary": change_summary.get(a.id),
            }
        )

    for g in GLOBAL_HORIZON_SITES:
        sites.append(dict(g))

    # Fetch rich structural inventory via fast Overpass mirror (courteous sequential/small batch)
    structures: dict[str, Any] = {}
    for site in sites:
        sid = site["id"]
        try:
            st = _query_overpass_summary(sid, site["bbox"])
            structures[sid] = st
            site["structure_summary"] = st
            print(
                f"  [OSM 3D Inventory] {sid}: {st['total_mapped_elements']} elements "
                f"({st['counts']['buildings']} bldgs, {st['counts']['aeroways']} aero, {st['counts']['power_nodes']} pwr, {st['counts']['rail_segments']} rail)"
            )
        except Exception as exc:
            print(f"  [OSM 3D Inventory] {sid} fallback: {exc}")
            empty = {
                "site_id": sid,
                "total_mapped_elements": 0,
                "counts": {"buildings": 0, "aeroways": 0, "power_nodes": 0, "rail_segments": 0, "man_made": 0, "industrial_zones": 0},
                "named_landmarks": [],
            }
            structures[sid] = empty
            site["structure_summary"] = empty
        time.sleep(0.25)

    catalog = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "total_sites": len(sites),
        "benchmark_sites": len(benchmark_aois),
        "global_horizon_sites": len(GLOBAL_HORIZON_SITES),
        "sites": sites,
    }
    (MAP_LAYERS_DIR / "global_facilities_catalog.json").write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    (MAP_LAYERS_DIR / "aoi_structures_summary.json").write_text(json.dumps(structures, indent=2), encoding="utf-8")
    return catalog


def build_corridors_and_live_snapshot() -> None:
    """Export global maritime chokepoints/corridors + fresh live USGS/EONET planetary fallback snapshot."""
    corridors = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "chokepoints": MARITIME_CHOKEPOINTS,
        "arcs": GLOBAL_CORRIDOR_ARCS,
    }
    (MAP_LAYERS_DIR / "global_corridors.json").write_text(json.dumps(corridors, indent=2), encoding="utf-8")

    # Fetch fresh live global USGS M2.5+ 30d & NASA EONET open events for instant initial render + offline fallback
    usgs_pts: list[dict[str, Any]] = []
    try:
        usgs = _http_get_json("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_month.geojson", timeout=20)
        for feat in usgs.get("features", [])[:1500]:
            coords = feat.get("geometry", {}).get("coordinates", [])
            props = feat.get("properties", {})
            if len(coords) >= 3 and props.get("mag") is not None:
                usgs_pts.append(
                    {
                        "id": feat.get("id", ""),
                        "lon": round(float(coords[0]), 3),
                        "lat": round(float(coords[1]), 3),
                        "depth_km": round(float(coords[2]), 1),
                        "mag": round(float(props["mag"]), 1),
                        "place": str(props.get("place") or ""),
                        "time_ms": int(props.get("time") or 0),
                    }
                )
    except Exception as exc:
        print(f"  [Live Snapshot] USGS global warning: {exc}")

    eonet_pts: list[dict[str, Any]] = []
    try:
        eonet = _http_get_json("https://eonet.gsfc.nasa.gov/api/v3/events/geojson?status=open&limit=120", timeout=20)
        for feat in eonet.get("features", []):
            geom = feat.get("geometry") or {}
            props = feat.get("properties") or {}
            coords = geom.get("coordinates")
            if geom.get("type") == "Point" and isinstance(coords, list) and len(coords) >= 2:
                cats = props.get("categories") or []
                cat_title = cats[0].get("title", "Event") if cats else "Event"
                eonet_pts.append(
                    {
                        "id": str(props.get("id", "")),
                        "title": str(props.get("title", "")),
                        "category": str(cat_title),
                        "date": str(props.get("date", ""))[:10],
                        "lon": round(float(coords[0]), 3),
                        "lat": round(float(coords[1]), 3),
                    }
                )
    except Exception as exc:
        print(f"  [Live Snapshot] NASA EONET warning: {exc}")

    snap = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "usgs_global_count": len(usgs_pts),
        "eonet_global_count": len(eonet_pts),
        "usgs_global": usgs_pts,
        "eonet_global": eonet_pts,
    }
    (MAP_LAYERS_DIR / "global_live_snapshot.json").write_text(json.dumps(snap), encoding="utf-8")
    print(f"  [Live Snapshot] Saved {len(usgs_pts)} global USGS M2.5+ quakes + {len(eonet_pts)} NASA EONET events")


def main() -> None:
    MAP_LAYERS_DIR.mkdir(parents=True, exist_ok=True)
    print("1/4 Building 13-year Esri World Imagery Wayback sub-meter manifest...")
    wb = build_wayback_manifest()
    print(f"  Wayback annual releases ready: {wb['annual_releases'][0]['year']}..{wb['annual_releases'][-1]['year']} ({len(wb['annual_releases'])} yrs)")

    print("2/4 Extracting real Sentinel-2 L2A (2020->2026) vector ΔNDBI & ΔNDVI change polygons...")
    s2_fc = build_s2_change_polygons()
    print(f"  Total real S2 change polygons extracted: {len(s2_fc['features'])}")

    print("3/4 Building 26-site Global Strategic Facilities Catalog & OSM structural inventories...")
    cat = build_global_catalog_and_structures(s2_fc.get("summary_by_aoi", {}))
    print(f"  Catalog ready: {cat['total_sites']} global strategic sites")

    print("4/4 Exporting global maritime corridors & live planetary telemetry snapshot...")
    build_corridors_and_live_snapshot()
    print("Done.")


if __name__ == "__main__":
    main()
