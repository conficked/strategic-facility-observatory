import React from 'react';
import {
  CATEGORY_LABELS,
  STATUS_COLORS,
  type AoiRole,
  type EvidencePacket,
} from '../types';

interface AoiSidebarProps {
  packets: EvidencePacket[];
  selectedAoiId: string | null;
  roleFilter: 'all' | AoiRole;
  categoryFilter: string;
  searchQuery: string;
  onSelectAoi: (aoiId: string) => void;
  onChangeRole: (role: 'all' | AoiRole) => void;
  onChangeCategory: (category: string) => void;
  onChangeSearch: (query: string) => void;
  onResetWorldView: () => void;
}

export const AoiSidebar: React.FC<AoiSidebarProps> = ({
  packets,
  selectedAoiId,
  roleFilter,
  categoryFilter,
  searchQuery,
  onSelectAoi,
  onChangeRole,
  onChangeCategory,
  onChangeSearch,
  onResetWorldView,
}) => {
  const categories = Array.from(new Set(packets.map((p) => p.aoi.category))).sort();

  const filtered = packets.filter((pkt) => {
    if (roleFilter !== 'all' && pkt.aoi.role !== roleFilter) return false;
    if (categoryFilter !== 'all' && pkt.aoi.category !== categoryFilter) return false;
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
    <aside className="entity-rail" aria-label="Monitored facilities directory">
      <div className="rail-header">
        <div className="rail-title-row">
          <h2>Facilities</h2>
          <button
            id="btn-reset-view"
            type="button"
            className="link-action"
            onClick={onResetWorldView}
          >
            Global Orbit
          </button>
        </div>

        <div className="search-wrap">
          <svg className="search-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="7" cy="7" r="4.8" />
            <line x1="10.6" y1="10.6" x2="14" y2="14" />
          </svg>
          <input
            id="aoi-search-input"
            type="search"
            className="rail-search"
            placeholder="Search facility, country, ID"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
          />
        </div>

        <div className="filter-tabs" role="tablist" aria-label="Filter facilities by role">
          <button
            id="filter-role-all"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'all'}
            className={roleFilter === 'all' ? 'filter-tab active' : 'filter-tab'}
            onClick={() => onChangeRole('all')}
          >
            All <span className="mono">{packets.length}</span>
          </button>
          <button
            id="filter-role-positive"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'positive'}
            className={roleFilter === 'positive' ? 'filter-tab active' : 'filter-tab'}
            onClick={() => onChangeRole('positive')}
          >
            Monitored <span className="mono">{posCount}</span>
          </button>
          <button
            id="filter-role-hard-negative"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'hard_negative'}
            className={roleFilter === 'hard_negative' ? 'filter-tab active' : 'filter-tab'}
            onClick={() => onChangeRole('hard_negative')}
          >
            Negatives <span className="mono">{negCount}</span>
          </button>
        </div>

        <select
          id="aoi-category-select"
          aria-label="Filter by category"
          className="rail-select"
          value={categoryFilter}
          onChange={(e) => onChangeCategory(e.target.value)}
        >
          <option value="all">All facility classes</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {CATEGORY_LABELS[cat] ?? cat}
            </option>
          ))}
        </select>
      </div>

      <div className="entity-list" role="list">
        {filtered.map((pkt) => {
          const st = STATUS_COLORS[pkt.status];
          const isSelected = pkt.aoi.id === selectedAoiId;
          const passedGates = Object.values(pkt.gates).filter(Boolean).length;
          return (
            <button
              key={pkt.aoi.id}
              id={`aoi-item-${pkt.aoi.id}`}
              type="button"
              role="listitem"
              className={isSelected ? 'entity-row selected' : 'entity-row'}
              onClick={() => onSelectAoi(pkt.aoi.id)}
            >
              <span className="entity-accent" style={{ backgroundColor: st.hex }} aria-hidden="true" />
              <div className="entity-body">
                <div className="entity-top">
                  <span className="entity-name">{pkt.aoi.name}</span>
                  <span className="entity-status" style={{ color: st.hex }}>
                    {st.short}
                  </span>
                </div>
                <div className="entity-sub">
                  {pkt.aoi.country} · {CATEGORY_LABELS[pkt.aoi.category] ?? pkt.aoi.category}
                </div>
                <div className="entity-stats mono">
                  <span>VV {pkt.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}σ</span>
                  <span>{passedGates}/6 gates</span>
                  <span>{Math.round(pkt.confidence * 100)}%</span>
                </div>
              </div>
            </button>
          );
        })}

        {filtered.length === 0 && (
          <div className="empty-list">No facilities match the active filter.</div>
        )}
      </div>

      <div className="rail-footer">
        <span className="legend-dot-item">
          <span className="dot" style={{ backgroundColor: STATUS_COLORS.VERIFIED_CHANGE.hex }} />
          Verified
        </span>
        <span className="legend-dot-item">
          <span className="dot" style={{ backgroundColor: STATUS_COLORS.NO_ALERT.hex }} />
          Nominal
        </span>
        <span className="legend-dot-item">
          <span className="dot" style={{ backgroundColor: STATUS_COLORS.MASKED.hex }} />
          Suppressed
        </span>
      </div>
    </aside>
  );
};
