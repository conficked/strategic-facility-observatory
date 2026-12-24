import React, { useEffect, useRef, useState } from 'react';
import type { PacketManifest, WorkspaceView } from '../types';

interface FeedHealthBarProps {
  manifest: PacketManifest | null;
  activeView: WorkspaceView;
  onChangeView: (view: WorkspaceView) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  dossierOpen: boolean;
  onToggleDossier: () => void;
  quakeCount: number;
  osmCount: number;
  frameCount: number;
}

export const FeedHealthBar: React.FC<FeedHealthBarProps> = ({
  manifest,
  activeView,
  onChangeView,
  sidebarOpen,
  onToggleSidebar,
  dossierOpen,
  onToggleDossier,
  quakeCount,
  osmCount,
  frameCount,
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
          <h1 className="crumb-title">Strategic Facilities</h1>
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
        <div className="corpus-readout mono" title="Live ingested geospatial corpus">
          <span>{frameCount} S2 frames</span>
          <span className="dot-sep">·</span>
          <span>{quakeCount.toLocaleString()} seismic</span>
          <span className="dot-sep">·</span>
          <span>{osmCount} OSM</span>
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
            <div className="feeds-popover" role="dialog" aria-label="Pipeline data sources">
              <div className="popover-head">
                <div>
                  <div className="popover-title">Open-Data Ingestion Corpus</div>
                  <div className="popover-sub mono">
                    Obs {manifest.observation_date} · {manifest.generated_at_utc.replace('T', ' ').replace('Z', ' UTC')}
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
};
