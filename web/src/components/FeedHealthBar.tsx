import React, { useEffect, useRef, useState } from 'react';
import type { PacketManifest } from '../types';

export type BasemapMode = 'satellite' | 'osm' | 'offline';
export type ProjectionMode = 'globe' | 'mercator';

interface FeedHealthBarProps {
  manifest: PacketManifest | null;
  basemapMode: BasemapMode;
  onToggleBasemap: (mode: BasemapMode) => void;
  projectionMode: ProjectionMode;
  onToggleProjection: (mode: ProjectionMode) => void;
  chipOverlayMode: 'latest_rgb' | 'baseline_rgb' | 'sar_diff' | 'off';
  onChangeChipOverlay: (mode: 'latest_rgb' | 'baseline_rgb' | 'sar_diff' | 'off') => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}

export const FeedHealthBar: React.FC<FeedHealthBarProps> = ({
  manifest,
  basemapMode,
  onToggleBasemap,
  projectionMode,
  onToggleProjection,
  chipOverlayMode,
  onChangeChipOverlay,
  sidebarOpen,
  onToggleSidebar,
}) => {
  const [feedsOpen, setFeedsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
        setFeedsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const sb = manifest?.scoreboard;
  const activeCount = manifest?.feeds.filter((f) => f.status === 'ok').length ?? 0;
  const totalFeeds = manifest?.feeds.length ?? 9;

  return (
    <header className="command-bar" role="banner">
      <div className="command-left">
        <button
          id="btn-toggle-sidebar"
          type="button"
          className="ghost-icon-btn"
          title={sidebarOpen ? 'Hide facility directory' : 'Show facility directory'}
          aria-label="Toggle facility directory"
          onClick={onToggleSidebar}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
            <line x1="5.5" y1="2.5" x2="5.5" y2="13.5" />
          </svg>
        </button>

        <div className="brand-lockup">
          <svg className="brand-emblem" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4.2" ry="9" />
            <line x1="3" y1="12" x2="21" y2="12" />
          </svg>
          <h1 className="brand-wordmark">Strategic Facility Observatory</h1>
        </div>

        <span className="cmd-sep" aria-hidden="true" />

        {/* Data Sources & Pipeline Health Popover */}
        <div className="feeds-popover-anchor" ref={popoverRef}>
          <button
            id="btn-feeds-popover"
            type="button"
            className={feedsOpen ? 'feeds-trigger active' : 'feeds-trigger'}
            onClick={() => setFeedsOpen((v) => !v)}
          >
            <span className="status-dot nominal" aria-hidden="true" />
            <span>
              {activeCount}/{totalFeeds} Data Sources
            </span>
            {manifest && <span className="mono muted">· {manifest.observation_date}</span>}
            <span className="caret" aria-hidden="true">▾</span>
          </button>

          {feedsOpen && manifest && (
            <div className="feeds-popover" role="dialog" aria-label="Ingested data feeds status">
              <div className="popover-head">
                <div>
                  <div className="popover-title">Open-Data Ingestion Pipeline</div>
                  <div className="popover-sub mono">
                    Updated {manifest.generated_at_utc.replace('T', ' ').replace('Z', ' UTC')}
                  </div>
                </div>
                {sb && (
                  <div className="popover-score mono">
                    P {Math.round(sb.precision * 100)}% · R {Math.round(sb.recall * 100)}%
                  </div>
                )}
              </div>
              <div className="popover-list">
                {manifest.feeds.map((feed) => (
                  <div key={feed.id} className="popover-feed-row">
                    <div className="popover-feed-main">
                      <span
                        className={`status-dot ${feed.status === 'ok' ? 'nominal' : 'optional'}`}
                        aria-hidden="true"
                      />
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
      </div>

      <div className="command-right">
        {sb && (
          <div className="benchmark-pill mono" title="Validation scoreboard across 6 monitored and 4 calibration-negative sites">
            <span className="muted">Verified</span>
            <strong>{sb.true_positives}/6</strong>
            <span className="pill-div" />
            <span className="muted">FP</span>
            <strong>{sb.false_positives}/4</strong>
          </div>
        )}

        <div className="seg-group" role="group" aria-label="Sentinel-2 overlay">
          {(
            [
              ['off', 'Imagery'],
              ['latest_rgb', 'S2 2026'],
              ['baseline_rgb', 'S2 2021'],
              ['sar_diff', 'Diff'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              id={`overlay-mode-${value}`}
              type="button"
              className={chipOverlayMode === value ? 'seg-item active' : 'seg-item'}
              onClick={() => onChangeChipOverlay(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="seg-group" role="group" aria-label="Projection">
          <button
            id="proj-globe"
            type="button"
            className={projectionMode === 'globe' ? 'seg-item active' : 'seg-item'}
            onClick={() => onToggleProjection('globe')}
          >
            3D Globe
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

        <div className="seg-group" role="group" aria-label="Basemap">
          <button
            id="basemap-satellite"
            type="button"
            className={basemapMode === 'satellite' ? 'seg-item active' : 'seg-item'}
            onClick={() => onToggleBasemap('satellite')}
          >
            Satellite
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
            Offline
          </button>
        </div>
      </div>
    </header>
  );
};
