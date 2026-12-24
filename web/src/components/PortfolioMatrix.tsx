import React, { useMemo, useState } from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type EvidencePacket,
  type GlobalFacilitySite,
} from '../types';

interface PortfolioMatrixProps {
  sites: GlobalFacilitySite[];
  packets: EvidencePacket[];
  packetById: Map<string, EvidencePacket>;
  selectedSiteId: string | null;
  onInspectOnGlobe: (siteId: string) => void;
}

type SortKey = 'name' | 'region' | 'tier' | 'buildings' | 'changeHa' | 'ndbi' | 'relief' | 'confidence';

export const PortfolioMatrix: React.FC<PortfolioMatrixProps> = ({
  sites,
  packetById,
  selectedSiteId,
  onInspectOnGlobe,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('buildings');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [tierFilter, setTierFilter] = useState<'all' | 'benchmark_verified' | 'global_horizon'>('all');
  const [query, setQuery] = useState('');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'region' ? 'asc' : 'desc');
    }
  };

  const rows = useMemo(() => {
    const list = sites.filter((s) => {
      if (tierFilter !== 'all' && s.tier !== tierFilter) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${s.name} ${s.country} ${s.region} ${s.category} ${s.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const pa = packetById.get(a.id);
      const pb = packetById.get(b.id);
      switch (sortKey) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'region':
          return a.region.localeCompare(b.region) * dir;
        case 'tier':
          return a.tier.localeCompare(b.tier) * dir;
        case 'buildings':
          return ((a.structure_summary?.counts.buildings ?? 0) - (b.structure_summary?.counts.buildings ?? 0)) * dir;
        case 'changeHa':
          return ((a.s2_change_summary?.built_up_change_ha ?? -1) - (b.s2_change_summary?.built_up_change_ha ?? -1)) * dir;
        case 'ndbi':
          return ((pa?.metrics.real_ndbi_delta ?? -9) - (pb?.metrics.real_ndbi_delta ?? -9)) * dir;
        case 'relief':
          return ((pa?.metrics.dem_stats?.relief_m ?? -1) - (pb?.metrics.dem_stats?.relief_m ?? -1)) * dir;
        case 'confidence':
          return ((pa?.confidence ?? 0) - (pb?.confidence ?? 0)) * dir;
      }
    });
  }, [sites, packetById, tierFilter, query, sortKey, sortDir]);

  const handleExportCsv = () => {
    const header = [
      'id',
      'name',
      'country',
      'region',
      'category',
      'tier',
      'status',
      'mapped_buildings',
      'aeroways',
      'rail_segments',
      's2_built_up_change_ha',
      'real_ndbi_delta',
      'dem_relief_m',
      'confidence',
    ];
    const csvRows = [header.join(',')];
    for (const s of rows) {
      const p = packetById.get(s.id);
      csvRows.push(
        [
          s.id,
          `"${s.name.replace(/"/g, '""')}"`,
          `"${s.country}"`,
          `"${s.region}"`,
          s.category,
          s.tier,
          p?.status ?? 'HORIZON_MONITORED',
          s.structure_summary?.counts.buildings ?? 0,
          s.structure_summary?.counts.aeroways ?? 0,
          s.structure_summary?.counts.rail_segments ?? 0,
          s.s2_change_summary?.built_up_change_ha ?? '',
          p?.metrics.real_ndbi_delta ?? '',
          p?.metrics.dem_stats?.relief_m ?? '',
          p?.confidence ?? '',
        ].join(',')
      );
    }
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'global_strategic_facilities_matrix.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const arrow = (k: SortKey) => (sortKey === k ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '');
  const totalBuildings = rows.reduce((acc, s) => acc + (s.structure_summary?.counts.buildings ?? 0), 0);

  return (
    <div className="matrix-workspace">
      <div className="matrix-toolbar">
        <div className="matrix-title-block">
          <h2>Global Strategic Object Matrix</h2>
          <span className="muted">
            {rows.length} facilities across 6 continents · {totalBuildings.toLocaleString()} mapped OSM structures · 0.3m 13-yr Wayback ready
          </span>
        </div>
        <div className="matrix-controls">
          <input
            type="search"
            className="dock-input matrix-search"
            placeholder="Filter facility, country, region, sector…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="seg-group compact">
            <button
              type="button"
              className={tierFilter === 'all' ? 'seg-item active' : 'seg-item'}
              onClick={() => setTierFilter('all')}
            >
              All ({sites.length})
            </button>
            <button
              type="button"
              className={tierFilter === 'benchmark_verified' ? 'seg-item active' : 'seg-item'}
              onClick={() => setTierFilter('benchmark_verified')}
            >
              Benchmark (10)
            </button>
            <button
              type="button"
              className={tierFilter === 'global_horizon' ? 'seg-item active' : 'seg-item'}
              onClick={() => setTierFilter('global_horizon')}
            >
              Global Horizon (16)
            </button>
          </div>
          <button id="btn-export-csv" type="button" className="btn-outline" onClick={handleExportCsv}>
            Export CSV
          </button>
        </div>
      </div>

      <div className="matrix-table-wrap">
        <table className="data-grid">
          <thead>
            <tr>
              <th onClick={() => handleSort('name')}>Facility{arrow('name')}</th>
              <th onClick={() => handleSort('region')}>Region{arrow('region')}</th>
              <th onClick={() => handleSort('tier')}>Classification{arrow('tier')}</th>
              <th className="num" onClick={() => handleSort('buildings')}>
                OSM Bldgs{arrow('buildings')}
              </th>
              <th className="num" onClick={() => handleSort('changeHa')}>
                S2 Built Δ (ha){arrow('changeHa')}
              </th>
              <th className="num" onClick={() => handleSort('ndbi')}>
                ΔNDBI (20–26){arrow('ndbi')}
              </th>
              <th className="num" onClick={() => handleSort('relief')}>
                DEM Relief{arrow('relief')}
              </th>
              <th className="num">Wayback Window</th>
              <th className="num" onClick={() => handleSort('confidence')}>
                Conf{arrow('confidence')}
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const p = packetById.get(s.id);
              const st = p ? STATUS_COLORS[p.status] : null;
              const isSelected = s.id === selectedSiteId;
              const bldgs = s.structure_summary?.counts.buildings ?? 0;
              const aero = s.structure_summary?.counts.aeroways ?? 0;
              const rail = s.structure_summary?.counts.rail_segments ?? 0;
              const ndbiD = p?.metrics.real_ndbi_delta;
              const changeHa = s.s2_change_summary?.built_up_change_ha;

              return (
                <tr key={s.id} className={isSelected ? 'selected' : undefined}>
                  <td>
                    <div className="cell-primary">{s.name}</div>
                    <div className="cell-sub mono">
                      {s.country} · {CATEGORY_LABELS[s.category] ?? s.category}
                    </div>
                  </td>
                  <td>{s.region}</td>
                  <td>
                    {st ? (
                      <span className="status-chip" style={{ color: st.hex }}>
                        <span className="dot" style={{ backgroundColor: st.hex }} />
                        {st.label}
                      </span>
                    ) : (
                      <span className="status-chip" style={{ color: '#38bdf8' }}>
                        <span className="dot" style={{ backgroundColor: '#38bdf8' }} />
                        Global 3D
                      </span>
                    )}
                  </td>
                  <td className="num mono">
                    <div>{bldgs > 0 ? bldgs.toLocaleString() : '—'}</div>
                    {(aero > 0 || rail > 0) && (
                      <div className="cell-sub">
                        {aero > 0 ? `${aero} aero ` : ''}
                        {rail > 0 ? `${rail} rail` : ''}
                      </div>
                    )}
                  </td>
                  <td className="num mono">
                    {changeHa != null ? `${changeHa.toFixed(1)} ha` : '0.3m WB'}
                  </td>
                  <td className="num mono">
                    {ndbiD != null ? (ndbiD >= 0 ? `+${ndbiD.toFixed(3)}` : ndbiD.toFixed(3)) : '—'}
                  </td>
                  <td className="num mono">
                    {p?.metrics.dem_stats ? `${Math.round(p.metrics.dem_stats.relief_m)}m` : '3D DEM'}
                  </td>
                  <td className="num mono">
                    {s.compare_years[0]} → {s.compare_years[1]}
                  </td>
                  <td className="num mono">
                    {p ? `${Math.round(p.confidence * 100)}%` : '—'}
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => onInspectOnGlobe(s.id)}
                    >
                      3D Globe →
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
