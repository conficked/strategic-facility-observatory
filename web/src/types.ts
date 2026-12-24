export type AlertStatus =
  | 'NO_ALERT'
  | 'TRANSIENT_WATCH'
  | 'CANDIDATE_CHANGE'
  | 'VERIFIED_CHANGE'
  | 'MASKED';

export type AoiRole = 'positive' | 'hard_negative';

export interface ZScorePoint {
  date: string;
  sar_vv_z: number | null;
  s2_ndbi_z: number | null;
  ntl_z: number | null;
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
    rgba: [245, 158, 11, 220],
    label: 'Verified Change',
    short: 'Verified',
  },
  CANDIDATE_CHANGE: {
    hex: '#eab308',
    rgba: [234, 179, 8, 210],
    label: 'Candidate Change',
    short: 'Candidate',
  },
  TRANSIENT_WATCH: {
    hex: '#38bdf8',
    rgba: [56, 189, 248, 200],
    label: 'Transient Watch',
    short: 'Watch',
  },
  MASKED: {
    hex: '#94a3b8',
    rgba: [148, 163, 184, 200],
    label: 'Suppressed',
    short: 'Suppressed',
  },
  NO_ALERT: {
    hex: '#10b981',
    rgba: [16, 185, 129, 200],
    label: 'Nominal',
    short: 'Nominal',
  },
};

export const CATEGORY_LABELS: Record<string, string> = {
  airbase: 'Aviation Facility',
  naval_yard: 'Maritime / Shipyard',
  industrial_buildout: 'Industrial Buildout',
  hard_negative_quarry: 'Calibration · Extraction',
  hard_negative_ag: 'Calibration · Agriculture',
  hard_negative_seasonal_water: 'Calibration · Hydrology',
  hard_negative_snow: 'Calibration · Cryosphere',
};
