export type AlertStatus =
  | 'NO_ALERT'
  | 'TRANSIENT_WATCH'
  | 'CANDIDATE_CHANGE'
  | 'VERIFIED_CHANGE'
  | 'MASKED';

export type AoiRole = 'positive' | 'hard_negative';
export type WorkspaceView = 'geospatial' | 'matrix' | 'analytics';
export type BasemapMode = 'satellite' | 'osm' | 'offline';
export type ProjectionMode = 'globe' | 'mercator';

export interface TimeseriesFrame {
  year: number;
  date: string;
  scene_id: string;
  chip: string;
  cloud_cover: number;
  valid_fraction: number;
  snow_fraction: number;
  water_fraction: number;
  ndvi: number;
  ndbi: number;
  ndwi: number;
  ndsi: number;
}

export interface DemStats {
  source: string;
  tile_used?: string;
  min_elev_m: number;
  mean_elev_m: number;
  max_elev_m: number;
  relief_m: number;
  mean_slope_deg: number;
  p95_slope_deg: number;
  steep_fraction_gt20: number;
  elev_profile_m: number[];
}

export interface ZScorePoint {
  date: string;
  sar_vv_z: number | null;
  s2_ndbi_z: number | null;
  ntl_z: number | null;
}

export interface UsgsQuakePoint {
  aoi_id: string;
  lon: number;
  lat: number;
  depth_km: number;
  mag: number;
  date: string;
  place: string;
  url: string;
}

export interface OsmFeaturePoint {
  aoi_id: string;
  lon: number;
  lat: number;
  name: string;
  kind: 'aviation' | 'defense' | 'extraction' | 'maritime' | 'industrial';
  tag: string;
}

export interface EvidencePacket {
  schema_version: string;
  packet_id: string;
  aoi: {
    id: string;
    name: string;
    country: string;
    category: string;
    role: AoiRole;
    bbox: [number, number, number, number];
    center_lat: number;
    center_lon: number;
  };
  window: {
    baseline_start: string;
    baseline_end: string;
    observation_date: string;
  };
  status: AlertStatus;
  confidence: number;
  metrics: {
    sar_vv_zscore: number | null;
    sar_vh_zscore: number | null;
    orbit_direction: 'ASCENDING' | 'DESCENDING' | null;
    relative_orbit: number | null;
    s2_valid_fraction: number | null;
    s2_ndbi_zscore: number | null;
    s2_ndvi_zscore: number | null;
    vnp46a2_ntl_zscore: number | null;
    firms_hotspots_7d: number;
    zscore_history?: ZScorePoint[];
    rejection_reasons?: string[];
    s1_scene_count_90d?: number;
    s1_primary_orbit_passes?: number;
    s2_scene_count_90d?: number;
    s2_clear_count_90d?: number;
    s2_latest_cloud_cover?: number | null;
    latest_s2_visual_cog?: string;
    latest_s1_browse_url?: string;
    osm_feature_count?: number;
    osm_top_tags?: string[];
    osm_quarry_detected?: boolean;
    usgs_quakes_12m?: number;
    usgs_max_mag_12m?: number | null;
    usgs_latest_event?: string;
    usgs_latest_url?: string;
    dem_tile_count?: number;
    dem_tile_ids?: string[];
    chip_source?: string;
    chip_baseline_date?: string;
    chip_baseline_scene?: string;
    chip_latest_date?: string;
    chip_latest_scene?: string;
    timeseries_frames?: TimeseriesFrame[];
    dem_stats?: DemStats;
    real_water_oscillation_fraction?: number;
    real_persistent_water_fraction?: number;
    real_ndbi_delta?: number;
    real_ndvi_delta?: number;
    real_ndwi_delta?: number;
    real_ndbi_zscore?: number;
    real_ndvi_zscore?: number;
    real_snow_fraction?: number;
  };
  gates: {
    orbit_separated: boolean;
    cloud_snow_ok: boolean;
    water_tide_ok: boolean;
    dem_slope_quarry_ok: boolean;
    seasonal_zscore_pass: boolean;
    persistence_pass: boolean;
  };
  evidence_chips: {
    baseline_rgb: string;
    latest_rgb: string;
    sar_diff: string;
  };
  provenance: {
    stac_items: string[];
    generated_at_utc: string;
    pipeline_version: string;
    data_source_mode?: string;
  };
}

export interface FeedHealthEntry {
  id: string;
  label: string;
  layer: string;
  status: 'ok' | 'key_optional' | 'degraded';
  note: string;
}

export interface PacketManifest {
  generated_at_utc: string;
  observation_date: string;
  pipeline_version: string;
  data_source_mode: string;
  ingested_reference_feeds?: {
    stac_window?: string | null;
    sentinel2_scenes_total?: number;
    sentinel1_scenes_total?: number;
    osm_elements_total?: number;
    usgs_quakes_12m_total?: number;
    dem_tiles_total?: number;
  };
  scoreboard: {
    total_aois: number;
    true_positives: number;
    false_positives: number;
    true_negatives: number;
    false_negatives: number;
    precision: number;
    recall: number;
  };
  feeds: FeedHealthEntry[];
  packet_files: string[];
}

export interface AoiGeoJsonFeature {
  type: 'Feature';
  id: string;
  properties: {
    id: string;
    name: string;
    country: string;
    category: string;
    role: AoiRole;
    center_lat: number;
    center_lon: number;
    bbox: [number, number, number, number];
    expected_signature?: string;
    public_reference_url?: string;
    notes?: string;
    status?: AlertStatus;
    confidence?: number;
  };
  geometry: {
    type: 'Polygon';
    coordinates: number[][][];
  };
}

export interface AoiFeatureCollection {
  type: 'FeatureCollection';
  features: AoiGeoJsonFeature[];
}

export const STATUS_COLORS: Record<
  AlertStatus,
  { hex: string; rgba: [number, number, number, number]; label: string; short: string }
> = {
  VERIFIED_CHANGE: {
    hex: '#f59e0b',
    rgba: [245, 158, 11, 230],
    label: 'Verified Change',
    short: 'Verified',
  },
  CANDIDATE_CHANGE: {
    hex: '#eab308',
    rgba: [234, 179, 8, 220],
    label: 'Candidate',
    short: 'Candidate',
  },
  TRANSIENT_WATCH: {
    hex: '#38bdf8',
    rgba: [56, 189, 248, 210],
    label: 'Transient Watch',
    short: 'Watch',
  },
  MASKED: {
    hex: '#8b99ab',
    rgba: [139, 153, 171, 210],
    label: 'Suppressed',
    short: 'Suppressed',
  },
  NO_ALERT: {
    hex: '#10b981',
    rgba: [16, 185, 129, 210],
    label: 'Nominal',
    short: 'Nominal',
  },
};

export const CATEGORY_LABELS: Record<string, string> = {
  airbase: 'Aviation',
  naval_yard: 'Maritime / Shipyard',
  industrial_buildout: 'Industrial Buildout',
  hard_negative_quarry: 'Neg · Extraction',
  hard_negative_ag: 'Neg · Agriculture',
  hard_negative_seasonal_water: 'Neg · Hydrology',
  hard_negative_snow: 'Neg · Cryosphere',
};
