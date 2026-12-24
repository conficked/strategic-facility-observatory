import React from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiRole,
  type BasemapMode,
  type EvidencePacket,
  type ProjectionMode,
} from '../types';

export interface LayerVisibility {
  terrain3d: boolean;
  s2Raster: boolean;
  aoiPolygons: boolean;
  osmVectors: boolean;
  usgsSeismic: boolean;
}

interface AoiSidebarProps {
  packets: EvidencePacket[];
  selectedAoiId: string | null;
  roleFilter: 'all' | AoiRole;
  searchQuery: string;
  layers: LayerVisibility;
  basemapMode: BasemapMode;
  projectionMode: ProjectionMode;
  quakeCount: number;
  osmCount: number;
  onSelectAoi: (aoiId: string) => void;
  onChangeRole: (role: 'all' | AoiRole) => void;
  onChangeSearch: (query: string) => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onToggleBasemap: (mode: BasemapMode) => void;
  onToggleProjection: (mode: ProjectionMode) => void;
  onResetWorldView: () => void;
}

export const AoiSidebar: React.FC<AoiSidebarProps> = ({
  packets,
  selectedAoiId,
  roleFilter,
  searchQuery,
  layers,
  basemapMode,
  projectionMode,
  quakeCount,
  osmCount,
  onSelectAoi,
  onChangeRole,
  onChangeSearch,
  onToggleLayer,
  onToggleBasemap,
  onToggleProjection,
  onResetWorldView,
}) => {
  const filtered = packets.filter((pkt) => {
    if (roleFilter !== 'all' && pkt.aoi.role !== roleFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${pkt.aoi.name} ${pkt.aoi.country} ${pkt.aoi.id} ${pkt.aoi.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const posCount = packets.filter((p) => p.aoi.role === 'positive').length;
  const negCount = packets.filter((p) => p.aoi.role === 'hard_negative').length;

  return (
    <aside className="dock-left" aria-label="Facilities and map layers explorer">
      {/* Section 1: Facilities Directory */}
      <div className="explorer-head">
        <div className="sec-header">
          <span>Facilities ({filtered.length})</span>
          <button id="btn-reset-view" type="button" className="btn-link" onClick={onResetWorldView}>
            Global Orbit
          </button>
        </div>
        <input
          id="aoi-search-input"
          type="search"
          className="dock-input"
          placeholder="Filter site, country, ID..."
          value={searchQuery}
          onChange={(e) => onChangeSearch(e.target.value)}
        />
        <div className="seg-group compact full">
          <button
            id="filter-role-all"
            type="button"
            className={roleFilter === 'all' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeRole('all')}
          >
            All ({packets.length})
          </button>
          <button
            id="filter-role-positive"
            type="button"
            className={roleFilter === 'positive' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeRole('positive')}
          >
            Sites ({posCount})
          </button>
          <button
            id="filter-role-hard-negative"
            type="button"
            className={roleFilter === 'hard_negative' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeRole('hard_negative')}
          >
            Neg ({negCount})
          </button>
        </div>
      </div>

      <div className="explorer-list" role="list">
        {filtered.map((pkt) => {
          const st = STATUS_COLORS[pkt.status];
          const isSelected = pkt.aoi.id === selectedAoiId;
          const passedGates = Object.values(pkt.gates).filter(Boolean).length;
          const ndbiD = pkt.metrics.real_ndbi_delta;
          const steepPct = pkt.metrics.dem_stats
            ? (pkt.metrics.dem_stats.steep_fraction_gt20 * 100).toFixed(0)
            : null;
          return (
            <button
              key={pkt.aoi.id}
              id={`aoi-item-${pkt.aoi.id}`}
              type="button"
              role="listitem"
              className={isSelected ? 'site-row selected' : 'site-row'}
              onClick={() => onSelectAoi(pkt.aoi.id)}
            >
              <div className="site-row-top">
                <span className="dot" style={{ backgroundColor: st.hex }} />
                <span className="site-name">{pkt.aoi.name}</span>
                <span className="site-score mono">{passedGates}/6</span>
              </div>
              <div className="site-row-sub">
                <span>{CATEGORY_LABELS[pkt.aoi.category] ?? pkt.aoi.category}</span>
                <span className="mono">
                  {pkt.aoi.role === 'hard_negative' && steepPct && Number(steepPct) > 25
                    ? `slope ${steepPct}%`
                    : ndbiD !== undefined
                      ? `ΔNDBI ${ndbiD >= 0 ? '+' : ''}${ndbiD.toFixed(2)}`
                      : `VV ${pkt.metrics.sar_vv_zscore?.toFixed(1)}σ`}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Section 2: Docked Geospatial Layer Tree */}
      <div className="layer-tree">
        <div className="sec-header">
          <span>Spatial Data Layers</span>
        </div>

        <label className="layer-toggle" htmlFor="layer-terrain3d">
          <input
            id="layer-terrain3d"
            type="checkbox"
            checked={layers.terrain3d}
            onChange={() => onToggleLayer('terrain3d')}
          />
          <span className="layer-name">3D Elevation Terrain</span>
          <span className="layer-meta mono">DEM</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-s2raster">
          <input
            id="layer-s2raster"
            type="checkbox"
            checked={layers.s2Raster}
            onChange={() => onToggleLayer('s2Raster')}
          />
          <span className="layer-name">Sentinel-2 Time Series</span>
          <span className="layer-meta mono">2020–26</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-osm">
          <input
            id="layer-osm"
            type="checkbox"
            checked={layers.osmVectors}
            onChange={() => onToggleLayer('osmVectors')}
          />
          <span className="layer-name">OSM Infrastructure</span>
          <span className="layer-meta mono">{osmCount}</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-usgs">
          <input
            id="layer-usgs"
            type="checkbox"
            checked={layers.usgsSeismic}
            onChange={() => onToggleLayer('usgsSeismic')}
          />
          <span className="layer-name">USGS Seismic (12m)</span>
          <span className="layer-meta mono">{quakeCount.toLocaleString()}</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-aoi">
          <input
            id="layer-aoi"
            type="checkbox"
            checked={layers.aoiPolygons}
            onChange={() => onToggleLayer('aoiPolygons')}
          />
          <span className="layer-name">AOI Boundaries</span>
          <span className="layer-meta mono">{packets.length}</span>
        </label>

        <div className="layer-controls-row">
          <div className="seg-group compact full">
            <button
              id="basemap-satellite"
              type="button"
              className={basemapMode === 'satellite' ? 'seg-item active' : 'seg-item'}
              onClick={() => onToggleBasemap('satellite')}
            >
              Sat
            </button>
            <button
              id="basemap-osm"
              type="button"
              className={basemapMode === 'osm' ? 'seg-item active' : 'seg-item'}
              onClick={() => onToggleBasemap('osm')}
            >
              Map
            </button>
            <button
              id="basemap-offline"
              type="button"
              className={basemapMode === 'offline' ? 'seg-item active' : 'seg-item'}
              onClick={() => onToggleBasemap('offline')}
            >
              Off
            </button>
          </div>
          <div className="seg-group compact">
            <button
              id="proj-globe"
              type="button"
              className={projectionMode === 'globe' ? 'seg-item active' : 'seg-item'}
              onClick={() => onToggleProjection('globe')}
            >
              3D
            </button>
            <button
              id="proj-mercator"
              type="button"
              className={projectionMode === 'mercator' ? 'seg-item active' : 'seg-item'}
              onClick={() => onToggleProjection('mercator')}
            >
              2D
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
