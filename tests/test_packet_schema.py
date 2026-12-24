"""Unit tests validating Evidence Packet JSON schema compliance and benchmark scoreboard."""

from __future__ import annotations

import json
from pathlib import Path

import jsonschema
import pytest

from observatory.config import DEFAULT_PACKETS_DIR
from observatory.packet_builder import (
    generate_starter_benchmark_artifacts,
    validate_evidence_packet,
)


def test_example_packet_from_spec_validates() -> None:
    example = {
        "schema_version": "1.0.0",
        "packet_id": "pkt_aoi_05_giga_texas_20261224T000000Z",
        "aoi": {
            "id": "aoi_05_giga_texas",
            "name": "Tesla Gigafactory Texas",
            "country": "United States",
            "category": "industrial_buildout",
            "role": "positive",
            "bbox": [-97.638, 30.205, -97.6, 30.238],
            "center_lat": 30.2208,
            "center_lon": -97.6186,
        },
        "window": {
            "baseline_start": "2020-01-01",
            "baseline_end": "2022-12-31",
            "observation_date": "2026-12-20",
        },
        "status": "VERIFIED_CHANGE",
        "confidence": 0.87,
        "metrics": {
            "sar_vv_zscore": 3.84,
            "sar_vh_zscore": 3.41,
            "orbit_direction": "ASCENDING",
            "relative_orbit": 107,
            "s2_valid_fraction": 0.94,
            "s2_ndbi_zscore": 3.12,
            "s2_ndvi_zscore": -2.9,
            "vnp46a2_ntl_zscore": 4.05,
            "firms_hotspots_7d": 0,
        },
        "gates": {
            "orbit_separated": True,
            "cloud_snow_ok": True,
            "water_tide_ok": True,
            "dem_slope_quarry_ok": True,
            "seasonal_zscore_pass": True,
            "persistence_pass": True,
        },
        "evidence_chips": {
            "baseline_rgb": "sample_chips/aoi_05_giga_texas_baseline.webp",
            "latest_rgb": "sample_chips/aoi_05_giga_texas_latest.webp",
            "sar_diff": "sample_chips/aoi_05_giga_texas_sar_diff.webp",
        },
        "provenance": {
            "stac_items": [],
            "generated_at_utc": "2026-12-24T15:00:00Z",
            "pipeline_version": "0.1.0",
        },
    }
    validate_evidence_packet(example)


def test_invalid_status_fails_schema_validation() -> None:
    bad = {
        "schema_version": "1.0.0",
        "packet_id": "pkt_aoi_05_giga_texas_20261224T000000Z",
        "aoi": {
            "id": "aoi_05_giga_texas",
            "name": "Tesla Gigafactory Texas",
            "country": "United States",
            "category": "industrial_buildout",
            "role": "positive",
            "bbox": [-97.638, 30.205, -97.6, 30.238],
            "center_lat": 30.2208,
            "center_lon": -97.6186,
        },
        "window": {
            "baseline_start": "2020-01-01",
            "baseline_end": "2022-12-31",
            "observation_date": "2026-12-20",
        },
        "status": "INVALID_STATE",
        "confidence": 0.5,
        "metrics": {
            "sar_vv_zscore": 1.0,
            "sar_vh_zscore": 1.0,
            "orbit_direction": "ASCENDING",
            "relative_orbit": 107,
            "s2_valid_fraction": 0.9,
            "s2_ndbi_zscore": 1.0,
            "s2_ndvi_zscore": 0.0,
            "vnp46a2_ntl_zscore": 0.0,
            "firms_hotspots_7d": 0,
        },
        "gates": {
            "orbit_separated": True,
            "cloud_snow_ok": True,
            "water_tide_ok": True,
            "dem_slope_quarry_ok": True,
            "seasonal_zscore_pass": False,
            "persistence_pass": False,
        },
        "evidence_chips": {
            "baseline_rgb": "sample_chips/a.webp",
            "latest_rgb": "sample_chips/b.webp",
            "sar_diff": "sample_chips/c.webp",
        },
        "provenance": {
            "stac_items": [],
            "generated_at_utc": "2026-12-24T15:00:00Z",
            "pipeline_version": "0.1.0",
        },
    }
    with pytest.raises(jsonschema.ValidationError):
        validate_evidence_packet(bad)


def test_generated_benchmark_packets_achieve_zero_false_positives(tmp_path: Path) -> None:
    manifest = generate_starter_benchmark_artifacts(
        packets_dir=tmp_path / "packets",
        chips_dir=tmp_path / "chips",
    )
    sb = manifest["scoreboard"]
    assert sb["total_aois"] == 10
    assert sb["true_positives"] == 6
    assert sb["false_positives"] == 0
    assert sb["true_negatives"] == 4
    assert sb["precision"] == 1.0
    assert sb["recall"] == 1.0


def test_committed_evidence_packets_pass_schema_validation() -> None:
    packet_files = sorted(
        p for p in DEFAULT_PACKETS_DIR.glob("aoi_*.json")
    )
    assert len(packet_files) == 10
    for packet_file in packet_files:
        payload = json.loads(packet_file.read_text(encoding="utf-8"))
        validate_evidence_packet(payload)
