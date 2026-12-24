"""Configuration, verified 2026–2027 endpoints, rate-limit budgets, and gate thresholds."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
SCHEMAS_DIR = REPO_ROOT / "schemas"
DEFAULT_AOI_REGISTRY = DATA_DIR / "aoi_registry_starter.geojson"
DEFAULT_PACKETS_DIR = DATA_DIR / "evidence_packets"
DEFAULT_CHIPS_DIR = DATA_DIR / "sample_chips"


@dataclass(frozen=True)
class EndpointConfig:
    """Verified $0-stack endpoints accounting for 2026–2027 API migrations."""

    # CDSE migrates from legacy STAC to SFEOS STAC on Jan 12, 2027
    cdse_stac_url: str = os.getenv(
        "CDSE_STAC_URL",
        "https://stac.opensearch.dataspace.copernicus.eu/v1",
    )
    cdse_legacy_stac_url: str = "https://stac.dataspace.copernicus.eu/v1"
    earth_search_url: str = os.getenv(
        "EARTH_SEARCH_URL",
        "https://earth-search.aws.element84.com/v1",
    )
    earth_search_v2_url: str = "https://earth-search.aws.element84.com/v2"
    asf_vertex_url: str = os.getenv(
        "ASF_VERTEX_URL",
        "https://api.daac.asf.alaska.edu/services/search/param",
    )
    firms_area_url: str = os.getenv(
        "FIRMS_AREA_URL",
        "https://firms.modaps.eosdis.nasa.gov/api/area",
    )
    viirs_laads_base_url: str = os.getenv(
        "VIIRS_LAADS_BASE_URL",
        "https://ladsweb.modaps.eosdis.nasa.gov/archive/allData/5200/VNP46A2",
    )
    usgs_quakes_url: str = os.getenv(
        "USGS_QUAKES_URL",
        "https://earthquake.usgs.gov/fdsnws/event/1",
    )
    opensky_api_url: str = os.getenv(
        "OPENSKY_API_URL",
        "https://opensky-network.org/api",
    )
    opensky_token_url: str = os.getenv(
        "OPENSKY_TOKEN_URL",
        "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token",
    )
    cop_dem_s3_bucket: str = "copernicus-dem-30m"
    cop_dem_s3_region: str = "eu-central-1"
    overpass_url: str = os.getenv(
        "OVERPASS_URL",
        "https://overpass-api.de/api/interpreter",
    )
    overpass_fallback_url: str = os.getenv(
        "OVERPASS_FALLBACK_URL",
        "https://overpass.private.coffee/api/interpreter",
    )


@dataclass(frozen=True)
class RateLimitConfig:
    """Verified per-feed rate limits and politeness budgets."""

    asf_requests_per_minute: int = 250
    firms_transactions_per_10min: int = 5000
    usgs_max_events_per_request: int = 20000
    usgs_min_delay_seconds: float = 1.0
    opensky_daily_credits_anon: int = 400
    opensky_daily_credits_standard: int = 4000
    opensky_daily_credits_feeder: int = 8000
    overpass_backoff_seconds: float = 30.0
    overpass_timeout_seconds: int = 180
    # Required custom User-Agent since April 2026 Overpass HTTP 406 enforcement
    user_agent: str = os.getenv(
        "OBSERVATORY_USER_AGENT",
        "StrategicFacilityObservatory/0.1.0 (+https://github.com/conficked/strategic-facility-observatory)",
    )


@dataclass(frozen=True)
class GateThresholds:
    """Deterministic false-positive rejection gate thresholds."""

    min_s2_valid_fraction: float = 0.70
    max_snow_fraction: float = 0.15
    ndsi_snow_threshold: float = 0.40
    ndwi_water_threshold: float = 0.20
    max_water_oscillation_fraction: float = 0.20
    max_dem_slope_degrees: float = 20.0
    max_steep_pixel_fraction: float = 0.25
    doy_window_days: int = 30
    zscore_trigger_threshold: float = 3.0
    zscore_corroboration_threshold: float = 2.0
    mad_epsilon: float = 1e-6
    mad_consistency_factor: float = 1.4826
    min_consecutive_sar_passes: int = 2


@dataclass(frozen=True)
class AuthConfig:
    """Optional free API credentials loaded strictly from environment variables."""

    earthdata_user: str | None = os.getenv("EARTHDATA_USER")
    earthdata_pass: str | None = os.getenv("EARTHDATA_PASS")
    laads_token: str | None = os.getenv("LAADS_TOKEN")
    firms_map_key: str | None = os.getenv("FIRMS_MAP_KEY")
    opensky_client_id: str | None = os.getenv("OPENSKY_CLIENT_ID")
    opensky_client_secret: str | None = os.getenv("OPENSKY_CLIENT_SECRET")
    cdse_access_token: str | None = os.getenv("CDSE_ACCESS_TOKEN")


@dataclass(frozen=True)
class ObservatoryConfig:
    """Top-level immutable configuration bundle."""

    endpoints: EndpointConfig = EndpointConfig()
    rate_limits: RateLimitConfig = RateLimitConfig()
    gates: GateThresholds = GateThresholds()
    auth: AuthConfig = AuthConfig()
    cache_dir: Path = Path(os.getenv("OBSERVATORY_CACHE_DIR", str(REPO_ROOT / ".cache")))
    pipeline_version: str = "0.1.0"
    schema_version: str = "1.0.0"


def load_config() -> ObservatoryConfig:
    """Construct a fresh ObservatoryConfig from current environment variables."""
    return ObservatoryConfig(
        endpoints=EndpointConfig(
            cdse_stac_url=os.getenv(
                "CDSE_STAC_URL",
                "https://stac.opensearch.dataspace.copernicus.eu/v1",
            ),
            earth_search_url=os.getenv(
                "EARTH_SEARCH_URL",
                "https://earth-search.aws.element84.com/v1",
            ),
            asf_vertex_url=os.getenv(
                "ASF_VERTEX_URL",
                "https://api.daac.asf.alaska.edu/services/search/param",
            ),
            firms_area_url=os.getenv(
                "FIRMS_AREA_URL",
                "https://firms.modaps.eosdis.nasa.gov/api/area",
            ),
            viirs_laads_base_url=os.getenv(
                "VIIRS_LAADS_BASE_URL",
                "https://ladsweb.modaps.eosdis.nasa.gov/archive/allData/5200/VNP46A2",
            ),
            usgs_quakes_url=os.getenv(
                "USGS_QUAKES_URL",
                "https://earthquake.usgs.gov/fdsnws/event/1",
            ),
            opensky_api_url=os.getenv(
                "OPENSKY_API_URL",
                "https://opensky-network.org/api",
            ),
            opensky_token_url=os.getenv(
                "OPENSKY_TOKEN_URL",
                "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token",
            ),
            overpass_url=os.getenv(
                "OVERPASS_URL",
                "https://overpass-api.de/api/interpreter",
            ),
            overpass_fallback_url=os.getenv(
                "OVERPASS_FALLBACK_URL",
                "https://overpass.private.coffee/api/interpreter",
            ),
        ),
        rate_limits=RateLimitConfig(
            user_agent=os.getenv(
                "OBSERVATORY_USER_AGENT",
                "StrategicFacilityObservatory/0.1.0 (+https://github.com/conficked/strategic-facility-observatory)",
            ),
        ),
        gates=GateThresholds(),
        auth=AuthConfig(
            earthdata_user=os.getenv("EARTHDATA_USER"),
            earthdata_pass=os.getenv("EARTHDATA_PASS"),
            laads_token=os.getenv("LAADS_TOKEN"),
            firms_map_key=os.getenv("FIRMS_MAP_KEY"),
            opensky_client_id=os.getenv("OPENSKY_CLIENT_ID"),
            opensky_client_secret=os.getenv("OPENSKY_CLIENT_SECRET"),
            cdse_access_token=os.getenv("CDSE_ACCESS_TOKEN"),
        ),
        cache_dir=Path(os.getenv("OBSERVATORY_CACHE_DIR", str(REPO_ROOT / ".cache"))),
    )
