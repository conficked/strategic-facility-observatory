import React, { useLayoutEffect, useRef, useState } from 'react';

export interface MapHoverInfo {
  x: number;
  y: number;
  kind: 'facility' | 's2_change' | 'seismic' | 'eonet' | 'corridor' | 'chokepoint';
  badge: string;
  title: string;
  subtitle?: string;
  metrics?: Array<{ label: string; value: string }>;
  accentColor: string;
}

export interface HoverTooltipProps {
  info: MapHoverInfo | null;
  containerWidth?: number;
  containerHeight?: number;
}

const CURSOR_OFFSET_X = 14;
const CURSOR_OFFSET_Y = 14;
const EDGE_MARGIN = 10;
const FALLBACK_WIDTH = 272;
const FALLBACK_HEIGHT_MIN = 64;

export const HoverTooltip: React.FC<HoverTooltipProps> = ({
  info,
  containerWidth,
  containerHeight,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<{
    w: number;
    h: number;
    parentW?: number;
    parentH?: number;
  }>({ w: FALLBACK_WIDTH, h: FALLBACK_HEIGHT_MIN });

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || !info) return;
    const parent = el.offsetParent as HTMLElement | null;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const parentW = parent?.clientWidth || undefined;
    const parentH = parent?.clientHeight || undefined;

    setMeasured((prev) =>
      Math.abs(prev.w - w) <= 1 &&
      Math.abs(prev.h - h) <= 1 &&
      prev.parentW === parentW &&
      prev.parentH === parentH
        ? prev
        : { w, h, parentW, parentH }
    );
  }, [info]);

  if (!info) return null;

  const estHeight =
    info.metrics && info.metrics.length > 0
      ? 68 + Math.ceil(info.metrics.length / 2) * 34
      : info.subtitle
        ? 76
        : FALLBACK_HEIGHT_MIN;

  const boxW = measured.w > 0 ? measured.w : FALLBACK_WIDTH;
  const boxH = measured.h > 0 ? measured.h : estHeight;
  const maxW = containerWidth ?? measured.parentW;
  const maxH = containerHeight ?? measured.parentH;

  let left = info.x + CURSOR_OFFSET_X;
  let top = info.y + CURSOR_OFFSET_Y;

  if (maxW && maxW > 0) {
    if (left + boxW + EDGE_MARGIN > maxW) {
      left = info.x - CURSOR_OFFSET_X - boxW;
    }
    left = Math.max(EDGE_MARGIN, Math.min(left, maxW - boxW - EDGE_MARGIN));
  }

  if (maxH && maxH > 0) {
    if (top + boxH + EDGE_MARGIN > maxH) {
      top = info.y - CURSOR_OFFSET_Y - boxH;
    }
    top = Math.max(EDGE_MARGIN, Math.min(top, maxH - boxH - EDGE_MARGIN));
  }

  return (
    <div
      ref={cardRef}
      role="tooltip"
      className="map-hover-tooltip"
      data-kind={info.kind}
      style={{
        position: 'absolute',
        left,
        top,
        pointerEvents: 'none',
        borderLeftColor: info.accentColor,
      }}
    >
      <div className="map-hover-tooltip-head">
        <span
          className="map-hover-tooltip-dot"
          style={{ backgroundColor: info.accentColor }}
          aria-hidden="true"
        />
        <span className="map-hover-tooltip-badge mono">{info.badge}</span>
      </div>

      <div className="map-hover-tooltip-title">{info.title}</div>

      {info.subtitle && (
        <div className="map-hover-tooltip-subtitle">{info.subtitle}</div>
      )}

      {info.metrics && info.metrics.length > 0 && (
        <div className="map-hover-tooltip-metrics">
          {info.metrics.map((metric, idx) => (
            <div key={`${metric.label}-${idx}`} className="map-hover-tooltip-metric">
              <span className="map-hover-tooltip-metric-label">{metric.label}</span>
              <span className="map-hover-tooltip-metric-value mono">{metric.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
