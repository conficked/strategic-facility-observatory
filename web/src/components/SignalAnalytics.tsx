import React, { useState } from 'react';
import {
  STATUS_COLORS,
  type EvidencePacket,
  type GlobalFacilitySite,
  type PacketManifest,
  type S2ChangeCollection,
} from '../types';

interface SignalAnalyticsProps {
  sites: GlobalFacilitySite[];
  packets: EvidencePacket[];
  manifest: PacketManifest | null;
  s2Changes: S2ChangeCollection | null;
  globalSeismicCount: number;
  eonetCount: number;
  onInspectOnGlobe: (siteId: string) => void;
}

const SERIES_COLORS = [
  '#f59e0b',
  '#3b82f6',
  '#10b981',
  '#ec4899',
  '#06b6d4',
  '#a855f7',
  '#94a3b8',
  '#64748b',
  '#cbd5e1',
  '#38bdf8',
];

export const SignalAnalytics: React.FC<SignalAnalyticsProps> = ({
  sites,
  packets,
  manifest,
  s2Changes,
  globalSeismicCount,
  eonetCount,
  onInspectOnGlobe,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const sb = manifest?.scoreboard;
  const years = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

  const totalBuildings = sites.reduce((acc, s) => acc + (s.structure_summary?.counts.buildings ?? 0), 0);
  const totalS2Polys = s2Changes?.features.length ?? 0;

  // Comparative 2020-normalized ΔNDBI chart geometry covering full physical range
  const W = 680;
  const H = 260;
  const padL = 52;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const minV = -0.65;
  const maxV = 0.25;

  const mapX = (yrIdx: number) => padL + (yrIdx / (years.length - 1)) * (W - padL - padR);
  const mapY = (v: number) => {
    const clamped = Math.max(minV, Math.min(maxV, v));
    return padT + ((maxV - clamped) / (maxV - minV)) * (H - padT - padB);
  };

  const sortedBySlope = [...packets].sort(
    (a, b) => (b.metrics.dem_stats?.steep_fraction_gt20 ?? 0) - (a.metrics.dem_stats?.steep_fraction_gt20 ?? 0)
  );

  return (
    <div className="analytics-workspace">
      {/* Top Global KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Global Strategic Coverage</div>
          <div className="kpi-value mono">{sites.length} Facilities · 6 Continents</div>
          <div className="kpi-sub">
            {totalBuildings.toLocaleString()} mapped OSM 3D structures · 13-yr 0.3m Wayback
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Benchmark Precision / Recall</div>
          <div className="kpi-value mono">
            {sb ? `${Math.round(sb.precision * 100)}% / ${Math.round(sb.recall * 100)}%` : '—'}
          </div>
          <div className="kpi-sub">
            {sb
              ? `${sb.true_positives} TP · ${sb.false_positives} FP · ${sb.true_negatives} TN · ${sb.false_negatives} FN`
              : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Sentinel-2 Vector Detections</div>
          <div className="kpi-value mono">{totalS2Polys} Change Polygons</div>
          <div className="kpi-sub">
            70 real L2A multi-spectral frames (B03/B04/B08/B11/SCL) · 2020–2026
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Planetary Live Telemetry</div>
          <div className="kpi-value mono">
            {globalSeismicCount.toLocaleString()} M2.5+ · {eonetCount} EONET
          </div>
          <div className="kpi-sub">Live USGS 30d global seismicity + NASA EONET + 10 Straits</div>
        </div>
      </div>

      {/* Main 2-Column Analytical Grid */}
      <div className="analytics-grid">
        {/* Left: Real 2020-2026 ΔNDBI Built-Up Curves */}
        <section className="analytics-panel">
          <div className="panel-head">
            <div>
              <h3>Measured Built-Up Index Trajectory (ΔNDBI, 2020 = 0.00)</h3>
              <p className="panel-sub">
                Computed directly from Sentinel-2 L2A SWIR (B11) &amp; NIR (B08) bands across all 10 benchmark sites · hover legend to isolate
              </p>
            </div>
          </div>

          <svg viewBox={`0 0 ${W} ${H}`} className="analytics-svg" role="img" aria-label="2020-2026 delta NDBI curves">
            {[-0.6, -0.4, -0.2, 0, 0.2].map((tick) => (
              <g key={tick}>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={mapY(tick)}
                  y2={mapY(tick)}
                  stroke={tick === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.07)'}
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text x={padL - 8} y={mapY(tick) + 3} textAnchor="end" fill="#7b8a9c" fontSize="10" fontFamily="JetBrains Mono">
                  {tick > 0 ? `+${tick.toFixed(1)}` : tick.toFixed(1)}
                </text>
              </g>
            ))}

            {years.map((yr, i) => (
              <text key={yr} x={mapX(i)} y={H - 8} textAnchor="middle" fill="#7b8a9c" fontSize="10" fontFamily="JetBrains Mono">
                {yr}
              </text>
            ))}

            {packets.map((p, idx) => {
              const frames = p.metrics.timeseries_frames ?? [];
              if (!frames.length) return null;
              const baseNdbi = frames[0].ndbi;
              const d = frames
                .map((f, fi) => {
                  const yi = years.indexOf(f.year);
                  if (yi < 0) return '';
                  return `${fi === 0 ? 'M' : 'L'} ${mapX(yi).toFixed(1)} ${mapY(f.ndbi - baseNdbi).toFixed(1)}`;
                })
                .filter(Boolean)
                .join(' ');
              const isPos = p.aoi.role === 'positive';
              const isFocused = hoveredId === p.aoi.id;
              const dimmed = hoveredId !== null && !isFocused;
              return (
                <path
                  key={p.aoi.id}
                  d={d}
                  fill="none"
                  stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  strokeWidth={isFocused ? 3.0 : p.aoi.id === 'aoi_05_giga_texas' ? 2.4 : isPos ? 1.8 : 1.4}
                  strokeDasharray={isPos ? undefined : '4 3'}
                  opacity={dimmed ? 0.16 : isPos || isFocused ? 0.96 : 0.72}
                />
              );
            })}
          </svg>

          <div className="series-legend">
            {packets.map((p, idx) => (
              <button
                key={p.aoi.id}
                type="button"
                className={hoveredId === p.aoi.id ? 'legend-chip active' : 'legend-chip'}
                onMouseEnter={() => setHoveredId(p.aoi.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onInspectOnGlobe(p.aoi.id)}
              >
                <span className="dot" style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }} />
                <span>{p.aoi.name.split('(')[0].trim()}</span>
                <span className="mono muted">
                  {(p.metrics.real_ndbi_delta ?? 0) >= 0
                    ? `+${(p.metrics.real_ndbi_delta ?? 0).toFixed(3)}`
                    : (p.metrics.real_ndbi_delta ?? 0).toFixed(3)}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Right: Real Copernicus DEM Slope Distribution vs Gate 4 Threshold */}
        <section className="analytics-panel">
          <div className="panel-head">
            <div>
              <h3>Copernicus DEM GLO-30 Terrain Slope Audit (Gate 4)</h3>
              <p className="panel-sub">
                Measured % of AOI steeper than 20° (Gate 4 suppresses SAR layover above 25%)
              </p>
            </div>
          </div>

          <div className="slope-bars">
            {sortedBySlope.map((p) => {
              const dem = p.metrics.dem_stats;
              const pct = (dem?.steep_fraction_gt20 ?? 0) * 100;
              const exceeded = pct > 25;
              return (
                <button
                  key={p.aoi.id}
                  type="button"
                  className="slope-row"
                  onClick={() => onInspectOnGlobe(p.aoi.id)}
                >
                  <div className="slope-meta">
                    <span className="slope-name">{p.aoi.name}</span>
                    <span className="mono muted">
                      {dem ? `${Math.round(dem.relief_m)}m relief · p95 ${dem.p95_slope_deg.toFixed(1)}°` : '—'}
                    </span>
                  </div>
                  <div className="slope-track">
                    <div className="slope-threshold" style={{ left: '25%' }} title="25% Gate 4 threshold" />
                    <div
                      className={exceeded ? 'slope-fill danger' : 'slope-fill'}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                  <span className={`slope-pct mono ${exceeded ? 'warn-text' : ''}`}>
                    {pct.toFixed(1)}%
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom: Calibration Negative Rejection Attribution */}
      <section className="analytics-panel">
        <div className="panel-head">
          <div>
            <h3>False-Positive Rejection Attribution (Hard-Negative Calibration Suite)</h3>
            <p className="panel-sub">
              Every non-structural geophysical confounder suppressed by its designated deterministic gate
            </p>
          </div>
        </div>
        <div className="attribution-grid">
          {packets
            .filter((p) => p.aoi.role === 'hard_negative')
            .map((p) => {
              const st = STATUS_COLORS[p.status];
              return (
                <button
                  key={p.aoi.id}
                  type="button"
                  className="attr-card"
                  onClick={() => onInspectOnGlobe(p.aoi.id)}
                >
                  <div className="attr-top">
                    <span className="attr-name">{p.aoi.name}</span>
                    <span className="status-chip" style={{ color: st.hex }}>
                      {st.label}
                    </span>
                  </div>
                  <div className="attr-reason">
                    {p.metrics.rejection_reasons?.[0] ?? 'Suppressed below seasonal threshold'}
                  </div>
                  <div className="attr-metrics mono">
                    <span>DEM &gt;20°: {((p.metrics.dem_stats?.steep_fraction_gt20 ?? 0) * 100).toFixed(1)}%</span>
                    <span>USGS 12m: {p.metrics.usgs_quakes_12m ?? 0}</span>
                    <span>OSM Quarry: {p.metrics.osm_quarry_detected ? 'YES' : 'NO'}</span>
                  </div>
                </button>
              );
            })}
        </div>
      </section>
    </div>
  );
};
