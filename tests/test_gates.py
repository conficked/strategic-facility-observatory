"""Unit tests for all 6 deterministic false-positive rejection gates and feed gotchas."""

from __future__ import annotations

from datetime import date

import numpy as np
import pytest

from observatory.feeds.cop_dem import CopernicusDemClient
from observatory.feeds.osm_overpass import OsmOverpassClient
from observatory.feeds.viirs_ntl import ViirsNtlClient
from observatory.gates.masks import (
    evaluate_cloud_snow_gate,
    evaluate_dem_slope_quarry_gate,
    evaluate_water_tide_gate,
)
from observatory.gates.orbit_split import (
    SarSceneMeta,
    evaluate_orbit_separation_gate,
    group_scenes_by_orbit,
    select_primary_orbit_group,
)
from observatory.gates.seasonal_zscore import (
    SeasonalObservation,
    compute_seasonal_zscore,
    doy_circular_distance,
    evaluate_all_gates,
    evaluate_persistence_gate,
)


def test_gate1_strict_orbit_separation_rejects_mixed_asc_desc() -> None:
    baseline = [
        SarSceneMeta("s1_a", "2021-06-01", "ASCENDING", 107, 38.2),
        SarSceneMeta("s1_b", "2021-06-13", "ASCENDING", 107, 38.4),
    ]
    mixed_obs = [
        SarSceneMeta("s1_c", "2026-06-10", "DESCENDING", 107, 38.3),
    ]
    res = evaluate_orbit_separation_gate(baseline, mixed_obs)
    assert not res.passed
    assert res.group_count == 2

    matched_obs = [SarSceneMeta("s1_d", "2026-06-10", "ASCENDING", 107, 38.5)]
    ok = evaluate_orbit_separation_gate(baseline, matched_obs)
    assert ok.passed
    assert ok.orbit_direction == "ASCENDING"
    assert ok.relative_orbit == 107

    grouped = group_scenes_by_orbit(baseline + mixed_obs)
    assert len(grouped) == 2
    primary_key, primary_scenes = select_primary_orbit_group(baseline + mixed_obs)
    assert primary_key == ("ASCENDING", 107)
    assert len(primary_scenes) == 2


def test_gate2_cloud_and_snow_suppression_catches_donner_pass() -> None:
    # Clean scene passes
    scl_clear = np.full((20, 20), 4, dtype=np.int16)
    green_clear = np.full((20, 20), 0.12)
    swir_clear = np.full((20, 20), 0.22)
    res_clear = evaluate_cloud_snow_gate(scl_clear, green_clear, swir_clear)
    assert res_clear.passed
    assert res_clear.valid_pixel_fraction == pytest.approx(1.0)
    assert res_clear.snow_fraction == pytest.approx(0.0)

    # Snow fraction > 15% (NDSI > 0.4 or SCL == 11) hard-suppresses optical alerts
    scl_snow = np.full((20, 20), 4, dtype=np.int16)
    scl_snow[:5, :] = 11  # 25% snow
    res_snow = evaluate_cloud_snow_gate(scl_snow)
    assert not res_snow.passed
    assert res_snow.snow_fraction == pytest.approx(0.25)

    # Cloud cover leaving < 70% valid pixels fails
    scl_cloudy = np.full((20, 20), 4, dtype=np.int16)
    scl_cloudy[:8, :] = 9  # 40% high-prob cloud -> 60% valid
    res_cloud = evaluate_cloud_snow_gate(scl_cloudy)
    assert not res_cloud.passed
    assert res_cloud.valid_pixel_fraction == pytest.approx(0.60)


def test_gate3_water_drawdown_catches_lake_mead() -> None:
    # Stable land + persistent water passes
    stable_base = np.full((4, 10, 10), -0.2)
    stable_base[:, 7:, :] = 0.5
    stable_latest = np.full((10, 10), -0.2)
    stable_latest[7:, :] = 0.5
    ok = evaluate_water_tide_gate(stable_base, stable_latest)
    assert ok.passed
    assert ok.oscillating_water_fraction == pytest.approx(0.0)

    # Oscillating shoreline exposing 40% silt fails
    drawdown_base = np.full((4, 10, 10), -0.2)
    drawdown_base[:2, 2:6, :] = 0.45
    drawdown_base[2:, 2:6, :] = -0.15
    drawdown_latest = np.full((10, 10), -0.25)
    rej = evaluate_water_tide_gate(drawdown_base, drawdown_latest)
    assert not rej.passed
    assert rej.oscillating_water_fraction == pytest.approx(0.40)


def test_gate4_dem_slope_and_osm_quarry_catches_bingham_mine() -> None:
    flat = np.full((16, 16), 4.0)
    assert evaluate_dem_slope_quarry_gate(flat, is_osm_quarry_or_mine=False).passed
    assert not evaluate_dem_slope_quarry_gate(flat, is_osm_quarry_or_mine=True).passed

    steep = np.full((16, 16), 28.0)
    res = evaluate_dem_slope_quarry_gate(steep, is_osm_quarry_or_mine=False)
    assert not res.passed
    assert res.steep_pixel_fraction == pytest.approx(1.0)


def test_gate5_seasonal_zscore_wraps_year_boundary_and_suppresses_imperial_ag() -> None:
    assert doy_circular_distance(360, 5, year_days=366) == 11

    # Periodic crop cycle: Dec observations historically fluctuate around 0.45 +/- 0.12
    baseline = [
        SeasonalObservation(date(2020, 12, 18), 0.35),
        SeasonalObservation(date(2021, 1, 4), 0.55),
        SeasonalObservation(date(2021, 12, 22), 0.42),
        SeasonalObservation(date(2022, 12, 28), 0.48),
        SeasonalObservation(date(2022, 7, 15), 0.90),  # outside ±30d DOY window; ignored
    ]
    ag_obs = SeasonalObservation(date(2026, 12, 25), 0.52)
    res_ag = compute_seasonal_zscore(ag_obs, baseline)
    assert res_ag.baseline_sample_count == 4
    assert not res_ag.passed
    assert abs(res_ag.zscore) < 3.0

    # True structural anomaly well outside seasonal MAD triggers |Z| >= 3.0
    buildout_obs = SeasonalObservation(date(2026, 12, 25), 0.95)
    res_build = compute_seasonal_zscore(buildout_obs, baseline)
    assert res_build.passed
    assert res_build.zscore >= 3.0


def test_gate6_persistence_holds_single_pass_as_transient_watch() -> None:
    transient = evaluate_persistence_gate([0.4, 3.6], s2_ndbi_z=0.5, vnp46a2_ntl_z=0.2)
    assert not transient.passed
    assert transient.status == "TRANSIENT_WATCH"

    two_pass = evaluate_persistence_gate([3.2, 3.8], s2_ndbi_z=0.4)
    assert two_pass.passed
    assert two_pass.status == "VERIFIED_CHANGE"

    cross_sensor = evaluate_persistence_gate([0.2, 3.5], vnp46a2_ntl_z=2.8)
    assert cross_sensor.passed
    assert cross_sensor.status == "VERIFIED_CHANGE"
    assert cross_sensor.cross_sensor_corroborated

    bundle = evaluate_all_gates(
        orbit_separated=True,
        cloud_snow_ok=True,
        water_tide_ok=True,
        dem_slope_quarry_ok=True,
        seasonal_zscore_pass=True,
        persistence_result=transient,
        sar_vv_z=3.6,
    )
    assert bundle.status == "TRANSIENT_WATCH"


def test_feed_helpers_enforce_verified_gotchas() -> None:
    # VIIRS v2.0 MQF == 0 filter rejects lunar eclipse/glint flags 1-5 and fill values
    rad = np.array([12.5, 48.2, 65535.0, 99.1])
    mqf = np.array([0, 2, 0, 0])
    valid, frac = ViirsNtlClient.filter_high_quality_radiance(rad, mqf)
    assert np.allclose(valid, [12.5, 99.1])
    assert frac == pytest.approx(0.5)

    # Copernicus DEM GLO-30 tile key naming
    dem = CopernicusDemClient()
    assert "N30_00_W098_00_DEM" in dem.s3_uri_for_latlon(30.2208, -97.6186)

    # OSM Overpass quarry tag matcher
    assert OsmOverpassClient.has_quarry_or_mine_tags(
        {"elements": [{"tags": {"landuse": "quarry", "name": "Bingham Canyon Mine"}}]}
    )
    assert not OsmOverpassClient.has_quarry_or_mine_tags(
        {"elements": [{"tags": {"aeroway": "runway"}}]}
    )
