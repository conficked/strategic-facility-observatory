"""Gates 2, 3, and 4: Optical cloud/snow (SCL+NDSI), dynamic water/tide (NDWI), and DEM slope/OSM quarry."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from observatory.config import GateThresholds

# Sentinel-2 L2A Scene Classification Layer (SCL) classes to mask out:
# 0=NoData, 1=Saturated/Defective, 2=Dark/CastShadow, 3=CloudShadow,
# 7=Unclassified/LowProbCloud, 8=CloudMediumProb, 9=CloudHighProb, 10=ThinCirrus, 11=Snow/Ice
SCL_MASKED_CLASSES = frozenset({0, 1, 2, 3, 7, 8, 9, 10, 11})
SCL_SNOW_CLASS = 11


@dataclass(frozen=True)
class CloudSnowGateResult:
    """Outcome of Gate 2 (optical cloud, shadow, haze, and snow mask)."""

    passed: bool
    valid_pixel_fraction: float
    snow_fraction: float
    valid_mask: np.ndarray
    reason: str | None = None


@dataclass(frozen=True)
class WaterTideGateResult:
    """Outcome of Gate 3 (dynamic water & tidal shoreline oscillation mask)."""

    passed: bool
    oscillating_water_fraction: float
    persistent_water_fraction: float
    stable_land_mask: np.ndarray
    reason: str | None = None


@dataclass(frozen=True)
class DemSlopeQuarryGateResult:
    """Outcome of Gate 4 (terrain slope & OSM quarry/mine extraction filter)."""

    passed: bool
    steep_pixel_fraction: float
    mean_slope_deg: float
    is_quarry_or_mine: bool
    reason: str | None = None


def compute_ndsi(green_b03: np.ndarray, swir_b11: np.ndarray, eps: float = 1e-6) -> np.ndarray:
    """Compute Normalized Difference Snow Index: (B03 - B11) / (B03 + B11)."""
    g = np.asarray(green_b03, dtype=np.float64)
    s = np.asarray(swir_b11, dtype=np.float64)
    return (g - s) / (g + s + eps)


def compute_ndwi(green_b03: np.ndarray, nir_b08: np.ndarray, eps: float = 1e-6) -> np.ndarray:
    """Compute McFeeters Normalized Difference Water Index: (B03 - B08) / (B03 + B08)."""
    g = np.asarray(green_b03, dtype=np.float64)
    n = np.asarray(nir_b08, dtype=np.float64)
    return (g - n) / (g + n + eps)


def evaluate_cloud_snow_gate(
    scl_band: np.ndarray,
    green_b03: np.ndarray | None = None,
    swir_b11: np.ndarray | None = None,
    *,
    thresholds: GateThresholds | None = None,
) -> CloudSnowGateResult:
    """Gate 2: Mask S2 SCL classes {0,1,2,3,7,8,9,10,11}, check >=70% valid & <=15% snow (NDSI)."""
    cfg = thresholds or GateThresholds()
    scl = np.asarray(scl_band)
    if scl.size == 0:
        return CloudSnowGateResult(
            passed=False,
            valid_pixel_fraction=0.0,
            snow_fraction=0.0,
            valid_mask=np.zeros_like(scl, dtype=bool),
            reason="Empty SCL array",
        )

    is_masked_scl = np.isin(scl, list(SCL_MASKED_CLASSES))
    scl_snow_mask = scl == SCL_SNOW_CLASS

    if green_b03 is not None and swir_b11 is not None:
        ndsi = compute_ndsi(green_b03, swir_b11)
        ndsi_snow_mask = ndsi > cfg.ndsi_snow_threshold
        snow_mask = scl_snow_mask | ndsi_snow_mask
    else:
        snow_mask = scl_snow_mask

    valid_mask = (~is_masked_scl) & (~snow_mask)
    valid_fraction = float(np.mean(valid_mask))
    snow_fraction = float(np.mean(snow_mask))

    if snow_fraction > cfg.max_snow_fraction:
        return CloudSnowGateResult(
            passed=False,
            valid_pixel_fraction=valid_fraction,
            snow_fraction=snow_fraction,
            valid_mask=valid_mask,
            reason=(
                f"Snow fraction {snow_fraction:.2%} exceeds limit "
                f"{cfg.max_snow_fraction:.0%} (hard snow suppression)"
            ),
        )

    if valid_fraction < cfg.min_s2_valid_fraction:
        return CloudSnowGateResult(
            passed=False,
            valid_pixel_fraction=valid_fraction,
            snow_fraction=snow_fraction,
            valid_mask=valid_mask,
            reason=(
                f"Valid optical pixel fraction {valid_fraction:.2%} below minimum "
                f"{cfg.min_s2_valid_fraction:.0%}"
            ),
        )

    return CloudSnowGateResult(
        passed=True,
        valid_pixel_fraction=valid_fraction,
        snow_fraction=snow_fraction,
        valid_mask=valid_mask,
        reason=None,
    )


def evaluate_water_tide_gate(
    baseline_ndwi_stack: np.ndarray,
    latest_ndwi: np.ndarray,
    *,
    thresholds: GateThresholds | None = None,
) -> WaterTideGateResult:
    """Gate 3: Mask pixels oscillating between water and land across baseline + latest NDWI.

    Catches reservoir drawdown (e.g., Lake Mead) and tidal shoreline variation.
    `baseline_ndwi_stack` has shape (T, H, W) and `latest_ndwi` has shape (H, W).
    """
    cfg = thresholds or GateThresholds()
    stack = np.asarray(baseline_ndwi_stack, dtype=np.float64)
    latest = np.asarray(latest_ndwi, dtype=np.float64)
    if stack.ndim != 3 or latest.ndim != 2 or stack.shape[1:] != latest.shape:
        raise ValueError(
            f"Expected baseline_ndwi_stack (T,H,W) and latest_ndwi (H,W); got {stack.shape} and {latest.shape}"
        )

    full_stack = np.concatenate([stack, latest[np.newaxis, :, :]], axis=0)
    water_bool = full_stack > cfg.ndwi_water_threshold
    water_freq = np.mean(water_bool, axis=0)

    # Pixels that flip between water and exposed silt/shoreline across the window
    oscillating_mask = (water_freq > 0.05) & (water_freq < 0.95)
    persistent_water_mask = water_freq >= 0.95
    stable_land_mask = water_freq <= 0.05

    osc_fraction = float(np.mean(oscillating_mask))
    persistent_fraction = float(np.mean(persistent_water_mask))

    if osc_fraction > cfg.max_water_oscillation_fraction:
        return WaterTideGateResult(
            passed=False,
            oscillating_water_fraction=osc_fraction,
            persistent_water_fraction=persistent_fraction,
            stable_land_mask=stable_land_mask,
            reason=(
                f"Oscillating water/shoreline pixel fraction {osc_fraction:.2%} exceeds "
                f"{cfg.max_water_oscillation_fraction:.0%} (drawdown/tidal clutter suppressed)"
            ),
        )

    return WaterTideGateResult(
        passed=True,
        oscillating_water_fraction=osc_fraction,
        persistent_water_fraction=persistent_fraction,
        stable_land_mask=stable_land_mask,
        reason=None,
    )


def evaluate_dem_slope_quarry_gate(
    slope_degrees: np.ndarray,
    *,
    is_osm_quarry_or_mine: bool = False,
    thresholds: GateThresholds | None = None,
) -> DemSlopeQuarryGateResult:
    """Gate 4: Suppress steep-terrain SAR layover (>20°) and active OSM quarry/mine sites."""
    cfg = thresholds or GateThresholds()
    slopes = np.asarray(slope_degrees, dtype=np.float64)
    if slopes.size == 0:
        return DemSlopeQuarryGateResult(
            passed=not is_osm_quarry_or_mine,
            steep_pixel_fraction=0.0,
            mean_slope_deg=0.0,
            is_quarry_or_mine=is_osm_quarry_or_mine,
            reason="OSM quarry/mine tag detected" if is_osm_quarry_or_mine else None,
        )

    steep_mask = slopes > cfg.max_dem_slope_degrees
    steep_fraction = float(np.mean(steep_mask))
    mean_slope = float(np.mean(slopes))

    reasons: list[str] = []
    if is_osm_quarry_or_mine:
        reasons.append("OSM landuse=quarry / industrial=mine context matched")
    if steep_fraction > cfg.max_steep_pixel_fraction:
        reasons.append(
            f"Steep terrain (slope > {cfg.max_dem_slope_degrees:.0f}°) covers "
            f"{steep_fraction:.2%} of AOI (SAR layover/shadow risk)"
        )

    return DemSlopeQuarryGateResult(
        passed=len(reasons) == 0,
        steep_pixel_fraction=steep_fraction,
        mean_slope_deg=mean_slope,
        is_quarry_or_mine=is_osm_quarry_or_mine,
        reason="; ".join(reasons) if reasons else None,
    )
