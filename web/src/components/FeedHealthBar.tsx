import React from 'react';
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
}

export const FeedHealthBar: React.FC<FeedHealthBarProps> = ({
  manifest,
  basemapMode,
  onToggleBasemap,
  projectionMode,
  onToggleProjection,
  chipOverlayMode,
  onChangeChipOverlay,
}) => {
  const sb = manifest?.scoreboard;

  return (
    <header className="health-bar" role="banner">
      <div className="health-bar-top">
        <div className="brand-cluster">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="3.5" />
              <line x1="12" y1="1.5" x2="12" y2="5.5" />
              <line x1="12" y1="18.5" x2="12" y2="22.5" />
              <line x1="1.5" y1="12" x2="5.5" y2="12" />
              <line x1="18.5" y1="12" x2="22.5" y2="12" />
            </svg>
          </div>
          <div className="brand-copy">
            <h1 className="brand-title">Strategic Facility Observatory</h1>
            <div className="brand-subtitle">
              <span>$0-Stack 3D Satellite Globe & Tip-and-Cue Verification</span>
              {manifest && (
                <>
                  <span className="dot-sep" aria-hidden="true">·</span>
                  <span className="mono">Obs {manifest.observation_date}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="bar-controls">
          {sb && (
            <div className="scoreboard-chip" title="Benchmark Scoreboard across 6 positive & 4 hard-negative AOIs">
              <span className="sb-label">TP</span>
              <strong className="mono">{sb.true_positives}/6</strong>
              <span className="sb-div" />
              <span className="sb-label">FP</span>
              <strong className="mono">{sb.false_positives}/4</strong>
              <span className="sb-div" />
              <span className="sb-label">P/R</span>
              <strong className="mono">
                {Math.round(sb.precision * 100)}%/{Math.round(sb.recall * 100)}%
              </strong>
            </div>
          )}

          <div className="segmented" role="group" aria-label="S2 chip map overlay">
            {(
              [
                ['off', 'Clean Sat'],
                ['latest_rgb', 'S2 Latest'],
                ['baseline_rgb', 'S2 Base'],
                ['sar_diff', 'Diff'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                id={`overlay-mode-${value}`}
                type="button"
                className={chipOverlayMode === value ? 'seg-btn active' : 'seg-btn'}
                onClick={() => onChangeChipOverlay(value)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="segmented" role="group" aria-label="Globe projection">
            <button
              id="proj-globe"
              type="button"
              className={projectionMode === 'globe' ? 'seg-btn active' : 'seg-btn'}
              onClick={() => onToggleProjection('globe')}
            >
              3D Globe
            </button>
            <button
              id="proj-mercator"
              type="button"
              className={projectionMode === 'mercator' ? 'seg-btn active' : 'seg-btn'}
              onClick={() => onToggleProjection('mercator')}
            >
              2D
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Basemap style">
            <button
              id="basemap-satellite"
              type="button"
              className={basemapMode === 'satellite' ? 'seg-btn active' : 'seg-btn'}
              onClick={() => onToggleBasemap('satellite')}
            >
              Satellite
            </button>
            <button
              id="basemap-osm"
              type="button"
              className={basemapMode === 'osm' ? 'seg-btn active' : 'seg-btn'}
              onClick={() => onToggleBasemap('osm')}
            >
              OSM
            </button>
            <button
              id="basemap-offline"
              type="button"
              className={basemapMode === 'offline' ? 'seg-btn active' : 'seg-btn'}
              onClick={() => onToggleBasemap('offline')}
            >
              Offline
            </button>
          </div>
        </div>
      </div>

      {manifest && (
        <div className="health-feeds" aria-label="Open-data feed status">
          <span className="feeds-prefix mono">FEEDS</span>
          {manifest.feeds.map((feed) => (
            <div
              key={feed.id}
              className={`feed-pill feed-${feed.status}`}
              title={`${feed.layer} Layer — ${feed.note}`}
            >
              <span className="feed-dot" aria-hidden="true" />
              <span className="feed-name">{feed.label}</span>
            </div>
          ))}
        </div>
      )}
    </header>
  );
};
