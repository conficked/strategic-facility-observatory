"""Unit tests for AOI GeoJSON registry loading, schema validation, and WKT export."""

from __future__ import annotations

import copy
import json

import pytest

from observatory.config import DEFAULT_AOI_REGISTRY
from observatory.registry import load_aoi_registry, validate_aoi_geojson


def test_starter_registry_loads_all_10_benchmark_aois() -> None:
    aois = load_aoi_registry(DEFAULT_AOI_REGISTRY)
    assert len(aois) == 10

    positives = [a for a in aois if a.role == "positive"]
    hard_negatives = [a for a in aois if a.role == "hard_negative"]
    assert len(positives) == 6
    assert len(hard_negatives) == 4

    expected_ids = {
        "aoi_01_engels2",
        "aoi_02_diego_garcia",
        "aoi_03_jiangnan_shipyard",
        "aoi_04_newport_news",
        "aoi_05_giga_texas",
        "aoi_06_tsmc_fab21",
        "aoi_07_bingham_mine",
        "aoi_08_imperial_ag",
        "aoi_09_lake_mead",
        "aoi_10_donner_pass",
    }
    assert {a.id for a in aois} == expected_ids


def test_registry_filters_by_role_and_category() -> None:
    quarry_aois = load_aoi_registry(role="hard_negative", category="hard_negative_quarry")
    assert [a.id for a in quarry_aois] == ["aoi_07_bingham_mine"]


def test_wkt_polygon_is_explicitly_closed_lon_lat() -> None:
    giga = load_aoi_registry(category="industrial_buildout")[0]
    wkt = giga.to_wkt_polygon()
    assert wkt.startswith("POLYGON((")
    assert wkt.endswith("))")
    coords = wkt[len("POLYGON((") : -2].split(", ")
    assert coords[0] == coords[-1]
    assert len(coords) == 5


def test_validate_rejects_unclosed_polygon() -> None:
    payload = json.loads(DEFAULT_AOI_REGISTRY.read_text(encoding="utf-8"))
    broken = copy.deepcopy(payload)
    broken["features"][0]["geometry"]["coordinates"][0].pop()
    with pytest.raises(ValueError, match="not closed"):
        validate_aoi_geojson(broken)


def test_validate_rejects_duplicate_aoi_ids() -> None:
    payload = json.loads(DEFAULT_AOI_REGISTRY.read_text(encoding="utf-8"))
    broken = copy.deepcopy(payload)
    broken["features"][1]["id"] = broken["features"][0]["id"]
    broken["features"][1]["properties"]["id"] = broken["features"][0]["properties"]["id"]
    with pytest.raises(ValueError, match="Duplicate AOI id"):
        validate_aoi_geojson(broken)
