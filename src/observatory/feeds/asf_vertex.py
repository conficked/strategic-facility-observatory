"""ASF Vertex SAR metadata search client (250 req/min budget, optional Earthdata download)."""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

import requests

from observatory.config import ObservatoryConfig, load_config


class AsfVertexClient:
    """Client for Alaska Satellite Facility Vertex SAR Search API."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
    ) -> None:
        self.config = config or load_config()
        self.base_url = self.config.endpoints.asf_vertex_url
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        self._min_interval = 60.0 / float(self.config.rate_limits.asf_requests_per_minute)
        self._last_request_ts = 0.0

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request_ts
        if elapsed < self._min_interval:
            time.sleep(self._min_interval - elapsed)
        self._last_request_ts = time.monotonic()

    @staticmethod
    def normalize_wkt_polygon(wkt: str) -> str:
        """Validate WKT polygon starts with POLYGON and is whitespace-normalized."""
        cleaned = " ".join(wkt.strip().split())
        if not cleaned.upper().startswith("POLYGON"):
            raise ValueError(f"ASF Vertex intersectsWith must be a closed WKT POLYGON: {wkt}")
        return cleaned

    def build_search_params(
        self,
        wkt_polygon: str,
        start_utc: str,
        end_utc: str,
        *,
        platform: str = "SENTINEL-1",
        processing_level: str = "GRD_HD",
        flight_direction: str | None = None,
        relative_orbit: int | None = None,
        max_results: int = 100,
    ) -> dict[str, Any]:
        """Build ASF Vertex query parameters with orbit-separation filters."""
        params: dict[str, Any] = {
            "platform": platform,
            "processingLevel": processing_level,
            "intersectsWith": self.normalize_wkt_polygon(wkt_polygon),
            "start": start_utc,
            "end": end_utc,
            "output": "geojson",
            "maxResults": max_results,
        }
        if flight_direction:
            params["flightDirection"] = flight_direction.upper()
        if relative_orbit is not None:
            params["relativeOrbit"] = relative_orbit
        return params

    def search_sentinel1(
        self,
        wkt_polygon: str,
        start_utc: str,
        end_utc: str,
        *,
        processing_level: str = "GRD_HD",
        flight_direction: str | None = None,
        relative_orbit: int | None = None,
        max_results: int = 100,
    ) -> list[dict[str, Any]]:
        """Query ASF Vertex for Sentinel-1 granules (free, no auth required)."""
        self._throttle()
        params = self.build_search_params(
            wkt_polygon,
            start_utc,
            end_utc,
            processing_level=processing_level,
            flight_direction=flight_direction,
            relative_orbit=relative_orbit,
            max_results=max_results,
        )
        # ASF Vertex requires %20 for spaces and %2B for '+' rather than form '+' encoding
        query_parts = [f"{quote(str(k))}={quote(str(v), safe=',:-_()')}" for k, v in params.items()]
        url = f"{self.base_url}?{'&'.join(query_parts)}"
        resp = self.session.get(url, timeout=30)
        resp.raise_for_status()
        payload = resp.json()
        return list(payload.get("features", []))

    def has_earthdata_credentials(self) -> bool:
        """Return True if NASA Earthdata Login credentials are configured for granule downloads."""
        return bool(self.config.auth.earthdata_user and self.config.auth.earthdata_pass)
