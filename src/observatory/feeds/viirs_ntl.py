"""VIIRS Black Marble VNP46A2 (v2.0) 500 m nighttime lights client & quality filter."""

from __future__ import annotations

import math
from datetime import date
from typing import Any

import numpy as np
import requests

from observatory.config import ObservatoryConfig, load_config


class ViirsNtlClient:
    """Helper for NASA LAADS DAAC VIIRS VNP46A2 v2.0 (float radiance, MQF==0)."""

    COLLECTION_DOI = "10.5067/VIIRS/VNP46A2.002"
    DNB_DATASET = "HDFEOS/GRIDS/VNP_Grid_DNB/Data Fields/Gap_Filled_DNB_BRDF-Corrected_NTL"
    MQF_DATASET = "HDFEOS/GRIDS/VNP_Grid_DNB/Data Fields/Mandatory_Quality_Flag"
    FILL_VALUE = 65535.0

    def __init__(
        self,
        config: ObservatoryConfig | None = None,
        session: requests.Session | None = None,
        token: str | None = None,
    ) -> None:
        self.config = config or load_config()
        self.base_url = self.config.endpoints.viirs_laads_base_url.rstrip("/")
        self.token = token or self.config.auth.laads_token
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": self.config.rate_limits.user_agent})
        if self.token:
            self.session.headers.update({"Authorization": f"Bearer {self.token}"})

    @staticmethod
    def latlon_to_hv_tile(lat: float, lon: float) -> tuple[int, int]:
        """Convert WGS84 lat/lon to standard 10°x10° VIIRS Black Marble grid tile (h, v)."""
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            raise ValueError(f"Coordinates out of range: lat={lat}, lon={lon}")
        h = min(35, max(0, int(math.floor((lon + 180.0) / 10.0))))
        v = min(17, max(0, int(math.floor((90.0 - lat) / 10.0))))
        return h, v

    def tile_directory_url(self, obs_date: date) -> str:
        """Build LAADS DAAC VNP46A2 v2.0 daily directory URL."""
        doy = obs_date.timetuple().tm_yday
        return f"{self.base_url}/{obs_date.year}/{doy:03d}.json"

    def list_granules_for_date(self, obs_date: date, lat: float, lon: float) -> list[dict[str, Any]]:
        """List matching VNP46A2 HDF-EOS5 granules for the AOI tile on obs_date."""
        h, v = self.latlon_to_hv_tile(lat, lon)
        tile_tag = f"h{h:02d}v{v:02d}"
        resp = self.session.get(self.tile_directory_url(obs_date), timeout=30)
        resp.raise_for_status()
        entries = resp.json()
        content = entries.get("content", entries) if isinstance(entries, dict) else entries
        return [item for item in content if tile_tag in str(item.get("name", ""))]

    @classmethod
    def filter_high_quality_radiance(
        cls,
        radiance: np.ndarray,
        mandatory_quality_flag: np.ndarray,
    ) -> tuple[np.ndarray, float]:
        """Keep only v2.0 float radiance pixels where Mandatory_Quality_Flag == 0.

        v2.0 flags 1-5 cover poor quality, lunar eclipse, aurora, and glint.
        Returns (valid_radiance_1d, valid_fraction).
        """
        rad = np.asarray(radiance, dtype=np.float64)
        mqf = np.asarray(mandatory_quality_flag)
        if rad.shape != mqf.shape:
            raise ValueError(f"Shape mismatch: radiance {rad.shape} vs MQF {mqf.shape}")
        if rad.size == 0:
            return np.array([], dtype=np.float64), 0.0

        valid_mask = (mqf == 0) & np.isfinite(rad) & (rad >= 0.0) & (rad < cls.FILL_VALUE)
        valid_fraction = float(np.mean(valid_mask))
        return rad[valid_mask], valid_fraction
