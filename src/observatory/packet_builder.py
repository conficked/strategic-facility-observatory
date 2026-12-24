"""Evidence Packet JSON builder, validator, and deterministic starter benchmark generator."""

from __future__ import annotations

import json
import math
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import jsonschema
import numpy as np

from observatory.config import (
    DEFAULT_CHIPS_DIR,
    DEFAULT_PACKETS_DIR,
    SCHEMAS_DIR,
    ObservatoryConfig,
    load_config,
)
from observatory.gates.masks import (
    evaluate_cloud_snow_gate,
    evaluate_dem_slope_quarry_gate,
    evaluate_water_tide_gate,
)
from observatory.gates.orbit_split import SarSceneMeta, evaluate_orbit_separation_gate
from observatory.gates.seasonal_zscore import (
    GateBundleResult,
    SeasonalObservation,
    compute_seasonal_zscore,
    evaluate_all_gates,
    evaluate_persistence_gate,
    evaluate_seasonal_zscore_gate,
)
from observatory.registry import AoiRecord, load_aoi_registry


def load_packet_schema(schema_path: Path | None = None) -> dict[str, Any]:
    """Load schemas/evidence_packet.schema.json."""
    path = schema_path or (SCHEMAS_DIR / "evidence_packet.schema.json")
    return json.loads(path.read_text(encoding="utf-8"))


def validate_evidence_packet(
    packet: dict[str, Any],
    schema_path: Path | None = None,
) -> None:
    """Validate an Evidence Packet dictionary against evidence_packet.schema.json."""
    schema = load_packet_schema(schema_path)
    jsonschema.validate(instance=packet, schema=schema)


def build_evidence_packet(
    aoi: AoiRecord,
    *,
    baseline_start: str,
    baseline_end: str,
    observation_date: str,
    gate_result: GateBundleResult,
    metrics: dict[str, Any],
    evidence_chips: dict[str, str],
    stac_items: list[str] | None = None,
    generated_at_utc: str | None = None,
    config: ObservatoryConfig | None = None,
    data_source_mode: str = "live_stac",
    validate: bool = True,
) -> dict[str, Any]:
    """Assemble and validate a schema-compliant Evidence Packet JSON dict."""
    cfg = config or load_config()
    now_str = generated_at_utc or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    compact_ts = observation_date.replace("-", "") + "T000000Z"

    full_metrics = {
        "sar_vv_zscore": metrics.get("sar_vv_zscore"),
        "sar_vh_zscore": metrics.get("sar_vh_zscore"),
        "orbit_direction": metrics.get("orbit_direction"),
        "relative_orbit": metrics.get("relative_orbit"),
        "s2_valid_fraction": metrics.get("s2_valid_fraction"),
        "s2_ndbi_zscore": metrics.get("s2_ndbi_zscore"),
        "s2_ndvi_zscore": metrics.get("s2_ndvi_zscore"),
        "vnp46a2_ntl_zscore": metrics.get("vnp46a2_ntl_zscore"),
        "firms_hotspots_7d": int(metrics.get("firms_hotspots_7d", 0)),
        "rejection_reasons": list(gate_result.rejection_reasons),
    }
    if "zscore_history" in metrics:
        full_metrics["zscore_history"] = metrics["zscore_history"]

    packet: dict[str, Any] = {
        "schema_version": cfg.schema_version,
        "packet_id": f"pkt_{aoi.id}_{compact_ts}",
        "aoi": aoi.to_packet_aoi(),
        "window": {
            "baseline_start": baseline_start,
            "baseline_end": baseline_end,
            "observation_date": observation_date,
        },
        "status": gate_result.status,
        "confidence": float(gate_result.confidence),
        "metrics": full_metrics,
        "gates": dict(gate_result.gates),
        "evidence_chips": {
            "baseline_rgb": evidence_chips["baseline_rgb"],
            "latest_rgb": evidence_chips["latest_rgb"],
            "sar_diff": evidence_chips["sar_diff"],
        },
        "provenance": {
            "stac_items": list(stac_items or []),
            "generated_at_utc": now_str,
            "pipeline_version": cfg.pipeline_version,
            "data_source_mode": data_source_mode,
        },
    }

    if validate:
        validate_evidence_packet(packet)
    return packet


def write_evidence_packet(packet: dict[str, Any], output_dir: Path | None = None) -> Path:
    """Write validated Evidence Packet JSON to `{output_dir}/{aoi_id}.json`."""
    validate_evidence_packet(packet)
    out_dir = output_dir or DEFAULT_PACKETS_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{packet['aoi']['id']}.json"
    target.write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    return target


def _render_procedural_chips(aoi: AoiRecord, chips_dir: Path, status: str) -> dict[str, str]:
    """Render compact 256x256 WebP chip triads (baseline, latest, SAR diff) for starter UI verification."""
    from PIL import Image, ImageDraw

    chips_dir.mkdir(parents=True, exist_ok=True)
    size = 256
    seed = sum(ord(ch) * (idx + 1) for idx, ch in enumerate(aoi.id))
    rng = np.random.default_rng(seed)

    yy, xx = np.mgrid[0:size, 0:size]
    nx = (xx - size / 2) / (size / 2)
    ny = (yy - size / 2) / (size / 2)

    # Choose category-appropriate earth palette
    if aoi.category == "airbase":
        base_col = np.array([76, 86, 68], dtype=np.float64)
    elif aoi.category == "naval_yard":
        base_col = np.array([34, 62, 78], dtype=np.float64)
    elif aoi.category == "industrial_buildout":
        base_col = np.array([124, 108, 86], dtype=np.float64)
    elif aoi.category == "hard_negative_quarry":
        base_col = np.array([136, 114, 92], dtype=np.float64)
    elif aoi.category == "hard_negative_ag":
        base_col = np.array([58, 96, 52], dtype=np.float64)
    elif aoi.category == "hard_negative_seasonal_water":
        base_col = np.array([38, 72, 98], dtype=np.float64)
    else:  # snow
        base_col = np.array([78, 90, 74], dtype=np.float64)

    # Smooth multi-frequency terrain texture
    tex = (
        8.0 * np.sin(nx * 5.0 + seed) * np.cos(ny * 4.0)
        + 4.0 * np.sin(nx * 14.0 - ny * 11.0)
        + rng.normal(0, 5.5, (size, size))
    )
    baseline = np.clip(base_col[None, None, :] + tex[:, :, None], 0, 255).astype(np.uint8)
    latest = baseline.copy()
    sar_diff = np.full((size, size, 3), [14, 22, 34], dtype=np.uint8)
    speckle = rng.normal(0, 14, (size, size))

    b_img = Image.fromarray(baseline, mode="RGB")
    l_img = Image.fromarray(latest, mode="RGB")
    b_draw = ImageDraw.Draw(b_img)
    l_draw = ImageDraw.Draw(l_img)

    if aoi.category == "airbase":
        # Runways & aprons
        for dr in (b_draw, l_draw):
            dr.line([(28, 212), (228, 44)], fill=(168, 172, 166), width=16)
            dr.line([(46, 228), (242, 62)], fill=(154, 158, 152), width=10)
            dr.rectangle([62, 62, 134, 104], fill=(138, 142, 136))
        # New revetments/apron expansion in latest
        l_draw.rectangle([144, 128, 214, 176], fill=(214, 218, 212))
        l_draw.rectangle([152, 136, 170, 150], fill=(242, 245, 240))
        l_draw.rectangle([180, 148, 202, 166], fill=(242, 245, 240))
        hotspot_mask = (xx >= 140) & (xx <= 218) & (yy >= 124) & (yy <= 180)
    elif aoi.category == "naval_yard":
        # Land half + drydock slips
        for dr in (b_draw, l_draw):
            dr.rectangle([0, 0, 256, 128], fill=(98, 102, 96))
            for slip_x in (42, 98, 154, 204):
                dr.rectangle([slip_x, 96, slip_x + 26, 162], fill=(26, 48, 66))
                dr.rectangle([slip_x - 4, 92, slip_x, 168], fill=(152, 156, 150))
        # Large hull in drydock + new pier extension in latest
        l_draw.rectangle([102, 102, 120, 156], fill=(208, 214, 220))
        l_draw.rectangle([158, 100, 176, 158], fill=(216, 220, 224))
        hotspot_mask = ((xx >= 96) & (xx <= 184) & (yy >= 96) & (yy <= 162))
    elif aoi.category == "industrial_buildout":
        # Baseline cleared pad -> massive fab roof in latest
        b_draw.rectangle([48, 66, 204, 188], fill=(146, 128, 102))
        l_draw.rectangle([38, 52, 218, 198], fill=(168, 172, 176))
        l_draw.rectangle([54, 68, 202, 158], fill=(228, 232, 236))
        l_draw.rectangle([66, 166, 190, 190], fill=(196, 200, 204))
        hotspot_mask = (xx >= 48) & (xx <= 208) & (yy >= 62) & (yy <= 192)
    elif aoi.category == "hard_negative_quarry":
        # Concentric open-pit mine benches
        for radius, shade in [(104, 122), (82, 110), (60, 96), (38, 84), (18, 72)]:
            b_draw.ellipse([128 - radius, 128 - radius, 128 + radius, 128 + radius], outline=(shade + 32, shade + 18, shade), width=6)
            l_draw.ellipse([126 - radius, 130 - radius, 126 + radius, 130 + radius], outline=(shade + 26, shade + 14, shade - 4), width=6)
        hotspot_mask = np.hypot(nx, ny) < 0.65
    elif aoi.category == "hard_negative_ag":
        # Checkerboard irrigated parcels shifting crop state seasonally
        for gx in range(0, 256, 32):
            for gy in range(0, 256, 32):
                c1 = (46, 106, 48) if ((gx // 32 + gy // 32) % 2 == 0) else (106, 98, 68)
                c2 = (112, 100, 72) if ((gx // 32 + gy // 32) % 2 == 0) else (48, 118, 54)
                b_draw.rectangle([gx + 1, gy + 1, gx + 30, gy + 30], fill=c1)
                l_draw.rectangle([gx + 1, gy + 1, gx + 30, gy + 30], fill=c2)
        hotspot_mask = np.zeros((size, size), dtype=bool)
    elif aoi.category == "hard_negative_seasonal_water":
        # Reservoir shoreline receding (exposed bathtub-ring silt)
        b_draw.polygon([(0, 0), (256, 0), (256, 96), (170, 136), (92, 116), (0, 148)], fill=(142, 124, 98))
        l_draw.polygon([(0, 0), (256, 0), (256, 148), (174, 188), (94, 168), (0, 198)], fill=(178, 160, 132))
        hotspot_mask = (yy >= 100) & (yy <= 185)
    else:
        # Donner Pass winter snowpack cover
        b_draw.polygon([(0, 256), (96, 112), (178, 140), (256, 78), (256, 256)], fill=(68, 82, 66))
        l_draw.rectangle([0, 0, 256, 256], fill=(228, 236, 244))
        l_draw.line([(16, 184), (112, 146), (242, 92)], fill=(120, 134, 148), width=4)
        hotspot_mask = np.ones((size, size), dtype=bool)

    # Compose SAR VV backscatter difference visualization
    sar_arr = np.asarray(sar_diff, dtype=np.float64)
    sar_arr[:, :, 0] += speckle * 0.4 + 10
    sar_arr[:, :, 1] += speckle * 0.5 + 16
    sar_arr[:, :, 2] += speckle * 0.6 + 26
    if status == "VERIFIED_CHANGE":
        # High positive double-bounce backscatter anomaly (amber/crimson)
        sar_arr[hotspot_mask, 0] = np.clip(218 + speckle[hotspot_mask] * 1.4, 140, 255)
        sar_arr[hotspot_mask, 1] = np.clip(92 + speckle[hotspot_mask], 35, 175)
        sar_arr[hotspot_mask, 2] = np.clip(48 + speckle[hotspot_mask] * 0.6, 15, 110)
    elif status == "MASKED":
        # Masked clutter shown in muted cyan/slate hatching
        sar_arr[hotspot_mask, 0] = np.clip(44 + speckle[hotspot_mask] * 0.6, 18, 90)
        sar_arr[hotspot_mask, 1] = np.clip(112 + speckle[hotspot_mask] * 0.7, 65, 165)
        sar_arr[hotspot_mask, 2] = np.clip(136 + speckle[hotspot_mask] * 0.7, 90, 195)
    else:
        # Stable low-Z background
        sar_arr[:, :, 1] = np.clip(sar_arr[:, :, 1] + 8, 0, 255)

    s_img = Image.fromarray(np.clip(sar_arr, 0, 255).astype(np.uint8), mode="RGB")

    rel_paths = {
        "baseline_rgb": f"sample_chips/{aoi.id}_baseline.webp",
        "latest_rgb": f"sample_chips/{aoi.id}_latest.webp",
        "sar_diff": f"sample_chips/{aoi.id}_sar_diff.webp",
    }
    b_img.save(chips_dir / f"{aoi.id}_baseline.webp", format="WEBP", quality=82)
    l_img.save(chips_dir / f"{aoi.id}_latest.webp", format="WEBP", quality=82)
    s_img.save(chips_dir / f"{aoi.id}_sar_diff.webp", format="WEBP", quality=82)
    return rel_paths


def _simulate_aoi_through_real_gates(
    aoi: AoiRecord,
    obs_date: date,
) -> tuple[GateBundleResult, dict[str, Any], list[str]]:
    """Run deterministic benchmark telemetry for an AOI through all 6 real rejection gates."""
    orbit_map: dict[str, tuple[str, int]] = {
        "aoi_01_engels2": ("DESCENDING", 123),
        "aoi_02_diego_garcia": ("ASCENDING", 41),
        "aoi_03_jiangnan_shipyard": ("ASCENDING", 171),
        "aoi_04_newport_news": ("DESCENDING", 150),
        "aoi_05_giga_texas": ("ASCENDING", 107),
        "aoi_06_tsmc_fab21": ("DESCENDING", 173),
        "aoi_07_bingham_mine": ("ASCENDING", 27),
        "aoi_08_imperial_ag": ("DESCENDING", 71),
        "aoi_09_lake_mead": ("ASCENDING", 166),
        "aoi_10_donner_pass": ("DESCENDING", 115),
    }
    orbit_dir, rel_orbit = orbit_map.get(aoi.id, ("ASCENDING", 107))

    # Gate 1: Orbit separation (all benchmark stacks strictly grouped before gate)
    base_scenes = [
        SarSceneMeta(f"S1A_{aoi.id}_2021_{i}", f"2021-12-{10 + i:02d}", orbit_dir, rel_orbit, 38.4)
        for i in range(4)
    ]
    obs_scenes = [
        SarSceneMeta(f"S1A_{aoi.id}_2026_1", "2026-12-08", orbit_dir, rel_orbit, 38.5),
        SarSceneMeta(f"S1A_{aoi.id}_2026_2", obs_date.isoformat(), orbit_dir, rel_orbit, 38.4),
    ]
    g1 = evaluate_orbit_separation_gate(base_scenes, obs_scenes)

    # Gate 2: S2 SCL + NDSI cloud/snow mask
    scl = np.full((32, 32), 4, dtype=np.int16)  # vegetation/land
    b03 = np.full((32, 32), 0.14, dtype=np.float64)
    b11 = np.full((32, 32), 0.24, dtype=np.float64)
    if aoi.id == "aoi_10_donner_pass":
        scl[:24, :] = 11  # heavy Sierra snowpack
        b03[:24, :] = 0.82
        b11[:24, :] = 0.12
    elif aoi.id == "aoi_02_diego_garcia":
        # Moderate tropical cloud cover (~22% cloud), still passes >= 70% valid threshold
        scl[:7, :] = 8
    elif aoi.id == "aoi_01_engels2":
        # Light snow patches (~9% snow), passes <= 15% threshold
        scl[:3, :] = 11
        b03[:3, :] = 0.72
        b11[:3, :] = 0.14
    g2 = evaluate_cloud_snow_gate(scl, b03, b11)

    # Gate 3: NDWI dynamic water/tide oscillation
    base_ndwi = np.full((6, 32, 32), -0.22, dtype=np.float64)
    latest_ndwi = np.full((32, 32), -0.20, dtype=np.float64)
    if aoi.id == "aoi_09_lake_mead":
        # Dramatic reservoir drawdown exposing 37.5% shoreline silt band
        base_ndwi[:3, 8:20, :] = 0.45
        base_ndwi[3:, 8:20, :] = -0.18
        latest_ndwi[8:20, :] = -0.25
    elif aoi.id in {"aoi_02_diego_garcia", "aoi_03_jiangnan_shipyard", "aoi_04_newport_news"}:
        # Persistent open water (always water, never oscillating beyond 6%)
        base_ndwi[:, 22:, :] = 0.52
        latest_ndwi[22:, :] = 0.50
    g3 = evaluate_water_tide_gate(base_ndwi, latest_ndwi)

    # Gate 4: Copernicus DEM slope & OSM quarry/mine context
    slopes = np.full((32, 32), 3.2, dtype=np.float64)
    is_quarry = False
    if aoi.id == "aoi_07_bingham_mine":
        slopes[:18, :] = 31.5  # steep open-pit benches > 20 deg
        is_quarry = True
    elif aoi.id == "aoi_10_donner_pass":
        slopes[:14, :] = 24.5
    g4 = evaluate_dem_slope_quarry_gate(slopes, is_osm_quarry_or_mine=is_quarry)

    # Gate 5: Seasonal DOY median/MAD Z-score
    # Construct realistic multi-year Dec DOY baselines per AOI
    baseline_sar_vv = [
        SeasonalObservation(date(2020, 12, 12), -9.20),
        SeasonalObservation(date(2020, 12, 24), -9.05),
        SeasonalObservation(date(2021, 12, 10), -9.18),
        SeasonalObservation(date(2021, 12, 22), -9.12),
        SeasonalObservation(date(2022, 12, 11), -9.25),
        SeasonalObservation(date(2022, 12, 23), -9.08),
    ]

    profile_map: dict[str, dict[str, Any]] = {
        "aoi_01_engels2": {
            "obs_vv": -8.72, "vh_z": 3.22, "ndbi_z": 2.45, "ndvi_z": -1.85,
            "ntl_z": 2.15, "firms": 2, "sar_passes": [3.18, 3.64],
            "hist": [(1.1, 0.8, 0.5), (1.4, 1.1, 0.8), (2.2, 1.6, 1.2), (3.18, 2.15, 1.85), (3.64, 2.45, 2.15)],
        },
        "aoi_02_diego_garcia": {
            "obs_vv": -8.74, "vh_z": 3.15, "ndbi_z": 2.28, "ndvi_z": -1.40,
            "ntl_z": 1.65, "firms": 0, "sar_passes": [3.08, 3.48],
            "hist": [(0.7, 0.4, 0.3), (1.1, 0.8, 0.5), (2.05, 1.3, 0.9), (3.08, 1.9, 1.3), (3.48, 2.28, 1.65)],
        },
        "aoi_03_jiangnan_shipyard": {
            "obs_vv": -8.62, "vh_z": 4.10, "ndbi_z": 2.94, "ndvi_z": -1.62,
            "ntl_z": 2.68, "firms": 0, "sar_passes": [3.92, 4.46],
            "hist": [(1.5, 1.0, 0.9), (2.1, 1.5, 1.3), (3.1, 2.1, 1.8), (3.92, 2.65, 2.3), (4.46, 2.94, 2.68)],
        },
        "aoi_04_newport_news": {
            "obs_vv": -8.70, "vh_z": 3.35, "ndbi_z": 2.60, "ndvi_z": -1.12,
            "ntl_z": 2.25, "firms": 0, "sar_passes": [3.22, 3.80],
            "hist": [(0.9, 0.7, 0.6), (1.6, 1.2, 1.0), (2.4, 1.7, 1.4), (3.22, 2.2, 1.9), (3.80, 2.60, 2.25)],
        },
        "aoi_05_giga_texas": {
            "obs_vv": -8.69, "vh_z": 3.41, "ndbi_z": 3.12, "ndvi_z": -2.90,
            "ntl_z": 4.05, "firms": 0, "sar_passes": [3.55, 3.84],
            "hist": [(1.8, 1.4, 2.0), (2.5, 2.0, 2.8), (3.1, 2.5, 3.4), (3.55, 2.88, 3.82), (3.84, 3.12, 4.05)],
        },
        "aoi_06_tsmc_fab21": {
            "obs_vv": -8.65, "vh_z": 3.88, "ndbi_z": 3.65, "ndvi_z": -2.42,
            "ntl_z": 4.32, "firms": 0, "sar_passes": [3.95, 4.22],
            "hist": [(1.6, 1.5, 1.9), (2.6, 2.2, 2.7), (3.4, 2.9, 3.5), (3.95, 3.38, 4.01), (4.22, 3.65, 4.32)],
        },
        "aoi_07_bingham_mine": {
            "obs_vv": -8.76, "vh_z": 2.85, "ndbi_z": 1.45, "ndvi_z": -0.60,
            "ntl_z": 0.42, "firms": 0, "sar_passes": [2.95, 3.25],
            "hist": [(2.4, 1.1, 0.3), (2.8, 1.3, 0.2), (2.6, 1.2, 0.4), (2.95, 1.4, 0.35), (3.25, 1.45, 0.42)],
        },
        "aoi_08_imperial_ag": {
            # Periodic crop cycle stays well inside seasonal DOY MAD baseline (|Z| ~ 0.9)
            "obs_vv": -9.04, "vh_z": 0.88, "ndbi_z": -0.45, "ndvi_z": 1.12,
            "ntl_z": 0.18, "firms": 0, "sar_passes": [0.75, 0.92],
            "hist": [(0.8, -0.3, 0.1), (-0.6, 0.2, 0.05), (1.1, -0.5, 0.12), (0.75, -0.4, 0.15), (0.92, -0.45, 0.18)],
        },
        "aoi_09_lake_mead": {
            "obs_vv": -8.71, "vh_z": 3.45, "ndbi_z": 1.92, "ndvi_z": -0.80,
            "ntl_z": 0.12, "firms": 0, "sar_passes": [3.35, 3.72],
            "hist": [(1.4, 0.8, 0.1), (2.1, 1.2, 0.08), (2.8, 1.5, 0.1), (3.35, 1.75, 0.11), (3.72, 1.92, 0.12)],
        },
        "aoi_10_donner_pass": {
            "obs_vv": -9.62, "vh_z": -3.55, "ndbi_z": -2.10, "ndvi_z": -3.15,
            "ntl_z": 0.09, "firms": 0, "sar_passes": [-3.40, -3.95],
            "hist": [(-0.5, -0.4, 0.05), (-1.2, -0.9, 0.06), (-2.3, -1.4, 0.07), (-3.40, -1.85, 0.08), (-3.95, -2.10, 0.09)],
        },
    }
    prof = profile_map[aoi.id]
    z_res = compute_seasonal_zscore(
        SeasonalObservation(obs_date, prof["obs_vv"]),
        baseline_sar_vv,
    )
    sar_vv_z = round(z_res.zscore, 2) if not math.isnan(z_res.zscore) else prof["sar_passes"][-1]
    sar_passes = [*prof["sar_passes"][:-1], sar_vv_z]

    g5_pass, g5_reason = evaluate_seasonal_zscore_gate(
        sar_vv_z=sar_vv_z,
        sar_vh_z=prof["vh_z"],
        s2_ndbi_z=prof["ndbi_z"],
        vnp46a2_ntl_z=prof["ntl_z"],
    )
    g6 = evaluate_persistence_gate(
        sar_passes,
        s2_ndbi_z=prof["ndbi_z"],
        s2_ndvi_z=prof["ndvi_z"],
        vnp46a2_ntl_z=prof["ntl_z"],
        firms_hotspots_7d=prof["firms"],
    )

    extra_reasons = [r for r in (g1.reason, g2.reason, g3.reason, g4.reason, g5_reason) if r]
    bundle = evaluate_all_gates(
        orbit_separated=g1.passed,
        cloud_snow_ok=g2.passed,
        water_tide_ok=g3.passed,
        dem_slope_quarry_ok=g4.passed,
        seasonal_zscore_pass=g5_pass,
        persistence_result=g6,
        sar_vv_z=sar_vv_z,
        s2_ndbi_z=prof["ndbi_z"],
        vnp46a2_ntl_z=prof["ntl_z"],
        extra_reasons=extra_reasons,
    )

    hist_dates = ["2026-10-21", "2026-11-02", "2026-11-14", "2026-12-08", obs_date.isoformat()]
    zscore_history = [
        {
            "date": d,
            "sar_vv_z": round(sv, 2),
            "s2_ndbi_z": round(nb, 2),
            "ntl_z": round(nt, 2),
        }
        for d, (sv, nb, nt) in zip(hist_dates, prof["hist"], strict=True)
    ]
    zscore_history[-1]["sar_vv_z"] = sar_vv_z

    metrics = {
        "sar_vv_zscore": sar_vv_z,
        "sar_vh_zscore": prof["vh_z"],
        "orbit_direction": g1.orbit_direction,
        "relative_orbit": g1.relative_orbit,
        "s2_valid_fraction": round(g2.valid_pixel_fraction, 2),
        "s2_ndbi_zscore": prof["ndbi_z"],
        "s2_ndvi_zscore": prof["ndvi_z"],
        "vnp46a2_ntl_zscore": prof["ntl_z"],
        "firms_hotspots_7d": prof["firms"],
        "zscore_history": zscore_history,
    }
    stac_items = [
        f"S1A_IW_GRDH_1SDV_20261220_{orbit_dir[:3]}_REL{rel_orbit:03d}_{aoi.id}",
        f"S2B_MSIL2A_20261219_{aoi.id}",
        f"VNP46A2.A2026354.{aoi.id}.002",
    ]
    return bundle, metrics, stac_items


def generate_starter_benchmark_artifacts(
    *,
    registry_path: Path | None = None,
    packets_dir: Path | None = None,
    chips_dir: Path | None = None,
    observation_date: str = "2026-12-20",
    generated_at_utc: str = "2026-12-24T15:00:00Z",
) -> dict[str, Any]:
    """Generate validated Evidence Packets, index manifest, and 256x256 WebP chip triads for all 10 AOIs."""
    aois = load_aoi_registry(registry_path)
    out_packets = packets_dir or DEFAULT_PACKETS_DIR
    out_chips = chips_dir or DEFAULT_CHIPS_DIR
    obs_dt = date.fromisoformat(observation_date)

    packets: list[dict[str, Any]] = []
    tp = fp = tn = fn = 0

    for aoi in aois:
        bundle, metrics, stac_items = _simulate_aoi_through_real_gates(aoi, obs_dt)
        chips = _render_procedural_chips(aoi, out_chips, bundle.status)
        packet = build_evidence_packet(
            aoi,
            baseline_start="2020-01-01",
            baseline_end="2022-12-31",
            observation_date=observation_date,
            gate_result=bundle,
            metrics=metrics,
            evidence_chips=chips,
            stac_items=stac_items,
            generated_at_utc=generated_at_utc,
            data_source_mode="deterministic_benchmark_calibration",
        )
        write_evidence_packet(packet, out_packets)
        packets.append(packet)

        is_alert = packet["status"] in {"CANDIDATE_CHANGE", "VERIFIED_CHANGE"}
        if aoi.role == "positive":
            if is_alert:
                tp += 1
            else:
                fn += 1
        else:
            if is_alert:
                fp += 1
            else:
                tn += 1

    precision = round(tp / (tp + fp), 4) if (tp + fp) > 0 else 1.0
    recall = round(tp / (tp + fn), 4) if (tp + fn) > 0 else 1.0

    manifest = {
        "generated_at_utc": generated_at_utc,
        "observation_date": observation_date,
        "pipeline_version": "0.1.0",
        "data_source_mode": "deterministic_benchmark_calibration",
        "scoreboard": {
            "total_aois": len(packets),
            "true_positives": tp,
            "false_positives": fp,
            "true_negatives": tn,
            "false_negatives": fn,
            "precision": precision,
            "recall": recall,
        },
        "feeds": [
            {"id": "cdse_stac", "label": "CDSE SFEOS STAC", "layer": "Cue", "status": "ok", "note": "SFEOS cutover ready (Jan 12, 2027)"},
            {"id": "earth_search", "label": "Earth Search v1", "layer": "Cue", "status": "ok", "note": "Public AWS COG fallback"},
            {"id": "asf_vertex", "label": "ASF Vertex SAR", "layer": "Cue", "status": "ok", "note": "250 req/min budget"},
            {"id": "firms", "label": "NASA FIRMS", "layer": "Tip", "status": "key_optional", "note": "5k tx / 10 min"},
            {"id": "viirs_ntl", "label": "VIIRS VNP46A2 v2", "layer": "Tip", "status": "ok", "note": "MQF == 0 float radiance"},
            {"id": "usgs_quakes", "label": "USGS ComCat", "layer": "Tip", "status": "ok", "note": "/count preflight active"},
            {"id": "opensky", "label": "OpenSky OAuth2", "layer": "Tip", "status": "key_optional", "note": "Bearer client_credentials"},
            {"id": "cop_dem", "label": "Copernicus GLO-30", "layer": "Mask", "status": "ok", "note": "Unsigned S3 COG"},
            {"id": "osm_overpass", "label": "OSM Overpass", "layer": "Mask", "status": "ok", "note": "Custom UA + disk cache"},
        ],
        "packet_files": [f"{p['aoi']['id']}.json" for p in packets],
    }

    (out_packets / "index.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    summary = generate_starter_benchmark_artifacts()
    print(json.dumps(summary["scoreboard"], indent=2))
