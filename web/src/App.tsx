import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { BitmapLayer, GeoJsonLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { AoiSidebar } from './components/AoiSidebar';
import { EvidenceDrawer } from './components/EvidenceDrawer';
import { FeedHealthBar } from './components/FeedHealthBar';
import {
  STATUS_COLORS,
  type AoiFeatureCollection,
  type AoiRole,
  type EvidencePacket,
  type PacketManifest,
} from './types';

function createOsmRasterStyle(): StyleSpecification {
  return {
    version: 8,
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
        paint: { 'background-color': '#0b1117' },
      },
      {
        id: 'osm-tiles',
        type: 'raster',
        source: 'osm',
        paint: {
          'raster-saturation': -0.45,
          'raster-brightness-max': 0.72,
          'raster-contrast': 0.14,
        },
      },
    ],
  };
}

function createOfflineVectorStyle(): StyleSpecification {
  // Generates lightweight graticule GeoJSON so Offline / strict-CSP mode always renders clean cartography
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
        paint: { 'background-color': '#0b1117' },
      },
      {
        id: 'graticule-lines',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': '#1b2836',
          'line-width': 1,
        },
      },
    ],
  };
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
  const [roleFilter, setRoleFilter] = useState<'all' | AoiRole>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [basemapMode, setBasemapMode] = useState<'osm' | 'offline'>('osm');
  const [chipOverlayMode, setChipOverlayMode] = useState<'latest_rgb' | 'baseline_rgb' | 'sar_diff' | 'off'>('latest_rgb');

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
          throw new Error('Failed to load static observatory data files');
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

  const enrichedGeoJson = useMemo<AoiFeatureCollection | null>(() => {
    if (!geojson) return null;
    return {
      type: 'FeatureCollection',
      features: geojson.features
        .filter((f) => {
          if (roleFilter !== 'all' && f.properties.role !== roleFilter) return false;
          if (categoryFilter !== 'all' && f.properties.category !== categoryFilter) return false;
          if (searchQuery.trim()) {
            const q = searchQuery.trim().toLowerCase();
            const hay = `${f.properties.name} ${f.properties.country} ${f.properties.id}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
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
  }, [geojson, packetById, roleFilter, categoryFilter, searchQuery]);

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
        { padding: { top: 80, bottom: 80, left: 60, right: 420 }, maxZoom: 13.2, duration: 850 }
      );
    },
    [packetById]
  );

  const handleSelectAoi = useCallback(
    (aoiId: string) => {
      setSelectedAoiId(aoiId);
      flyToAoi(aoiId);
    },
    [flyToAoi]
  );

  const handleResetWorldView = useCallback(() => {
    mapRef.current?.flyTo({ center: [-30, 28], zoom: 1.7, duration: 750 });
  }, []);

  // Initialize MapLibre GL + Deck.gl overlay
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: createOsmRasterStyle(),
      center: [-97.6186, 30.2208],
      zoom: 11.2,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-left');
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

  // Switch basemap cleanly between public OSM raster and pure offline vector graticule
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(basemapMode === 'osm' ? createOsmRasterStyle() : createOfflineVectorStyle());
  }, [basemapMode]);

  // Update Deck.gl GeoJsonLayer & georeferenced BitmapLayer chip overlays
  useEffect(() => {
    const overlay = deckOverlayRef.current;
    if (!overlay || !enrichedGeoJson) return;

    const layers: Array<GeoJsonLayer | BitmapLayer> = [];

    // Render georeferenced WebP chip overlay for the active AOI bounding box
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

    layers.push(
      new GeoJsonLayer({
        id: 'aoi-polygons-layer',
        data: enrichedGeoJson,
        pickable: true,
        stroked: true,
        filled: true,
        lineWidthUnits: 'pixels',
        lineWidthMinPixels: 2,
        getLineWidth: (f) => (f.properties?.id === selectedAoiId ? 3.5 : 2),
        getFillColor: (f) => {
          const status = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
          const base = STATUS_COLORS[status ?? 'NO_ALERT'].rgba;
          if (chipOverlayMode !== 'off') {
            return [base[0], base[1], base[2], 32];
          }
          return base;
        },
        getLineColor: (f) => {
          const status = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
          const base = STATUS_COLORS[status ?? 'NO_ALERT'].rgba;
          return [base[0], base[1], base[2], 255];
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

    overlay.setProps({ layers });
  }, [enrichedGeoJson, packetById, selectedAoiId, chipOverlayMode, dataBaseUrl, handleSelectAoi, packets]);

  const selectedPacket = selectedAoiId ? packetById.get(selectedAoiId) ?? null : null;
  const selectedFeature = useMemo(
    () => geojson?.features.find((f) => f.properties.id === selectedAoiId) ?? null,
    [geojson, selectedAoiId]
  );

  return (
    <div className="app-shell">
      <FeedHealthBar
        manifest={manifest}
        basemapMode={basemapMode}
        onToggleBasemap={setBasemapMode}
        chipOverlayMode={chipOverlayMode}
        onChangeChipOverlay={setChipOverlayMode}
      />

      <main className="workspace-main">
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

        <div className="map-viewport">
          <div ref={mapContainerRef} className="map-canvas" id="observatory-map" />

          {loading && <div className="map-banner">Loading evidence packets & AOI geometries…</div>}
          {loadError && <div className="map-banner error">{loadError}</div>}

          <div className="map-hud mono">
            <span>
              {enrichedGeoJson?.features.length ?? 0} AOIs visible · Chip Overlay:{' '}
              {chipOverlayMode.toUpperCase()} · Map: {basemapMode.toUpperCase()}
            </span>
          </div>
        </div>

        <EvidenceDrawer
          packet={selectedPacket}
          feature={selectedFeature}
          dataBaseUrl={dataBaseUrl}
          onClose={() => setSelectedAoiId(null)}
        />
      </main>
    </div>
  );
};
