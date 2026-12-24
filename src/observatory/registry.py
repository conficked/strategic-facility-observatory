"""AOI GeoJSON registry loader and JSON Schema validator."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import jsonschema

from observatory.config import DEFAULT_AOI_REGISTRY, SCHEMAS_DIR


@dataclass(frozen=True)
class AoiRecord:
    """Validated Area of Interest record from the GeoJSON registry."""

    id: str
    name: str
    country: str
    category: str
    role: str
    bbox: tuple[float, float, float, float]  # (west, south, east, north)
    center_lat: float
    center_lon: float
    geometry: dict[str, Any]
    expected_signature: str = ""
    public_reference_url: str = ""
    notes: str = ""

    def to_packet_aoi(self) -> dict[str, Any]:
        """Serialize to the `aoi` block required by Evidence Packet schema v1.0.0."""
        return {
            "id": self.id,
            "name": self.name,
            "country": self.country,
            "category": self.category,
            "role": self.role,
            "bbox": list(self.bbox),
            "center_lat": self.center_lat,
            "center_lon": self.center_lon,
        }

    def to_wkt_polygon(self) -> str:
        """Return an explicitly closed lon-lat WKT POLYGON string (ASF Vertex compliant)."""
        ring = self.geometry["coordinates"][0]
        if ring[0] != ring[-1]:
            ring = [*ring, ring[0]]
        coords = ", ".join(f"{lon} {lat}" for lon, lat in ring)
        return f"POLYGON(({coords}))"


def load_aoi_schema(schema_path: Path | None = None) -> dict[str, Any]:
    """Load the AOI registry JSON Schema."""
    path = schema_path or (SCHEMAS_DIR / "aoi_registry.schema.json")
    return json.loads(path.read_text(encoding="utf-8"))


def validate_aoi_geojson(
    payload: dict[str, Any],
    schema_path: Path | None = None,
) -> None:
    """Validate raw GeoJSON against aoi_registry.schema.json and topological invariants."""
    schema = load_aoi_schema(schema_path)
    jsonschema.validate(instance=payload, schema=schema)

    seen_ids: set[str] = set()
    for feature in payload["features"]:
        props = feature["properties"]
        aoi_id = props["id"]
        if aoi_id in seen_ids:
            raise ValueError(f"Duplicate AOI id in registry: {aoi_id}")
        seen_ids.add(aoi_id)

        if "id" in feature and feature["id"] != aoi_id:
            raise ValueError(
                f"Feature top-level id ({feature['id']}) does not match properties.id ({aoi_id})"
            )

        west, south, east, north = props["bbox"]
        if west >= east or south >= north:
            raise ValueError(f"Invalid bbox ordering for {aoi_id}: {props['bbox']}")

        if not (west <= props["center_lon"] <= east and south <= props["center_lat"] <= north):
            raise ValueError(
                f"Center ({props['center_lat']}, {props['center_lon']}) outside bbox for {aoi_id}"
            )

        ring = feature["geometry"]["coordinates"][0]
        if ring[0] != ring[-1]:
            raise ValueError(f"Polygon exterior ring is not closed for {aoi_id}")


def load_aoi_registry(
    registry_path: Path | None = None,
    *,
    role: str | None = None,
    category: str | None = None,
    validate: bool = True,
) -> list[AoiRecord]:
    """Load and optionally filter validated AOIs from GeoJSON."""
    path = registry_path or DEFAULT_AOI_REGISTRY
    payload = json.loads(path.read_text(encoding="utf-8"))
    if validate:
        validate_aoi_geojson(payload)

    records: list[AoiRecord] = []
    for feature in payload["features"]:
        props = feature["properties"]
        bbox = props["bbox"]
        record = AoiRecord(
            id=props["id"],
            name=props["name"],
            country=props["country"],
            category=props["category"],
            role=props["role"],
            bbox=(float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])),
            center_lat=float(props["center_lat"]),
            center_lon=float(props["center_lon"]),
            geometry=feature["geometry"],
            expected_signature=props.get("expected_signature", ""),
            public_reference_url=props.get("public_reference_url", ""),
            notes=props.get("notes", ""),
        )
        if role is not None and record.role != role:
            continue
        if category is not None and record.category != category:
            continue
        records.append(record)
    return records
