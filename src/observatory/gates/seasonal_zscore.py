"""Gates 5 & 6: Robust median/MAD seasonal DOY Z-score and multi-pass/cross-sensor persistence."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np

from observatory.config import GateThresholds


@dataclass(frozen=True)
class SeasonalObservation:
    """Single dated scalar metric observation (e.g., SAR VV dB, NDVI, NDBI, or VNP46A2 DNB)."""

    obs_date: date
    value: float


@dataclass(frozen=True)
class SeasonalZScoreResult:
    """Outcome of Gate 5 (robust ±30-day DOY median/MAD seasonal Z-score)."""

    passed: bool
    zscore: float
    baseline_median: float
    baseline_mad: float
    baseline_sample_count: int
    reason: str | None = None


@dataclass(frozen=True)
class PersistenceResult:
    """Outcome of Gate 6 (multi-pass SAR persistence or cross-sensor corroboration)."""

    passed: bool
    status: str  # NO_ALERT | TRANSIENT_WATCH | CANDIDATE_CHANGE | VERIFIED_CHANGE
    consecutive_sar_passes: int
    cross_sensor_corroborated: bool
    reason: str | None = None


@dataclass(frozen=True)
class GateBundleResult:
    """Unified output of all 6 rejection gates for Evidence Packet construction."""

    status: str  # NO_ALERT | TRANSIENT_WATCH | CANDIDATE_CHANGE | VERIFIED_CHANGE | MASKED
    confidence: float
    gates: dict[str, bool]
    rejection_reasons: list[str]


def doy_circular_distance(doy_a: int, doy_b: int, year_days: int = 366) -> int:
    """Shortest Day-of-Year distance wrapping cleanly across Dec 31 / Jan 1."""
    diff = abs(doy_a - doy_b)
    return min(diff, year_days - diff)


def compute_seasonal_zscore(
    observation: SeasonalObservation,
    baseline_observations: list[SeasonalObservation],
    *,
    thresholds: GateThresholds | None = None,
) -> SeasonalZScoreResult:
    """Compute robust seasonal Z-score against a ±30-day DOY climatological baseline.

    Z_t = (x_t - median(B_DOY)) / (1.4826 * MAD(B_DOY) + epsilon)
    """
    cfg = thresholds or GateThresholds()
    target_doy = observation.obs_date.timetuple().tm_yday

    matched_values = [
        b.value
        for b in baseline_observations
        if b.obs_date.year < observation.obs_date.year
        and doy_circular_distance(b.obs_date.timetuple().tm_yday, target_doy) <= cfg.doy_window_days
    ]

    if len(matched_values) < 3:
        return SeasonalZScoreResult(
            passed=False,
            zscore=0.0,
            baseline_median=float("nan"),
            baseline_mad=float("nan"),
            baseline_sample_count=len(matched_values),
            reason=f"Insufficient ±{cfg.doy_window_days}d DOY baseline samples ({len(matched_values)} < 3)",
        )

    arr = np.asarray(matched_values, dtype=np.float64)
    med = float(np.median(arr))
    mad = float(np.median(np.abs(arr - med)))
    denom = cfg.mad_consistency_factor * mad + cfg.mad_epsilon
    z = float((observation.value - med) / denom)
    triggered = abs(z) >= cfg.zscore_trigger_threshold

    return SeasonalZScoreResult(
        passed=triggered,
        zscore=round(z, 4),
        baseline_median=round(med, 6),
        baseline_mad=round(mad, 6),
        baseline_sample_count=len(matched_values),
        reason=None if triggered else f"|Z|={abs(z):.2f} below trigger threshold {cfg.zscore_trigger_threshold:.1f}",
    )


def evaluate_seasonal_zscore_gate(
    sar_vv_z: float | None,
    sar_vh_z: float | None = None,
    s2_ndbi_z: float | None = None,
    vnp46a2_ntl_z: float | None = None,
    *,
    thresholds: GateThresholds | None = None,
) -> tuple[bool, str | None]:
    """Gate 5: Check if primary SAR (or corroborating multi-sensor) |Z_t| >= 3.0."""
    cfg = thresholds or GateThresholds()
    candidates = [z for z in (sar_vv_z, sar_vh_z, s2_ndbi_z, vnp46a2_ntl_z) if z is not None]
    if not candidates:
        return False, "No Z-score metrics available"
    peak = max(abs(z) for z in candidates)
    if peak >= cfg.zscore_trigger_threshold:
        return True, None
    return False, f"Peak |Z|={peak:.2f} below {cfg.zscore_trigger_threshold:.1f} seasonal threshold"


def evaluate_persistence_gate(
    recent_sar_zscores: list[float],
    *,
    s2_ndbi_z: float | None = None,
    s2_ndvi_z: float | None = None,
    vnp46a2_ntl_z: float | None = None,
    firms_hotspots_7d: int = 0,
    thresholds: GateThresholds | None = None,
) -> PersistenceResult:
    """Gate 6: Hold single-scene spikes as TRANSIENT_WATCH; require >=2 SAR passes or cross-sensor corroboration."""
    cfg = thresholds or GateThresholds()

    # Count trailing consecutive orbit-matched SAR passes above trigger threshold
    consecutive = 0
    for z in reversed(recent_sar_zscores):
        if abs(z) >= cfg.zscore_trigger_threshold:
            consecutive += 1
        else:
            break

    has_sar_trigger = consecutive >= 1
    corroborated = (
        (s2_ndbi_z is not None and abs(s2_ndbi_z) >= cfg.zscore_corroboration_threshold)
        or (s2_ndvi_z is not None and abs(s2_ndvi_z) >= cfg.zscore_corroboration_threshold)
        or (vnp46a2_ntl_z is not None and abs(vnp46a2_ntl_z) >= cfg.zscore_corroboration_threshold)
        or firms_hotspots_7d > 0
    )

    if consecutive >= cfg.min_consecutive_sar_passes or (has_sar_trigger and corroborated):
        return PersistenceResult(
            passed=True,
            status="VERIFIED_CHANGE",
            consecutive_sar_passes=consecutive,
            cross_sensor_corroborated=corroborated,
            reason=None,
        )

    if has_sar_trigger:
        return PersistenceResult(
            passed=False,
            status="TRANSIENT_WATCH",
            consecutive_sar_passes=consecutive,
            cross_sensor_corroborated=corroborated,
            reason="Single-pass SAR spike without consecutive pass or optical/NTL/FIRMS corroboration",
        )

    return PersistenceResult(
        passed=False,
        status="NO_ALERT",
        consecutive_sar_passes=0,
        cross_sensor_corroborated=corroborated,
        reason="No persistent multi-pass or cross-sensor change detected",
    )


def evaluate_all_gates(
    *,
    orbit_separated: bool,
    cloud_snow_ok: bool,
    water_tide_ok: bool,
    dem_slope_quarry_ok: bool,
    seasonal_zscore_pass: bool,
    persistence_result: PersistenceResult,
    sar_vv_z: float | None = None,
    s2_ndbi_z: float | None = None,
    vnp46a2_ntl_z: float | None = None,
    extra_reasons: list[str] | None = None,
) -> GateBundleResult:
    """Combine all 6 gate verdicts into final alert status and calibrated confidence."""
    gates = {
        "orbit_separated": bool(orbit_separated),
        "cloud_snow_ok": bool(cloud_snow_ok),
        "water_tide_ok": bool(water_tide_ok),
        "dem_slope_quarry_ok": bool(dem_slope_quarry_ok),
        "seasonal_zscore_pass": bool(seasonal_zscore_pass),
        "persistence_pass": bool(persistence_result.passed),
    }

    reasons: list[str] = list(extra_reasons or [])
    if not orbit_separated:
        reasons.append("Gate 1 failed: orbit/incidence separation violated")
    if not cloud_snow_ok:
        reasons.append("Gate 2 failed: cloud/shadow/snow mask suppressed optical/alert")
    if not water_tide_ok:
        reasons.append("Gate 3 failed: dynamic water/tidal shoreline mask triggered")
    if not dem_slope_quarry_ok:
        reasons.append("Gate 4 failed: steep DEM slope or OSM quarry/mine context")
    if not seasonal_zscore_pass:
        reasons.append("Gate 5 failed: seasonal DOY median/MAD |Z| < 3.0")
    if not persistence_result.passed and persistence_result.reason:
        reasons.append(f"Gate 6: {persistence_result.reason}")

    # Environmental/context mask suppression takes precedence
    context_ok = orbit_separated and cloud_snow_ok and water_tide_ok and dem_slope_quarry_ok
    if not context_ok:
        status = "MASKED"
        confidence = 0.08
    elif not seasonal_zscore_pass:
        status = "NO_ALERT"
        confidence = 0.14
    elif persistence_result.passed:
        status = "VERIFIED_CHANGE"
        # Calibrate confidence in [0.70, 0.98] from Z-score magnitude and sensor consensus
        z_terms = [abs(z) for z in (sar_vv_z, s2_ndbi_z, vnp46a2_ntl_z) if z is not None]
        mean_z = float(np.mean(z_terms)) if z_terms else 3.0
        consensus_bonus = 0.06 if persistence_result.cross_sensor_corroborated else 0.0
        confidence = round(min(0.98, max(0.70, 0.62 + 0.06 * mean_z + consensus_bonus)), 2)
    else:
        status = persistence_result.status  # TRANSIENT_WATCH or CANDIDATE_CHANGE
        confidence = 0.45 if status == "TRANSIENT_WATCH" else 0.60

    return GateBundleResult(
        status=status,
        confidence=confidence,
        gates=gates,
        rejection_reasons=reasons,
    )
