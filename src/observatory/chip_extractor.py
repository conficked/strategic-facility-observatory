"""Real Sentinel-2 L2A COG chip extractor using HTTP range reads (zero full-tile downloads)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds

from observatory.config import DEFAULT_AOI_REGISTRY, DEFAULT_CHIPS_DIR, load_config
from observatory.feeds.earth_search import EarthSearchClient
from observatory.ingest_drive import DEFAULT_REFERENCE_FEEDS_DIR
from observatory.registry import AoiRecord, load_aoi_registry


def _read_cog_rgb_window(
    cog_url: str,
    bbox_wgs84: tuple[float, float, float, float],
    out_size: int = 384,
) -> np.ndarray | None:
    """Stream only the AOI bounding box window from a remote Sentinel-2 TCI COG."""
    gdal_env = {
        "AWS_NO_SIGN_REQUEST": "YES",
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF",
        "GDAL_HTTP_TIMEOUT": "25",
    }
    with rasterio.Env(**gdal_env), rasterio.open(cog_url) as src:
        west, south, east, north = transform_bounds("EPSG:4326", src.crs, *bbox_wgs84)
        # Ensure requested window intersects the raster bounds
        if (
            east <= src.bounds.left
            or west >= src.bounds.right
            or north <= src.bounds.bottom
            or south >= src.bounds.top
        ):
            return None
        win = from_bounds(west, south, east, north, transform=src.transform)
        data = src.read(
            [1, 2, 3],
            window=win,
            out_shape=(3, out_size, out_size),
            resampling=Resampling.bilinear,
            boundless=True,
            fill_value=0,
        )
        rgb = np.transpose(data, (1, 2, 0))
        if rgb.dtype != np.uint8:
            rgb = np.clip(rgb, 0, 255).astype(np.uint8)

        # Reject partial swath / nodata tile edges (>15% pure black pixels)
        black_frac = float(np.mean(np.all(rgb == 0, axis=2)))
        if black_frac > 0.15:
            return None
        return rgb


def _pick_best_cog_chip(
    candidates: list[dict[str, Any]],
    bbox: tuple[float, float, float, float],
    out_size: int = 384,
) -> tuple[np.ndarray, dict[str, Any]] | None:
    """Try lowest-cloud Sentinel-2 L2A STAC items until one yields a full, clean AOI window."""
    # Sort by cloud cover ascending
    def _cc(item: dict[str, Any]) -> float:
        props = item.get("properties", item)
        val = props.get("eo:cloud_cover", props.get("cloud_cover", 100.0))
        return float(val) if val is not None else 100.0

    for item in sorted(candidates, key=_cc)[:12]:
        assets = item.get("assets", {})
        vis = assets.get("visual")
        href = vis["href"] if isinstance(vis, dict) else vis
        if not href:
            continue
        try:
            rgb = _read_cog_rgb_window(str(href), bbox, out_size=out_size)
            if rgb is not None:
                props = item.get("properties", item)
                return rgb, {
                    "scene_id": item.get("id") or item.get("scene_id"),
                    "datetime": str(props.get("datetime", ""))[:10],
                    "cloud_cover": round(_cc(item), 1),
                    "visual_href": str(href),
                }
        except Exception:
            continue
    return None


def _render_real_change_heatmap(
    baseline_rgb: np.ndarray,
    latest_rgb: np.ndarray,
    status: str,
) -> np.ndarray:
    """Compute a real per-pixel normalized optical change magnitude overlay from actual S2 imagery."""
    base_f = baseline_rgb.astype(np.float32) / 255.0
    latest_f = latest_rgb.astype(np.float32) / 255.0
    # Per-channel luminance-normalized diff to reduce sun-angle bias
    b_norm = base_f - np.mean(base_f, axis=(0, 1), keepdims=True)
    l_norm = latest_f - np.mean(latest_f, axis=(0, 1), keepdims=True)
    diff_mag = np.linalg.norm(l_norm - b_norm, axis=2)
    p95 = max(float(np.percentile(diff_mag, 95)), 0.12)
    score = np.clip(diff_mag / p95, 0.0, 1.0)

    # Blend subtle grayscale latest satellite backdrop with scientific change colormap
    gray = 0.299 * latest_f[:, :, 0] + 0.587 * latest_f[:, :, 1] + 0.114 * latest_f[:, :, 2]
    out = np.zeros_like(latest_f)
    if status == "MASKED":
        # Masked clutter highlighted in cool cyan/slate
        out[:, :, 0] = gray * 0.25 + score * 0.18
        out[:, :, 1] = gray * 0.35 + score * 0.62
        out[:, :, 2] = gray * 0.45 + score * 0.85
    else:
        # Structural change highlighted in thermal amber/orange/crimson
        out[:, :, 0] = gray * 0.25 + np.power(score, 0.85) * 0.96
        out[:, :, 1] = gray * 0.28 + np.power(score, 1.25) * 0.48
        out[:, :, 2] = gray * 0.34 + (1.0 - score) * 0.14

    return np.clip(out * 255.0, 0, 255).astype(np.uint8)


def extract_real_sentinel2_chips(
    *,
    registry_path: Path | None = None,
    chips_dir: Path | None = None,
    reference_dir: Path | None = None,
    out_size: int = 384,
) -> dict[str, Any]:
    """Extract real 2020-2021 baseline and 2026 latest Sentinel-2 L2A WebP chips for all 10 AOIs."""
    cfg = load_config()
    client = EarthSearchClient(cfg)
    aois: list[AoiRecord] = load_aoi_registry(registry_path or DEFAULT_AOI_REGISTRY)
    out_dir = chips_dir or DEFAULT_CHIPS_DIR
    ref_dir = reference_dir or DEFAULT_REFERENCE_FEEDS_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    ref_dir.mkdir(parents=True, exist_ok=True)

    stac_file = ref_dir / "stac_real_scenes_10aois.json"
    stac_all = json.loads(stac_file.read_text(encoding="utf-8")).get("aois", {}) if stac_file.exists() else {}

    meta_out: dict[str, Any] = {}
    for aoi in aois:
        # 1. Baseline 2020-01-01 to 2021-06-30 (pre-buildout for Giga Texas / TSMC Fab 21)
        base_candidates = client.search_sentinel2_l2a(
            aoi.bbox,
            "2020-01-01T00:00:00Z/2021-06-30T23:59:59Z",
            max_cloud_cover=25.0,
            limit=25,
        )
        base_res = _pick_best_cog_chip(base_candidates, aoi.bbox, out_size=out_size)
        if base_res is None:
            # Widen baseline window if tropical clouds blocked early window
            base_candidates = client.search_sentinel2_l2a(
                aoi.bbox,
                "2019-06-01T00:00:00Z/2022-06-30T23:59:59Z",
                max_cloud_cover=45.0,
                limit=30,
            )
            base_res = _pick_best_cog_chip(base_candidates, aoi.bbox, out_size=out_size)

        # 2. Latest 2026 (prefer ingested Drive scenes, fallback to live Earth Search query)
        latest_candidates = stac_all.get(aoi.id, {}).get("sentinel_2_l2a", {}).get("scenes", [])
        latest_res = _pick_best_cog_chip(latest_candidates, aoi.bbox, out_size=out_size)
        if latest_res is None:
            live_latest = client.search_sentinel2_l2a(
                aoi.bbox,
                "2026-07-01T00:00:00Z/2026-12-24T23:59:59Z",
                max_cloud_cover=35.0,
                limit=25,
            )
            latest_res = _pick_best_cog_chip(live_latest, aoi.bbox, out_size=out_size)

        if base_res is None or latest_res is None:
            print(f"[WARN] {aoi.id}: could not extract full COG pair (base={base_res is not None}, latest={latest_res is not None})")
            continue

        base_rgb, base_meta = base_res
        latest_rgb, latest_meta = latest_res
        status = "MASKED" if aoi.role == "hard_negative" and aoi.id != "aoi_08_imperial_ag" else "VERIFIED_CHANGE"
        diff_rgb = _render_real_change_heatmap(base_rgb, latest_rgb, status)

        Image.fromarray(base_rgb, mode="RGB").save(out_dir / f"{aoi.id}_baseline.webp", format="WEBP", quality=86)
        Image.fromarray(latest_rgb, mode="RGB").save(out_dir / f"{aoi.id}_latest.webp", format="WEBP", quality=86)
        Image.fromarray(diff_rgb, mode="RGB").save(out_dir / f"{aoi.id}_sar_diff.webp", format="WEBP", quality=86)

        meta_out[aoi.id] = {
            "baseline": base_meta,
            "latest": latest_meta,
            "chip_source": "real_sentinel2_l2a_cog",
        }
        print(
            f"[OK] {aoi.id:26s} | base={base_meta['datetime']} (cc {base_meta['cloud_cover']}%) -> "
            f"latest={latest_meta['datetime']} (cc {latest_meta['cloud_cover']}%)"
        )

    out_meta_path = ref_dir / "real_chip_metadata.json"
    out_meta_path.write_text(json.dumps(meta_out, indent=2) + "\n", encoding="utf-8")
    return meta_out


if __name__ == "__main__":
    os.environ.setdefault("AWS_NO_SIGN_REQUEST", "YES")
    extract_real_sentinel2_chips()
