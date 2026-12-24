import React, { useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiGeoJsonFeature,
  type EvidencePacket,
} from '../types';

interface EvidenceDrawerProps {
  packet: EvidencePacket | null;
  feature: AoiGeoJsonFeature | null;
  dataBaseUrl: string;
  onClose: () => void;
}

const GATE_DEFINITIONS: Array<{
  key: keyof EvidencePacket['gates'];
  label: string;
  detail: string;
}> = [
  { key: 'orbit_separated', label: 'G1 · Orbit Split', detail: 'Strict ASC/DESC & relative orbit' },
  { key: 'cloud_snow_ok', label: 'G2 · Cloud & Snow', detail: 'S2 SCL >=70% valid, NDSI snow <=15%' },
  { key: 'water_tide_ok', label: 'G3 · Water & Tide', detail: 'Dynamic NDWI shoreline stability' },
  { key: 'dem_slope_quarry_ok', label: 'G4 · DEM & Quarry', detail: 'GLO-30 slope <=20° & non-quarry OSM' },
  { key: 'seasonal_zscore_pass', label: 'G5 · Seasonal Z', detail: '±30d DOY median/MAD |Z| >= 3.0' },
  { key: 'persistence_pass', label: 'G6 · Persistence', detail: '>=2 SAR passes or cross-sensor' },
];

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = ({
  packet,
  feature,
  dataBaseUrl,
  onClose,
}) => {
  const [swipePct, setSwipePct] = useState<number>(54);
  const [chipView, setChipView] = useState<'compare' | 'sar_diff'>('compare');

  if (!packet) {
    return null;
  }

  const st = STATUS_COLORS[packet.status];
  const history = packet.metrics.zscore_history ?? [];
  const reasons = packet.metrics.rejection_reasons ?? [];

  const baselineUrl = `${dataBaseUrl}/${packet.evidence_chips.baseline_rgb}`;
  const latestUrl = `${dataBaseUrl}/${packet.evidence_chips.latest_rgb}`;
  const sarDiffUrl = `${dataBaseUrl}/${packet.evidence_chips.sar_diff}`;

  // Build SVG sparkline coordinates across [-4.5, +5.0]
  const svgW = 320;
  const svgH = 96;
  const padX = 12;
  const padY = 10;
  const minZ = -4.5;
  const maxZ = 5.0;

  const mapX = (idx: number) =>
    history.length <= 1
      ? svgW / 2
      : padX + (idx / (history.length - 1)) * (svgW - padX * 2);
  const mapY = (val: number) => {
    const clamped = Math.max(minZ, Math.min(maxZ, val));
    return padY + ((maxZ - clamped) / (maxZ - minZ)) * (svgH - padY * 2);
  };

  const buildPath = (extractor: (pt: (typeof history)[number]) => number | null) =>
    history
      .map((pt, idx) => {
        const v = extractor(pt);
        if (v === null) return '';
        return `${idx === 0 ? 'M' : 'L'} ${mapX(idx).toFixed(1)} ${mapY(v).toFixed(1)}`;
      })
      .filter(Boolean)
      .join(' ');

  return (
    <section className="evidence-drawer" aria-label="Evidence packet inspector">
      <div className="drawer-header">
        <div>
          <div className="drawer-kicker mono">
            <span>{packet.aoi.id}</span>
            <span className="dot-sep">·</span>
            <span>{packet.aoi.role === 'positive' ? 'POSITIVE BENCHMARK' : 'HARD NEGATIVE'}</span>
          </div>
          <h2 className="drawer-title">{packet.aoi.name}</h2>
          <div className="drawer-sub">
            {packet.aoi.country} · {CATEGORY_LABELS[packet.aoi.category] ?? packet.aoi.category}
          </div>
        </div>
        <button
          id="btn-close-drawer"
          type="button"
          className="icon-btn"
          aria-label="Close evidence drawer"
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      <div className="drawer-scroll">
        <div className="verdict-strip">
          <div>
            <span className="verdict-label">Verdict</span>
            <div className="verdict-status" style={{ color: st.hex }}>
              <span className="status-swatch" style={{ backgroundColor: st.hex }} />
              {st.label}
            </div>
          </div>
          <div className="verdict-right">
            <span className="verdict-label">Confidence</span>
            <div className="verdict-conf mono">{Math.round(packet.confidence * 100)}%</div>
          </div>
        </div>

        <div className="earth-launch-row">
          <a
            id="btn-open-google-earth"
            className="earth-btn"
            href={`https://earth.google.com/web/@${packet.aoi.center_lat},${packet.aoi.center_lon},1200a,4500d,35y,0h,45t,0r`}
            target="_blank"
            rel="noreferrer"
          >
            Open in Google Earth 3D ↗
          </a>
          <a
            className="earth-btn secondary"
            href={`https://www.google.com/maps/@${packet.aoi.center_lat},${packet.aoi.center_lon},15z/data=!3m1!1e3`}
            target="_blank"
            rel="noreferrer"
          >
            Google Satellite ↗
          </a>
        </div>

        {/* Before / After Chip Comparison Slider */}
        <div className="drawer-section">
          <div className="section-head">
            <h3>Imagery Chip Verification</h3>
            <div className="segmented small">
              <button
                id="chip-tab-compare"
                type="button"
                className={chipView === 'compare' ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setChipView('compare')}
              >
                Before / After Swipe
              </button>
              <button
                id="chip-tab-sar"
                type="button"
                className={chipView === 'sar_diff' ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setChipView('sar_diff')}
              >
                SAR VV Diff
              </button>
            </div>
          </div>

          {chipView === 'compare' ? (
            <div className="chip-compare-wrap">
              <div className="chip-stage">
                <img src={latestUrl} alt={`${packet.aoi.name} latest observation chip`} className="chip-img" />
                <div
                  className="chip-baseline-clip"
                  style={{ clipPath: `inset(0 ${100 - swipePct}% 0 0)` }}
                >
                  <img src={baselineUrl} alt="" className="chip-img" />
                </div>
                <div className="chip-divider" style={{ left: `${swipePct}%` }} aria-hidden="true" />
                <span className="chip-badge left mono">BASE {packet.window.baseline_start.slice(0, 4)}–{packet.window.baseline_end.slice(0, 4)}</span>
                <span className="chip-badge right mono">OBS {packet.window.observation_date}</span>
              </div>
              <label className="swipe-control" htmlFor="chip-swipe-slider">
                <span className="mono">Baseline</span>
                <input
                  id="chip-swipe-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={swipePct}
                  onChange={(e) => setSwipePct(Number(e.target.value))}
                />
                <span className="mono">Latest</span>
              </label>
            </div>
          ) : (
            <div className="chip-stage">
              <img src={sarDiffUrl} alt={`${packet.aoi.name} SAR backscatter diff chip`} className="chip-img" />
              <span className="chip-badge left mono">
                S1 {packet.metrics.orbit_direction} REL {packet.metrics.relative_orbit}
              </span>
              <span className="chip-badge right mono">VV Z {packet.metrics.sar_vv_zscore?.toFixed(2)}</span>
            </div>
          )}
        </div>

        {/* 6 Deterministic Gates */}
        <div className="drawer-section">
          <div className="section-head">
            <h3>False-Positive Rejection Gates</h3>
            <span className="mono muted">
              {Object.values(packet.gates).filter(Boolean).length}/6 PASS
            </span>
          </div>
          <div className="gates-grid">
            {GATE_DEFINITIONS.map((g) => {
              const passed = packet.gates[g.key];
              return (
                <div
                  key={g.key}
                  className={passed ? 'gate-badge pass' : 'gate-badge fail'}
                  title={g.detail}
                >
                  <span className="gate-icon" aria-hidden="true">
                    {passed ? '✓' : '✕'}
                  </span>
                  <div className="gate-copy">
                    <span className="gate-name">{g.label}</span>
                    <span className="gate-detail">{g.detail}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {reasons.length > 0 && (
            <ul className="rejection-list">
              {reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Seasonal Z-Score Sparkline */}
        {history.length > 0 && (
          <div className="drawer-section">
            <div className="section-head">
              <h3>Seasonal Z-Score Trajectory</h3>
              <div className="spark-legend mono">
                <span style={{ color: '#f97316' }}>■ SAR VV</span>
                <span style={{ color: '#38bdf8' }}>■ S2 NDBI</span>
                <span style={{ color: '#eab308' }}>■ VIIRS NTL</span>
              </div>
            </div>
            <div className="sparkline-box">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="sparkline-svg" role="img" aria-label="Multi-sensor Z-score sparkline">
                {/* ±3.0 trigger lines */}
                <line
                  x1={padX}
                  x2={svgW - padX}
                  y1={mapY(3.0)}
                  y2={mapY(3.0)}
                  stroke="#f97316"
                  strokeOpacity="0.4"
                  strokeDasharray="4 4"
                />
                <line
                  x1={padX}
                  x2={svgW - padX}
                  y1={mapY(0)}
                  y2={mapY(0)}
                  stroke="#64748b"
                  strokeOpacity="0.35"
                />
                <line
                  x1={padX}
                  x2={svgW - padX}
                  y1={mapY(-3.0)}
                  y2={mapY(-3.0)}
                  stroke="#38bdf8"
                  strokeOpacity="0.35"
                  strokeDasharray="4 4"
                />
                <text x={svgW - padX - 24} y={mapY(3.0) - 3} fill="#f97316" fontSize="8.5" fontFamily="IBM Plex Mono">
                  +3.0σ
                </text>
                <path d={buildPath((p) => p.ntl_z)} fill="none" stroke="#eab308" strokeWidth="1.75" />
                <path d={buildPath((p) => p.s2_ndbi_z)} fill="none" stroke="#38bdf8" strokeWidth="1.75" />
                <path d={buildPath((p) => p.sar_vv_z)} fill="none" stroke="#f97316" strokeWidth="2.2" />
                {history.map((pt, idx) =>
                  pt.sar_vv_z !== null ? (
                    <circle
                      key={pt.date}
                      cx={mapX(idx)}
                      cy={mapY(pt.sar_vv_z)}
                      r="2.8"
                      fill="#f97316"
                    />
                  ) : null
                )}
              </svg>
              <div className="spark-dates mono">
                <span>{history[0].date}</span>
                <span>{history[history.length - 1].date}</span>
              </div>
            </div>
          </div>
        )}

        {/* Sensor Metrics Table */}
        <div className="drawer-section">
          <div className="section-head">
            <h3>Multi-Sensor Metrics</h3>
            <span className="mono muted">
              {packet.metrics.orbit_direction} · Orb {packet.metrics.relative_orbit}
            </span>
          </div>
          <dl className="metrics-table mono">
            <div>
              <dt>SAR VV Z-score</dt>
              <dd>{packet.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}</dd>
            </div>
            <div>
              <dt>SAR VH Z-score</dt>
              <dd>{packet.metrics.sar_vh_zscore?.toFixed(2) ?? '—'}</dd>
            </div>
            <div>
              <dt>S2 Valid Fraction</dt>
              <dd>
                {packet.metrics.s2_valid_fraction !== null
                  ? `${Math.round(packet.metrics.s2_valid_fraction * 100)}%`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>S2 NDBI Z-score</dt>
              <dd>{packet.metrics.s2_ndbi_zscore?.toFixed(2) ?? '—'}</dd>
            </div>
            <div>
              <dt>S2 NDVI Z-score</dt>
              <dd>{packet.metrics.s2_ndvi_zscore?.toFixed(2) ?? '—'}</dd>
            </div>
            <div>
              <dt>VIIRS VNP46A2 Z</dt>
              <dd>{packet.metrics.vnp46a2_ntl_zscore?.toFixed(2) ?? '—'}</dd>
            </div>
            <div>
              <dt>FIRMS 7d Hotspots</dt>
              <dd>{packet.metrics.firms_hotspots_7d}</dd>
            </div>
            <div>
              <dt>Center (Lat, Lon)</dt>
              <dd>
                {packet.aoi.center_lat.toFixed(4)}, {packet.aoi.center_lon.toFixed(4)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Live Ingested Reference Feeds (STAC, OSM, USGS) */}
        {(packet.metrics.s2_scene_count_90d !== undefined ||
          packet.metrics.osm_feature_count !== undefined ||
          packet.metrics.usgs_quakes_12m !== undefined) && (
          <div className="drawer-section">
            <div className="section-head">
              <h3>Live Reference Feeds</h3>
              <span className="mono muted">03_Reference_Feeds</span>
            </div>
            <dl className="metrics-table mono">
              <div>
                <dt>S1 GRD Scenes (90d)</dt>
                <dd>
                  {packet.metrics.s1_scene_count_90d ?? 0}
                  {packet.metrics.s1_primary_orbit_passes
                    ? ` (${packet.metrics.s1_primary_orbit_passes} orb)`
                    : ''}
                </dd>
              </div>
              <div>
                <dt>S2 L2A Scenes (90d)</dt>
                <dd>
                  {packet.metrics.s2_scene_count_90d ?? 0} ({packet.metrics.s2_clear_count_90d ?? 0} clear)
                </dd>
              </div>
              <div>
                <dt>OSM Elements</dt>
                <dd>
                  {packet.metrics.osm_feature_count ?? 0}
                  {packet.metrics.osm_quarry_detected ? ' · QUARRY' : ''}
                </dd>
              </div>
              <div>
                <dt>USGS Quakes (12m, 50km)</dt>
                <dd>
                  {packet.metrics.usgs_quakes_12m ?? 0}
                  {packet.metrics.usgs_max_mag_12m !== null &&
                  packet.metrics.usgs_max_mag_12m !== undefined
                    ? ` · M${packet.metrics.usgs_max_mag_12m.toFixed(1)}`
                    : ''}
                </dd>
              </div>
            </dl>

            {((packet.metrics.osm_top_tags && packet.metrics.osm_top_tags.length > 0) ||
              (packet.metrics.dem_tile_ids && packet.metrics.dem_tile_ids.length > 0)) && (
              <div className="osm-tag-row">
                {(packet.metrics.osm_top_tags ?? []).map((tag) => {
                  const isQuarryTag = tag.includes('quarry') || tag.includes('mine');
                  return (
                    <span
                      key={tag}
                      className={isQuarryTag ? 'osm-tag danger mono' : 'osm-tag mono'}
                    >
                      {tag}
                    </span>
                  );
                })}
                {(packet.metrics.dem_tile_ids ?? []).map((tileId) => (
                  <span key={tileId} className="osm-tag mono">
                    DEM: {tileId}
                  </span>
                ))}
              </div>
            )}

            {packet.metrics.usgs_latest_event && (
              <div className="seismic-note mono">
                Latest seismic:{' '}
                {packet.metrics.usgs_latest_url ? (
                  <a
                    className="ref-link"
                    href={packet.metrics.usgs_latest_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {packet.metrics.usgs_latest_event} ↗
                  </a>
                ) : (
                  packet.metrics.usgs_latest_event
                )}
              </div>
            )}

            {(packet.metrics.latest_s2_visual_cog || packet.metrics.latest_s1_browse_url) && (
              <div className="asset-links-row">
                {packet.metrics.latest_s2_visual_cog && (
                  <a
                    className="ref-link"
                    href={packet.metrics.latest_s2_visual_cog}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Latest S2 Visual COG ↗
                  </a>
                )}
                {packet.metrics.latest_s1_browse_url && (
                  <a
                    className="ref-link"
                    href={packet.metrics.latest_s1_browse_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Latest S1 Browse ↗
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {/* Context & Provenance */}
        <div className="drawer-section">
          <div className="section-head">
            <h3>Site Context & Provenance</h3>
          </div>
          {feature?.properties.expected_signature && (
            <p className="context-copy">{feature.properties.expected_signature}</p>
          )}
          <div className="provenance-meta mono">
            <div>Packet: {packet.packet_id}</div>
            <div>
              Window: {packet.window.baseline_start} → {packet.window.baseline_end} vs{' '}
              {packet.window.observation_date}
            </div>
            <div>Items: {packet.provenance.stac_items.join(', ') || 'None'}</div>
          </div>
          {feature?.properties.public_reference_url && (
            <a
              className="ref-link"
              href={feature.properties.public_reference_url}
              target="_blank"
              rel="noreferrer"
            >
              Open public facility reference ↗
            </a>
          )}
        </div>
      </div>
    </section>
  );
};
