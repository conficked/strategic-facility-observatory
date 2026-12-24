import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { BitmapLayer, GeoJsonLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { AoiSidebar } from './components/AoiSidebar';
import { EvidenceDrawer, type TimelineStyle } from './components/EvidenceDrawer';
import {
  FeedHealthBar,
  type BasemapMode,
  type ChipOverlayMode,
  type ProjectionMode,
} from './components/FeedHealthBar';
import {
  STATUS_COLORS,
  type AoiFeatureCollection,
  type AoiRole,
  type EvidencePacket,
  type PacketManifest,
} from './types';

function createSatelliteGlobeStyle(projection: ProjectionMode): StyleSpecification {
  return {
    version: 8,
    projection: { type: projection },
    sources: {
      'esri-world-imagery': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
      'esri-reference-labels': {
        type: 'raster',
        tiles: [
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: 'space-bg',
        type: 'background',
        paint: { 'background-color': '#060a10' },
      },
      {
        id: 'esri-imagery-layer',
        type: 'raster',
        source: 'esri-world-imagery',
      },
      {
        id: 'esri-labels-layer',
        type: 'raster',
        source: 'esri-reference-labels',
        paint: { 'raster-opacity': 0.72 },
      },
    ],
  };
}

function createOsmRasterStyle(projection: ProjectionMode): StyleSpecification {
  return {
    version: 8,
    projection: { type: projection },
    sources: {
      osm: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'bg',
        type: 'background',
        paint: { 'background-color': '#0b1017' },
      },
      {
        id: 'osm-tiles',
        type: 'raster',
        source: 'osm',
        paint: {
          'raster-saturation': -0.5,
          'raster-brightness-max': 0.76,
          'raster-contrast': 0.12,
        },
      },
    ],
  };
}

function createOfflineVectorStyle(projection: ProjectionMode): StyleSpecification {
  const lines: Array<{
    type: 'Feature';
    properties: Record<string, never>;
    geometry: { type: 'LineString'; coordinates: number[][] };
  }> = [];
  for (let lon = -180; lon <= 180; lon += 15) {
    lines.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [[lon, -80], [lon, 80]] },
    });
  }
  for (let lat = -60; lat <= 75; lat += 15) {
    lines.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [[-180, lat], [180, lat]] },
    });
  }
  return {
    version: 8,
    projection: { type: projection },
    sources: {
      graticule: {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: lines },
      },
    },
    layers: [
      {
        id: 'offline-bg',
        type: 'background',
        paint: { 'background-color': '#0b1017' },
      },
      {
        id: 'graticule-lines',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': '#1b2635',
          'line-width': 1,
        },
      },
    ],
  };
}

function buildMapStyle(basemap: BasemapMode, projection: ProjectionMode): StyleSpecification {
  if (basemap === 'satellite') return createSatelliteGlobeStyle(projection);
  if (basemap === 'osm') return createOsmRasterStyle(projection);
  return createOfflineVectorStyle(projection);
}

interface LoadedChipPair {
  aoiId: string;
  baseline: HTMLImageElement;
  latest: HTMLImageElement;
}

export const App: React.FC = () => {
  const dataBaseUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL || './';
    return `${base.replace(/\/$/, '')}/data`;
  }, []);

  const [manifest, setManifest] = useState<PacketManifest | null>(null);
  const [geojson, setGeojson] = useState<AoiFeatureCollection | null>(null);
  const [packets, setPackets] = useState<EvidencePacket[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedAoiId, setSelectedAoiId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [roleFilter, setRoleFilter] = useState<'all' | AoiRole>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('globe');
  const [chipOverlayMode, setChipOverlayMode] = useState<ChipOverlayMode>('timeline');
  const [swipePct, setSwipePct] = useState<number>(50);
  const [timelineStyle, setTimelineStyle] = useState<TimelineStyle>('curtain');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loadedPair, setLoadedPair] = useState<LoadedChipPair | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const deckOverlayRef = useRef<MapboxOverlay | null>(null);
  const canvasPoolRef = useRef<[HTMLCanvasElement, HTMLCanvasElement] | null>(null);
  const canvasTickRef = useRef<number>(0);

  useEffect(() => {
    let cancelled = false;
    async function loadStaticData() {
      try {
        setLoading(true);
        const [manifestRes, geoRes] = await Promise.all([
          fetch(`${dataBaseUrl}/evidence_packets/index.json`),
          fetch(`${dataBaseUrl}/aoi_registry_starter.geojson`),
        ]);
        if (!manifestRes.ok || !geoRes.ok) {
          throw new Error('Failed to load static observatory datasets');
        }
        const manifestData: PacketManifest = await manifestRes.json();
        const geoData: AoiFeatureCollection = await geoRes.json();

        const loadedPackets = await Promise.all(
          manifestData.packet_files.map(async (fileName) => {
            const res = await fetch(`${dataBaseUrl}/evidence_packets/${fileName}`);
            if (!res.ok) throw new Error(`Failed to fetch ${fileName}`);
            return (await res.json()) as EvidencePacket;
          })
        );

        if (!cancelled) {
          setManifest(manifestData);
          setGeojson(geoData);
          setPackets(loadedPackets);
          setSelectedAoiId(loadedPackets[4]?.aoi.id ?? loadedPackets[0]?.aoi.id ?? null);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    }
    loadStaticData();
    return () => {
      cancelled = true;
    };
  }, [dataBaseUrl]);

  const packetById = useMemo(() => {
    const map = new Map<string, EvidencePacket>();
    for (const p of packets) map.set(p.aoi.id, p);
    return map;
  }, [packets]);

  const selectedPacket = selectedAoiId ? packetById.get(selectedAoiId) ?? null : null;
  const selectedFeature = useMemo(
    () => geojson?.features.find((f) => f.properties.id === selectedAoiId) ?? null,
    [geojson, selectedAoiId]
  );

  // Preload active AOI's real Sentinel-2 2021 baseline & 2026 latest images for instant 60fps globe scrubbing
  useEffect(() => {
    if (!selectedPacket) {
      setLoadedPair(null);
      return;
    }
    let cancelled = false;
    const baseImg = new Image();
    const latestImg = new Image();
    baseImg.crossOrigin = 'anonymous';
    latestImg.crossOrigin = 'anonymous';

    let baseReady = false;
    let latestReady = false;

    const tryCommit = () => {
      if (!cancelled && baseReady && latestReady) {
        setLoadedPair({ aoiId: selectedPacket.aoi.id, baseline: baseImg, latest: latestImg });
      }
    };

    baseImg.onload = () => {
      baseReady = true;
      tryCommit();
    };
    latestImg.onload = () => {
      latestReady = true;
      tryCommit();
    };

    baseImg.src = `${dataBaseUrl}/${selectedPacket.evidence_chips.baseline_rgb}`;
    latestImg.src = `${dataBaseUrl}/${selectedPacket.evidence_chips.latest_rgb}`;

    return () => {
      cancelled = true;
    };
  }, [selectedPacket, dataBaseUrl]);

  // Smooth timeline playback animation driving the 3D Globe
  useEffect(() => {
    if (!isPlaying) return;
    setChipOverlayMode('timeline');
    let rafId = 0;
    let lastTs = performance.now();
    const step = (ts: number) => {
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      setSwipePct((prev) => {
        const next = prev + dt * 26;
        return next > 100 ? 0 : next;
      });
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTimelineScrub = useCallback((pct: number) => {
    setIsPlaying(false);
    setChipOverlayMode('timeline');
    setSwipePct(pct);
  }, []);

  const handleTimelineStyleChange = useCallback((style: TimelineStyle) => {
    setChipOverlayMode('timeline');
    setTimelineStyle(style);
  }, []);

  const visiblePackets = useMemo(
    () =>
      packets.filter((pkt) => {
        if (roleFilter !== 'all' && pkt.aoi.role !== roleFilter) return false;
        if (categoryFilter !== 'all' && pkt.aoi.category !== categoryFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const hay = `${pkt.aoi.name} ${pkt.aoi.country} ${pkt.aoi.id} ${pkt.aoi.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
    [packets, roleFilter, categoryFilter, searchQuery]
  );

  const enrichedGeoJson = useMemo<AoiFeatureCollection | null>(() => {
    if (!geojson) return null;
    const allowed = new Set(visiblePackets.map((p) => p.aoi.id));
    return {
      type: 'FeatureCollection',
      features: geojson.features
        .filter((f) => allowed.has(f.properties.id))
        .map((f) => {
          const pkt = packetById.get(f.properties.id);
          return {
            ...f,
            properties: {
              ...f.properties,
              status: pkt?.status ?? 'NO_ALERT',
              confidence: pkt?.confidence ?? 0,
            },
          };
        }),
    };
  }, [geojson, visiblePackets, packetById]);

  const flyToAoi = useCallback(
    (aoiId: string) => {
      const pkt = packetById.get(aoiId);
      const map = mapRef.current;
      if (!pkt || !map) return;
      const [w, s, e, n] = pkt.aoi.bbox;
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        {
          padding: { top: 90, bottom: 96, left: sidebarOpen ? 330 : 60, right: 410 },
          maxZoom: 13.8,
          pitch: 28,
          duration: 1050,
        }
      );
    },
    [packetById, sidebarOpen]
  );

  const handleSelectAoi = useCallback(
    (aoiId: string) => {
      setIsPlaying(false);
      setSelectedAoiId(aoiId);
      flyToAoi(aoiId);
    },
    [flyToAoi]
  );

  const handleStepAoi = useCallback(
    (delta: number) => {
      if (!visiblePackets.length) return;
      const idx = visiblePackets.findIndex((p) => p.aoi.id === selectedAoiId);
      const nextIdx = idx < 0 ? 0 : (idx + delta + visiblePackets.length) % visiblePackets.length;
      handleSelectAoi(visiblePackets[nextIdx].aoi.id);
    },
    [visiblePackets, selectedAoiId, handleSelectAoi]
  );

  const handleResetWorldView = useCallback(() => {
    setIsPlaying(false);
    mapRef.current?.flyTo({ center: [-38, 28], zoom: 1.85, pitch: 0, bearing: 0, duration: 950 });
  }, []);

  // Keyboard shortcuts (ArrowLeft / ArrowRight to step facilities, Space to toggle timeline playback)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') return;
      if (e.key === 'ArrowRight') handleStepAoi(1);
      else if (e.key === 'ArrowLeft') handleStepAoi(-1);
      else if (e.key === 'Escape') setSelectedAoiId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStepAoi]);

  // Initialize Full-Bleed MapLibre GL v5 3D Satellite Globe
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildMapStyle('satellite', 'globe'),
      center: [-97.6186, 30.2208],
      zoom: 12.6,
      pitch: 30,
      attributionControl: false,
    });

    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    const overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
    });
    map.addControl(overlay as unknown as maplibregl.IControl);

    mapRef.current = map;
    deckOverlayRef.current = overlay;

    return () => {
      map.remove();
      mapRef.current = null;
      deckOverlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(buildMapStyle(basemapMode, projectionMode));
  }, [basemapMode, projectionMode]);

  // Render Live Temporal Sentinel-2 Globe Layer + Split Meridian + AOI Polygons + Global Pins
  useEffect(() => {
    const overlay = deckOverlayRef.current;
    if (!overlay || !enrichedGeoJson) return;

    const layers: Array<GeoJsonLayer | BitmapLayer | PathLayer | ScatterplotLayer> = [];

    if (selectedPacket && chipOverlayMode !== 'off') {
      if (
        chipOverlayMode === 'timeline' &&
        loadedPair &&
        loadedPair.aoiId === selectedPacket.aoi.id
      ) {
        // Pre-allocate 2-canvas ping-pong pool so Deck.gl uploads fresh frame at 60fps with zero GC churn
        if (!canvasPoolRef.current) {
          const c0 = document.createElement('canvas');
          const c1 = document.createElement('canvas');
          c0.width = c1.width = 384;
          c0.height = c1.height = 384;
          canvasPoolRef.current = [c0, c1];
        }
        const idx = canvasTickRef.current++ % 2;
        const canvas = canvasPoolRef.current[idx];
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const size = 384;
          ctx.clearRect(0, 0, size, size);
          if (timelineStyle === 'curtain') {
            ctx.globalAlpha = 1;
            ctx.drawImage(loadedPair.latest, 0, 0, size, size);
            const splitPx = Math.round((swipePct / 100) * size);
            if (splitPx > 0) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(0, 0, splitPx, size);
              ctx.clip();
              ctx.drawImage(loadedPair.baseline, 0, 0, size, size);
              ctx.restore();
            }
          } else {
            ctx.globalAlpha = 1;
            ctx.drawImage(loadedPair.baseline, 0, 0, size, size);
            ctx.globalAlpha = Math.max(0, Math.min(1, swipePct / 100));
            ctx.drawImage(loadedPair.latest, 0, 0, size, size);
            ctx.globalAlpha = 1;
          }

          layers.push(
            new BitmapLayer({
              id: 'globe-temporal-s2-layer',
              bounds: selectedPacket.aoi.bbox,
              image: canvas,
              opacity: 0.96,
              pickable: false,
            })
          );

          // Render crisp georeferenced meridian divider directly across the 3D Globe in Curtain mode
          if (timelineStyle === 'curtain' && swipePct > 0.5 && swipePct < 99.5) {
            const [west, south, east, north] = selectedPacket.aoi.bbox;
            const splitLon = west + (east - west) * (swipePct / 100);
            layers.push(
              new PathLayer<{ path: [number, number][] }>({
                id: 'globe-curtain-meridian',
                data: [{ path: [[splitLon, south], [splitLon, north]] }],
                getPath: (d) => d.path,
                getColor: [255, 255, 255, 240],
                widthUnits: 'pixels',
                getWidth: 2,
                pickable: false,
              })
            );
          }
        }
      } else if (chipOverlayMode !== 'timeline') {
        const chipRel = selectedPacket.evidence_chips[chipOverlayMode];
        layers.push(
          new BitmapLayer({
            id: `chip-${selectedPacket.aoi.id}-${chipOverlayMode}`,
            bounds: selectedPacket.aoi.bbox,
            image: `${dataBaseUrl}/${chipRel}`,
            opacity: 0.92,
            pickable: false,
          })
        );
      }
    }

    // Crisp AOI boundary polygons
    layers.push(
      new GeoJsonLayer({
        id: 'aoi-polygons-layer',
        data: enrichedGeoJson,
        pickable: true,
        stroked: true,
        filled: true,
        lineWidthUnits: 'pixels',
        lineWidthMinPixels: 1.8,
        getLineWidth: (f) => (f.properties?.id === selectedAoiId ? 2.6 : 1.8),
        getFillColor: (f) => {
          const status = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
          const base = STATUS_COLORS[status ?? 'NO_ALERT'].rgba;
          return [base[0], base[1], base[2], chipOverlayMode === 'off' ? 18 : 0];
        },
        getLineColor: (f) => {
          const status = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
          const base = STATUS_COLORS[status ?? 'NO_ALERT'].rgba;
          return [base[0], base[1], base[2], 245];
        },
        onClick: (info) => {
          const id = info.object?.properties?.id;
          if (id) handleSelectAoi(id);
        },
        updateTriggers: {
          getLineWidth: [selectedAoiId],
          getFillColor: [chipOverlayMode, packets],
          getLineColor: [packets],
        },
      })
    );

    // Clean institutional geospatial markers visible at global 3D Earth scale
    layers.push(
      new ScatterplotLayer<EvidencePacket>({
        id: 'aoi-global-pins',
        data: visiblePackets,
        pickable: true,
        radiusUnits: 'pixels',
        getPosition: (d) => [d.aoi.center_lon, d.aoi.center_lat],
        getRadius: (d) => (d.aoi.id === selectedAoiId ? 6 : 5.5),
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: (d) => (d.aoi.id === selectedAoiId ? 2 : 1.5),
        getFillColor: (d) => STATUS_COLORS[d.status].rgba,
        getLineColor: (d) =>
          d.aoi.id === selectedAoiId ? [255, 255, 255, 255] : [13, 17, 23, 220],
        onClick: (info) => {
          if (info.object) handleSelectAoi(info.object.aoi.id);
        },
        updateTriggers: {
          getRadius: [selectedAoiId],
          getLineWidth: [selectedAoiId],
          getLineColor: [selectedAoiId],
        },
      })
    );

    overlay.setProps({ layers });
  }, [
    enrichedGeoJson,
    visiblePackets,
    selectedPacket,
    selectedAoiId,
    chipOverlayMode,
    loadedPair,
    swipePct,
    timelineStyle,
    dataBaseUrl,
    handleSelectAoi,
    packets,
  ]);

  const baseDateLabel =
    selectedPacket?.metrics.chip_baseline_date ?? selectedPacket?.window.baseline_start.slice(0, 4) ?? '2021';
  const latestDateLabel =
    selectedPacket?.metrics.chip_latest_date ?? selectedPacket?.window.observation_date ?? '2026';

  return (
    <div className="workstation">
      {/* Full-Bleed 3D Satellite Globe Canvas */}
      <div ref={mapContainerRef} className="globe-canvas" id="observatory-map" />

      {/* Floating Top Command Bar */}
      <FeedHealthBar
        manifest={manifest}
        basemapMode={basemapMode}
        onToggleBasemap={setBasemapMode}
        projectionMode={projectionMode}
        onToggleProjection={setProjectionMode}
        chipOverlayMode={chipOverlayMode}
        onChangeChipOverlay={setChipOverlayMode}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />

      {/* Floating Left Entity Rail */}
      {sidebarOpen && (
        <AoiSidebar
          packets={packets}
          selectedAoiId={selectedAoiId}
          roleFilter={roleFilter}
          categoryFilter={categoryFilter}
          searchQuery={searchQuery}
          onSelectAoi={handleSelectAoi}
          onChangeRole={setRoleFilter}
          onChangeCategory={setCategoryFilter}
          onChangeSearch={setSearchQuery}
          onResetWorldView={handleResetWorldView}
        />
      )}

      {/* Floating Right Tabbed Evidence Inspector */}
      <EvidenceDrawer
        packet={selectedPacket}
        feature={selectedFeature}
        dataBaseUrl={dataBaseUrl}
        swipePct={Math.round(swipePct)}
        timelineStyle={timelineStyle}
        onChangeSwipePct={handleTimelineScrub}
        onChangeTimelineStyle={handleTimelineStyleChange}
        onClose={() => setSelectedAoiId(null)}
      />

      {/* Bottom-Center Floating 3D Globe Temporal Timeline Dock */}
      <div className="camera-dock mono" aria-label="3D Globe temporal timeline and navigation">
        <button
          id="btn-timeline-play"
          type="button"
          className={isPlaying ? 'dock-btn play active' : 'dock-btn play'}
          title={isPlaying ? 'Pause globe timeline' : 'Play 2021 to 2026 globe transition'}
          onClick={() => setIsPlaying((p) => !p)}
        >
          {isPlaying ? '❚❚' : '▶'}
        </button>

        <button
          id="btn-timeline-style"
          type="button"
          className="dock-mode-pill"
          title="Switch between spatial curtain swipe and temporal dissolve on the 3D globe"
          onClick={() =>
            handleTimelineStyleChange(timelineStyle === 'curtain' ? 'dissolve' : 'curtain')
          }
        >
          {timelineStyle === 'curtain' ? 'Curtain' : 'Dissolve'}
        </button>

        <span className="dock-date">{baseDateLabel}</span>
        <input
          id="globe-timeline-slider"
          aria-label="3D Globe temporal slider"
          className="dock-slider"
          type="range"
          min={0}
          max={100}
          value={Math.round(swipePct)}
          onChange={(e) => handleTimelineScrub(Number(e.target.value))}
        />
        <span className="dock-date">{latestDateLabel}</span>

        <span className="pill-div" />

        <button
          id="btn-prev-aoi"
          type="button"
          className="dock-btn"
          title="Previous facility (Left Arrow)"
          onClick={() => handleStepAoi(-1)}
        >
          ←
        </button>
        <button
          id="btn-next-aoi"
          type="button"
          className="dock-btn"
          title="Next facility (Right Arrow)"
          onClick={() => handleStepAoi(1)}
        >
          →
        </button>
        <button
          id="btn-dock-globe"
          type="button"
          className="dock-btn text"
          onClick={handleResetWorldView}
        >
          Orbit
        </button>
      </div>

      {loading && <div className="toast-status">Synchronizing observatory datasets…</div>}
      {loadError && <div className="toast-status error">{loadError}</div>}
    </div>
  );
};
