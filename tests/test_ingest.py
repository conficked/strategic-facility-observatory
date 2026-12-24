"""Unit tests for live Drive reference feed ingestion (STAC, OSM, USGS)."""

from __future__ import annotations

import json
from pathlib import Path

from observatory.ingest_drive import (
    DEFAULT_REFERENCE_FEEDS_DIR,
    ingest_and_rebuild_packets,
    parse_gdrive_ls_table,
)
from observatory.packet_builder import validate_evidence_packet


def test_parse_gdrive_ls_table() -> None:
    sample = """
ID                                 Name                          Type              Size
---------------------------------  ----------------------------  ----------------  -------
1RVvn9pNRovmfzozsBVuSIPozcxweznM8  osm_context_10aois.json       application/json  40.2 KB
1uLjYt8VFbqSvh0c5thQk0yAxMFghxt4p  stac_real_scenes_10aois.json  application/json  1000.9 KB
"""
    rows = parse_gdrive_ls_table(sample)
    assert len(rows) == 2
    assert rows[0]["name"] == "osm_context_10aois.json"
    assert rows[1]["id"] == "1uLjYt8VFbqSvh0c5thQk0yAxMFghxt4p"


def test_ingest_live_reference_feeds_populates_real_stac_osm_usgs(tmp_path: Path) -> None:
    out_packets = tmp_path / "packets"
    out_chips = tmp_path / "chips"
    manifest = ingest_and_rebuild_packets(
        reference_dir=DEFAULT_REFERENCE_FEEDS_DIR,
        packets_dir=out_packets,
        chips_dir=out_chips,
    )

    # All 10 packets maintain 6 TP / 0 FP
    sb = manifest["scoreboard"]
    assert sb["true_positives"] == 6
    assert sb["false_positives"] == 0
    assert sb["precision"] == 1.0
    assert sb["recall"] == 1.0

    # Real STAC, Diego Garcia 365d S1, DEM, OSM v2, and complete USGS totals ingested
    ingested = manifest["ingested_reference_feeds"]
    assert ingested["sentinel2_scenes_total"] == 571
    assert ingested["sentinel1_scenes_total"] == 412
    assert ingested["osm_elements_total"] == 210
    assert ingested["usgs_quakes_12m_total"] == 1940
    assert ingested["dem_tiles_total"] == 12

    # Diego Garcia receives 365-day S1 backfill (orbit ASCENDING 41) & DEM tile
    diego = json.loads((out_packets / "aoi_02_diego_garcia.json").read_text(encoding="utf-8"))
    validate_evidence_packet(diego)
    assert diego["metrics"]["s1_scene_count_90d"] == 244
    assert diego["metrics"]["orbit_direction"] == "ASCENDING"
    assert diego["metrics"]["relative_orbit"] == 41
    assert diego["metrics"]["dem_tile_count"] == 1

    # Bingham Mine confirms live OSM quarry detection & real USGS seismicity
    bingham = json.loads((out_packets / "aoi_07_bingham_mine.json").read_text(encoding="utf-8"))
    validate_evidence_packet(bingham)
    assert bingham["status"] == "MASKED"
    assert bingham["gates"]["dem_slope_quarry_ok"] is False
    assert bingham["metrics"]["osm_quarry_detected"] is True
    assert bingham["metrics"]["usgs_quakes_12m"] == 116
    assert bingham["metrics"]["dem_stats"]["steep_fraction_gt20"] > 0.7
    assert bingham["metrics"]["dem_stats"]["relief_m"] > 1000
    assert any(item.startswith("S1") or item.startswith("S2") for item in bingham["provenance"]["stac_items"])

    # Giga Texas carries real S1 ascending orbit 107, real 7-year S2 stack, and real S2 COG link
    giga = json.loads((out_packets / "aoi_05_giga_texas.json").read_text(encoding="utf-8"))
    validate_evidence_packet(giga)
    assert giga["metrics"]["orbit_direction"] == "ASCENDING"
    assert giga["metrics"]["relative_orbit"] == 107
    assert giga["metrics"]["latest_s2_visual_cog"].startswith("https://sentinel-cogs.s3")
    assert len(giga["metrics"]["timeseries_frames"]) == 7
    assert giga["metrics"]["real_ndbi_delta"] > 0.1

