import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { BitmapLayer, GeoJsonLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { AoiSidebar, type LayerVisibility } from './components/AoiSidebar';
import { EvidenceDrawer, type GlobeTemporalMode } from './components/EvidenceDrawer';
import { FeedHealthBar } from './components/FeedHealthBar';
import { PortfolioMatrix } from './components/PortfolioMatrix';
import { SignalAnalytics } from './components/SignalAnalytics';
import {
  STATUS_COLORS,
  type AoiFeatureCollection,
  type AoiRole,
  type BasemapMode,
  type EvidencePacket,
  type OsmFeaturePoint,
  type PacketManifest,
  type ProjectionMode,
  type UsgsQuakePoint,
  type WorkspaceView,
} from './types';

function buildMapStyle(
  basemap: BasemapMode,
  projection: ProjectionMode,
  terrain3d: boolean
): StyleSpecification {
  const sources: StyleSpecification['sources'] = {};
  const layers: StyleSpecification['layers'] = [];

  if (terrain3d && basemap !== 'offline') {
    sources['aws-terrarium'] = {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 15,
      encoding: 'terrarium',
    };
  }

  if (basemap === 'satellite') {
    sources['esri-world-imagery'] = {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Terrain © Mapzen/AWS',
    };
    sources['esri-reference-labels'] = {
      type: 'raster',
      tiles: [
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
    };
    layers.push(
      { id: 'bg', type: 'background', paint: { 'background-color': '#080b10' } },
      { id: 'esri-imagery', type: 'raster', source: 'esri-world-imagery' },
      {
        id: 'esri-labels',
        type: 'raster',
        source: 'esri-reference-labels',
        paint: { 'raster-opacity': 0.72 },
      }
    );
  } else if (basemap === 'osm') {
    sources.osm = {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    };
    layers.push(
      { id: 'bg', type: 'background', paint: { 'background-color': '#0b0e14' } },
      {
        id: 'osm-tiles',
        type: 'raster',
        source: 'osm',
        paint: { 'raster-saturation': -0.5, 'raster-brightness-max': 0.78 },
      }
    );
  } else {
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
    sources.graticule = {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: lines },
    };
    layers.push(
      { id: 'bg', type: 'background', paint: { 'background-color': '#0a0d12' } },
      { id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': '#1d2633', 'line-width': 1 } }
    );
  }

  const style: StyleSpecification = {
    version: 8,
    projection: { type: projection },
    sources,
    layers,
  };
  if (terrain3d && basemap !== 'offline') {
    style.terrain = { source: 'aws-terrarium', exaggeration: 1.5 };
  }
  return style;
}

interface LoadedPair {
  aoiId: string;
  baseline: HTMLImageElement;
  latest: HTMLImageElement;
}

export const App: React.FC = () => {
  const dataBaseUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL || './';
    return `${base.replace(/\/$/, '')}/data`;
  }, []);

  const [activeView, setActiveView] = useState<WorkspaceView>('geospatial');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [dossierOpen, setDossierOpen] = useState(true);

  const [manifest, setManifest] = useState<PacketManifest | null>(null);
  const [geojson, setGeojson] = useState<AoiFeatureCollection | null>(null);
  const [packets, setPackets] = useState<EvidencePacket[]>([]);
  const [usgsQuakes, setUsgsQuakes] = useState<UsgsQuakePoint[]>([]);
  const [osmFeatures, setOsmFeatures] = useState<OsmFeaturePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedAoiId, setSelectedAoiId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'all' | AoiRole>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('globe');

  const [layers, setLayers] = useState<LayerVisibility>({
    terrain3d: true,
    s2Raster: true,
    aoiPolygons: true,
    osmVectors: true,
    usgsSeismic: true,
  });

  const [temporalMode, setTemporalMode] = useState<GlobeTemporalMode>('filmstrip');
  const [activeFrameIdx, setActiveFrameIdx] = useState<number>(6);
  const [swipePct, setSwipePct] = useState<number>(50);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loadedPair, setLoadedPair] = useState<LoadedPair | null>(null);
  const [hoverCallout, setHoverCallout] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const deckOverlayRef = useRef<MapboxOverlay | null>(null);
  const canvasPoolRef = useRef<[HTMLCanvasElement, HTMLCanvasElement] | null>(null);
  const canvasTickRef = useRef(0);

  // Load all static datasets (manifest, GeoJSON, 10 packets, 1,940 USGS quakes, 210 OSM features)
  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        setLoading(true);
        const [manifestRes, geoRes, quakesRes, osmRes] = await Promise.all([
          fetch(`${dataBaseUrl}/evidence_packets/index.json`),
          fetch(`${dataBaseUrl}/aoi_registry_starter.geojson`),
          fetch(`${dataBaseUrl}/map_layers/usgs_quakes_layer.json`),
          fetch(`${dataBaseUrl}/map_layers/osm_features_layer.json`),
        ]);
        if (!manifestRes.ok || !geoRes.ok) throw new Error('Failed to load observatory datasets');

        const manifestData: PacketManifest = await manifestRes.json();
        const geoData: AoiFeatureCollection = await geoRes.json();
        const quakesData: UsgsQuakePoint[] = quakesRes.ok ? await quakesRes.json() : [];
        const osmData: OsmFeaturePoint[] = osmRes.ok ? await osmRes.json() : [];

        const loadedPackets = await Promise.all(
          manifestData.packet_files.map(async (f) => {
            const r = await fetch(`${dataBaseUrl}/evidence_packets/${f}`);
            if (!r.ok) throw new Error(`Failed to fetch ${f}`);
            return (await r.json()) as EvidencePacket;
          })
        );

        if (!cancelled) {
          setManifest(manifestData);
          setGeojson(geoData);
          setPackets(loadedPackets);
          setUsgsQuakes(quakesData);
          setOsmFeatures(osmData);
          const initial = loadedPackets[4] ?? loadedPackets[0] ?? null;
          setSelectedAoiId(initial?.aoi.id ?? null);
          setActiveFrameIdx(Math.max(0, (initial?.metrics.timeseries_frames?.length ?? 7) - 1));
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    }
    loadAll();
    return () => {
      cancelled = true;
    };
  }, [dataBaseUrl]);

  const packetById = useMemo(() => {
    const m = new Map<string, EvidencePacket>();
    for (const p of packets) m.set(p.aoi.id, p);
    return m;
  }, [packets]);

  const selectedPacket = selectedAoiId ? packetById.get(selectedAoiId) ?? null : null;
  const selectedFeature = useMemo(
    () => geojson?.features.find((f) => f.properties.id === selectedAoiId) ?? null,
    [geojson, selectedAoiId]
  );

  const frames = selectedPacket?.metrics.timeseries_frames ?? [];
  const totalFramesCount = useMemo(
    () => packets.reduce((acc, p) => acc + (p.metrics.timeseries_frames?.length ?? 0), 0),
    [packets]
  );

  // Preload 2020 baseline & 2026 latest images for instant 60fps Curtain scrubbing on 3D Globe
  useEffect(() => {
    if (!selectedPacket) {
      setLoadedPair(null);
      return;
    }
    const fList = selectedPacket.metrics.timeseries_frames ?? [];
    const baseRel = fList[0]?.chip ?? selectedPacket.evidence_chips.baseline_rgb;
    const latestRel = fList[fList.length - 1]?.chip ?? selectedPacket.evidence_chips.latest_rgb;

    let cancelled = false;
    const bImg = new Image();
    const lImg = new Image();
    bImg.crossOrigin = 'anonymous';
    lImg.crossOrigin = 'anonymous';
    let bOk = false;
    let lOk = false;
    const done = () => {
      if (!cancelled && bOk && lOk) {
        setLoadedPair({ aoiId: selectedPacket.aoi.id, baseline: bImg, latest: lImg });
      }
    };
    bImg.onload = () => {
      bOk = true;
      done();
    };
    lImg.onload = () => {
      lOk = true;
      done();
    };
    bImg.src = `${dataBaseUrl}/${baseRel}`;
    lImg.src = `${dataBaseUrl}/${latestRel}`;
    return () => {
      cancelled = true;
    };
  }, [selectedPacket, dataBaseUrl]);

  // 7-year filmstrip playback timer (steps year-by-year 2020 -> 2026 directly on the 3D Globe!)
  useEffect(() => {
    if (!isPlaying || !frames.length) return;
    setLayers((prev) => (prev.s2Raster ? prev : { ...prev, s2Raster: true }));
    setTemporalMode('filmstrip');
    const id = window.setInterval(() => {
      setActiveFrameIdx((prev) => (prev + 1) % frames.length);
    }, 900);
    return () => window.clearInterval(id);
  }, [isPlaying, frames.length]);

  const visiblePackets = useMemo(
    () =>
      packets.filter((pkt) => {
        if (roleFilter !== 'all' && pkt.aoi.role !== roleFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const hay = `${pkt.aoi.name} ${pkt.aoi.country} ${pkt.aoi.id} ${pkt.aoi.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
    [packets, roleFilter, searchQuery]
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
      const hasSteepRelief = (pkt.metrics.dem_stats?.relief_m ?? 0) > 250;
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        {
          padding: 48,
          maxZoom: 13.8,
          pitch: hasSteepRelief ? 46 : 26,
          bearing: hasSteepRelief ? -18 : 0,
          duration: 1000,
        }
      );
    },
    [packetById]
  );

  const handleSelectAoi = useCallback(
    (aoiId: string) => {
      setIsPlaying(false);
      setSelectedAoiId(aoiId);
      const pkt = packetById.get(aoiId);
      const count = pkt?.metrics.timeseries_frames?.length ?? 7;
      setActiveFrameIdx(Math.max(0, count - 1));
      flyToAoi(aoiId);
    },
    [packetById, flyToAoi]
  );

  const handleInspectOnGlobe = useCallback(
    (aoiId: string) => {
      setActiveView('geospatial');
      setDossierOpen(true);
      setSelectedAoiId(aoiId);
      const pkt = packetById.get(aoiId);
      setActiveFrameIdx(Math.max(0, (pkt?.metrics.timeseries_frames?.length ?? 7) - 1));
      window.setTimeout(() => flyToAoi(aoiId), 60);
    },
    [packetById, flyToAoi]
  );

  const handleResetWorldView = useCallback(() => {
    setIsPlaying(false);
    mapRef.current?.flyTo({ center: [-42, 27], zoom: 1.7, pitch: 0, bearing: 0, duration: 900 });
  }, []);

  const handleToggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Initialize MapLibre GL v5 3D Terrain Satellite Globe
  useEffect(() => {
    if (activeView !== 'geospatial') return;
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildMapStyle(basemapMode, projectionMode, layers.terrain3d),
      center: selectedPacket
        ? [selectedPacket.aoi.center_lon, selectedPacket.aoi.center_lat]
        : [-97.6186, 30.2208],
      zoom: 12.6,
      pitch: 28,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay as unknown as maplibregl.IControl);

    mapRef.current = map;
    deckOverlayRef.current = overlay;

    return () => {
      map.remove();
      mapRef.current = null;
      deckOverlayRef.current = null;
    };
  }, [activeView]);

  // Trigger map resize cleanly when docked left/right panels toggle
  useEffect(() => {
    const id = window.setTimeout(() => mapRef.current?.resize(), 50);
    return () => window.clearTimeout(id);
  }, [sidebarOpen, dossierOpen, activeView]);

  // Update map style on basemap / projection / 3D terrain toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(buildMapStyle(basemapMode, projectionMode, layers.terrain3d));
  }, [basemapMode, projectionMode, layers.terrain3d]);

  // Update Deck.gl Spatial Layers on the 3D Globe
  useEffect(() => {
    const overlay = deckOverlayRef.current;
    if (!overlay || !enrichedGeoJson) return;

    const deckLayers: Array<BitmapLayer | GeoJsonLayer | PathLayer | ScatterplotLayer> = [];

    // 1. Real Multi-Year Sentinel-2 Raster Layer (Filmstrip Year, Live 2020|2026 Curtain, or Diff)
    if (layers.s2Raster && selectedPacket) {
      const fList = selectedPacket.metrics.timeseries_frames ?? [];
      const activeF = fList[Math.min(activeFrameIdx, Math.max(0, fList.length - 1))];

      if (temporalMode === 'curtain' && loadedPair && loadedPair.aoiId === selectedPacket.aoi.id) {
        if (!canvasPoolRef.current) {
          const c0 = document.createElement('canvas');
          const c1 = document.createElement('canvas');
          c0.width = c1.width = 384;
          c0.height = c1.height = 384;
          canvasPoolRef.current = [c0, c1];
        }
        const canvas = canvasPoolRef.current[canvasTickRef.current++ % 2];
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, 384, 384);
          ctx.drawImage(loadedPair.latest, 0, 0, 384, 384);
          const splitPx = Math.round((swipePct / 100) * 384);
          if (splitPx > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, splitPx, 384);
            ctx.clip();
            ctx.drawImage(loadedPair.baseline, 0, 0, 384, 384);
            ctx.restore();
          }
          deckLayers.push(
            new BitmapLayer({
              id: 'globe-s2-curtain',
              bounds: selectedPacket.aoi.bbox,
              image: canvas,
              opacity: 0.96,
              pickable: false,
            })
          );
          if (swipePct > 0.5 && swipePct < 99.5) {
            const [west, south, east, north] = selectedPacket.aoi.bbox;
            const splitLon = west + (east - west) * (swipePct / 100);
            deckLayers.push(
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
      } else {
        const imgPath =
          temporalMode === 'diff'
            ? selectedPacket.evidence_chips.sar_diff
            : activeF?.chip ?? selectedPacket.evidence_chips.latest_rgb;
        deckLayers.push(
          new BitmapLayer({
            id: `globe-s2-frame-${selectedPacket.aoi.id}-${temporalMode}-${activeF?.year ?? 'latest'}`,
            bounds: selectedPacket.aoi.bbox,
            image: `${dataBaseUrl}/${imgPath}`,
            opacity: 0.95,
            pickable: false,
          })
        );
      }
    }

    // 2. AOI Boundaries
    if (layers.aoiPolygons) {
      deckLayers.push(
        new GeoJsonLayer({
          id: 'aoi-polygons-layer',
          data: enrichedGeoJson,
          pickable: true,
          stroked: true,
          filled: true,
          lineWidthUnits: 'pixels',
          lineWidthMinPixels: 1.6,
          getLineWidth: (f) => (f.properties?.id === selectedAoiId ? 2.5 : 1.6),
          getFillColor: (f) => {
            const st = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
            const c = STATUS_COLORS[st ?? 'NO_ALERT'].rgba;
            return [c[0], c[1], c[2], layers.s2Raster ? 0 : 18];
          },
          getLineColor: (f) => {
            const st = f.properties?.status as keyof typeof STATUS_COLORS | undefined;
            const c = STATUS_COLORS[st ?? 'NO_ALERT'].rgba;
            return [c[0], c[1], c[2], 245];
          },
          onClick: (info) => {
            const id = info.object?.properties?.id;
            if (id) handleSelectAoi(id);
          },
          updateTriggers: {
            getLineWidth: [selectedAoiId],
            getFillColor: [layers.s2Raster, packets],
          },
        })
      );
    }

    // 3. Real 1,940 USGS 12-Month Seismic Events Layer
    if (layers.usgsSeismic && usgsQuakes.length > 0) {
      deckLayers.push(
        new ScatterplotLayer<UsgsQuakePoint>({
          id: 'usgs-seismic-layer',
          data: usgsQuakes,
          pickable: true,
          radiusUnits: 'pixels',
          getPosition: (d) => [d.lon, d.lat],
          getRadius: (d) => Math.max(2.5, Math.min(11, 2 + d.mag * 1.9)),
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1,
          getFillColor: (d) =>
            d.mag >= 3.0 ? [244, 63, 94, 155] : [251, 146, 60, 125],
          getLineColor: [255, 255, 255, 110],
          onHover: (info) => {
            if (info.object) {
              const q = info.object;
              setHoverCallout(
                `USGS M${q.mag.toFixed(1)} · ${q.place} · Depth ${q.depth_km} km · ${q.date}`
              );
            } else {
              setHoverCallout(null);
            }
          },
        })
      );
    }

    // 4. Real 210 OSM Overpass v2 Infrastructure Vectors Layer
    if (layers.osmVectors && osmFeatures.length > 0) {
      const osmColor = (kind: OsmFeaturePoint['kind']): [number, number, number, number] => {
        if (kind === 'extraction') return [244, 63, 94, 220];
        if (kind === 'aviation' || kind === 'defense') return [96, 165, 250, 220];
        if (kind === 'maritime') return [56, 189, 248, 220];
        return [52, 211, 153, 210];
      };
      deckLayers.push(
        new ScatterplotLayer<OsmFeaturePoint>({
          id: 'osm-vectors-layer',
          data: osmFeatures,
          pickable: true,
          radiusUnits: 'pixels',
          getPosition: (d) => [d.lon, d.lat],
          getRadius: 4.2,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.2,
          getFillColor: (d) => osmColor(d.kind),
          getLineColor: [10, 14, 20, 230],
          onHover: (info) => {
            if (info.object) {
              const o = info.object;
              setHoverCallout(`OSM · ${o.name} (${o.tag})`);
            } else {
              setHoverCallout(null);
            }
          },
        })
      );
    }

    // 5. Global Facility Pins (always clickable at global 3D Earth zoom)
    deckLayers.push(
      new ScatterplotLayer<EvidencePacket>({
        id: 'aoi-global-pins',
        data: visiblePackets,
        pickable: true,
        radiusUnits: 'pixels',
        getPosition: (d) => [d.aoi.center_lon, d.aoi.center_lat],
        getRadius: (d) => (d.aoi.id === selectedAoiId ? 6.5 : 5.5),
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: (d) => (d.aoi.id === selectedAoiId ? 2 : 1.5),
        getFillColor: (d) => STATUS_COLORS[d.status].rgba,
        getLineColor: (d) =>
          d.aoi.id === selectedAoiId ? [255, 255, 255, 255] : [10, 14, 20, 230],
        onClick: (info) => {
          if (info.object) handleSelectAoi(info.object.aoi.id);
        },
        onHover: (info) => {
          const p = info.object as EvidencePacket | undefined;
          if (p) {
            setHoverCallout(
              `${p.aoi.name} · ${STATUS_COLORS[p.status].label} · ${Math.round(p.confidence * 100)}% conf`
            );
          } else {
            setHoverCallout(null);
          }
        },
        updateTriggers: {
          getRadius: [selectedAoiId],
          getLineWidth: [selectedAoiId],
          getLineColor: [selectedAoiId],
        },
      })
    );

    overlay.setProps({ layers: deckLayers });
  }, [
    enrichedGeoJson,
    visiblePackets,
    selectedPacket,
    selectedAoiId,
    layers,
    temporalMode,
    activeFrameIdx,
    swipePct,
    loadedPair,
    usgsQuakes,
    osmFeatures,
    dataBaseUrl,
    handleSelectAoi,
    packets,
  ]);

  const activeFrame = frames[Math.min(activeFrameIdx, Math.max(0, frames.length - 1))] ?? null;

  return (
    <div className="foundry-shell">
      <FeedHealthBar
        manifest={manifest}
        activeView={activeView}
        onChangeView={setActiveView}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        dossierOpen={dossierOpen}
        onToggleDossier={() => setDossierOpen((v) => !v)}
        quakeCount={usgsQuakes.length}
        osmCount={osmFeatures.length}
        frameCount={totalFramesCount}
      />

      {activeView === 'geospatial' && (
        <div className="geospatial-grid">
          {sidebarOpen && (
            <AoiSidebar
              packets={packets}
              selectedAoiId={selectedAoiId}
              roleFilter={roleFilter}
              searchQuery={searchQuery}
              layers={layers}
              basemapMode={basemapMode}
              projectionMode={projectionMode}
              quakeCount={usgsQuakes.length}
              osmCount={osmFeatures.length}
              onSelectAoi={handleSelectAoi}
              onChangeRole={setRoleFilter}
              onChangeSearch={setSearchQuery}
              onToggleLayer={handleToggleLayer}
              onToggleBasemap={setBasemapMode}
              onToggleProjection={setProjectionMode}
              onResetWorldView={handleResetWorldView}
            />
          )}

          {/* Center Globe Viewport + Docked 7-Year Sentinel-2 Filmstrip */}
          <div className="viewport-column">
            <div className="map-stage">
              <div ref={mapContainerRef} className="map-canvas" id="observatory-map" />

              {hoverCallout && <div className="hover-inspector mono">{hoverCallout}</div>}
              {loading && <div className="stage-banner">Loading multi-year satellite corpus…</div>}
              {loadError && <div className="stage-banner error">{loadError}</div>}
            </div>

            {/* Docked Bottom 7-Year Sentinel-2 Filmstrip & Curtain Bar */}
            <div className="filmstrip-bar" aria-label="7-year Sentinel-2 globe timeline">
              <div className="filmstrip-controls">
                <button
                  id="btn-filmstrip-play"
                  type="button"
                  className={isPlaying ? 'play-btn active' : 'play-btn'}
                  title={isPlaying ? 'Pause 7-year playback' : 'Play 2020–2026 Sentinel-2 sequence on globe'}
                  onClick={() => setIsPlaying((p) => !p)}
                >
                  {isPlaying ? '❚❚' : '▶'}
                </button>
                <div className="seg-group compact">
                  <button
                    id="film-mode-years"
                    type="button"
                    className={temporalMode === 'filmstrip' ? 'seg-item active' : 'seg-item'}
                    onClick={() => {
                      setTemporalMode('filmstrip');
                      setLayers((l) => ({ ...l, s2Raster: true }));
                    }}
                  >
                    Years
                  </button>
                  <button
                    id="film-mode-curtain"
                    type="button"
                    className={temporalMode === 'curtain' ? 'seg-item active' : 'seg-item'}
                    onClick={() => {
                      setIsPlaying(false);
                      setTemporalMode('curtain');
                      setLayers((l) => ({ ...l, s2Raster: true }));
                    }}
                  >
                    Split
                  </button>
                </div>
              </div>

              {temporalMode === 'curtain' ? (
                <div className="curtain-bar-wrap mono">
                  <span>{frames[0]?.date ?? '2020'}</span>
                  <input
                    id="globe-timeline-slider"
                    type="range"
                    min={0}
                    max={100}
                    value={swipePct}
                    onChange={(e) => {
                      setLayers((l) => ({ ...l, s2Raster: true }));
                      setSwipePct(Number(e.target.value));
                    }}
                  />
                  <span>{frames[frames.length - 1]?.date ?? '2026'}</span>
                </div>
              ) : (
                <div className="filmstrip-frames" role="listbox" aria-label="Annual Sentinel-2 captures">
                  {frames.map((frame, idx) => {
                    const isActive = idx === activeFrameIdx && layers.s2Raster;
                    return (
                      <button
                        key={frame.date}
                        id={`film-frame-${frame.year}`}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        title={`${frame.date} · Cloud ${frame.cloud_cover.toFixed(1)}% · NDBI ${frame.ndbi.toFixed(3)} · NDVI ${frame.ndvi.toFixed(3)}`}
                        className={isActive ? 'frame-tile active' : 'frame-tile'}
                        onClick={() => {
                          setIsPlaying(false);
                          setTemporalMode('filmstrip');
                          setLayers((l) => ({ ...l, s2Raster: true }));
                          setActiveFrameIdx(idx);
                        }}
                      >
                        <img src={`${dataBaseUrl}/${frame.chip}`} alt={`${frame.year}`} />
                        <div className="frame-meta mono">
                          <strong>{frame.year}</strong>
                          <span className="frame-md">{frame.date.slice(5)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeFrame && temporalMode === 'filmstrip' && (
                <div className="filmstrip-readout mono">
                  <div>NDBI {activeFrame.ndbi.toFixed(3)}</div>
                  <div>NDVI {activeFrame.ndvi.toFixed(3)}</div>
                </div>
              )}
            </div>
          </div>

          {dossierOpen && (
            <EvidenceDrawer
              packet={selectedPacket}
              feature={selectedFeature}
              dataBaseUrl={dataBaseUrl}
              activeFrameIdx={activeFrameIdx}
              temporalMode={temporalMode}
              swipePct={swipePct}
              onSelectFrameIdx={(idx) => {
                setIsPlaying(false);
                setTemporalMode('filmstrip');
                setLayers((l) => ({ ...l, s2Raster: true }));
                setActiveFrameIdx(idx);
              }}
              onChangeTemporalMode={(m) => {
                setIsPlaying(false);
                setTemporalMode(m);
                setLayers((l) => ({ ...l, s2Raster: true }));
              }}
              onChangeSwipePct={(pct) => {
                setIsPlaying(false);
                setTemporalMode('curtain');
                setLayers((l) => ({ ...l, s2Raster: true }));
                setSwipePct(pct);
              }}
            />
          )}
        </div>
      )}

      {activeView === 'matrix' && (
        <PortfolioMatrix
          packets={packets}
          selectedAoiId={selectedAoiId}
          onInspectOnGlobe={handleInspectOnGlobe}
        />
      )}

      {activeView === 'analytics' && (
        <SignalAnalytics
          packets={packets}
          manifest={manifest}
          onInspectOnGlobe={handleInspectOnGlobe}
        />
      )}
    </div>
  );
};
