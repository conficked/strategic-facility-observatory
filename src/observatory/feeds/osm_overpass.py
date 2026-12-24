"""OSM Overpass API client with mandatory custom User-Agent, disk cache, and 429 backoff."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class OsmOverpassClient:
    """Serial OSM Overpass client honoring April 2026 custom User-Agent enforcement."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        cache_dir: Path | None = None,
    ) -> None:
        self.config = config or load_config()
        self.primary_url = self.config.endpoints.overpass_url
        self.fallback_url = self.config.endpoints.overpass_fallback_url
        self.cache_dir = cache_dir or (self.config.cache_dir / "overpass")
        self.session = session or requests.Session()

        ua = self.config.rate_limits.user_agent.strip()
        if not ua or ua.lower().startswith(("python-requests", "curl")):
            raise ValueError(
                "OSM Overpass requires a custom application-identifying User-Agent (HTTP 406 otherwise)."
            )
        self.session.headers.update({"User-Agent": ua})

    @staticmethod
    def build_context_query(bbox: tuple[float, float, float, float], timeout_s: int = 180) -> str:
        """Build Overpass QL query for quarry/mine/aeroway/military landuse context tags."""
        west, south, east, north = bbox
        # Overpass bbox order is (south, west, north, east)
        bbox_str = f"{south:.6f},{west:.6f},{north:.6f},{east:.6f}"
        return (
            f"[out:json][timeout:{timeout_s}];\n"
            "(\n"
            f'  nwr["landuse"="quarry"]({bbox_str});\n'
            f'  nwr["industrial"="mine"]({bbox_str});\n'
            f'  nwr["man_made"="mineshaft"]({bbox_str});\n'
            f'  nwr["landuse"="industrial"]({bbox_str});\n'
            f'  nwr["aeroway"]({bbox_str});\n'
            f'  nwr["military"]({bbox_str});\n'
            ");\n"
            "out tags center;"
        )

    def _cache_path(self, query: str) -> Path:
        digest = hashlib.sha256(query.encode("utf-8")).hexdigest()[:24]
        return self.cache_dir / f"overpass_{digest}.json"

    def query_context_tags(
        self,
        bbox: tuple[float, float, float, float],
        *,
        use_cache: bool = True,
        max_retries: int = 2,
    ) -> dict[str, Any]:
        """Execute a serial Overpass query with disk cache, 30 s 429 backoff, and mirror fallback."""
        query = self.build_context_query(bbox, timeout_s=self.config.rate_limits.overpass_timeout_seconds)
        cache_file = self._cache_path(query)
        if use_cache and cache_file.exists():
            return json.loads(cache_file.read_text(encoding="utf-8"))

        endpoints = [self.primary_url, self.fallback_url]
        last_exc: Exception | None = None
        for endpoint in endpoints:
            for attempt in range(max_retries):
                try:
                    resp = self.session.post(
                        endpoint,
                        data={"data": query},
                        timeout=self.config.rate_limits.overpass_timeout_seconds,
                    )
                    if resp.status_code == 429:
                        if attempt + 1 < max_retries:
                            time.sleep(self.config.rate_limits.overpass_backoff_seconds)
                            continue
                        resp.raise_for_status()
                    resp.raise_for_status()
                    data = resp.json()
                    if use_cache:
                        self.cache_dir.mkdir(parents=True, exist_ok=True)
                        cache_file.write_text(json.dumps(data), encoding="utf-8")
                    return data
                except requests.RequestException as exc:
                    last_exc = exc
                    break
        if last_exc is not None:
            raise last_exc
        return {"elements": []}

    @staticmethod
    def has_quarry_or_mine_tags(overpass_response: dict[str, Any]) -> bool:
        """Return True if Overpass response contains quarry or active mining features."""
        for el in overpass_response.get("elements", []):
            tags = el.get("tags", {})
            if (
                tags.get("landuse") == "quarry"
                or tags.get("industrial") == "mine"
                or tags.get("man_made") == "mineshaft"
                or tags.get("resource") in {"copper", "iron", "coal", "gravel", "limestone"}
            ):
                return True
        return False
