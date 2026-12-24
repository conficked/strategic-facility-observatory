import React, { useCallback, useRef, useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiGeoJsonFeature,
  type EvidencePacket,
} from '../types';

export type TimelineStyle = 'curtain' | 'dissolve';

interface EvidenceDrawerProps {
  packet: EvidencePacket | null;
  feature: AoiGeoJsonFeature | null;
  dataBaseUrl: string;
  swipePct: number;
  timelineStyle: TimelineStyle;
  onChangeSwipePct: (pct: number) => void;
  onChangeTimelineStyle: (style: TimelineStyle) => void;
  onClose: () => void;
}

type InspectorTab = 'imagery' | 'gates' | 'provenance';

const GATE_DEFINITIONS: Array<{
  key: keyof EvidencePacket['gates'];
  code: string;
  label: string;
  detail: string;
}> = [
  { key: 'orbit_separated', code: 'G1', label: 'Orbit Geometry', detail: 'Strict ASC/DESC & relative orbit match' },
  { key: 'cloud_snow_ok', code: 'G2', label: 'Cloud & Cryosphere', detail: 'S2 SCL >=70% valid, NDSI snow <=15%' },
  { key: 'water_tide_ok', code: 'G3', label: 'Hydrology & Tide', detail: 'Dynamic NDWI shoreline stability' },
  { key: 'dem_slope_quarry_ok', code: 'G4', label: 'Terrain & Extraction', detail: 'GLO-30 slope <=20° & non-quarry OSM' },
  { key: 'seasonal_zscore_pass', code: 'G5', label: 'Seasonal Baseline', detail: '±30d DOY median/MAD |Z| >= 3.0' },
  { key: 'persistence_pass', code: 'G6', label: 'Multi-Pass Persistence', detail: '>=2 SAR passes or cross-sensor match' },
];

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = ({
  packet,
  feature,
  dataBaseUrl,
  swipePct,
  timelineStyle,
  onChangeSwipePct,
  onChangeTimelineStyle,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('imagery');
  const [chipView, setChipView] = useState<'compare' | 'sar_diff'>('compare');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateSwipeFromClientX = useCallback(
    (clientX: number) => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pct = ((clientX - rect.left) / rect.width) * 100;
      onChangeSwipePct(Math.max(0, Math.min(100, Math.round(pct))));
    },
    [onChangeSwipePct]
  );

  if (!packet) {
    return null;
  }

  const st = STATUS_COLORS[packet.status];
  const history = packet.metrics.zscore_history ?? [];
  const reasons = packet.metrics.rejection_reasons ?? [];
  const passedCount = Object.values(packet.gates).filter(Boolean).length;

  const baselineUrl = `${dataBaseUrl}/${packet.evidence_chips.baseline_rgb}`;
  const latestUrl = `${dataBaseUrl}/${packet.evidence_chips.latest_rgb}`;
  const sarDiffUrl = `${dataBaseUrl}/${packet.evidence_chips.sar_diff}`;

  const baseDateLabel = packet.metrics.chip_baseline_date ?? packet.window.baseline_start.slice(0, 4);
  const latestDateLabel = packet.metrics.chip_latest_date ?? packet.window.observation_date;

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${packet.packet_id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Sparkline geometry across [-5.5, +6.2]
  const svgW = 336;
  const svgH = 112;
  const padX = 28;
  const padY = 14;
  const minZ = -5.5;
  const maxZ = 6.2;

  const mapX = (idx: number) =>
    history.length <= 1
      ? svgW / 2
      : padX + (idx / (history.length - 1)) * (svgW - padX - 12);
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
    <section className="inspector-drawer" aria-label="Facility evidence inspector">
      {/* Pinned Header */}
      <div className="inspector-header">
        <div className="inspector-head-copy">
          <div className="inspector-kicker mono">
            <span>{packet.aoi.id}</span>
            <span>·</span>
            <span>{packet.aoi.center_lat.toFixed(4)}°, {packet.aoi.center_lon.toFixed(4)}°</span>
          </div>
          <h2 className="inspector-title">{packet.aoi.name}</h2>
          <div className="inspector-sub">
            {packet.aoi.country} · {CATEGORY_LABELS[packet.aoi.category] ?? packet.aoi.category}
          </div>
        </div>
        <button
          id="btn-close-drawer"
          type="button"
          className="ghost-icon-btn"
          aria-label="Close inspector"
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      {/* Executive Verdict Strip */}
      <div className="verdict-bar">
        <div className="verdict-badge" style={{ color: st.hex }}>
          <span className="dot" style={{ backgroundColor: st.hex }} />
          <span>{st.label}</span>
        </div>
        <div className="verdict-meta mono">
          <span>{passedCount}/6 Gates</span>
          <span className="pill-div" />
          <strong>{Math.round(packet.confidence * 100)}% conf</strong>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div className="inspector-tabs" role="tablist" aria-label="Inspector sections">
        <button
          id="inspector-tab-imagery"
          type="button"
          role="tab"
          aria-selected={activeTab === 'imagery'}
          className={activeTab === 'imagery' ? 'ins-tab active' : 'ins-tab'}
          onClick={() => setActiveTab('imagery')}
        >
          Imagery
        </button>
        <button
          id="inspector-tab-gates"
          type="button"
          role="tab"
          aria-selected={activeTab === 'gates'}
          className={activeTab === 'gates' ? 'ins-tab active' : 'ins-tab'}
          onClick={() => setActiveTab('gates')}
        >
          Gates & Signal
        </button>
        <button
          id="inspector-tab-provenance"
          type="button"
          role="tab"
          aria-selected={activeTab === 'provenance'}
          className={activeTab === 'provenance' ? 'ins-tab active' : 'ins-tab'}
          onClick={() => setActiveTab('provenance')}
        >
          Provenance
        </button>
      </div>

      {/* Tab Body */}
      <div className="inspector-scroll">
        {activeTab === 'imagery' && (
          <div className="tab-pane">
            <div className="pane-row-head">
              <span className="pane-label">Globe-Synced Sentinel-2 Timeline</span>
              <div className="seg-group compact">
                <button
                  id="chip-tab-compare"
                  type="button"
                  className={chipView === 'compare' && timelineStyle === 'curtain' ? 'seg-item active' : 'seg-item'}
                  onClick={() => {
                    setChipView('compare');
                    onChangeTimelineStyle('curtain');
                  }}
                >
                  Curtain
                </button>
                <button
                  id="chip-tab-dissolve"
                  type="button"
                  className={chipView === 'compare' && timelineStyle === 'dissolve' ? 'seg-item active' : 'seg-item'}
                  onClick={() => {
                    setChipView('compare');
                    onChangeTimelineStyle('dissolve');
                  }}
                >
                  Dissolve
                </button>
                <button
                  id="chip-tab-sar"
                  type="button"
                  className={chipView === 'sar_diff' ? 'seg-item active' : 'seg-item'}
                  onClick={() => setChipView('sar_diff')}
                >
                  Diff
                </button>
              </div>
            </div>

            {chipView === 'compare' ? (
              <div className="curtain-container">
                <div
                  ref={stageRef}
                  className="curtain-stage"
                  onPointerDown={(e) => {
                    draggingRef.current = true;
                    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                    updateSwipeFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (draggingRef.current) updateSwipeFromClientX(e.clientX);
                  }}
                  onPointerUp={() => {
                    draggingRef.current = false;
                  }}
                >
                  <img
                    src={baselineUrl}
                    alt={`${packet.aoi.name} Sentinel-2 baseline ${baseDateLabel}`}
                    className="curtain-img"
                    draggable={false}
                  />
                  <img
                    src={latestUrl}
                    alt={`${packet.aoi.name} Sentinel-2 observation ${latestDateLabel}`}
                    className="curtain-img"
                    style={
                      timelineStyle === 'curtain'
                        ? { clipPath: `inset(0 0 0 ${swipePct}%)`, opacity: 1 }
                        : { clipPath: 'none', opacity: swipePct / 100 }
                    }
                    draggable={false}
                  />
                  {timelineStyle === 'curtain' && (
                    <div className="curtain-line" style={{ left: `${swipePct}%` }} aria-hidden="true">
                      <span className="curtain-handle">⇄</span>
                    </div>
                  )}
                  <span className="curtain-tag left mono">S2 {baseDateLabel}</span>
                  <span className="curtain-tag right mono">S2 {latestDateLabel}</span>
                </div>
                <label className="curtain-slider" htmlFor="chip-swipe-slider">
                  <span className="mono">{baseDateLabel}</span>
                  <input
                    id="chip-swipe-slider"
                    type="range"
                    min={0}
                    max={100}
                    value={swipePct}
                    onChange={(e) => onChangeSwipePct(Number(e.target.value))}
                  />
                  <span className="mono">{latestDateLabel}</span>
                </label>
              </div>
            ) : (
              <div className="curtain-stage static">
                <img
                  src={sarDiffUrl}
                  alt={`${packet.aoi.name} multi-temporal change heatmap`}
                  className="curtain-img"
                />
                <span className="curtain-tag left mono">
                  {packet.metrics.orbit_direction} · ORB {packet.metrics.relative_orbit}
                </span>
                <span className="curtain-tag right mono">
                  SAR VV {packet.metrics.sar_vv_zscore?.toFixed(2)}σ
                </span>
              </div>
            )}

            {feature?.properties.expected_signature && (
              <div className="briefing-card">
                <div className="pane-label">Assessment Signature</div>
                <p className="briefing-text">{feature.properties.expected_signature}</p>
              </div>
            )}

            {reasons.length > 0 && (
              <div className="audit-alert">
                <div className="audit-alert-title">Suppression Rationale</div>
                <ul>
                  {reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="action-grid">
              <a
                id="btn-open-google-earth"
                className="action-btn primary"
                href={`https://earth.google.com/web/@${packet.aoi.center_lat},${packet.aoi.center_lon},1200a,4500d,35y,0h,45t,0r`}
                target="_blank"
                rel="noreferrer"
              >
                Google Earth 3D ↗
              </a>
              <a
                className="action-btn"
                href={`https://www.google.com/maps/@${packet.aoi.center_lat},${packet.aoi.center_lon},15z/data=!3m1!1e3`}
                target="_blank"
                rel="noreferrer"
              >
                Google Satellite ↗
              </a>
              <button
                id="btn-export-json"
                type="button"
                className="action-btn full-span"
                onClick={handleExportJson}
              >
                Download Evidence Packet JSON
              </button>
            </div>
          </div>
        )}

        {activeTab === 'gates' && (
          <div className="tab-pane">
            {history.length > 0 && (
              <div className="chart-panel">
                <div className="pane-row-head">
                  <span className="pane-label">Seasonal Z-Score Series</span>
                  <div className="chart-legend mono">
                    <span style={{ color: '#f59e0b' }}>— SAR VV</span>
                    <span style={{ color: '#60a5fa' }}>— NDBI</span>
                    <span style={{ color: '#34d399' }}>— VIIRS</span>
                  </div>
                </div>
                <svg viewBox={`0 0 ${svgW} ${svgH}`} className="z-chart" role="img" aria-label="Seasonal Z-score time series">
                  {/* ±3 sigma threshold lines */}
                  <line x1={padX} x2={svgW - 12} y1={mapY(3)} y2={mapY(3)} stroke="#f59e0b" strokeOpacity="0.45" strokeDasharray="3 3" />
                  <line x1={padX} x2={svgW - 12} y1={mapY(0)} y2={mapY(0)} stroke="rgba(255,255,255,0.14)" />
                  <line x1={padX} x2={svgW - 12} y1={mapY(-3)} y2={mapY(-3)} stroke="#60a5fa" strokeOpacity="0.35" strokeDasharray="3 3" />
                  <text x="4" y={mapY(3) + 3} fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono">+3σ</text>
                  <text x="8" y={mapY(0) + 3} fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">0</text>
                  <text x="4" y={mapY(-3) + 3} fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono">-3σ</text>
                  <path d={buildPath((p) => p.ntl_z)} fill="none" stroke="#34d399" strokeWidth="1.6" />
                  <path d={buildPath((p) => p.s2_ndbi_z)} fill="none" stroke="#60a5fa" strokeWidth="1.6" />
                  <path d={buildPath((p) => p.sar_vv_z)} fill="none" stroke="#f59e0b" strokeWidth="2.1" />
                  {history.map((pt, idx) =>
                    pt.sar_vv_z !== null ? (
                      <circle key={pt.date} cx={mapX(idx)} cy={mapY(pt.sar_vv_z)} r="2.8" fill="#f59e0b" />
                    ) : null
                  )}
                </svg>
                <div className="chart-axis mono">
                  <span>{history[0].date}</span>
                  <span>{history[history.length - 1].date}</span>
                </div>
              </div>
            )}

            <div className="pane-row-head">
              <span className="pane-label">Deterministic Gate Audit</span>
              <span className="mono muted">{passedCount}/6 Pass</span>
            </div>
            <div className="gate-list">
              {GATE_DEFINITIONS.map((g) => {
                const ok = packet.gates[g.key];
                return (
                  <div key={g.key} className={ok ? 'gate-row pass' : 'gate-row fail'}>
                    <span className="gate-code mono">{g.code}</span>
                    <div className="gate-text">
                      <div className="gate-title">{g.label}</div>
                      <div className="gate-desc">{g.detail}</div>
                    </div>
                    <span className="gate-pill mono">{ok ? 'PASS' : 'REJECT'}</span>
                  </div>
                );
              })}
            </div>

            <div className="pane-label">Multi-Sensor Metrics</div>
            <dl className="kv-grid mono">
              <div>
                <dt>SAR VV Z</dt>
                <dd>{packet.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}</dd>
              </div>
              <div>
                <dt>SAR VH Z</dt>
                <dd>{packet.metrics.sar_vh_zscore?.toFixed(2) ?? '—'}</dd>
              </div>
              <div>
                <dt>S2 Valid Pixel %</dt>
                <dd>{packet.metrics.s2_valid_fraction !== null ? `${Math.round(packet.metrics.s2_valid_fraction * 100)}%` : '—'}</dd>
              </div>
              <div>
                <dt>S2 NDBI Z</dt>
                <dd>{packet.metrics.s2_ndbi_zscore?.toFixed(2) ?? '—'}</dd>
              </div>
              <div>
                <dt>S2 NDVI Z</dt>
                <dd>{packet.metrics.s2_ndvi_zscore?.toFixed(2) ?? '—'}</dd>
              </div>
              <div>
                <dt>VIIRS VNP46A2 Z</dt>
                <dd>{packet.metrics.vnp46a2_ntl_zscore?.toFixed(2) ?? '—'}</dd>
              </div>
              <div>
                <dt>Orbit Geometry</dt>
                <dd>{packet.metrics.orbit_direction} {packet.metrics.relative_orbit}</dd>
              </div>
              <div>
                <dt>FIRMS 7d Thermal</dt>
                <dd>{packet.metrics.firms_hotspots_7d}</dd>
              </div>
            </dl>
          </div>
        )}

        {activeTab === 'provenance' && (
          <div className="tab-pane">
            <div className="pane-label">Ingested Reference Feeds</div>
            <dl className="kv-grid mono">
              <div>
                <dt>Sentinel-1 Scenes</dt>
                <dd>
                  {packet.metrics.s1_scene_count_90d ?? 0}
                  {packet.metrics.s1_primary_orbit_passes ? ` (${packet.metrics.s1_primary_orbit_passes} orb)` : ''}
                </dd>
              </div>
              <div>
                <dt>Sentinel-2 L2A (90d)</dt>
                <dd>
                  {packet.metrics.s2_scene_count_90d ?? 0} ({packet.metrics.s2_clear_count_90d ?? 0} clear)
                </dd>
              </div>
              <div>
                <dt>OSM Overpass v2</dt>
                <dd>
                  {packet.metrics.osm_feature_count ?? 0}
                  {packet.metrics.osm_quarry_detected ? ' · QUARRY' : ''}
                </dd>
              </div>
              <div>
                <dt>USGS 12m (50 km)</dt>
                <dd>
                  {packet.metrics.usgs_quakes_12m ?? 0}
                  {packet.metrics.usgs_max_mag_12m !== null && packet.metrics.usgs_max_mag_12m !== undefined
                    ? ` · M${packet.metrics.usgs_max_mag_12m.toFixed(1)}`
                    : ''}
                </dd>
              </div>
            </dl>

            {((packet.metrics.osm_top_tags?.length ?? 0) > 0 || (packet.metrics.dem_tile_ids?.length ?? 0) > 0) && (
              <div className="tag-cloud">
                {(packet.metrics.osm_top_tags ?? []).map((tag) => {
                  const isQuarry = tag.includes('quarry') || tag.includes('mine');
                  return (
                    <span key={tag} className={isQuarry ? 'meta-chip danger mono' : 'meta-chip mono'}>
                      {tag}
                    </span>
                  );
                })}
                {(packet.metrics.dem_tile_ids ?? []).map((tile) => (
                  <span key={tile} className="meta-chip mono">
                    DEM · {tile}
                  </span>
                ))}
              </div>
            )}

            {packet.metrics.usgs_latest_event && (
              <div className="briefing-card">
                <div className="pane-label">Latest Nearby Seismic Event</div>
                <p className="briefing-text mono">
                  {packet.metrics.usgs_latest_url ? (
                    <a className="ext-link" href={packet.metrics.usgs_latest_url} target="_blank" rel="noreferrer">
                      {packet.metrics.usgs_latest_event} ↗
                    </a>
                  ) : (
                    packet.metrics.usgs_latest_event
                  )}
                </p>
              </div>
            )}

            <div className="pane-label">Direct Source Assets</div>
            <div className="link-stack">
              {packet.metrics.latest_s2_visual_cog && (
                <a className="ext-link" href={packet.metrics.latest_s2_visual_cog} target="_blank" rel="noreferrer">
                  AWS Sentinel-2 L2A Visual COG (TCI.tif) ↗
                </a>
              )}
              {packet.metrics.latest_s1_browse_url && (
                <a className="ext-link" href={packet.metrics.latest_s1_browse_url} target="_blank" rel="noreferrer">
                  ASF Vertex Sentinel-1 Quicklook Browse ↗
                </a>
              )}
              {feature?.properties.public_reference_url && (
                <a className="ext-link" href={feature.properties.public_reference_url} target="_blank" rel="noreferrer">
                  Public Facility Reference ↗
                </a>
              )}
            </div>

            <div className="pane-label">STAC Provenance</div>
            <div className="provenance-block mono">
              <div>ID: {packet.packet_id}</div>
              <div>Baseline S2: {packet.metrics.chip_baseline_scene ?? 'N/A'}</div>
              <div>Latest S2: {packet.metrics.chip_latest_scene ?? 'N/A'}</div>
              <div>Pipeline: v{packet.provenance.pipeline_version} · {packet.provenance.generated_at_utc}</div>
              <div className="stac-items">
                {packet.provenance.stac_items.map((item) => (
                  <div key={item}>{item}</div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
