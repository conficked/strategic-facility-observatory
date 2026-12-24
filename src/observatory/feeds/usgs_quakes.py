"""USGS Earthquake Hazards API (ComCat FDSNWS) client with /count preflight & throttling."""

from __future__ import annotations

import time
from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class UsgsQuakesClient:
    """Zero-auth USGS FDSNWS earthquake client respecting the 20,000-event cap."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
    ) -> None:
        self.config = config or load_config()
        self.base_url = self.config.endpoints.usgs_quakes_url.rstrip("/")
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        self._last_request_ts = 0.0

    def _throttle(self) -> None:
        min_delay = self.config.rate_limits.usgs_min_delay_seconds
        elapsed = time.monotonic() - self._last_request_ts
        if elapsed < min_delay:
            time.sleep(min_delay - elapsed)
        self._last_request_ts = time.monotonic()

    def count_events(
        self,
        bbox: tuple[float, float, float, float],
        start_time: str,
        end_time: str,
        *,
        min_magnitude: float = 2.5,
    ) -> int:
        """Preflight /count query to ensure result stays below the 20,000-event hard cap."""
        self._throttle()
        west, south, east, north = bbox
        params = {
            "format": "geojson",
            "starttime": start_time,
            "endtime": end_time,
            "minlongitude": west,
            "minlatitude": south,
            "maxlongitude": east,
            "maxlatitude": north,
            "minmagnitude": min_magnitude,
        }
        resp = self.session.get(f"{self.base_url}/count", params=params, timeout=30)
        resp.raise_for_status()
        return int(resp.json().get("count", 0))

    def query_events(
        self,
        bbox: tuple[float, float, float, float],
        start_time: str,
        end_time: str,
        *,
        min_magnitude: float = 2.5,
        preflight: bool = True,
    ) -> list[dict[str, Any]]:
        """Query USGS seismic events after verifying count <= 20,000."""
        if preflight:
            count = self.count_events(bbox, start_time, end_time, min_magnitude=min_magnitude)
            if count > self.config.rate_limits.usgs_max_events_per_request:
                raise ValueError(
                    f"USGS query would return {count} events (hard cap is "
                    f"{self.config.rate_limits.usgs_max_events_per_request}); narrow date range or bbox."
                )
            if count == 0:
                return []

        self._throttle()
        west, south, east, north = bbox
        params = {
            "format": "geojson",
            "starttime": start_time,
            "endtime": end_time,
            "minlongitude": west,
            "minlatitude": south,
            "maxlongitude": east,
            "maxlatitude": north,
            "minmagnitude": min_magnitude,
        }
        resp = self.session.get(f"{self.base_url}/query", params=params, timeout=30)
        resp.raise_for_status()
        return list(resp.json().get("features", []))
