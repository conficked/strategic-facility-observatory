"""Gate 1: Strict Sentinel-1 orbit direction & relative orbit separation."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

OrbitGroupKey = tuple[str, int]  # (orbit_direction, relative_orbit_number)


@dataclass(frozen=True)
class SarSceneMeta:
    """Minimal Sentinel-1 scene metadata required for strict orbit grouping."""

    scene_id: str
    acquisition_date: str  # YYYY-MM-DD
    orbit_direction: str  # ASCENDING or DESCENDING
    relative_orbit: int
    incidence_angle_deg: float | None = None
    vv_db: float | None = None
    vh_db: float | None = None


@dataclass(frozen=True)
class OrbitSeparationResult:
    """Outcome of Gate 1 (orbit & incidence separation)."""

    passed: bool
    orbit_direction: str | None
    relative_orbit: int | None
    group_count: int
    reason: str | None = None


def _normalize_direction(direction: str) -> str:
    norm = direction.strip().upper()
    if norm not in {"ASCENDING", "DESCENDING"}:
        raise ValueError(f"Invalid Sentinel-1 orbit_direction: {direction!r}")
    return norm


def group_scenes_by_orbit(
    scenes: list[SarSceneMeta],
) -> dict[OrbitGroupKey, list[SarSceneMeta]]:
    """Group Sentinel-1 scenes strictly by (orbit_direction, relative_orbit_number)."""
    grouped: dict[OrbitGroupKey, list[SarSceneMeta]] = defaultdict(list)
    for scene in scenes:
        direction = _normalize_direction(scene.orbit_direction)
        if not 1 <= scene.relative_orbit <= 175:
            raise ValueError(f"Invalid Sentinel-1 relative_orbit: {scene.relative_orbit}")
        grouped[(direction, int(scene.relative_orbit))].append(scene)

    for key in grouped:
        grouped[key].sort(key=lambda s: s.acquisition_date)
    return dict(grouped)


def select_primary_orbit_group(
    scenes: list[SarSceneMeta],
) -> tuple[OrbitGroupKey, list[SarSceneMeta]]:
    """Select the single (orbit_direction, relative_orbit) group with highest scene count."""
    grouped = group_scenes_by_orbit(scenes)
    if not grouped:
        raise ValueError("No Sentinel-1 scenes available to group")
    best_key = max(grouped.keys(), key=lambda k: (len(grouped[k]), k[0] == "ASCENDING", -k[1]))
    return best_key, grouped[best_key]


def assert_orbit_homogeneous(
    scenes: list[SarSceneMeta],
    *,
    max_incidence_spread_deg: float = 2.0,
) -> bool:
    """Return True iff every scene shares one (orbit_direction, relative_orbit) and tight incidence angle."""
    if not scenes:
        return False
    keys = {(_normalize_direction(s.orbit_direction), int(s.relative_orbit)) for s in scenes}
    if len(keys) != 1:
        return False
    angles = [s.incidence_angle_deg for s in scenes if s.incidence_angle_deg is not None]
    return not (len(angles) >= 2 and (max(angles) - min(angles)) > max_incidence_spread_deg)


def evaluate_orbit_separation_gate(
    baseline_scenes: list[SarSceneMeta],
    observation_scenes: list[SarSceneMeta],
    *,
    max_incidence_spread_deg: float = 2.0,
) -> OrbitSeparationResult:
    """Gate 1: Verify baseline and observation SAR stacks share a single orbit & incidence geometry."""
    combined = [*baseline_scenes, *observation_scenes]
    if not baseline_scenes or not observation_scenes:
        return OrbitSeparationResult(
            passed=False,
            orbit_direction=None,
            relative_orbit=None,
            group_count=0,
            reason="Missing baseline or observation SAR scenes for orbit verification",
        )

    grouped = group_scenes_by_orbit(combined)
    if len(grouped) != 1:
        return OrbitSeparationResult(
            passed=False,
            orbit_direction=None,
            relative_orbit=None,
            group_count=len(grouped),
            reason=f"Mixed SAR orbit geometries detected across {len(grouped)} groups: {sorted(grouped.keys())}",
        )

    (direction, rel_orbit), group_scenes = next(iter(grouped.items()))
    if not assert_orbit_homogeneous(group_scenes, max_incidence_spread_deg=max_incidence_spread_deg):
        return OrbitSeparationResult(
            passed=False,
            orbit_direction=direction,
            relative_orbit=rel_orbit,
            group_count=1,
            reason=f"Incidence angle spread exceeded {max_incidence_spread_deg}° within ({direction}, {rel_orbit})",
        )

    return OrbitSeparationResult(
        passed=True,
        orbit_direction=direction,
        relative_orbit=rel_orbit,
        group_count=1,
        reason=None,
    )
