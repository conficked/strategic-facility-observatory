import React, { useMemo, useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiGeoJsonFeature,
  type EvidencePacket,
  type GlobalEonetEvent,
  type GlobalFacilitySite,
  type GlobalSeismicEvent,
  type GlobeTemporalMode,
  type UsgsQuakePoint,
} from '../types';

interface EvidenceDrawerProps {
  site: GlobalFacilitySite | null;
  packet: EvidencePacket | null;
  feature: AoiGeoJsonFeature | null;
  dataBaseUrl: string;
  activeS2Idx: number;
  temporalMode: GlobeTemporalMode;
  beforeYear: number;
  swipePct: number;
  globalSeismic: GlobalSeismicEvent[];
  eonetEvents: GlobalEonetEvent[];
  aoiQuakes: UsgsQuakePoint[];
  onSelectS2Idx: (idx: number) => void;
  onLaunchSplit: (beforeYear: number) => void;
  onChangeSwipePct: (pct: number) => void;
  onFlyToLandmark: (lat: number, lon: number, zoom?: number) => void;
}

type DossierTab = 'spectral' | 'terrain' | 'gates' | 'provenance';

const GATE_DEFINITIONS: Array<{
  key: keyof EvidencePacket['gates'];
  code: string;
  label: string;
  rule: string;
}> = [
  { key: 'orbit_separated', code: 'G1', label: 'Orbit Separation', rule: 'Strict (ASC/DESC, rel orbit)' },
  { key: 'cloud_snow_ok', code: 'G2', label: 'Cloud & Snow Mask', rule: 'SCL valid >=70%, snow <=15%' },
  { key: 'water_tide_ok', code: 'G3', label: 'Dynamic Water / Tide', rule: 'NDWI shoreline osc <=20%' },
  { key: 'dem_slope_quarry_ok', code: 'G4', label: 'Terrain & Quarry', rule: 'GLO-30 >20° <=25% & non-quarry' },
  { key: 'seasonal_zscore_pass', code: 'G5', label: 'Seasonal DOY Z', rule: '±30d median/MAD |Z| >= 3.0' },
  { key: 'persistence_pass', code: 'G6', label: 'Multi-Pass Persistence', rule: '>=2 SAR or cross-sensor' },
];

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = React.memo(({
  site,
  packet,
  feature,
  dataBaseUrl,
  activeS2Idx,
  temporalMode,
  beforeYear,
  swipePct,
  globalSeismic,
  eonetEvents,
  aoiQuakes,
  onSelectS2Idx,
  onLaunchSplit,
  onChangeSwipePct,
  onFlyToLandmark,
}) => {
  const [tab, setTab] = useState<DossierTab>('spectral');

  const nearbyQuakes = useMemo(() => {
    if (!site) return [];
    return globalSeismic
      .map((q) => ({ ...q, distKm: haversineKm(site.center_lat, site.center_lon, q.lat, q.lon) }))
      .filter((q) => q.distKm <= 600)
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 6);
  }, [site, globalSeismic]);

  const nearbyEonet = useMemo(() => {
    if (!site) return [];
    return eonetEvents
      .map((ev) => ({ ...ev, distKm: haversineKm(site.center_lat, site.center_lon, ev.lat, ev.lon) }))
      .filter((ev) => ev.distKm <= 1200)
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 4);
  }, [site, eonetEvents]);

  if (!site) {
    return (
      <aside className="dock-right empty" aria-label="Analytical dossier">
        <div className="empty-dossier">Select any strategic facility or search a global coordinate.</div>
      </aside>
    );
  }

  const st = packet ? STATUS_COLORS[packet.status] : null;
  const struct = site.structure_summary;
  const s2Change = site.s2_change_summary;

  // Global Horizon / Custom Target 3D Recon Dossier (sites without 10-AOI benchmark packet)
  if (!packet) {
    const counts = struct?.counts;
    const landmarks = struct?.named_landmarks ?? [];
    return (
      <aside className="dock-right" aria-label="Global strategic site dossier">
        <div className="dossier-head">
          <div className="dossier-kicker mono">
            <span>{site.tier === 'custom_target' ? 'ON-DEMAND RECON' : 'GLOBAL HORIZON'}</span>
            <span>·</span>
            <span>
              {site.center_lat.toFixed(4)}°, {site.center_lon.toFixed(4)}°
            </span>
          </div>
          <div className="dossier-title-row">
            <h2>{site.name}</h2>
            <span className="status-chip" style={{ color: '#38bdf8' }}>
              <span className="dot" style={{ backgroundColor: '#38bdf8' }} />
              0.3m 3D Active
            </span>
          </div>
          <div className="dossier-sub">
            <span>
              {site.country} · {CATEGORY_LABELS[site.category] ?? site.category}
            </span>
            <span className="mono">{site.region}</span>
          </div>
        </div>

        <div className="dossier-scroll">
          <div className="d-pane">
            {/* Instant Sub-Meter Historical Split Launcher */}
            <div className="recon-cta-card">
              <div className="recon-cta-head">
                <div>
                  <div className="recon-cta-title">Sub-Meter 3D Temporal Verification</div>
                  <div className="recon-cta-sub">
                    Compare Esri Wayback {site.compare_years[0]} against 2026 directly on the 3D globe
                  </div>
                </div>
              </div>
              <div className="recon-cta-actions">
                <button
                  id="btn-launch-split-site"
                  type="button"
                  className="btn-primary"
                  onClick={() => onLaunchSplit(site.compare_years[0])}
                >
                  {temporalMode === 'curtain'
                    ? `Split Active (${beforeYear} | 2026)`
                    : `Launch ${site.compare_years[0]} | 2026 Split`}
                </button>
              </div>
              {temporalMode === 'curtain' && (
                <label className="inline-slider mono">
                  <span>{beforeYear}</span>
                  <input
                    type="range"
                    min={4}
                    max={96}
                    value={swipePct}
                    onChange={(e) => onChangeSwipePct(Number(e.target.value))}
                  />
                  <span>2026</span>
                </label>
              )}
            </div>

            <div className="context-block">
              <div className="sec-header">
                <span>Strategic Assessment</span>
              </div>
              <p className="context-note">{site.summary}</p>
            </div>

            {/* Real Overpass / OSM 3D Structural Inventory */}
            <div className="context-block">
              <div className="sec-header">
                <span>Mapped 3D Infrastructure Inventory (OSM)</span>
                <span className="mono muted">
                  {(struct?.total_mapped_elements ?? 0).toLocaleString()} vectors
                </span>
              </div>
              <div className="stat-grid-3">
                <div className="stat-box">
                  <div className="stat-k">Buildings</div>
                  <div className="stat-v mono">{(counts?.buildings ?? 0).toLocaleString()}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Aeroways</div>
                  <div className="stat-v mono">{counts?.aeroways ?? 0}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Rail Spurs</div>
                  <div className="stat-v mono">{counts?.rail_segments ?? 0}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Power Nodes</div>
                  <div className="stat-v mono">{counts?.power_nodes ?? 0}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Industrial</div>
                  <div className="stat-v mono">{counts?.industrial_zones ?? 0}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Man-Made</div>
                  <div className="stat-v mono">{counts?.man_made ?? 0}</div>
                </div>
              </div>
            </div>

            {/* Clickable Named Sub-Facility Landmarks */}
            {landmarks.length > 0 && (
              <div className="context-block">
                <div className="sec-header">
                  <span>Sub-Facility Structures (Click to Fly 3D)</span>
                </div>
                <div className="landmark-list">
                  {landmarks.map((lm, i) => (
                    <button
                      key={`${lm.name}-${i}`}
                      type="button"
                      className="landmark-row"
                      onClick={() => onFlyToLandmark(lm.lat, lm.lon, 16.2)}
                    >
                      <span className="landmark-name">{lm.name}</span>
                      <span className="landmark-kind mono">{lm.kind}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Live Regional USGS Seismic & NASA EONET Telemetry */}
            <div className="context-block">
              <div className="sec-header">
                <span>Live Regional Seismic (&lt;600 km, 30d)</span>
                <span className="mono muted">{nearbyQuakes.length} events</span>
              </div>
              {nearbyQuakes.length === 0 ? (
                <div className="context-note muted">No M2.5+ seismic events recorded within 600 km in past 30 days.</div>
              ) : (
                <div className="landmark-list">
                  {nearbyQuakes.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      className="landmark-row"
                      onClick={() => onFlyToLandmark(q.lat, q.lon, 10.5)}
                    >
                      <span className="landmark-name">
                        M{q.mag.toFixed(1)} · {q.place}
                      </span>
                      <span className="landmark-kind mono">{Math.round(q.distKm)} km</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {nearbyEonet.length > 0 && (
              <div className="context-block">
                <div className="sec-header">
                  <span>Nearby Active NASA EONET Events</span>
                  <span className="mono muted">{nearbyEonet.length}</span>
                </div>
                <div className="landmark-list">
                  {nearbyEonet.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      className="landmark-row"
                      onClick={() => onFlyToLandmark(ev.lat, ev.lon, 9.5)}
                    >
                      <span className="landmark-name">{ev.title}</span>
                      <span className="landmark-kind mono">{ev.category}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    );
  }

  // Full 4-Tab Benchmark Analytical Dossier (10 Validated AOIs)
  const frames = packet.metrics.timeseries_frames ?? [];
  const clampedIdx = Math.min(Math.max(0, activeS2Idx), Math.max(0, frames.length - 1));
  const activeFrame = frames[clampedIdx] ?? null;
  const dem = packet.metrics.dem_stats;
  const passedCount = Object.values(packet.gates).filter(Boolean).length;
  const reasons = packet.metrics.rejection_reasons ?? [];
  const localAoiQuakes = aoiQuakes.filter((q) => q.aoi_id === packet.aoi.id);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${packet.packet_id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Real 7-year spectral SVG chart geometry
  const sW = 368;
  const sH = 132;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const allVals = frames.flatMap((f) => [f.ndvi, f.ndbi, f.ndwi]);
  const sMin = allVals.length ? Math.min(-0.35, Math.min(...allVals) - 0.05) : -0.4;
  const sMax = allVals.length ? Math.max(0.45, Math.max(...allVals) + 0.05) : 0.5;
  const sx = (i: number) => (frames.length <= 1 ? sW / 2 : padL + (i / (frames.length - 1)) * (sW - padL - padR));
  const sy = (v: number) => padT + ((sMax - v) / (sMax - sMin || 1)) * (sH - padT - padB);
  const pathOf = (fn: (f: (typeof frames)[number]) => number) =>
    frames.map((f, i) => `${i === 0 ? 'M' : 'L'} ${sx(i).toFixed(1)} ${sy(fn(f)).toFixed(1)}`).join(' ');

  // Real Copernicus DEM elevation cross-section SVG geometry
  const prof = dem?.elev_profile_m ?? [];
  const dW = 368;
  const dH = 110;
  const dMin = prof.length ? Math.min(...prof) - Math.max(5, (dem?.relief_m ?? 10) * 0.1) : 0;
  const dMax = prof.length ? Math.max(...prof) + Math.max(5, (dem?.relief_m ?? 10) * 0.1) : 100;
  const dx = (i: number) => (prof.length <= 1 ? dW / 2 : 36 + (i / (prof.length - 1)) * (dW - 48));
  const dy = (v: number) => 12 + ((dMax - v) / (dMax - dMin || 1)) * (dH - 30);
  const demLine = prof.map((v, i) => `${i === 0 ? 'M' : 'L'} ${dx(i).toFixed(1)} ${dy(v).toFixed(1)}`).join(' ');
  const demArea = prof.length
    ? `${demLine} L ${dx(prof.length - 1).toFixed(1)} ${dH - 18} L ${dx(0).toFixed(1)} ${dH - 18} Z`
    : '';

  const measuredForGate = (code: string): string => {
    switch (code) {
      case 'G1':
        return `${packet.metrics.orbit_direction ?? '—'} · Rel ${packet.metrics.relative_orbit ?? '—'}`;
      case 'G2':
        return `Valid ${Math.round((packet.metrics.s2_valid_fraction ?? 0) * 100)}% · Snow ${Math.round((packet.metrics.real_snow_fraction ?? 0) * 100)}%`;
      case 'G3':
        return `Osc ${((packet.metrics.real_water_oscillation_fraction ?? 0) * 100).toFixed(1)}%`;
      case 'G4':
        return `Slope>20° ${((dem?.steep_fraction_gt20 ?? 0) * 100).toFixed(1)}% · Quarry ${packet.metrics.osm_quarry_detected ? 'YES' : 'NO'}`;
      case 'G5':
        return `SAR VV ${packet.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}σ · ΔNDBI ${(packet.metrics.real_ndbi_delta ?? 0) >= 0 ? '+' : ''}${(packet.metrics.real_ndbi_delta ?? 0).toFixed(3)}`;
      default:
        return `${packet.metrics.s1_primary_orbit_passes ?? 0} orb passes · Conf ${Math.round(packet.confidence * 100)}%`;
    }
  };

  return (
    <aside className="dock-right" aria-label="Facility analytical dossier">
      <div className="dossier-head">
        <div className="dossier-kicker mono">
          <span>{packet.aoi.id}</span>
          <span>·</span>
          <span>
            {packet.aoi.center_lat.toFixed(4)}°, {packet.aoi.center_lon.toFixed(4)}°
          </span>
        </div>
        <div className="dossier-title-row">
          <h2>{packet.aoi.name}</h2>
          {st && (
            <span className="status-chip" style={{ color: st.hex }}>
              <span className="dot" style={{ backgroundColor: st.hex }} />
              {st.label}
            </span>
          )}
        </div>
        <div className="dossier-sub">
          <span>
            {packet.aoi.country} · {CATEGORY_LABELS[packet.aoi.category] ?? packet.aoi.category}
          </span>
          <span className="mono">
            {passedCount}/6 Gates · {Math.round(packet.confidence * 100)}%
          </span>
        </div>
      </div>

      {/* 4-Tab Bar */}
      <div className="dossier-tabs" role="tablist">
        {(
          [
            ['spectral', 'Spectral 7yr'],
            ['terrain', '3D & Struct'],
            ['gates', 'Gate Audit'],
            ['provenance', 'Provenance'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            id={`dossier-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'd-tab active' : 'd-tab'}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="dossier-scroll">
        {tab === 'spectral' && (
          <div className="d-pane">
            {/* Quick Sub-Meter Split Curtain CTA */}
            <div className="inline-action-strip">
              <span className="mono muted">0.3m Wayback Compare</span>
              <button
                id="btn-launch-split-bench"
                type="button"
                className="btn-primary compact-btn"
                onClick={() => onLaunchSplit(site.compare_years[0])}
              >
                {temporalMode === 'curtain' ? `Split ${beforeYear}|2026` : `Split ${site.compare_years[0]}|2026`}
              </button>
            </div>

            {/* Real S2 Vector Change Polygons Summary */}
            {s2Change && (
              <div className="stat-grid-3">
                <div className="stat-box">
                  <div className="stat-k">Built-Up Δ</div>
                  <div className="stat-v mono amber-text">{s2Change.built_up_change_ha.toFixed(1)} ha</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Clearing Δ</div>
                  <div className="stat-v mono">{s2Change.clearing_change_ha.toFixed(1)} ha</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Δ Polygons</div>
                  <div className="stat-v mono">{s2Change.polygon_count}</div>
                </div>
              </div>
            )}

            {/* Real 7-Year Spectral Chart (NDBI / NDVI / NDWI) */}
            <div className="chart-block">
              <div className="sec-header">
                <span>Real Sentinel-2 L2A Series (2020–2026)</span>
                <div className="legend-inline mono">
                  <span style={{ color: '#f59e0b' }}>NDBI</span>
                  <span style={{ color: '#10b981' }}>NDVI</span>
                  <span style={{ color: '#38bdf8' }}>NDWI</span>
                </div>
              </div>
              <svg viewBox={`0 0 ${sW} ${sH}`} className="spark-svg" role="img" aria-label="7-year Sentinel-2 spectral indices">
                {[sMin, 0, sMax].map((tick, idx) => (
                  <g key={idx}>
                    <line
                      x1={padL}
                      x2={sW - padR}
                      y1={sy(tick)}
                      y2={sy(tick)}
                      stroke={tick === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)'}
                      strokeDasharray={tick === 0 ? undefined : '2 3'}
                    />
                    <text x={padL - 5} y={sy(tick) + 3} textAnchor="end" fill="#6f7e91" fontSize="9" fontFamily="JetBrains Mono">
                      {tick.toFixed(2)}
                    </text>
                  </g>
                ))}
                {activeFrame && (
                  <line
                    x1={sx(clampedIdx)}
                    x2={sx(clampedIdx)}
                    y1={padT}
                    y2={sH - padB}
                    stroke="#3b82f6"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                )}
                {frames.length > 1 && (
                  <>
                    <path d={pathOf((f) => f.ndvi)} fill="none" stroke="#10b981" strokeWidth="1.5" />
                    <path d={pathOf((f) => f.ndwi)} fill="none" stroke="#38bdf8" strokeWidth="1.5" />
                    <path d={pathOf((f) => f.ndbi)} fill="none" stroke="#f59e0b" strokeWidth="2" />
                  </>
                )}
                {frames.map((f, i) => (
                  <g key={f.date} style={{ cursor: 'pointer' }} onClick={() => onSelectS2Idx(i)}>
                    <circle
                      cx={sx(i)}
                      cy={sy(f.ndbi)}
                      r={i === clampedIdx ? 4 : 2.5}
                      fill="#f59e0b"
                      stroke={i === clampedIdx ? '#fff' : 'none'}
                      strokeWidth="1.2"
                    />
                    <text
                      x={sx(i)}
                      y={sH - 6}
                      textAnchor="middle"
                      fill={i === clampedIdx ? '#eef2f6' : '#6f7e91'}
                      fontSize="9"
                      fontFamily="JetBrains Mono"
                    >
                      {String(f.year).slice(2)}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {/* Real Measured Spectral Metrics */}
            <div className="metric-grid-2">
              <div className="metric-cell">
                <div className="metric-k">Built-Up (NDBI)</div>
                <div className="metric-v mono">
                  {activeFrame ? activeFrame.ndbi.toFixed(3) : '—'}
                  <span className="metric-delta">
                    {' '}
                    ({(packet.metrics.real_ndbi_delta ?? 0) >= 0 ? '+' : ''}
                    {(packet.metrics.real_ndbi_delta ?? 0).toFixed(3)})
                  </span>
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-k">Vegetation (NDVI)</div>
                <div className="metric-v mono">
                  {activeFrame ? activeFrame.ndvi.toFixed(3) : '—'}
                  <span className="metric-delta">
                    {' '}
                    ({(packet.metrics.real_ndvi_delta ?? 0) >= 0 ? '+' : ''}
                    {(packet.metrics.real_ndvi_delta ?? 0).toFixed(3)})
                  </span>
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-k">SAR VV / VH Z</div>
                <div className="metric-v mono">
                  {packet.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}σ / {packet.metrics.sar_vh_zscore?.toFixed(2) ?? '—'}σ
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-k">Snow / Shoreline Osc</div>
                <div className="metric-v mono">
                  {((packet.metrics.real_snow_fraction ?? 0) * 100).toFixed(1)}% /{' '}
                  {((packet.metrics.real_water_oscillation_fraction ?? 0) * 100).toFixed(1)}%
                </div>
              </div>
            </div>

            {/* Sentinel-2 L2A Chip Reference */}
            {activeFrame && (
              <div className="chip-viewport compact">
                <img
                  src={`${dataBaseUrl}/${activeFrame.chip}`}
                  alt={`Sentinel-2 ${activeFrame.date}`}
                  className="chip-img"
                />
                <span className="chip-caption left mono">S2 L2A · {activeFrame.date}</span>
                <span className="chip-caption right mono">
                  Cloud {activeFrame.cloud_cover.toFixed(1)}% · Valid {Math.round(activeFrame.valid_fraction * 100)}%
                </span>
              </div>
            )}
          </div>
        )}

        {tab === 'terrain' && (
          <div className="d-pane">
            {/* Real Copernicus DEM GLO-30 30m Elevation Cross-Section */}
            <div className="chart-block">
              <div className="sec-header">
                <span>Copernicus DEM GLO-30 (W → E Profile)</span>
                <span className="mono muted">{dem?.tile_used ?? '30m DSM'}</span>
              </div>
              <svg viewBox={`0 0 ${dW} ${dH}`} className="spark-svg" role="img" aria-label="Elevation cross-section">
                <line x1={36} x2={dW - 12} y1={12} y2={12} stroke="rgba(255,255,255,0.06)" />
                <line x1={36} x2={dW - 12} y1={dH - 18} y2={dH - 18} stroke="rgba(255,255,255,0.12)" />
                <text x={32} y={16} textAnchor="end" fill="#6f7e91" fontSize="9" fontFamily="JetBrains Mono">
                  {Math.round(dMax)}m
                </text>
                <text x={32} y={dH - 16} textAnchor="end" fill="#6f7e91" fontSize="9" fontFamily="JetBrains Mono">
                  {Math.round(dMin)}m
                </text>
                {demArea && <path d={demArea} fill="rgba(59, 130, 246, 0.22)" />}
                {demLine && <path d={demLine} fill="none" stroke="#60a5fa" strokeWidth="1.8" />}
                <text x={36} y={dH - 4} fill="#6f7e91" fontSize="9" fontFamily="JetBrains Mono">
                  West
                </text>
                <text x={dW - 12} y={dH - 4} textAnchor="end" fill="#6f7e91" fontSize="9" fontFamily="JetBrains Mono">
                  East
                </text>
              </svg>

              <div className="stat-grid-3">
                <div className="stat-box">
                  <div className="stat-k">Elevation</div>
                  <div className="stat-v mono">
                    {dem ? `${Math.round(dem.min_elev_m)}–${Math.round(dem.max_elev_m)}m` : '—'}
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Relief</div>
                  <div className="stat-v mono">{dem ? `${Math.round(dem.relief_m)}m` : '—'}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Steep &gt;20°</div>
                  <div
                    className={`stat-v mono ${
                      (dem?.steep_fraction_gt20 ?? 0) > 0.25 ? 'warn-text' : ''
                    }`}
                  >
                    {dem ? `${(dem.steep_fraction_gt20 * 100).toFixed(1)}%` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Real Overpass 3D Structural Inventory */}
            <div className="context-block">
              <div className="sec-header">
                <span>OSM 3D Structural Inventory</span>
                <span className="mono muted">
                  {(struct?.total_mapped_elements ?? packet.metrics.osm_feature_count ?? 0).toLocaleString()} vectors
                </span>
              </div>
              <div className="stat-grid-3">
                <div className="stat-box">
                  <div className="stat-k">Buildings</div>
                  <div className="stat-v mono">{(struct?.counts.buildings ?? 0).toLocaleString()}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Aeroways</div>
                  <div className="stat-v mono">{struct?.counts.aeroways ?? 0}</div>
                </div>
                <div className="stat-box">
                  <div className="stat-k">Rail / Pwr</div>
                  <div className="stat-v mono">
                    {struct?.counts.rail_segments ?? 0} / {struct?.counts.power_nodes ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Clickable Named Sub-Facility Landmarks */}
            {(struct?.named_landmarks.length ?? 0) > 0 && (
              <div className="context-block">
                <div className="sec-header">
                  <span>Sub-Facility Structures (Click to Fly 3D)</span>
                </div>
                <div className="landmark-list">
                  {struct!.named_landmarks.map((lm, i) => (
                    <button
                      key={`${lm.name}-${i}`}
                      type="button"
                      className="landmark-row"
                      onClick={() => onFlyToLandmark(lm.lat, lm.lon, 16.2)}
                    >
                      <span className="landmark-name">{lm.name}</span>
                      <span className="landmark-kind mono">{lm.kind}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* USGS Seismic 12m Summary */}
            <div className="context-block">
              <div className="sec-header">
                <span>USGS Seismicity (50 km · 12m)</span>
                <span className="mono muted">
                  {packet.metrics.usgs_quakes_12m ?? localAoiQuakes.length} events
                </span>
              </div>
              <div className="kv-row">
                <span className="muted">Peak Magnitude</span>
                <span className="mono">
                  {packet.metrics.usgs_max_mag_12m != null
                    ? `M${packet.metrics.usgs_max_mag_12m.toFixed(1)}`
                    : 'Quiet'}
                </span>
              </div>
              {packet.metrics.usgs_latest_event && (
                <div className="context-note">{packet.metrics.usgs_latest_event}</div>
              )}
            </div>
          </div>
        )}

        {tab === 'gates' && (
          <div className="d-pane">
            <div className="sec-header">
              <span>Deterministic Rejection Pipeline</span>
              <span className="mono">{passedCount}/6 Passed</span>
            </div>

            <div className="gate-table">
              {GATE_DEFINITIONS.map((g) => {
                const ok = packet.gates[g.key];
                return (
                  <div key={g.key} className={ok ? 'gate-row pass' : 'gate-row fail'}>
                    <div className="gate-row-top">
                      <span className="gate-code mono">{g.code}</span>
                      <span className="gate-label">{g.label}</span>
                      <span className={ok ? 'badge-pass mono' : 'badge-fail mono'}>
                        {ok ? 'PASS' : 'BLOCK'}
                      </span>
                    </div>
                    <div className="gate-row-sub">
                      <span className="muted">{g.rule}</span>
                      <span className="mono">{measuredForGate(g.code)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {reasons.length > 0 && (
              <div className="rejection-box">
                <div className="rejection-title">Suppression Rationale</div>
                <ul>
                  {reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === 'provenance' && (
          <div className="d-pane">
            <div className="context-block">
              <div className="sec-header">
                <span>Packet Metadata</span>
                <button id="btn-export-packet" type="button" className="btn-link" onClick={handleExportJson}>
                  Export JSON
                </button>
              </div>
              <div className="kv-row">
                <span className="muted">Packet ID</span>
                <span className="mono">{packet.packet_id}</span>
              </div>
              <div className="kv-row">
                <span className="muted">Observation Window</span>
                <span className="mono">
                  {packet.window.baseline_start} → {packet.window.observation_date}
                </span>
              </div>
              <div className="kv-row">
                <span className="muted">S1 / S2 Archive</span>
                <span className="mono">
                  {packet.metrics.s1_scene_count_90d ?? 0} S1 · {packet.metrics.s2_scene_count_90d ?? 0} S2
                </span>
              </div>
              <div className="kv-row">
                <span className="muted">DEM Tiles</span>
                <span className="mono">{packet.metrics.dem_tile_ids?.join(', ') || '—'}</span>
              </div>
            </div>

            <div className="context-block">
              <div className="sec-header">
                <span>Direct Cloud-Optimized GeoTIFFs</span>
              </div>
              <div className="link-stack">
                {packet.metrics.latest_s2_visual_cog && (
                  <a
                    href={packet.metrics.latest_s2_visual_cog}
                    target="_blank"
                    rel="noreferrer"
                    className="ext-link"
                  >
                    Open Sentinel-2 L2A Visual COG ↗
                  </a>
                )}
                {packet.metrics.latest_s1_browse_url && (
                  <a
                    href={packet.metrics.latest_s1_browse_url}
                    target="_blank"
                    rel="noreferrer"
                    className="ext-link"
                  >
                    Open Sentinel-1 SAR Browse ↗
                  </a>
                )}
                {feature?.properties.public_reference_url && (
                  <a
                    href={feature.properties.public_reference_url}
                    target="_blank"
                    rel="noreferrer"
                    className="ext-link"
                  >
                    Public Facility Reference ↗
                  </a>
                )}
              </div>
            </div>

            <div className="context-block">
              <div className="sec-header">
                <span>STAC Item Provenance ({packet.provenance.stac_items.length})</span>
              </div>
              <div className="stac-list mono">
                {packet.provenance.stac_items.map((id) => (
                  <div key={id} className="stac-id">
                    {id}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
});
