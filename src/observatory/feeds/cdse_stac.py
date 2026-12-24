"""CDSE Sentinel-1/2 STAC client supporting the Jan 12, 2027 SFEOS migration."""

from __future__ import annotations

import time
from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class CdseStacClient:
    """Client for Copernicus Data Space Ecosystem STAC API (SFEOS primary + legacy fallback)."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        base_url: str | None = None,
        fallback_to_legacy: bool = True,
    ) -> None:
        self.config = config or load_config()
        self.base_url = (base_url or self.config.endpoints.cdse_stac_url).rstrip("/")
        self.legacy_url = self.config.endpoints.cdse_legacy_stac_url.rstrip("/")
        self.fallback_to_legacy = fallback_to_legacy
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        if self.config.auth.cdse_access_token:
            self.session.headers.update(
                {"Authorization": f"Bearer {self.config.auth.cdse_access_token}"}
            )

    def search_items(
        self,
        bbox: tuple[float, float, float, float],
        datetime_range: str,
        collections: list[str],
        *,
        limit: int = 50,
        max_cloud_cover: float | None = None,
        max_retries: int = 3,
    ) -> list[dict[str, Any]]:
        """Query STAC /search for Sentinel-1 GRD or Sentinel-2 L2A items with 429 backoff."""
        payload: dict[str, Any] = {
            "bbox": list(bbox),
            "datetime": datetime_range,
            "collections": collections,
            "limit": limit,
        }
        if max_cloud_cover is not None:
            payload["query"] = {"eo:cloud_cover": {"lte": max_cloud_cover}}

        urls = [self.base_url]
        if self.fallback_to_legacy and self.legacy_url != self.base_url:
            urls.append(self.legacy_url)

        last_exc: Exception | None = None
        for endpoint_base in urls:
            search_url = f"{endpoint_base}/search"
            for attempt in range(max_retries):
                try:
                    resp = self.session.post(search_url, json=payload, timeout=30)
                    if resp.status_code == 429:
                        retry_after = float(resp.headers.get("Retry-After", 2 ** (attempt + 1)))
                        time.sleep(min(retry_after, 30.0))
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    return list(data.get("features", []))
                except requests.RequestException as exc:
                    last_exc = exc
                    if attempt + 1 < max_retries:
                        time.sleep(float(2**attempt))
        if last_exc is not None:
            raise last_exc
        return []

    def health_check(self) -> dict[str, Any]:
        """Verify reachability of the configured CDSE STAC root catalog."""
        resp = self.session.get(self.base_url, timeout=15)
        resp.raise_for_status()
        body = resp.json()
        return {
            "feed": "cdse_stac",
            "url": self.base_url,
            "stac_version": body.get("stac_version"),
            "status": "ok",
        }
