import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { BitmapLayer, GeoJsonLayer, ScatterplotLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { AoiSidebar } from './components/AoiSidebar';
import { EvidenceDrawer } from './components/EvidenceDrawer';
import {
  FeedHealthBar,
  type BasemapMode,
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
  const [chipOverlayMode, setChipOverlayMode] = useState<
    'latest_rgb' | 'baseline_rgb' | 'sar_diff' | 'off'
  >('off');
  const [cameraReadout, setCameraReadout] = useState({ lat: 30.2208, lon: -97.6186, zoom: 12.6, pitch: 30 });

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const deckOverlayRef = useRef<MapboxOverlay | null>(null);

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
          padding: { top: 90, bottom: 90, left: sidebarOpen ? 330 : 60, right: 410 },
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
    mapRef.current?.flyTo({ center: [-38, 28], zoom: 1.85, pitch: 0, bearing: 0, duration: 950 });
  }, []);

  // Keyboard shortcuts (ArrowLeft / ArrowRight to step facilities, Escape to close drawer)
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

    map.on('move', () => {
      const c = map.getCenter();
      setCameraReadout({
        lat: Number(c.lat.toFixed(4)),
        lon: Number(c.lng.toFixed(4)),
        zoom: Number(map.getZoom().toFixed(1)),
        pitch: Math.round(map.getPitch()),
      });
    });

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

  // Render Deck.gl Global Site Pins + AOI Polygons + Optional Real S2 Chip Overlay
  useEffect(() => {
    const overlay = deckOverlayRef.current;
    if (!overlay || !enrichedGeoJson) return;

    const layers: Array<GeoJsonLayer | BitmapLayer | ScatterplotLayer> = [];

    if (chipOverlayMode !== 'off' && selectedAoiId) {
      const activePkt = packetById.get(selectedAoiId);
      if (activePkt) {
        const chipRel = activePkt.evidence_chips[chipOverlayMode];
        layers.push(
          new BitmapLayer({
            id: `chip-${activePkt.aoi.id}-${chipOverlayMode}`,
            bounds: activePkt.aoi.bbox,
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
        getLineWidth: (f) => (f.properties?.id === selectedAoiId ? 2.8 : 1.8),
        getFillColor: (f) => {
          const status = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
          const base = STATUS_COLORS[status ?? 'NO_ALERT'].rgba;
          return [base[0], base[1], base[2], 18];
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
          getFillColor: [packets],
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
        getRadius: (d) => (d.aoi.id === selectedAoiId ? 7.5 : 5.5),
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: (d) => (d.aoi.id === selectedAoiId ? 2.5 : 1.5),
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
    packetById,
    selectedAoiId,
    chipOverlayMode,
    dataBaseUrl,
    handleSelectAoi,
    packets,
  ]);

  const selectedPacket = selectedAoiId ? packetById.get(selectedAoiId) ?? null : null;
  const selectedFeature = useMemo(
    () => geojson?.features.find((f) => f.properties.id === selectedAoiId) ?? null,
    [geojson, selectedAoiId]
  );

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
        onClose={() => setSelectedAoiId(null)}
      />

      {/* Bottom-Center Telemetry & Camera Dock */}
      <div className="camera-dock mono" aria-label="Camera telemetry and quick navigation">
        <button
          id="btn-prev-aoi"
          type="button"
          className="dock-btn"
          title="Previous facility (Left Arrow)"
          onClick={() => handleStepAoi(-1)}
        >
          ←
        </button>
        <span className="dock-readout">
          {cameraReadout.lat.toFixed(4)}°, {cameraReadout.lon.toFixed(4)}° · Z{cameraReadout.zoom} · {cameraReadout.pitch}°
        </span>
        <button
          id="btn-next-aoi"
          type="button"
          className="dock-btn"
          title="Next facility (Right Arrow)"
          onClick={() => handleStepAoi(1)}
        >
          →
        </button>
        <span className="pill-div" />
        <button
          id="btn-dock-globe"
          type="button"
          className="dock-btn text"
          onClick={handleResetWorldView}
        >
          Global Orbit
        </button>
      </div>

      {loading && <div className="toast-status">Synchronizing observatory datasets…</div>}
      {loadError && <div className="toast-status error">{loadError}</div>}
    </div>
  );
};
