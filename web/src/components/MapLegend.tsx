import React from 'react';
import type { LayerVisibility } from './AoiSidebar';

export interface MapLegendProps {
  layers: LayerVisibility;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

interface LegendItem {
  id: string;
  label: string;
  note?: string;
  swatch: React.ReactNode;
}

interface LegendSection {
  id: string;
  title: string;
  items: LegendItem[];
}

const DotSwatch: React.FC<{ fill: string; stroke?: string }> = ({ fill, stroke }) => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <circle
      cx="10"
      cy="7"
      r="4.25"
      fill={fill}
      stroke={stroke ?? 'rgba(232, 238, 245, 0.35)'}
      strokeWidth="1"
    />
  </svg>
);

const Block3DSwatch: React.FC<{ fill: string }> = ({ fill }) => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <polygon points="10,1.5 17,5 10,8.5 3,5" fill="#7393b6" stroke="#232c3a" strokeWidth="0.6" />
    <polygon points="3,5 10,8.5 10,12.8 3,9.3" fill={fill} stroke="#232c3a" strokeWidth="0.6" />
    <polygon points="10,8.5 17,5 17,9.3 10,12.8" fill="#3f5875" stroke="#232c3a" strokeWidth="0.6" />
  </svg>
);

const LineSwatch: React.FC<{ stroke: string; dashed?: boolean }> = ({ stroke, dashed = false }) => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <line
      x1="2"
      y1="7"
      x2="18"
      y2="7"
      stroke={stroke}
      strokeWidth="2"
      strokeLinecap="round"
      strokeDasharray={dashed ? '3.5 3' : undefined}
    />
  </svg>
);

const PolygonSwatch: React.FC<{ fill: string; stroke: string }> = ({ fill, stroke }) => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <polygon
      points="3,9.5 6.5,3 14.5,2.5 17.5,8.5 12.5,11.5 5.5,11.5"
      fill={fill}
      stroke={stroke}
      strokeWidth="1.25"
      strokeLinejoin="round"
    />
  </svg>
);

const SeismicSwatch: React.FC = () => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <circle cx="10" cy="7" r="6" fill="none" stroke="rgba(244, 63, 94, 0.55)" strokeWidth="1" />
    <circle cx="10" cy="7" r="3.8" fill="none" stroke="rgba(249, 115, 22, 0.85)" strokeWidth="1" />
    <circle cx="10" cy="7" r="1.8" fill="#f59e0b" />
  </svg>
);

const EonetSwatch: React.FC = () => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <circle cx="5" cy="7.5" r="2.7" fill="#f97316" stroke="rgba(255, 255, 255, 0.65)" strokeWidth="0.7" />
    <circle cx="10" cy="5.5" r="2.7" fill="#ef4444" stroke="rgba(255, 255, 255, 0.65)" strokeWidth="0.7" />
    <circle cx="15" cy="8" r="2.7" fill="#38bdf8" stroke="rgba(255, 255, 255, 0.65)" strokeWidth="0.7" />
  </svg>
);

const DualCurveSwatch: React.FC<{ primary: string; secondary?: string }> = ({
  primary,
  secondary,
}) => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    {secondary ? (
      <>
        <path
          d="M2,10 C6.5,2.5 13.5,2.5 18,10"
          fill="none"
          stroke={primary}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M2,11.8 C6.5,5.5 13.5,5.5 18,11.8"
          fill="none"
          stroke={secondary}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    ) : (
      <>
        <path
          d="M2,10.5 C6.5,2.5 13.5,2.5 18,10.5"
          fill="none"
          stroke={primary}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="10" cy="4.5" r="2" fill="#0f131a" stroke={primary} strokeWidth="1.2" />
      </>
    )}
  </svg>
);

const ViirsSwatch: React.FC = () => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <defs>
      <radialGradient id="sfo-viirs-radiance" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#fde68a" stopOpacity="0.95" />
        <stop offset="45%" stopColor="#f59e0b" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x="2" y="1.5" width="16" height="11" rx="2" fill="#0a0d12" stroke="#232c3a" strokeWidth="0.8" />
    <circle cx="10" cy="7" r="5" fill="url(#sfo-viirs-radiance)" />
    <circle cx="10" cy="7" r="1.4" fill="#fef3c7" />
  </svg>
);

export const MapLegend: React.FC<MapLegendProps> = ({
  layers,
  collapsed,
  onToggleCollapsed,
}) => {
  const sections: LegendSection[] = [];

  if (layers.aoiPolygons) {
    sections.push({
      id: 'facilities',
      title: 'Facilities',
      items: [
        {
          id: 'facility-verified',
          label: 'Verified Change Facility',
          swatch: <DotSwatch fill="#f59e0b" />,
        },
        {
          id: 'facility-horizon',
          label: 'Global Horizon Facility',
          swatch: <DotSwatch fill="#38bdf8" />,
        },
        {
          id: 'facility-negative',
          label: 'Calibration Negative (Suppressed)',
          swatch: <DotSwatch fill="#8b99ab" />,
        },
      ],
    });
  }

  if (layers.buildings3d) {
    sections.push({
      id: 'infrastructure',
      title: '3D Infrastructure',
      items: [
        {
          id: 'osm-buildings',
          label: '3D Extruded Buildings (OSM)',
          swatch: <Block3DSwatch fill="#567497" />,
        },
        {
          id: 'aeroway',
          label: 'Runways / Aprons (Aeroway)',
          swatch: <LineSwatch stroke="#38bdf8" />,
        },
        {
          id: 'rail-spurs',
          label: 'Rail Freight Spurs',
          swatch: <LineSwatch stroke="#f59e0b" dashed />,
        },
      ],
    });
  }

  if (layers.s2ChangePolygons) {
    sections.push({
      id: 's2-change',
      title: 'Sentinel-2 Change',
      items: [
        {
          id: 's2-ndbi',
          label: 'S2 Built-Up Expansion (ΔNDBI)',
          swatch: <PolygonSwatch fill="rgba(245, 158, 11, 0.30)" stroke="#fbbf24" />,
        },
        {
          id: 's2-ndvi',
          label: 'S2 Earthworks / Clearing (ΔNDVI)',
          swatch: <PolygonSwatch fill="rgba(56, 189, 248, 0.25)" stroke="#38bdf8" />,
        },
      ],
    });
  }

  const signalItems: LegendItem[] = [];
  if (layers.globalSeismic) {
    signalItems.push({
      id: 'seismic',
      label: 'USGS Seismic M2.5+ (30d)',
      note: 'Ring size = magnitude, red ≥ M5.5',
      swatch: <SeismicSwatch />,
    });
  }
  if (layers.eonetEvents) {
    signalItems.push({
      id: 'eonet',
      label: 'NASA EONET Live (Wildfire / Volcano / Storm)',
      swatch: <EonetSwatch />,
    });
  }
  if (signalItems.length > 0) {
    sections.push({
      id: 'global-signals',
      title: 'Live Feeds',
      items: signalItems,
    });
  }

  if (layers.maritimeCorridors) {
    sections.push({
      id: 'corridors',
      title: 'Corridors',
      items: [
        {
          id: 'maritime-shipping',
          label: 'Maritime Shipping & Chokepoints',
          swatch: <DualCurveSwatch primary="#38bdf8" />,
        },
        {
          id: 'energy-semiconductor',
          label: 'Energy & Semiconductor Corridors',
          swatch: <DualCurveSwatch primary="#f59e0b" secondary="#a855f7" />,
        },
      ],
    });
  }

  if (layers.viirsNight) {
    sections.push({
      id: 'radiance',
      title: 'Nighttime',
      items: [
        {
          id: 'viirs-radiance',
          label: 'VIIRS Nighttime Radiance',
          swatch: <ViirsSwatch />,
        },
      ],
    });
  }

  const activeCount = sections.reduce((sum, s) => sum + s.items.length, 0);

  return (
    <section
      className={collapsed ? 'map-legend collapsed' : 'map-legend'}
      aria-label="Map layer legend"
    >
      <button
        type="button"
        className="map-legend-header"
        aria-expanded={!collapsed}
        aria-controls="map-legend-body"
        onClick={onToggleCollapsed}
      >
        <span className="map-legend-title">Legend</span>
        <span className="map-legend-header-meta">
          <span className="map-legend-count mono">{activeCount}</span>
          <span className="map-legend-chevron" aria-hidden="true">
            {collapsed ? '▴' : '▾'}
          </span>
        </span>
      </button>

      {!collapsed && (
        <div id="map-legend-body" className="map-legend-body">
          {sections.length === 0 ? (
            <div className="map-legend-empty">No active map overlays</div>
          ) : (
            sections.map((section) => (
              <div key={section.id} className="map-legend-group">
                <div className="map-legend-group-title">{section.title}</div>
                <ul className="map-legend-list">
                  {section.items.map((item) => (
                    <li key={item.id} className="map-legend-item">
                      <span className="map-legend-swatch">{item.swatch}</span>
                      <span className="map-legend-text">
                        <span className="map-legend-label">{item.label}</span>
                        {item.note && <span className="map-legend-note">{item.note}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
