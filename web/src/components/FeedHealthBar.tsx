import React, { useEffect, useRef, useState } from 'react';
import type { GlobalFacilitySite, PacketManifest, WorkspaceView } from '../types';

export interface GeocodeResult {
  label: string;
  lat: number;
  lon: number;
  bbox?: [number, number, number, number];
}

interface FeedHealthBarProps {
  manifest: PacketManifest | null;
  activeView: WorkspaceView;
  onChangeView: (view: WorkspaceView) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  dossierOpen: boolean;
  onToggleDossier: () => void;
  siteCount: number;
  globalQuakeCount: number;
  eonetCount: number;
  liveFeedStatus: 'live' | 'snapshot';
  sites: GlobalFacilitySite[];
  onSelectSite: (siteId: string) => void;
  onJumpToLocation: (result: GeocodeResult) => void;
}

export const FeedHealthBar: React.FC<FeedHealthBarProps> = React.memo(({
  manifest,
  activeView,
  onChangeView,
  sidebarOpen,
  onToggleSidebar,
  dossierOpen,
  onToggleDossier,
  siteCount,
  globalQuakeCount,
  eonetCount,
  liveFeedStatus,
  sites,
  onSelectSite,
  onJumpToLocation,
}) => {
  const [feedsOpen, setFeedsOpen] = useState(false);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoResults, setGeoResults] = useState<GeocodeResult[]>([]);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoOpen, setGeoOpen] = useState(false);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const geoRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
        setFeedsOpen(false);
      }
      if (geoRef.current && !geoRef.current.contains(ev.target as Node)) {
        setGeoOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleGlobalSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = geoQuery.trim();
    if (!q) return;

    // 1. Direct coordinate jump (e.g. "37.2431, -115.7930" or "25.997 -97.156")
    const coordMatch = q.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180) {
        setGeoOpen(false);
        setGeoResults([]);
        onJumpToLocation({
          label: `Coordinates ${lat.toFixed(4)}°, ${lon.toFixed(4)}°`,
          lat,
          lon,
        });
        return;
      }
    }

    // 2. Exact/strong match against our 26 strategic facilities
    const lower = q.toLowerCase();
    const localMatch = sites.find(
      (s) => s.name.toLowerCase().includes(lower) || s.id.toLowerCase() === lower
    );
    if (localMatch && q.length >= 4) {
      setGeoOpen(false);
      setGeoResults([]);
      onSelectSite(localMatch.id);
      return;
    }

    // 3. Live Global ArcGIS World Geocoder (CORS-enabled, $0, global)
    try {
      setGeoLoading(true);
      setGeoOpen(true);
      const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
        q
      )}&f=json&maxLocations=5&outFields=Match_addr,Type,Country`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Geocoder unavailable');
      const data = await resp.json();
      const candidates: GeocodeResult[] = (data.candidates ?? []).map(
        (c: {
          address: string;
          location: { x: number; y: number };
          extent?: { xmin: number; ymin: number; xmax: number; ymax: number };
        }) => ({
          label: c.address,
          lat: c.location.y,
          lon: c.location.x,
          bbox: c.extent
            ? [c.extent.xmin, c.extent.ymin, c.extent.xmax, c.extent.ymax]
            : undefined,
        })
      );
      setGeoResults(candidates);
      if (candidates.length === 1) {
        setGeoOpen(false);
        onJumpToLocation(candidates[0]);
      }
    } catch {
      setGeoResults([]);
    } finally {
      setGeoLoading(false);
    }
  };

  const sb = manifest?.scoreboard;
  const activeCount = (manifest?.feeds.filter((f) => f.status === 'ok').length ?? 0) + 4;
  const totalFeeds = (manifest?.feeds.length ?? 9) + 4;

  return (
    <header className="app-topbar" role="banner">
      <div className="topbar-left">
        {activeView === 'geospatial' && (
          <button
            id="btn-toggle-sidebar"
            type="button"
            className={sidebarOpen ? 'tb-icon-btn active' : 'tb-icon-btn'}
            title="Toggle left explorer"
            onClick={onToggleSidebar}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
              <line x1="5.5" y1="2.5" x2="5.5" y2="13.5" />
            </svg>
          </button>
        )}

        <div className="brand-crumb">
          <svg className="brand-mark-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4.2" ry="9" />
            <line x1="3" y1="12" x2="21" y2="12" />
          </svg>
          <span className="crumb-org">Observatory</span>
          <span className="crumb-slash">/</span>
          <h1 className="crumb-title">Global 3D</h1>
        </div>

        {/* Global Instant Jump / Coordinate Omnibox */}
        <div className="global-search-wrap" ref={geoRef}>
          <form onSubmit={handleGlobalSearchSubmit} className="global-search-form">
            <input
              id="global-jump-input"
              type="text"
              className="global-search-input"
              placeholder="Jump to place or lat, lon…"
              value={geoQuery}
              onChange={(e) => {
                setGeoQuery(e.target.value);
                if (!e.target.value.trim()) setGeoOpen(false);
              }}
              onFocus={() => {
                if (geoResults.length) setGeoOpen(true);
              }}
            />
            <button type="submit" className="global-search-btn mono" title="Fly to global location">
              {geoLoading ? '…' : 'GO'}
            </button>
          </form>

          {geoOpen && (
            <div className="geo-dropdown" role="listbox">
              {geoLoading ? (
                <div className="geo-item muted">Searching planetary index…</div>
              ) : geoResults.length === 0 ? (
                <div className="geo-item muted">No matching global coordinates found.</div>
              ) : (
                geoResults.map((res, idx) => (
                  <button
                    key={`${res.label}-${idx}`}
                    type="button"
                    className="geo-item"
                    onClick={() => {
                      setGeoOpen(false);
                      setGeoQuery(res.label);
                      onJumpToLocation(res);
                    }}
                  >
                    <span className="geo-label">{res.label}</span>
                    <span className="mono muted">
                      {res.lat.toFixed(3)}°, {res.lon.toFixed(3)}°
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Primary Multi-View Workspace Switcher */}
      <nav className="workspace-nav" aria-label="Workspace views">
        {(
          [
            ['geospatial', 'Geospatial'],
            ['matrix', 'Object Matrix'],
            ['analytics', 'Signal Analytics'],
          ] as const
        ).map(([view, label]) => (
          <button
            key={view}
            id={`nav-view-${view}`}
            type="button"
            className={activeView === view ? 'nav-tab active' : 'nav-tab'}
            onClick={() => onChangeView(view)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <div className="corpus-readout mono" title="Planetary 3D & live telemetry corpus">
          <span>{siteCount} sites</span>
          <span className="dot-sep">·</span>
          <span>13yr 0.3m</span>
          <span className="dot-sep">·</span>
          <span>{globalQuakeCount.toLocaleString()} M2.5+</span>
          <span className="dot-sep">·</span>
          <span>{eonetCount} EONET</span>
        </div>

        <div className="feeds-popover-anchor" ref={popoverRef}>
          <button
            id="btn-feeds-popover"
            type="button"
            className={feedsOpen ? 'feeds-btn active' : 'feeds-btn'}
            onClick={() => setFeedsOpen((v) => !v)}
          >
            <span className="status-dot nominal" />
            <span>{activeCount}/{totalFeeds} Feeds</span>
          </button>

          {feedsOpen && manifest && (
            <div className="feeds-popover" role="dialog" aria-label="Planetary data sources">
              <div className="popover-head">
                <div>
                  <div className="popover-title">Planetary Open-Data Stack ($0)</div>
                  <div className="popover-sub mono">
                    Telemetry: {liveFeedStatus === 'live' ? 'LIVE API SYNC' : 'CACHED SNAPSHOT'} · Benchmark Obs {manifest.observation_date}
                  </div>
                </div>
                {sb && (
                  <div className="popover-score mono">
                    P {Math.round(sb.precision * 100)}% · R {Math.round(sb.recall * 100)}%
                  </div>
                )}
              </div>
              <div className="popover-list">
                <div className="popover-feed-row">
                  <div className="popover-feed-main">
                    <span className="status-dot nominal" />
                    <span className="popover-feed-name">Esri World Imagery Wayback</span>
                    <span className="popover-feed-layer">0.3m Global Time-Series</span>
                  </div>
                  <div className="popover-feed-note">200 releases (2014–2026) sub-meter Maxar/Airbus global tile archive</div>
                </div>
                <div className="popover-feed-row">
                  <div className="popover-feed-main">
                    <span className="status-dot nominal" />
                    <span className="popover-feed-name">OpenFreeMap Planet 3D Vectors</span>
                    <span className="popover-feed-layer">Global 3D Buildings</span>
                  </div>
                  <div className="popover-feed-note">Global extruded building heights, runways, taxiways, rail, and roads</div>
                </div>
                <div className="popover-feed-row">
                  <div className="popover-feed-main">
                    <span className="status-dot nominal" />
                    <span className="popover-feed-name">USGS Live Global Seismic & NASA EONET</span>
                    <span className="popover-feed-layer">Planetary Live Feeds</span>
                  </div>
                  <div className="popover-feed-note">{globalQuakeCount.toLocaleString()} global M2.5+ quakes (30d) + {eonetCount} active EONET events</div>
                </div>
                <div className="popover-feed-row">
                  <div className="popover-feed-main">
                    <span className="status-dot nominal" />
                    <span className="popover-feed-name">NASA GIBS VIIRS Black Marble</span>
                    <span className="popover-feed-layer">Nighttime Luminosity</span>
                  </div>
                  <div className="popover-feed-note">Global nocturnal industrial and urban radiance overlay</div>
                </div>
                {manifest.feeds.map((feed) => (
                  <div key={feed.id} className="popover-feed-row">
                    <div className="popover-feed-main">
                      <span className={`status-dot ${feed.status === 'ok' ? 'nominal' : 'optional'}`} />
                      <span className="popover-feed-name">{feed.label}</span>
                      <span className="popover-feed-layer">{feed.layer}</span>
                    </div>
                    <div className="popover-feed-note">{feed.note}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {activeView === 'geospatial' && (
          <button
            id="btn-toggle-dossier"
            type="button"
            className={dossierOpen ? 'tb-icon-btn active' : 'tb-icon-btn'}
            title="Toggle right analytical dossier"
            onClick={onToggleDossier}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
              <line x1="10.5" y1="2.5" x2="10.5" y2="13.5" />
            </svg>
          </button>
        )}
      </div>
    </header>
  );
});
