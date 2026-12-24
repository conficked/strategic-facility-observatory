"""NASA FIRMS Area API client (5,000 transactions / 10-minute budget)."""

from __future__ import annotations

import csv
import io
from typing import Any

import requests

from observatory.config import ObservatoryConfig, load_config


class FirmsClient:
    """Client for NASA FIRMS active thermal anomaly / fire hotspot Area API."""

    VALID_SOURCES = (
        "VIIRS_SNPP_NRT",
        "VIIRS_NOAA20_NRT",
        "VIIRS_NOAA21_NRT",
        "MODIS_NRT",
        "VIIRS_SNPP_SP",
        "MODIS_SP",
    )

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        map_key: str | None = None,
    ) -> None:
        self.config = config or load_config()
        self.base_url = self.config.endpoints.firms_area_url.rstrip("/")
        self.map_key = map_key or self.config.auth.firms_map_key
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        self.transactions_used = 0

    def estimate_transactions(self, day_range: int) -> int:
        """Multi-day FIRMS queries consume one transaction per day queried."""
        if not 1 <= day_range <= 10:
            raise ValueError("FIRMS area API day_range must be between 1 and 10")
        return day_range

    def fetch_hotspots(
        self,
        bbox: tuple[float, float, float, float],
        *,
        source: str = "VIIRS_NOAA20_NRT",
        day_range: int = 7,
        date_str: str | None = None,
    ) -> list[dict[str, Any]]:
        """Fetch active fire/thermal hotspots within an AOI bbox as parsed dicts."""
        if not self.map_key:
            raise RuntimeError("FIRMS_MAP_KEY environment variable is required for NASA FIRMS queries")
        if source not in self.VALID_SOURCES:
            raise ValueError(f"Unsupported FIRMS source: {source}")

        cost = self.estimate_transactions(day_range)
        if self.transactions_used + cost > self.config.rate_limits.firms_transactions_per_10min:
            raise RuntimeError("FIRMS 10-minute transaction budget (5,000) would be exceeded")

        west, south, east, north = bbox
        area = f"{west:.5f},{south:.5f},{east:.5f},{north:.5f}"
        url = f"{self.base_url}/csv/{self.map_key}/{source}/{area}/{day_range}"
        if date_str:
            url = f"{url}/{date_str}"

        resp = self.session.get(url, timeout=30)
        resp.raise_for_status()
        self.transactions_used += cost

        text = resp.text.strip()
        if not text:
            return []
        reader = csv.DictReader(io.StringIO(text))
        rows: list[dict[str, Any]] = []
        for row in reader:
            rows.append(
                {
                    "latitude": float(row["latitude"]),
                    "longitude": float(row["longitude"]),
                    "bright_ti4": float(row.get("bright_ti4") or row.get("brightness") or 0.0),
                    "frp": float(row.get("frp") or 0.0),
                    "acq_date": row.get("acq_date", ""),
                    "acq_time": row.get("acq_time", ""),
                    "confidence": row.get("confidence", ""),
                    "daynight": row.get("daynight", ""),
                }
            )
        return rows
