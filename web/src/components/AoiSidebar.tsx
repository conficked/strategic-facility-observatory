import React from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type BasemapMode,
  type EvidencePacket,
  type GlobalFacilitySite,
  type ProjectionMode,
} from '../types';

export type TierFilter = 'all' | 'benchmark_verified' | 'global_horizon';

export interface LayerVisibility {
  terrain3d: boolean;
  buildings3d: boolean;
  s2ChangePolygons: boolean;
  globalSeismic: boolean;
  eonetEvents: boolean;
  maritimeCorridors: boolean;
  viirsNight: boolean;
  s2RawRaster: boolean;
  aoiPolygons: boolean;
}

interface AoiSidebarProps {
  sites: GlobalFacilitySite[];
  packetById: Map<string, EvidencePacket>;
  selectedSiteId: string | null;
  tierFilter: TierFilter;
  searchQuery: string;
  layers: LayerVisibility;
  basemapMode: BasemapMode;
  projectionMode: ProjectionMode;
  s2PolyCount: number;
  globalQuakeCount: number;
  eonetCount: number;
  onSelectSite: (siteId: string) => void;
  onChangeTier: (tier: TierFilter) => void;
  onChangeSearch: (query: string) => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onToggleBasemap: (mode: BasemapMode) => void;
  onToggleProjection: (mode: ProjectionMode) => void;
  onResetWorldView: () => void;
}

export const AoiSidebar: React.FC<AoiSidebarProps> = React.memo(({
  sites,
  packetById,
  selectedSiteId,
  tierFilter,
  searchQuery,
  layers,
  basemapMode,
  projectionMode,
  s2PolyCount,
  globalQuakeCount,
  eonetCount,
  onSelectSite,
  onChangeTier,
  onChangeSearch,
  onToggleLayer,
  onToggleBasemap,
  onToggleProjection,
  onResetWorldView,
}) => {
  const filtered = sites.filter((site) => {
    if (tierFilter !== 'all' && site.tier !== tierFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${site.name} ${site.country} ${site.region} ${site.id} ${site.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const benchCount = sites.filter((s) => s.tier === 'benchmark_verified').length;
  const horizonCount = sites.filter((s) => s.tier === 'global_horizon').length;

  return (
    <aside className="dock-left" aria-label="Global strategic facilities and planetary layers">
      {/* Section 1: Global Facilities Directory (26 Sites) */}
      <div className="explorer-head">
        <div className="sec-header">
          <span>Strategic Sites ({filtered.length})</span>
          <button id="btn-reset-view" type="button" className="btn-link" onClick={onResetWorldView}>
            Global Orbit
          </button>
        </div>
        <input
          id="aoi-search-input"
          type="search"
          className="dock-input"
          placeholder="Filter 26 sites, region, sector…"
          value={searchQuery}
          onChange={(e) => onChangeSearch(e.target.value)}
        />
        <div className="seg-group compact full">
          <button
            id="filter-tier-all"
            type="button"
            className={tierFilter === 'all' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeTier('all')}
          >
            All ({sites.length})
          </button>
          <button
            id="filter-tier-benchmark"
            type="button"
            className={tierFilter === 'benchmark_verified' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeTier('benchmark_verified')}
          >
            Bench ({benchCount})
          </button>
          <button
            id="filter-tier-horizon"
            type="button"
            className={tierFilter === 'global_horizon' ? 'seg-item active' : 'seg-item'}
            onClick={() => onChangeTier('global_horizon')}
          >
            Global ({horizonCount})
          </button>
        </div>
      </div>

      <div className="explorer-list" role="list">
        {filtered.map((site) => {
          const pkt = packetById.get(site.id);
          const isSelected = site.id === selectedSiteId;
          const dotColor = pkt ? STATUS_COLORS[pkt.status].hex : '#38bdf8';
          const bldgs = site.structure_summary?.counts.buildings ?? 0;
          const passedGates = pkt ? Object.values(pkt.gates).filter(Boolean).length : null;
          const changeHa = site.s2_change_summary?.built_up_change_ha ?? 0;

          return (
            <button
              key={site.id}
              id={`aoi-item-${site.id}`}
              type="button"
              role="listitem"
              className={isSelected ? 'site-row selected' : 'site-row'}
              onClick={() => onSelectSite(site.id)}
            >
              <div className="site-row-top">
                <span className="dot" style={{ backgroundColor: dotColor }} />
                <span className="site-name">{site.name}</span>
                <span className="site-score mono">
                  {passedGates !== null ? `${passedGates}/6` : site.compare_years[0]}
                </span>
              </div>
              <div className="site-row-sub">
                <span>
                  {site.country} · {CATEGORY_LABELS[site.category] ?? site.category}
                </span>
                <span className="mono">
                  {bldgs > 0
                    ? `${bldgs.toLocaleString()} bldg`
                    : changeHa > 1
                      ? `+${Math.round(changeHa)} ha`
                      : site.region.split(' ')[0]}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Section 2: Docked Planetary & 3D Geospatial Layer Tree */}
      <div className="layer-tree">
        <div className="sec-header">
          <span>3D &amp; Planetary Layers</span>
        </div>

        <label className="layer-toggle" htmlFor="layer-terrain3d" title="30m AWS Terrarium elevation mesh. Switches off below zoom 7 for fast planetary pan and zoom, back on from zoom 7">
          <input
            id="layer-terrain3d"
            type="checkbox"
            checked={layers.terrain3d}
            onChange={() => onToggleLayer('terrain3d')}
          />
          <span className="swatch swatch-terrain" />
          <span className="layer-name">3D Terrain &amp; Hillshade</span>
          <span className="layer-meta mono">30m DEM · z7+</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-buildings3d" title="Global 3D extruded buildings, runways, aprons, and rail spurs (OpenFreeMap/OSM)">
          <input
            id="layer-buildings3d"
            type="checkbox"
            checked={layers.buildings3d}
            onChange={() => onToggleLayer('buildings3d')}
          />
          <span className="swatch swatch-bldg" />
          <span className="layer-name">3D Buildings &amp; Runways</span>
          <span className="layer-meta mono">Global</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-s2change" title="Sentinel-2 2020–2026 built-up construction (amber) and clearing (cyan) vector footprints">
          <input
            id="layer-s2change"
            type="checkbox"
            checked={layers.s2ChangePolygons}
            onChange={() => onToggleLayer('s2ChangePolygons')}
          />
          <span className="swatch swatch-s2poly" />
          <span className="layer-name">S2 Construction Polygons</span>
          <span className="layer-meta mono">{s2PolyCount}</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-seismic" title="Live USGS global M2.5+ earthquakes (30d) shown as magnitude-scaled epicenter rings">
          <input
            id="layer-seismic"
            type="checkbox"
            checked={layers.globalSeismic}
            onChange={() => onToggleLayer('globalSeismic')}
          />
          <span className="swatch swatch-seismic" />
          <span className="layer-name">USGS Earthquakes (30d)</span>
          <span className="layer-meta mono">{globalQuakeCount.toLocaleString()}</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-eonet" title="Live NASA EONET global active wildfires, volcanoes, storms, and sea-ice events">
          <input
            id="layer-eonet"
            type="checkbox"
            checked={layers.eonetEvents}
            onChange={() => onToggleLayer('eonetEvents')}
          />
          <span className="swatch swatch-eonet" />
          <span className="layer-name">NASA Wildfires &amp; Events</span>
          <span className="layer-meta mono">{eonetCount}</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-corridors" title="Major maritime chokepoints and geodesic shipping, LNG energy, and semiconductor supply routes">
          <input
            id="layer-corridors"
            type="checkbox"
            checked={layers.maritimeCorridors}
            onChange={() => onToggleLayer('maritimeCorridors')}
          />
          <span className="swatch swatch-corridor" />
          <span className="layer-name">Maritime &amp; Supply</span>
          <span className="layer-meta mono">10 Straits</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-viirs" title="NASA GIBS VIIRS Black Marble global nighttime industrial radiance">
          <input
            id="layer-viirs"
            type="checkbox"
            checked={layers.viirsNight}
            onChange={() => onToggleLayer('viirsNight')}
          />
          <span className="swatch swatch-viirs" />
          <span className="layer-name">VIIRS Nighttime Lights</span>
          <span className="layer-meta mono">NASA</span>
        </label>

        <label className="layer-toggle" htmlFor="layer-s2raw" title="Raw 10m Sentinel-2 L2A multi-spectral tile overlay for benchmark sites">
          <input
            id="layer-s2raw"
            type="checkbox"
            checked={layers.s2RawRaster}
            onChange={() => onToggleLayer('s2RawRaster')}
          />
          <span className="swatch swatch-s2raw" />
          <span className="layer-name">Sentinel-2 Raw 10m</span>
          <span className="layer-meta mono">L2A</span>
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
});
