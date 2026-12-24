import React, { useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiGeoJsonFeature,
  type EvidencePacket,
} from '../types';

export type GlobeTemporalMode = 'filmstrip' | 'curtain' | 'diff';

interface EvidenceDrawerProps {
  packet: EvidencePacket | null;
  feature: AoiGeoJsonFeature | null;
  dataBaseUrl: string;
  activeFrameIdx: number;
  temporalMode: GlobeTemporalMode;
  swipePct: number;
  onSelectFrameIdx: (idx: number) => void;
  onChangeTemporalMode: (mode: GlobeTemporalMode) => void;
  onChangeSwipePct: (pct: number) => void;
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

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = ({
  packet,
  feature,
  dataBaseUrl,
  activeFrameIdx,
  temporalMode,
  swipePct,
  onSelectFrameIdx,
  onChangeTemporalMode,
  onChangeSwipePct,
}) => {
  const [tab, setTab] = useState<DossierTab>('spectral');

  if (!packet) {
    return (
      <aside className="dock-right empty" aria-label="Analytical dossier">
        <div className="empty-dossier">Select a facility to inspect telemetry and imagery.</div>
      </aside>
    );
  }

  const st = STATUS_COLORS[packet.status];
  const frames = packet.metrics.timeseries_frames ?? [];
  const clampedIdx = Math.min(Math.max(0, activeFrameIdx), Math.max(0, frames.length - 1));
  const activeFrame = frames[clampedIdx] ?? null;
  const firstFrame = frames[0] ?? null;
  const lastFrame = frames[frames.length - 1] ?? null;
  const dem = packet.metrics.dem_stats;
  const passedCount = Object.values(packet.gates).filter(Boolean).length;
  const reasons = packet.metrics.rejection_reasons ?? [];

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
  const sH = 138;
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
  const dH = 112;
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
      {/* Dossier Header */}
      <div className="dossier-head">
        <div className="dossier-kicker mono">
          <span>{packet.aoi.id}</span>
          <span>·</span>
          <span>{packet.aoi.center_lat.toFixed(4)}°, {packet.aoi.center_lon.toFixed(4)}°</span>
        </div>
        <div className="dossier-title-row">
          <h2>{packet.aoi.name}</h2>
          <span className="status-chip" style={{ color: st.hex }}>
            <span className="dot" style={{ backgroundColor: st.hex }} />
            {st.label}
          </span>
        </div>
        <div className="dossier-sub">
          <span>{packet.aoi.country} · {CATEGORY_LABELS[packet.aoi.category] ?? packet.aoi.category}</span>
          <span className="mono">{passedCount}/6 Gates · {Math.round(packet.confidence * 100)}%</span>
        </div>
      </div>

      {/* 4-Tab Bar */}
      <div className="dossier-tabs" role="tablist">
        {(
          [
            ['spectral', 'Spectral 7yr'],
            ['terrain', 'DEM & Context'],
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
            {/* Active Year Chip / Curtain Inspector */}
            <div className="sec-header">
              <span>
                {temporalMode === 'curtain'
                  ? `Curtain: ${firstFrame?.date ?? '2020'} vs ${lastFrame?.date ?? '2026'}`
                  : temporalMode === 'diff'
                    ? 'Multi-Temporal Change Map (2020→2026)'
                    : `Sentinel-2 L2A · ${activeFrame?.date ?? packet.window.observation_date}`}
              </span>
              <div className="seg-group compact">
                <button
                  id="d-mode-filmstrip"
                  type="button"
                  className={temporalMode === 'filmstrip' ? 'seg-item active' : 'seg-item'}
                  onClick={() => onChangeTemporalMode('filmstrip')}
                >
                  Year
                </button>
                <button
                  id="d-mode-curtain"
                  type="button"
                  className={temporalMode === 'curtain' ? 'seg-item active' : 'seg-item'}
                  onClick={() => onChangeTemporalMode('curtain')}
                >
                  Split
                </button>
                <button
                  id="d-mode-diff"
                  type="button"
                  className={temporalMode === 'diff' ? 'seg-item active' : 'seg-item'}
                  onClick={() => onChangeTemporalMode('diff')}
                >
                  Diff
                </button>
              </div>
            </div>

            <div className="chip-viewport">
              {temporalMode === 'curtain' && firstFrame && lastFrame ? (
                <>
                  <img src={`${dataBaseUrl}/${firstFrame.chip}`} alt="2020 baseline" className="chip-img" />
                  <img
                    src={`${dataBaseUrl}/${lastFrame.chip}`}
                    alt="2026 latest"
                    className="chip-img"
                    style={{ clipPath: `inset(0 0 0 ${swipePct}%)` }}
                  />
                  <div className="chip-split-line" style={{ left: `${swipePct}%` }} />
                  <span className="chip-caption left mono">{firstFrame.date}</span>
                  <span className="chip-caption right mono">{lastFrame.date}</span>
                </>
              ) : temporalMode === 'diff' ? (
                <>
                  <img src={`${dataBaseUrl}/${packet.evidence_chips.sar_diff}`} alt="Change map" className="chip-img" />
                  <span className="chip-caption left mono">2020 → 2026 Δ</span>
                  <span className="chip-caption right mono">VV {packet.metrics.sar_vv_zscore?.toFixed(2)}σ</span>
                </>
              ) : (
                <>
                  <img
                    src={`${dataBaseUrl}/${activeFrame?.chip ?? packet.evidence_chips.latest_rgb}`}
                    alt={`Sentinel-2 ${activeFrame?.date ?? ''}`}
                    className="chip-img"
                  />
                  <span className="chip-caption left mono">{activeFrame?.date ?? packet.window.observation_date}</span>
                  <span className="chip-caption right mono">
                    Cloud {activeFrame?.cloud_cover.toFixed(1) ?? '0.0'}% · Valid {Math.round((activeFrame?.valid_fraction ?? 1) * 100)}%
                  </span>
                </>
              )}
            </div>

            {temporalMode === 'curtain' && (
              <label className="inline-slider mono">
                <span>{firstFrame?.year ?? 2020}</span>
                <input
                  id="dossier-swipe-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={swipePct}
                  onChange={(e) => onChangeSwipePct(Number(e.target.value))}
                />
                <span>{lastFrame?.year ?? 2026}</span>
              </label>
            )}

            {/* Real 7-Year Spectral Chart */}
            {frames.length > 0 && (
              <div className="chart-box">
                <div className="sec-header">
                  <span>Real Sentinel-2 Spectral Series (2020–2026)</span>
                  <div className="legend-inline mono">
                    <span style={{ color: '#f59e0b' }}>NDBI</span>
                    <span style={{ color: '#10b981' }}>NDVI</span>
                    <span style={{ color: '#38bdf8' }}>NDWI</span>
                  </div>
                </div>
                <svg viewBox={`0 0 ${sW} ${sH}`} className="dossier-svg" role="img" aria-label="7-year spectral indices">
                  <line x1={padL} x2={sW - padR} y1={sy(0)} y2={sy(0)} stroke="rgba(255,255,255,0.16)" />
                  <text x={padL - 5} y={sy(sMax) + 4} textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">{sMax.toFixed(2)}</text>
                  <text x={padL - 5} y={sy(0) + 3} textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">0.00</text>
                  <text x={padL - 5} y={sy(sMin)} textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">{sMin.toFixed(2)}</text>
                  {/* Active selected year cursor */}
                  <line
                    x1={sx(clampedIdx)}
                    x2={sx(clampedIdx)}
                    y1={padT}
                    y2={sH - padB}
                    stroke="#3b82f6"
                    strokeWidth="1.2"
                    strokeDasharray="3 2"
                  />
                  <path d={pathOf((f) => f.ndwi)} fill="none" stroke="#38bdf8" strokeWidth="1.5" />
                  <path d={pathOf((f) => f.ndvi)} fill="none" stroke="#10b981" strokeWidth="1.7" />
                  <path d={pathOf((f) => f.ndbi)} fill="none" stroke="#f59e0b" strokeWidth="2.1" />
                  {frames.map((f, i) => (
                    <g key={f.date} className="svg-click" onClick={() => onSelectFrameIdx(i)}>
                      <circle cx={sx(i)} cy={sy(f.ndbi)} r={i === clampedIdx ? 4 : 2.5} fill="#f59e0b" />
                      <text x={sx(i)} y={sH - 6} textAnchor="middle" fill={i === clampedIdx ? '#e8eef5' : '#6b7a8c'} fontSize="9" fontFamily="JetBrains Mono">
                        {String(f.year).slice(2)}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            )}

            {/* Measured Spectral Metrics for Active Frame */}
            {activeFrame && (
              <dl className="kv-2col mono">
                <div>
                  <dt>Built-Up (NDBI)</dt>
                  <dd>
                    {activeFrame.ndbi.toFixed(3)}{' '}
                    <span className="muted">
                      ({(packet.metrics.real_ndbi_delta ?? 0) >= 0 ? '+' : ''}
                      {(packet.metrics.real_ndbi_delta ?? 0).toFixed(3)})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Vegetation (NDVI)</dt>
                  <dd>
                    {activeFrame.ndvi.toFixed(3)}{' '}
                    <span className="muted">
                      ({(packet.metrics.real_ndvi_delta ?? 0) >= 0 ? '+' : ''}
                      {(packet.metrics.real_ndvi_delta ?? 0).toFixed(3)})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Water (NDWI)</dt>
                  <dd>{activeFrame.ndwi.toFixed(3)} ({Math.round(activeFrame.water_fraction * 100)}%)</dd>
                </div>
                <div>
                  <dt>Snow (NDSI / SCL)</dt>
                  <dd>{activeFrame.ndsi.toFixed(3)} ({Math.round(activeFrame.snow_fraction * 100)}%)</dd>
                </div>
              </dl>
            )}

            {feature?.properties.expected_signature && (
              <div className="note-block">
                <div className="note-label">Physical Signature</div>
                <p>{feature.properties.expected_signature}</p>
              </div>
            )}
          </div>
        )}

        {tab === 'terrain' && (
          <div className="d-pane">
            {/* Real Copernicus DEM Cross-Section */}
            {dem && (
              <div className="chart-box">
                <div className="sec-header">
                  <span>Copernicus GLO-30 Elevation Cross-Section (W → E)</span>
                  <span className="mono muted">{Math.round(dem.relief_m)}m relief</span>
                </div>
                <svg viewBox={`0 0 ${dW} ${dH}`} className="dossier-svg" role="img" aria-label="DEM elevation profile">
                  <text x="32" y="16" textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">{Math.round(dMax)}m</text>
                  <text x="32" y={dH - 18} textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">{Math.round(dMin)}m</text>
                  <path d={demArea} fill="rgba(59, 130, 246, 0.16)" />
                  <path d={demLine} fill="none" stroke="#60a5fa" strokeWidth="1.8" />
                  <text x="36" y={dH - 4} fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">West Edge</text>
                  <text x={dW - 12} y={dH - 4} textAnchor="end" fill="#6b7a8c" fontSize="9" fontFamily="JetBrains Mono">East Edge</text>
                </svg>

                <dl className="kv-2col mono" style={{ marginTop: 8 }}>
                  <div>
                    <dt>Elevation Range</dt>
                    <dd>{dem.min_elev_m.toFixed(0)}m – {dem.max_elev_m.toFixed(0)}m</dd>
                  </div>
                  <div>
                    <dt>Mean / P95 Slope</dt>
                    <dd>{dem.mean_slope_deg.toFixed(1)}° / {dem.p95_slope_deg.toFixed(1)}°</dd>
                  </div>
                  <div>
                    <dt>Steep Terrain (&gt;20°)</dt>
                    <dd className={dem.steep_fraction_gt20 > 0.25 ? 'warn-text' : ''}>
                      {(dem.steep_fraction_gt20 * 100).toFixed(1)}%
                    </dd>
                  </div>
                  <div>
                    <dt>Shoreline Osc (7yr)</dt>
                    <dd>{((packet.metrics.real_water_oscillation_fraction ?? 0) * 100).toFixed(1)}%</dd>
                  </div>
                </dl>
              </div>
            )}

            {/* Real OSM v2 Infrastructure Context */}
            <div className="note-block">
              <div className="sec-header">
                <span>OSM Overpass v2 Context</span>
                <span className="mono muted">{packet.metrics.osm_feature_count ?? 0} features</span>
              </div>
              <div className="tag-row">
                {(packet.metrics.osm_top_tags ?? []).length > 0 ? (
                  (packet.metrics.osm_top_tags ?? []).map((t) => {
                    const isQ = t.includes('quarry') || t.includes('mine');
                    return (
                      <span key={t} className={isQ ? 'code-tag danger mono' : 'code-tag mono'}>
                        {t}
                      </span>
                    );
                  })
                ) : (
                  <span className="muted">No industrial/quarry OSM polygons mapped inside AOI.</span>
                )}
              </div>
            </div>

            {/* Real USGS 12-Month Seismicity */}
            <div className="note-block">
              <div className="sec-header">
                <span>USGS ComCat Seismicity (12m, 50 km)</span>
                <span className="mono">{packet.metrics.usgs_quakes_12m ?? 0} events</span>
              </div>
              {packet.metrics.usgs_quakes_12m ? (
                <div className="seismic-summary mono">
                  <div>Peak Magnitude: M{packet.metrics.usgs_max_mag_12m?.toFixed(2) ?? '—'}</div>
                  {packet.metrics.usgs_latest_event && (
                    <div>
                      Latest:{' '}
                      {packet.metrics.usgs_latest_url ? (
                        <a className="btn-link" href={packet.metrics.usgs_latest_url} target="_blank" rel="noreferrer">
                          {packet.metrics.usgs_latest_event} ↗
                        </a>
                      ) : (
                        packet.metrics.usgs_latest_event
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <p className="muted">Zero seismic events recorded within 50 km over the past 12 months.</p>
              )}
            </div>
          </div>
        )}

        {tab === 'gates' && (
          <div className="d-pane">
            <div className="gate-table">
              {GATE_DEFINITIONS.map((g) => {
                const ok = packet.gates[g.key];
                return (
                  <div key={g.key} className={ok ? 'gate-item' : 'gate-item fail'}>
                    <div className="gate-item-top">
                      <span className="gate-code mono">{g.code}</span>
                      <span className="gate-label">{g.label}</span>
                      <span className={ok ? 'gate-state pass mono' : 'gate-state fail mono'}>
                        {ok ? 'PASS' : 'REJECT'}
                      </span>
                    </div>
                    <div className="gate-item-sub">
                      <span>{g.rule}</span>
                      <span className="mono">{measuredForGate(g.code)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {reasons.length > 0 && (
              <div className="suppression-box">
                <div className="note-label">Suppression Audit Log</div>
                <ul>
                  {reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            <dl className="kv-2col mono">
              <div>
                <dt>SAR VV Z-Score</dt>
                <dd>{packet.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}σ</dd>
              </div>
              <div>
                <dt>SAR VH Z-Score</dt>
                <dd>{packet.metrics.sar_vh_zscore?.toFixed(2) ?? '—'}σ</dd>
              </div>
              <div>
                <dt>VIIRS VNP46A2 Z</dt>
                <dd>{packet.metrics.vnp46a2_ntl_zscore?.toFixed(2) ?? '—'}σ</dd>
              </div>
              <div>
                <dt>FIRMS 7d Hotspots</dt>
                <dd>{packet.metrics.firms_hotspots_7d}</dd>
              </div>
            </dl>
          </div>
        )}

        {tab === 'provenance' && (
          <div className="d-pane">
            <div className="action-stack">
              <a
                id="btn-open-google-earth"
                className="btn-primary"
                href={`https://earth.google.com/web/@${packet.aoi.center_lat},${packet.aoi.center_lon},1200a,4500d,35y,0h,45t,0r`}
                target="_blank"
                rel="noreferrer"
              >
                Open in Google Earth 3D ↗
              </a>
              <div className="action-pair">
                <a
                  className="btn-outline"
                  href={`https://www.google.com/maps/@${packet.aoi.center_lat},${packet.aoi.center_lon},15z/data=!3m1!1e3`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Google Satellite ↗
                </a>
                <button id="btn-export-json" type="button" className="btn-outline" onClick={handleExportJson}>
                  Export Packet JSON
                </button>
              </div>
            </div>

            <div className="note-block">
              <div className="note-label">Direct Source Endpoints</div>
              <div className="link-list">
                {packet.metrics.latest_s2_visual_cog && (
                  <a className="btn-link" href={packet.metrics.latest_s2_visual_cog} target="_blank" rel="noreferrer">
                    AWS Sentinel-2 L2A Visual COG (TCI.tif) ↗
                  </a>
                )}
                {packet.metrics.latest_s1_browse_url && (
                  <a className="btn-link" href={packet.metrics.latest_s1_browse_url} target="_blank" rel="noreferrer">
                    ASF Vertex Sentinel-1 Quicklook ↗
                  </a>
                )}
                {feature?.properties.public_reference_url && (
                  <a className="btn-link" href={feature.properties.public_reference_url} target="_blank" rel="noreferrer">
                    Facility Reference Entry ↗
                  </a>
                )}
              </div>
            </div>

            <div className="note-block mono prov-log">
              <div>Packet: {packet.packet_id}</div>
              <div>Pipeline: v{packet.provenance.pipeline_version} · {packet.provenance.generated_at_utc}</div>
              <div>DEM Tile: {dem?.tile_used ?? packet.metrics.dem_tile_ids?.[0] ?? 'N/A'}</div>
              <div>Active S2 Scene: {activeFrame?.scene_id ?? 'N/A'}</div>
              <div className="prov-sep">Ingested STAC IDs:</div>
              {packet.provenance.stac_items.map((id) => (
                <div key={id}>{id}</div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
