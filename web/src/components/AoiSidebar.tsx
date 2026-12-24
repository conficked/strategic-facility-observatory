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
    <aside className="aoi-sidebar" aria-label="AOI benchmark filter and directory">
      <div className="sidebar-header">
        <div className="sidebar-title-row">
          <h2>AOI Registry</h2>
          <button
            id="btn-reset-view"
            type="button"
            className="text-btn"
            onClick={onResetWorldView}
          >
            Global View
          </button>
        </div>

        <input
          id="aoi-search-input"
          type="search"
          className="search-input"
          placeholder="Filter by facility, country, ID..."
          value={searchQuery}
          onChange={(e) => onChangeSearch(e.target.value)}
        />

        <div className="role-tabs" role="tablist" aria-label="Filter AOIs by role">
          <button
            id="filter-role-all"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'all'}
            className={roleFilter === 'all' ? 'role-tab active' : 'role-tab'}
            onClick={() => onChangeRole('all')}
          >
            All ({packets.length})
          </button>
          <button
            id="filter-role-positive"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'positive'}
            className={roleFilter === 'positive' ? 'role-tab active' : 'role-tab'}
            onClick={() => onChangeRole('positive')}
          >
            Positive ({posCount})
          </button>
          <button
            id="filter-role-hard-negative"
            type="button"
            role="tab"
            aria-selected={roleFilter === 'hard_negative'}
            className={roleFilter === 'hard_negative' ? 'role-tab active' : 'role-tab'}
            onClick={() => onChangeRole('hard_negative')}
          >
            Hard Neg ({negCount})
          </button>
        </div>

        <label className="select-label" htmlFor="aoi-category-select">
          <span>Category</span>
          <select
            id="aoi-category-select"
            className="category-select"
            value={categoryFilter}
            onChange={(e) => onChangeCategory(e.target.value)}
          >
            <option value="all">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat] ?? cat}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="aoi-list" role="list">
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
              className={isSelected ? 'aoi-row selected' : 'aoi-row'}
              onClick={() => onSelectAoi(pkt.aoi.id)}
            >
              <div className="aoi-row-top">
                <span className="aoi-name">{pkt.aoi.name}</span>
                <span className="status-tag" style={{ color: st.hex }}>
                  <span className="status-swatch" style={{ backgroundColor: st.hex }} />
                  {st.label}
                </span>
              </div>
              <div className="aoi-row-meta">
                <span>{pkt.aoi.country}</span>
                <span className="dot-sep">·</span>
                <span>{CATEGORY_LABELS[pkt.aoi.category] ?? pkt.aoi.category}</span>
              </div>
              <div className="aoi-row-metrics mono">
                <span>VV Z {pkt.metrics.sar_vv_zscore?.toFixed(2) ?? '—'}</span>
                <span>NDBI {pkt.metrics.s2_ndbi_zscore?.toFixed(2) ?? '—'}</span>
                <span>Gates {passedGates}/6</span>
                <span>{Math.round(pkt.confidence * 100)}%</span>
              </div>
            </button>
          );
        })}

        {filtered.length === 0 && (
          <div className="empty-state">No AOIs match the current filter criteria.</div>
        )}
      </div>

      <div className="sidebar-legend">
        {(['VERIFIED_CHANGE', 'TRANSIENT_WATCH', 'NO_ALERT', 'MASKED'] as const).map((key) => (
          <div key={key} className="legend-item">
            <span className="status-swatch" style={{ backgroundColor: STATUS_COLORS[key].hex }} />
            <span>{STATUS_COLORS[key].label}</span>
          </div>
        ))}
      </div>
    </aside>
  );
};
