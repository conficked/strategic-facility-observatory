import React, { useMemo, useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiRole,
  type EvidencePacket,
} from '../types';

interface PortfolioMatrixProps {
  packets: EvidencePacket[];
  selectedAoiId: string | null;
  onInspectOnGlobe: (aoiId: string) => void;
}

type SortKey =
  | 'name'
  | 'status'
  | 'sar_vv_z'
  | 'ndbi_delta'
  | 'relief'
  | 'steep'
  | 's1'
  | 'osm'
  | 'usgs'
  | 'conf';

export const PortfolioMatrix: React.FC<PortfolioMatrixProps> = ({
  packets,
  selectedAoiId,
  onInspectOnGlobe,
}) => {
  const [roleFilter, setRoleFilter] = useState<'all' | AoiRole>('all');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('conf');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = packets.filter((p) => {
      if (roleFilter !== 'all' && p.aoi.role !== roleFilter) return false;
      if (q && !`${p.aoi.name} ${p.aoi.country} ${p.aoi.id} ${p.aoi.category}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const val = (p: EvidencePacket, key: SortKey): number | string => {
      switch (key) {
        case 'name':
          return p.aoi.name;
        case 'status':
          return p.status;
        case 'sar_vv_z':
          return Math.abs(p.metrics.sar_vv_zscore ?? 0);
        case 'ndbi_delta':
          return p.metrics.real_ndbi_delta ?? 0;
        case 'relief':
          return p.metrics.dem_stats?.relief_m ?? 0;
        case 'steep':
          return p.metrics.dem_stats?.steep_fraction_gt20 ?? 0;
        case 's1':
          return p.metrics.s1_scene_count_90d ?? 0;
        case 'osm':
          return p.metrics.osm_feature_count ?? 0;
        case 'usgs':
          return p.metrics.usgs_quakes_12m ?? 0;
        case 'conf':
          return p.confidence;
      }
    };

    return [...filtered].sort((a, b) => {
      const va = val(a, sortKey);
      const vb = val(b, sortKey);
      const cmp = typeof va === 'string' && typeof vb === 'string'
        ? va.localeCompare(vb)
        : Number(va) - Number(vb);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [packets, roleFilter, query, sortKey, sortDir]);

  const handleExportCsv = () => {
    const headers = [
      'id', 'name', 'country', 'role', 'category', 'status', 'confidence',
      'sar_vv_zscore', 'real_ndbi_delta', 'real_ndvi_delta',
      'dem_min_m', 'dem_max_m', 'dem_steep_gt20_frac',
      's1_scenes', 's2_scenes', 'osm_features', 'usgs_quakes_12m',
    ];
    const lines = [
      headers.join(','),
      ...rows.map((p) =>
        [
          p.aoi.id,
          `"${p.aoi.name}"`,
          `"${p.aoi.country}"`,
          p.aoi.role,
          p.aoi.category,
          p.status,
          p.confidence,
          p.metrics.sar_vv_zscore ?? '',
          p.metrics.real_ndbi_delta ?? '',
          p.metrics.real_ndvi_delta ?? '',
          p.metrics.dem_stats?.min_elev_m ?? '',
          p.metrics.dem_stats?.max_elev_m ?? '',
          p.metrics.dem_stats?.steep_fraction_gt20 ?? '',
          p.metrics.s1_scene_count_90d ?? 0,
          p.metrics.s2_scene_count_90d ?? 0,
          p.metrics.osm_feature_count ?? 0,
          p.metrics.usgs_quakes_12m ?? 0,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'observatory_facility_matrix.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const sortMark = (key: SortKey) => (sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '');

  return (
    <div className="matrix-workspace">
      <div className="matrix-toolbar">
        <div className="matrix-toolbar-left">
          <h2>Facility Object Matrix</h2>
          <span className="mono muted">{rows.length} of {packets.length} objects</span>
          <input
            type="search"
            className="dock-input"
            placeholder="Filter objects..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="seg-group compact">
            {(['all', 'positive', 'hard_negative'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={roleFilter === r ? 'seg-item active' : 'seg-item'}
                onClick={() => setRoleFilter(r)}
              >
                {r === 'all' ? 'All' : r === 'positive' ? 'Monitored' : 'Calibration Neg'}
              </button>
            ))}
          </div>
        </div>
        <button id="btn-export-csv" type="button" className="btn-outline" onClick={handleExportCsv}>
          Export CSV
        </button>
      </div>

      <div className="matrix-table-wrap">
        <table className="object-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort('name')}>Facility{sortMark('name')}</th>
              <th onClick={() => toggleSort('status')}>Status{sortMark('status')}</th>
              <th className="num" onClick={() => toggleSort('sar_vv_z')}>SAR VV Z{sortMark('sar_vv_z')}</th>
              <th className="num" onClick={() => toggleSort('ndbi_delta')}>ΔNDBI (20–26){sortMark('ndbi_delta')}</th>
              <th className="num" onClick={() => toggleSort('relief')}>DEM Range (m){sortMark('relief')}</th>
              <th className="num" onClick={() => toggleSort('steep')}>Slope &gt;20°{sortMark('steep')}</th>
              <th className="num" onClick={() => toggleSort('s1')}>S1 / S2{sortMark('s1')}</th>
              <th className="num" onClick={() => toggleSort('osm')}>OSM v2{sortMark('osm')}</th>
              <th className="num" onClick={() => toggleSort('usgs')}>USGS 12m{sortMark('usgs')}</th>
              <th>Gates (G1–G6)</th>
              <th className="num" onClick={() => toggleSort('conf')}>Conf{sortMark('conf')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const st = STATUS_COLORS[p.status];
              const dem = p.metrics.dem_stats;
              const steepPct = (dem?.steep_fraction_gt20 ?? 0) * 100;
              const ndbiD = p.metrics.real_ndbi_delta ?? 0;
              const gateOrder: Array<keyof EvidencePacket['gates']> = [
                'orbit_separated',
                'cloud_snow_ok',
                'water_tide_ok',
                'dem_slope_quarry_ok',
                'seasonal_zscore_pass',
                'persistence_pass',
              ];
              return (
                <tr
                  key={p.aoi.id}
                  className={p.aoi.id === selectedAoiId ? 'selected' : ''}
                  onClick={() => onInspectOnGlobe(p.aoi.id)}
                >
                  <td>
                    <div className="cell-primary">{p.aoi.name}</div>
                    <div className="cell-secondary">
                      {p.aoi.country} · {CATEGORY_LABELS[p.aoi.category] ?? p.aoi.category}
                    </div>
                  </td>
                  <td>
                    <span className="status-chip" style={{ color: st.hex }}>
                      <span className="dot" style={{ backgroundColor: st.hex }} />
                      {st.label}
                    </span>
                  </td>
                  <td className="num mono">{p.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}σ</td>
                  <td className="num mono" style={{ color: ndbiD > 0.03 ? '#f59e0b' : ndbiD < -0.1 ? '#60a5fa' : undefined }}>
                    {ndbiD >= 0 ? `+${ndbiD.toFixed(3)}` : ndbiD.toFixed(3)}
                  </td>
                  <td className="num mono">
                    {dem ? `${Math.round(dem.min_elev_m)}..${Math.round(dem.max_elev_m)}` : '—'}
                  </td>
                  <td className="num mono">
                    <span className={steepPct > 25 ? 'warn-text' : ''}>{steepPct.toFixed(1)}%</span>
                  </td>
                  <td className="num mono">
                    {p.metrics.s1_scene_count_90d ?? 0} / {p.metrics.s2_scene_count_90d ?? 0}
                  </td>
                  <td className="num mono">
                    {p.metrics.osm_feature_count ?? 0}
                    {p.metrics.osm_quarry_detected ? ' · QRY' : ''}
                  </td>
                  <td className="num mono">
                    {p.metrics.usgs_quakes_12m ?? 0}
                    {p.metrics.usgs_max_mag_12m ? ` (M${p.metrics.usgs_max_mag_12m.toFixed(1)})` : ''}
                  </td>
                  <td>
                    <div className="mini-gates">
                      {gateOrder.map((k, idx) => (
                        <span
                          key={k}
                          title={`G${idx + 1}: ${p.gates[k] ? 'PASS' : 'REJECT'}`}
                          className={p.gates[k] ? 'mg pass' : 'mg fail'}
                        />
                      ))}
                    </div>
                  </td>
                  <td className="num mono">{Math.round(p.confidence * 100)}%</td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectOnGlobe(p.aoi.id);
                      }}
                    >
                      Globe →
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
