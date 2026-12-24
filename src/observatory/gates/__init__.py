"""Pure, deterministic false-positive rejection gates for multi-sensor change detection."""

from observatory.gates.masks import (
    CloudSnowGateResult,
    DemSlopeQuarryGateResult,
    WaterTideGateResult,
    compute_ndsi,
    compute_ndwi,
    evaluate_cloud_snow_gate,
    evaluate_dem_slope_quarry_gate,
    evaluate_water_tide_gate,
)
from observatory.gates.orbit_split import (
    OrbitGroupKey,
    OrbitSeparationResult,
    SarSceneMeta,
    assert_orbit_homogeneous,
    evaluate_orbit_separation_gate,
    group_scenes_by_orbit,
    select_primary_orbit_group,
)
from observatory.gates.seasonal_zscore import (
    GateBundleResult,
    PersistenceResult,
    SeasonalObservation,
    SeasonalZScoreResult,
    compute_seasonal_zscore,
    doy_circular_distance,
    evaluate_all_gates,
    evaluate_persistence_gate,
    evaluate_seasonal_zscore_gate,
)

__all__ = [
    "CloudSnowGateResult",
    "DemSlopeQuarryGateResult",
    "GateBundleResult",
    "OrbitGroupKey",
    "OrbitSeparationResult",
    "PersistenceResult",
    "SarSceneMeta",
    "SeasonalObservation",
    "SeasonalZScoreResult",
    "WaterTideGateResult",
    "assert_orbit_homogeneous",
    "compute_ndsi",
    "compute_ndwi",
    "compute_seasonal_zscore",
    "doy_circular_distance",
    "evaluate_all_gates",
    "evaluate_cloud_snow_gate",
    "evaluate_dem_slope_quarry_gate",
    "evaluate_orbit_separation_gate",
    "evaluate_persistence_gate",
    "evaluate_seasonal_zscore_gate",
    "evaluate_water_tide_gate",
    "group_scenes_by_orbit",
    "select_primary_orbit_group",
]
