"""Element 84 Earth Search v1/v2 public AWS Open Data STAC COG client."""

from __future__ import annotations

from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class EarthSearchClient:
    """Zero-auth STAC client for Sentinel-2 L2A and Copernicus DEM COGs on AWS."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        use_v2: bool = False,
    ) -> None:
        self.config = config or load_config()
        self.base_url = (
            self.config.endpoints.earth_search_v2_url
            if use_v2
            else self.config.endpoints.earth_search_url
        ).rstrip("/")
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})

    def search_sentinel2_l2a(
        self,
        bbox: tuple[float, float, float, float],
        datetime_range: str,
        *,
        max_cloud_cover: float = 40.0,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """Search Sentinel-2 L2A COG scenes over an AOI bounding box."""
        payload: dict[str, Any] = {
            "bbox": list(bbox),
            "datetime": datetime_range,
            "collections": ["sentinel-2-l2a"],
            "limit": limit,
            "query": {"eo:cloud_cover": {"lte": max_cloud_cover}},
        }
        resp = self.session.post(f"{self.base_url}/search", json=payload, timeout=30)
        resp.raise_for_status()
        return list(resp.json().get("features", []))

    def search_cop_dem(
        self,
        bbox: tuple[float, float, float, float],
        *,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Search Copernicus DEM GLO-30 STAC items intersecting an AOI."""
        payload: dict[str, Any] = {
            "bbox": list(bbox),
            "collections": ["cop-dem-glo-30"],
            "limit": limit,
        }
        resp = self.session.post(f"{self.base_url}/search", json=payload, timeout=30)
        resp.raise_for_status()
        return list(resp.json().get("features", []))

    @staticmethod
    def extract_asset_hrefs(item: dict[str, Any], bands: tuple[str, ...] = ("red", "green", "blue", "nir", "swir16", "scl")) -> dict[str, str]:
        """Extract COG asset URLs from a STAC item for requested bands."""
        assets = item.get("assets", {})
        return {band: assets[band]["href"] for band in bands if band in assets and "href" in assets[band]}
