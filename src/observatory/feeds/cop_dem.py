"""Copernicus DEM GLO-30 (AWS S3 --no-sign-request) tile resolver and slope helper."""

from __future__ import annotations

import math

import numpy as np

from observatory.config import ObservatoryConfig, load_config


class CopernicusDemClient:
    """Resolves public AWS S3 Copernicus DEM GLO-30 COG keys and computes terrain slope."""

    def __init__(self, config: ObservatoryConfig | None = None) -> None:
        self.config = config or load_config()
        self.bucket = self.config.endpoints.cop_dem_s3_bucket
        self.region = self.config.endpoints.cop_dem_s3_region

    @staticmethod
    def tile_name_for_latlon(lat: float, lon: float) -> str:
        """Return standard 1-degree Copernicus GLO-30 tile stem for a lat/lon coordinate."""
        lat_floor = math.floor(lat)
        lon_floor = math.floor(lon)
        ns = "N" if lat_floor >= 0 else "S"
        ew = "E" if lon_floor >= 0 else "W"
        return f"Copernicus_DSM_COG_10_{ns}{abs(lat_floor):02d}_00_{ew}{abs(lon_floor):03d}_00_DEM"

    def s3_uri_for_latlon(self, lat: float, lon: float) -> str:
        """Build unsigned S3 URI for the 30 m DEM GeoTIFF tile."""
        stem = self.tile_name_for_latlon(lat, lon)
        return f"s3://{self.bucket}/{stem}/{stem}.tif"

    def https_url_for_latlon(self, lat: float, lon: float) -> str:
        """Build direct HTTPS COG URL (no AWS credentials required)."""
        stem = self.tile_name_for_latlon(lat, lon)
        return f"https://{self.bucket}.s3.{self.region}.amazonaws.com/{stem}/{stem}.tif"

    def tiles_for_bbox(self, bbox: tuple[float, float, float, float]) -> list[str]:
        """Return all unique Copernicus GLO-30 HTTPS COG URLs covering a bounding box."""
        west, south, east, north = bbox
        urls: list[str] = []
        seen: set[str] = set()
        for lat_deg in range(math.floor(south), math.floor(north) + 1):
            for lon_deg in range(math.floor(west), math.floor(east) + 1):
                url = self.https_url_for_latlon(float(lat_deg), float(lon_deg))
                if url not in seen:
                    seen.add(url)
                    urls.append(url)
        return urls

    @staticmethod
    def compute_slope_degrees(
        elevation_m: np.ndarray,
        center_lat: float,
        *,
        arcsec_lat: float = 1.0,
    ) -> np.ndarray:
        """Derive slope in degrees from a GLO-30 elevation array, correcting spacing above 50°."""
        elev = np.asarray(elevation_m, dtype=np.float64)
        if elev.ndim != 2 or elev.shape[0] < 2 or elev.shape[1] < 2:
            raise ValueError("Elevation array must be 2D with shape >= (2, 2)")

        # GLO-30 longitudinal arcsec widens above 50 deg latitude
        abs_lat = abs(center_lat)
        if abs_lat >= 80.0:
            arcsec_lon = 5.0
        elif abs_lat >= 70.0:
            arcsec_lon = 3.0
        elif abs_lat >= 60.0:
            arcsec_lon = 2.0
        elif abs_lat >= 50.0:
            arcsec_lon = 1.5
        else:
            arcsec_lon = 1.0

        meters_per_deg_lat = 111_320.0
        dy = (arcsec_lat / 3600.0) * meters_per_deg_lat
        dx = max(1.0, (arcsec_lon / 3600.0) * meters_per_deg_lat * math.cos(math.radians(center_lat)))

        dz_dy, dz_dx = np.gradient(elev, dy, dx)
        slope_rad = np.arctan(np.hypot(dz_dx, dz_dy))
        return np.degrees(slope_rad)
