"""OpenSky Network REST API client using OAuth2 client_credentials (Basic Auth retired)."""

from __future__ import annotations

import time
from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class OpenSkyClient:
    """OpenSky ADS-B client supporting OAuth2 Bearer tokens and credit-bucket tracking."""

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        client_id: str | None = None,
        client_secret: str | None = None,
    ) -> None:
        self.config = config or load_config()
        self.api_url = self.config.endpoints.opensky_api_url.rstrip("/")
        self.token_url = self.config.endpoints.opensky_token_url
        self.client_id = client_id or self.config.auth.opensky_client_id
        self.client_secret = client_secret or self.config.auth.opensky_client_secret
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        self._access_token: str | None = None
        self._token_expires_at: float = 0.0
        self.rate_limit_remaining: dict[str, int] = {}

    def _authenticate(self) -> str | None:
        """Obtain or reuse OAuth2 Bearer token via client_credentials flow."""
        if not (self.client_id and self.client_secret):
            return None
        now = time.monotonic()
        if self._access_token and now < self._token_expires_at - 30.0:
            return self._access_token

        resp = self.session.post(
            self.token_url,
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
            },
            timeout=20,
        )
        resp.raise_for_status()
        token_data = resp.json()
        self._access_token = str(token_data["access_token"])
        expires_in = float(token_data.get("expires_in", 1800))
        self._token_expires_at = now + expires_in
        return self._access_token

    def get_states_in_bbox(
        self,
        bbox: tuple[float, float, float, float],
        *,
        unix_time: int | None = None,
    ) -> dict[str, Any]:
        """Fetch ADS-B state vectors in an AOI bounding box (/states/all bucket)."""
        west, south, east, north = bbox
        headers: dict[str, str] = {}
        token = self._authenticate()
        if token:
            headers["Authorization"] = f"Bearer {token}"

        params: dict[str, Any] = {
            "lamin": south,
            "lomin": west,
            "lamax": north,
            "lomax": east,
        }
        if unix_time is not None:
            params["time"] = unix_time

        resp = self.session.get(
            f"{self.api_url}/states/all",
            params=params,
            headers=headers,
            timeout=30,
        )
        if "X-Rate-Limit-Remaining" in resp.headers:
            self.rate_limit_remaining["states"] = int(resp.headers["X-Rate-Limit-Remaining"])

        if resp.status_code == 429:
            retry_after = int(resp.headers.get("X-Rate-Limit-Retry-After-Seconds", "60"))
            raise RuntimeError(
                f"OpenSky /states rate limit hit; retry after {retry_after}s"
            )
        resp.raise_for_status()
        payload = resp.json()
        return {
            "time": payload.get("time"),
            "aircraft_count": len(payload.get("states") or []),
            "states": payload.get("states") or [],
            "rate_limit_remaining": self.rate_limit_remaining.get("states"),
        }
