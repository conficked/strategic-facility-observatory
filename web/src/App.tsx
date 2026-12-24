import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { imageryTiles } from './imageryProtocol';
import { loadWaybackCatalog, lngLatToTile, releasesWithLocalChanges, type CatalogRelease } from './waybackLocalChanges';
import { MapboxOverlay } from '@deck.gl/mapbox';
import {
  ArcLayer,
  BitmapLayer,
  GeoJsonLayer,
  ScatterplotLayer,
  TextLayer,
} from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { AoiSidebar, type LayerVisibility, type TierFilter } from './components/AoiSidebar';
import { EvidenceDrawer } from './components/EvidenceDrawer';
import { FeedHealthBar, type GeocodeResult } from './components/FeedHealthBar';
import { HoverTooltip, type MapHoverInfo } from './components/HoverTooltip';
import { MapLegend } from './components/MapLegend';
import { PortfolioMatrix } from './components/PortfolioMatrix';
import { SignalAnalytics } from './components/SignalAnalytics';
import {
  STATUS_COLORS,
  type AoiFeatureCollection,
  type BasemapMode,
  type CorridorArc,
  type EvidencePacket,
  type GlobalCorridorsData,
  type GlobalEonetEvent,
  type GlobalFacilitiesCatalog,
  type GlobalFacilitySite,
  type GlobalLiveSnapshot,
  type GlobalSeismicEvent,
  type GlobeTemporalMode,
  type MaritimeChokepoint,
  type PacketManifest,
  type ProjectionMode,
  type S2ChangeCollection,
  type S2ChangeFeature,
  type UsgsQuakePoint,
  type WaybackManifest,
  type WorkspaceView,
} from './types';

// Unlock 24 parallel HTTP/2 tile streams instead of conservative default
maplibregl.setMaxParallelImageRequests(24);

// Primary fast global Esri CDN for current (2026) satellite imagery; Wayback WMTS used only for 2014-2025
const PRIMARY_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet';

// Coalesce rapid timeline drags into fewer imagery reloads (ms).
const IMAGERY_DEBOUNCE_MS = 100;

// "Changed here" timeline: only Wayback releases that changed the imagery at the map centre.
// Below this zoom one tile spans too much ground for the answer to mean much, so the annual list is used.
const LOCAL_CHANGE_MIN_ZOOM = 10;
const LOCAL_CHANGE_MOVE_DEBOUNCE_MS = 350;

// 3D terrain is switched off below z7 (planetary spin/zoom needs no DEM) and back on from z7.
// The 0.5 gap stops it flapping when the zoom sits right at the threshold.
const TERRAIN_ON_ZOOM = 7;
const TERRAIN_OFF_ZOOM = 6.5;
const TERRAIN_SPEC = { source: 'aws-terrarium', exaggeration: 1.4 } as const;

type TimelineMode = 'local' | 'annual';
interface TimelineEntry {
  rid: string;
  date: string;
  year: number;
  tileUrl: string;
}
interface LocalChangeState {
  status: 'idle' | 'zoom' | 'loading' | 'ready' | 'error' | 'unavailable';
  tile?: string;
  rids?: string[]; // oldest first; kept from the previous tile while a new one loads
}

/** Turn 3D terrain off at planetary zoom and back on close in, when the style has a DEM source. */
function applyTerrainForZoom(map: maplibregl.Map | null, wanted: boolean) {
  if (!map || !wanted || !map.getSource('aws-terrarium')) return;
  const z = map.getZoom();
  const on = !!map.getTerrain();
  if (on && z < TERRAIN_OFF_ZOOM) map.setTerrain(null);
  else if (!on && z >= TERRAIN_ON_ZOOM) map.setTerrain({ ...TERRAIN_SPEC });
}

function buildGlobeStyle(opts: {
  basemap: BasemapMode;
  projection: ProjectionMode;
  terrain3d: boolean;
  buildings3d: boolean;
  viirsNight: boolean;
  imageryUrl: string;
}): StyleSpecification {
  const { basemap, projection, terrain3d, buildings3d, viirsNight, imageryUrl } = opts;
  const sources: StyleSpecification['sources'] = {};
  const layers: StyleSpecification['layers'] = [];

  // Cap Terrarium DEM at maxzoom 11 (~76m spacing): cuts 100KB PNG DEM tile volume by 64x-256x when zoomed in
  if (terrain3d && basemap !== 'offline') {
    sources['aws-terrarium'] = {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 11,
      encoding: 'terrarium',
    };
  }

  if (basemap === 'satellite') {
    sources['wayback-imagery'] = {
      type: 'raster',
      tiles: imageryTiles(imageryUrl),
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri/Maxar · 3D © OpenFreeMap/OSM · DEM © AWS',
    };
    // Cap reference label tiles at maxzoom 10 so close-up facility pans never wait on redundant label PNGs
    sources['esri-reference-labels'] = {
      type: 'raster',
      tiles: [
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 10,
    };
    layers.push(
      { id: 'bg', type: 'background', paint: { 'background-color': '#0d1829' } },
      {
        id: 'wayback-raster',
        type: 'raster',
        source: 'wayback-imagery',
        paint: { 'raster-fade-duration': 0 },
      }
    );
  } else if (basemap === 'osm') {
    sources.osm = {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap · 3D © OpenFreeMap',
    };
    layers.push(
      { id: 'bg', type: 'background', paint: { 'background-color': '#0d1420' } },
      {
        id: 'osm-tiles',
        type: 'raster',
        source: 'osm',
        paint: {
          'raster-saturation': -0.5,
          'raster-brightness-max': 0.82,
          'raster-fade-duration': 0,
        },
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
      { id: 'bg', type: 'background', paint: { 'background-color': '#090c11' } },
      { id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': '#1d2633', 'line-width': 1 } }
    );
  }

  // Optional NASA GIBS VIIRS Black Marble Nighttime Lights global overlay
  if (viirsNight && basemap !== 'offline') {
    sources['viirs-night'] = {
      type: 'raster',
      tiles: [
        'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
      ],
      tileSize: 256,
      maxzoom: 8,
    };
    layers.push({
      id: 'viirs-night-layer',
      type: 'raster',
      source: 'viirs-night',
      paint: { 'raster-opacity': 0.72, 'raster-contrast': 0.2, 'raster-fade-duration': 0 },
    });
  }

  // Global OpenFreeMap Planet 3D Buildings, Aeroways, and Rail (minzoom >= 12 so zooming out skips all .pbf tiles!)
  if (buildings3d && basemap !== 'offline') {
    sources['openfreemap'] = {
      type: 'vector',
      url: OPENFREEMAP_TILEJSON,
    };
    layers.push(
      {
        id: 'aeroway-fill',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'aeroway',
        minzoom: 12,
        paint: {
          'fill-color': '#38bdf8',
          'fill-opacity': 0.14,
        },
      },
      {
        id: 'aeroway-line',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'aeroway',
        minzoom: 12,
        paint: {
          'line-color': '#38bdf8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.0, 15, 2.2],
          'line-opacity': 0.72,
        },
      },
      {
        id: 'rail-spurs',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'transportation',
        minzoom: 12.5,
        filter: ['==', ['get', 'class'], 'rail'],
        paint: {
          'line-color': '#f59e0b',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 0.9, 15, 1.8],
          'line-opacity': 0.55,
          'line-dasharray': [3, 2],
        },
      },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 8],
            0,
            '#3b4f68',
            18,
            '#567497',
            45,
            '#7aa3cc',
            100,
            '#a8c9eb',
          ],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 9],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.58,
          'fill-extrusion-vertical-gradient': true,
        },
      }
    );
  }

  // Lightweight overview labels (z0-z11 only so zoomed-in rendering has zero extra label tiles)
  if (basemap === 'satellite') {
    layers.push({
      id: 'esri-labels',
      type: 'raster',
      source: 'esri-reference-labels',
      maxzoom: 12,
      paint: { 'raster-opacity': 0.65, 'raster-fade-duration': 0 },
    });
  }

  const style: StyleSpecification = {
    version: 8,
    projection: { type: projection },
    sources,
    layers,
    sky: {
      'sky-color': '#0b1526',
      'sky-horizon-blend': 0.3,
      'horizon-color': '#182a44',
      'horizon-fog-blend': 0.35,
      'fog-color': '#0d1626',
      'fog-ground-blend': 0.45,
    },
  };
  if (terrain3d && basemap !== 'offline') {
    style.terrain = { ...TERRAIN_SPEC };
  }
  return style;
}

function buildCompareStyle(waybackUrl: string, projection: ProjectionMode, terrain3d: boolean): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    'wayback-before': {
      type: 'raster',
      tiles: [waybackUrl],
      tileSize: 256,
      maxzoom: 19,
    },
  };
  const layers: StyleSpecification['layers'] = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0d1829' } },
    {
      id: 'wayback-before-raster',
      type: 'raster',
      source: 'wayback-before',
      paint: { 'raster-fade-duration': 0 },
    },
  ];
  if (terrain3d) {
    sources['aws-terrarium'] = {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 11,
      encoding: 'terrarium',
    };
  }
  const style: StyleSpecification = {
    version: 8,
    projection: { type: projection },
    sources,
    layers,
  };
  if (terrain3d) {
    style.terrain = { ...TERRAIN_SPEC };
  }
  return style;
}

/** Left offset of slider position i of n, matching the native range thumb travel (16 px thumb). */
function markLeft(i: number, n: number): string {
  const f = n > 1 ? i / (n - 1) : 0.5;
  return `calc(8px + (100% - 16px) * ${f.toFixed(5)})`;
}

export const App: React.FC = () => {
  const dataBaseUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL || './';
    return `${base.replace(/\/$/, '')}/data`;
  }, []);

  const [activeView, setActiveView] = useState<WorkspaceView>('geospatial');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [dossierOpen, setDossierOpen] = useState(true);
  const [legendCollapsed, setLegendCollapsed] = useState(false);

  const [manifest, setManifest] = useState<PacketManifest | null>(null);
  const [geojson, setGeojson] = useState<AoiFeatureCollection | null>(null);
  const [packets, setPackets] = useState<EvidencePacket[]>([]);
  const [catalogSites, setCatalogSites] = useState<GlobalFacilitySite[]>([]);
  const [customSite, setCustomSite] = useState<GlobalFacilitySite | null>(null);
  const [waybackManifest, setWaybackManifest] = useState<WaybackManifest | null>(null);
  const [s2Changes, setS2Changes] = useState<S2ChangeCollection | null>(null);
  const [corridors, setCorridors] = useState<GlobalCorridorsData | null>(null);
  const [globalSeismic, setGlobalSeismic] = useState<GlobalSeismicEvent[]>([]);
  const [eonetEvents, setEonetEvents] = useState<GlobalEonetEvent[]>([]);
  const [aoiQuakes, setAoiQuakes] = useState<UsgsQuakePoint[]>([]);
  const [liveFeedStatus, setLiveFeedStatus] = useState<'live' | 'snapshot'>('snapshot');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedSiteId, setSelectedSiteId] = useState<string | null>('aoi_05_giga_texas');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('globe');

  const [layers, setLayers] = useState<LayerVisibility>({
    terrain3d: true,
    buildings3d: true,
    s2ChangePolygons: true,
    globalSeismic: true,
    eonetEvents: true,
    maritimeCorridors: true,
    viirsNight: false,
    s2RawRaster: false,
    aoiPolygons: true,
  });

  // 13-year Sub-Meter Wayback Time-Travel + Synchronized Split Curtain State
  const [temporalMode, setTemporalMode] = useState<GlobeTemporalMode>('wayback');
  // Active Wayback release id on the timeline; '' means the newest entry.
  const [activeRid, setActiveRid] = useState<string>('');
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('local');
  const [waybackCatalog, setWaybackCatalog] = useState<CatalogRelease[] | null>(null);
  const [localChanges, setLocalChanges] = useState<LocalChangeState>({ status: 'idle' });
  const [beforeYear, setBeforeYear] = useState<number>(2019);
  const [activeS2Idx, setActiveS2Idx] = useState<number>(6);
  const [swipePct, setSwipePct] = useState<number>(50);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isOrbiting, setIsOrbiting] = useState<boolean>(false);
  const [hoverInfo, setHoverInfo] = useState<MapHoverInfo | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const compareContainerRef = useRef<HTMLDivElement | null>(null);
  const coordHudRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const compareMapRef = useRef<maplibregl.Map | null>(null);
  const deckOverlayRef = useRef<MapboxOverlay | null>(null);
  const draggingSplitRef = useRef<boolean>(false);

  // Refs to prevent redundant style reloads, duplicate tile layers, and 60fps React re-renders
  const styleKeyRef = useRef<string>('');
  const appliedUrlRef = useRef<string>(PRIMARY_SATELLITE_URL);
  const moveRafRef = useRef<number>(0);
  const hoverRafRef = useRef<number>(0);
  const pendingHoverRef = useRef<MapHoverInfo | null>(null);
  const lastHoverWasNullRef = useRef<boolean>(true);
  const activeDateLabelRef = useRef<string>('2026-12-17');
  const temporalModeRef = useRef<GlobeTemporalMode>('wayback');

  const scheduleHover = useCallback((next: MapHoverInfo | null) => {
    if (next === null && lastHoverWasNullRef.current) return;
    pendingHoverRef.current = next;
    if (hoverRafRef.current) return;
    hoverRafRef.current = window.requestAnimationFrame(() => {
      hoverRafRef.current = 0;
      const val = pendingHoverRef.current;
      lastHoverWasNullRef.current = val === null;
      setHoverInfo(val);
    });
  }, []);

  // 1. Load static observatory corpus + live planetary refresh (USGS M2.5+ & NASA EONET)
  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      try {
        setLoading(true);
        const [
          manifestRes,
          geoRes,
          catalogRes,
          waybackRes,
          s2PolyRes,
          corrRes,
          snapRes,
          aoiQuakeRes,
        ] = await Promise.all([
          fetch(`${dataBaseUrl}/evidence_packets/index.json`),
          fetch(`${dataBaseUrl}/aoi_registry_starter.geojson`),
          fetch(`${dataBaseUrl}/map_layers/global_facilities_catalog.json`),
          fetch(`${dataBaseUrl}/map_layers/wayback_releases.json`),
          fetch(`${dataBaseUrl}/map_layers/s2_change_polygons.geojson`),
          fetch(`${dataBaseUrl}/map_layers/global_corridors.json`),
          fetch(`${dataBaseUrl}/map_layers/global_live_snapshot.json`),
          fetch(`${dataBaseUrl}/map_layers/usgs_quakes_layer.json`),
        ]);

        if (!manifestRes.ok || !geoRes.ok) throw new Error('Failed to load observatory datasets');

        const manifestData: PacketManifest = await manifestRes.json();
        const geoData: AoiFeatureCollection = await geoRes.json();
        const catalogData: GlobalFacilitiesCatalog | null = catalogRes.ok ? await catalogRes.json() : null;
        const waybackData: WaybackManifest | null = waybackRes.ok ? await waybackRes.json() : null;
        const s2PolyData: S2ChangeCollection | null = s2PolyRes.ok ? await s2PolyRes.json() : null;
        const corrData: GlobalCorridorsData | null = corrRes.ok ? await corrRes.json() : null;
        const snapData: GlobalLiveSnapshot | null = snapRes.ok ? await snapRes.json() : null;
        const aoiQuakeData: UsgsQuakePoint[] = aoiQuakeRes.ok ? await aoiQuakeRes.json() : [];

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
          setCatalogSites(catalogData?.sites ?? []);
          setWaybackManifest(waybackData);
          setS2Changes(s2PolyData);
          setCorridors(corrData);
          setGlobalSeismic(snapData?.usgs_global ?? []);
          setEonetEvents(snapData?.eonet_global ?? []);
          setAoiQuakes(aoiQuakeData);
          setLoading(false);
        }

        // Background live refresh directly from USGS & NASA EONET APIs (CORS=*)
        Promise.allSettled([
          fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_month.geojson').then((r) =>
            r.ok ? r.json() : null
          ),
          fetch('https://eonet.gsfc.nasa.gov/api/v3/events/geojson?status=open&limit=120').then((r) =>
            r.ok ? r.json() : null
          ),
        ]).then(([uRes, eRes]) => {
          if (cancelled) return;
          let gotLive = false;
          if (uRes.status === 'fulfilled' && uRes.value?.features?.length) {
            const pts: GlobalSeismicEvent[] = uRes.value.features
              .slice(0, 1600)
              .filter(
                (f: { geometry?: { coordinates?: number[] }; properties?: { mag?: number | null } }) =>
                  (f.geometry?.coordinates?.length ?? 0) >= 3 && f.properties?.mag != null
              )
              .map(
                (f: {
                  id: string;
                  geometry: { coordinates: number[] };
                  properties: { mag: number; place?: string; time?: number };
                }) => ({
                  id: f.id,
                  lon: f.geometry.coordinates[0],
                  lat: f.geometry.coordinates[1],
                  depth_km: f.geometry.coordinates[2],
                  mag: f.properties.mag,
                  place: f.properties.place ?? '',
                  time_ms: f.properties.time ?? 0,
                })
              );
            if (pts.length > 50) {
              setGlobalSeismic(pts);
              gotLive = true;
            }
          }
          if (eRes.status === 'fulfilled' && eRes.value?.features?.length) {
            const evs: GlobalEonetEvent[] = eRes.value.features
              .filter(
                (f: { geometry?: { type?: string; coordinates?: number[] } }) =>
                  f.geometry?.type === 'Point' && (f.geometry.coordinates?.length ?? 0) >= 2
              )
              .map(
                (f: {
                  geometry: { coordinates: number[] };
                  properties: { id?: string; title?: string; date?: string; categories?: Array<{ title?: string }> };
                }) => ({
                  id: f.properties.id ?? '',
                  title: f.properties.title ?? '',
                  category: f.properties.categories?.[0]?.title ?? 'Event',
                  date: (f.properties.date ?? '').slice(0, 10),
                  lon: f.geometry.coordinates[0],
                  lat: f.geometry.coordinates[1],
                })
              );
            if (evs.length > 10) {
              setEonetEvents(evs);
              gotLive = true;
            }
          }
          if (gotLive) setLiveFeedStatus('live');
        });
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

  const allSites = useMemo(
    () => (customSite ? [customSite, ...catalogSites] : catalogSites),
    [customSite, catalogSites]
  );

  const packetById = useMemo(() => {
    const m = new Map<string, EvidencePacket>();
    for (const p of packets) m.set(p.aoi.id, p);
    return m;
  }, [packets]);

  const siteById = useMemo(() => {
    const m = new Map<string, GlobalFacilitySite>();
    for (const s of allSites) m.set(s.id, s);
    return m;
  }, [allSites]);

  const selectedSite = selectedSiteId ? siteById.get(selectedSiteId) ?? null : null;
  const selectedPacket = selectedSiteId ? packetById.get(selectedSiteId) ?? null : null;
  const selectedFeature = useMemo(
    () => geojson?.features.find((f) => f.properties.id === selectedSiteId) ?? null,
    [geojson, selectedSiteId]
  );

  const waybackReleases = useMemo(
    () => waybackManifest?.annual_releases ?? [],
    [waybackManifest]
  );

  // Use ultra-fast primary Esri CDN for 2026; Wayback WMTS only for historical years 2014-2025
  const imageryUrlForYear = useCallback(
    (yr: number): string => {
      if (yr >= 2026) return PRIMARY_SATELLITE_URL;
      const exact = waybackReleases.find((r) => r.year === yr);
      return exact?.tile_url ?? PRIMARY_SATELLITE_URL;
    },
    [waybackReleases]
  );

  // Annual timeline: one release per year (newest year served from the fast primary CDN).
  const annualTimeline = useMemo<TimelineEntry[]>(
    () =>
      waybackReleases.map((r) => ({
        rid: r.release_id,
        date: r.date,
        year: r.year,
        tileUrl: r.year >= 2026 ? PRIMARY_SATELLITE_URL : r.tile_url,
      })),
    [waybackReleases]
  );

  const catalogById = useMemo(
    () => new Map((waybackCatalog ?? []).map((r) => [r.rid, r])),
    [waybackCatalog]
  );
  const newestRid = waybackCatalog?.[0]?.rid ?? annualTimeline[annualTimeline.length - 1]?.rid ?? '';

  // "Changed here" timeline: releases that changed the imagery at the map centre, oldest first.
  const localTimeline = useMemo<TimelineEntry[] | null>(() => {
    if (!localChanges.rids?.length) return null;
    const list: TimelineEntry[] = [];
    for (const rid of localChanges.rids) {
      const r = catalogById.get(rid);
      if (!r) continue;
      list.push({
        rid,
        date: r.date,
        year: r.year,
        tileUrl: rid === newestRid ? PRIMARY_SATELLITE_URL : r.tileUrl,
      });
    }
    return list.length ? list : null;
  }, [localChanges.rids, catalogById, newestRid]);

  const timeline = timelineMode === 'local' && localTimeline ? localTimeline : annualTimeline;
  const timelineIsLocal = timelineMode === 'local' && !!localTimeline;

  // Position on the current timeline. A release that is not on this list maps to the newest entry at or
  // before its date, which is the imagery that release shows at this spot.
  const activeIndex = useMemo(() => {
    if (!timeline.length) return 0;
    if (!activeRid) return timeline.length - 1;
    const exact = timeline.findIndex((e) => e.rid === activeRid);
    if (exact >= 0) return exact;
    const date = catalogById.get(activeRid)?.date ?? annualTimeline.find((e) => e.rid === activeRid)?.date;
    if (!date) return timeline.length - 1;
    let idx = 0;
    for (let i = 0; i < timeline.length; i++) if (timeline[i].date <= date) idx = i;
    return idx;
  }, [timeline, activeRid, catalogById, annualTimeline]);
  const activeEntry: TimelineEntry | null = timeline[activeIndex] ?? null;
  const activeYear = activeEntry?.year ?? 2026;

  const activeImageryUrl = useMemo(
    () => (temporalMode === 'curtain' ? PRIMARY_SATELLITE_URL : activeEntry?.tileUrl ?? PRIMARY_SATELLITE_URL),
    [temporalMode, activeEntry]
  );

  const beforeWaybackUrl = useMemo(
    () => imageryUrlForYear(beforeYear),
    [imageryUrlForYear, beforeYear]
  );

  activeDateLabelRef.current = activeEntry ? activeEntry.date : `${activeYear}`;
  temporalModeRef.current = temporalMode;
  const timelineRef = useRef<TimelineEntry[]>(timeline);
  timelineRef.current = timeline;
  const activeIndexRef = useRef<number>(activeIndex);
  activeIndexRef.current = activeIndex;
  const terrainWantedRef = useRef<boolean>(layers.terrain3d);
  terrainWantedRef.current = layers.terrain3d;

  const updateCoordHudDom = useCallback(() => {
    const map = mapRef.current;
    const el = coordHudRef.current;
    if (!map || !el) return;
    const c = map.getCenter();
    const suffix = temporalModeRef.current === 'wayback' ? ` · WB ${activeDateLabelRef.current}` : '';
    el.textContent = `${c.lat.toFixed(4)}°, ${c.lng.toFixed(4)}° · Z${map.getZoom().toFixed(1)} · P${Math.round(map.getPitch())}°${suffix}`;
  }, []);

  // Refresh HUD date label when activeYear / temporalMode changes
  useEffect(() => {
    updateCoordHudDom();
  }, [activeEntry, temporalMode, updateCoordHudDom]);

  // Wayback playback timer: steps through whichever timeline is showing (annual or changed here)
  useEffect(() => {
    if (!isPlaying || !timeline.length) return;
    setTemporalMode('wayback');
    const id = window.setInterval(() => {
      const list = timelineRef.current;
      if (!list.length) return;
      const next = (activeIndexRef.current + 1) % list.length;
      setActiveRid(list[next].rid);
    }, 1150);
    return () => window.clearInterval(id);
  }, [isPlaying, timeline.length]);

  // Full Wayback release catalog (about 200 releases) for the "Changed here" timeline.
  useEffect(() => {
    let cancelled = false;
    loadWaybackCatalog()
      .then((cat) => {
        if (!cancelled) setWaybackCatalog(cat);
      })
      .catch(() => {
        if (!cancelled) setLocalChanges({ status: 'unavailable' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Ask Esri which releases changed the tile under the map centre. Runs after the camera settles.
  const timelineModeRef = useRef<TimelineMode>(timelineMode);
  timelineModeRef.current = timelineMode;
  const localTileRef = useRef<string>('');
  const localAbortRef = useRef<AbortController | null>(null);
  const localTimerRef = useRef<number>(0);
  const runLocalQuery = useCallback(() => {
    const map = mapRef.current;
    if (!map || !waybackCatalog || timelineModeRef.current !== 'local') return;
    const zoom = map.getZoom();
    if (zoom < LOCAL_CHANGE_MIN_ZOOM) {
      localAbortRef.current?.abort();
      localTileRef.current = '';
      setLocalChanges({ status: 'zoom' });
      return;
    }
    const z = Math.min(19, Math.round(zoom));
    const c = map.getCenter();
    const { x, y } = lngLatToTile(c.lng, c.lat, z);
    const tile = `${z}/${x}/${y}`;
    if (tile === localTileRef.current) return;
    localTileRef.current = tile;
    localAbortRef.current?.abort();
    const ac = new AbortController();
    localAbortRef.current = ac;
    setLocalChanges((prev) => ({ status: 'loading', tile, rids: prev.rids }));
    releasesWithLocalChanges(waybackCatalog, z, x, y, ac.signal)
      .then((rids) => {
        if (!ac.signal.aborted) setLocalChanges({ status: 'ready', tile, rids });
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        localTileRef.current = '';
        setLocalChanges({ status: 'error', tile });
      });
  }, [waybackCatalog]);
  const runLocalQueryRef = useRef(runLocalQuery);
  runLocalQueryRef.current = runLocalQuery;
  const scheduleLocalQuery = useCallback(() => {
    window.clearTimeout(localTimerRef.current);
    localTimerRef.current = window.setTimeout(() => runLocalQueryRef.current(), LOCAL_CHANGE_MOVE_DEBOUNCE_MS);
  }, []);
  useEffect(() => {
    if (timelineMode !== 'local') {
      localAbortRef.current?.abort();
      localTileRef.current = '';
      return;
    }
    runLocalQuery();
  }, [timelineMode, runLocalQuery]);
  useEffect(
    () => () => {
      window.clearTimeout(localTimerRef.current);
      localAbortRef.current?.abort();
    },
    []
  );

  // Smooth 360-degree 3D turntable orbit around current target
  useEffect(() => {
    if (!isOrbiting) return;
    let frameId = 0;
    const step = () => {
      const map = mapRef.current;
      if (map) {
        map.rotateTo((map.getBearing() + 0.16) % 360, { duration: 0 });
      }
      frameId = window.requestAnimationFrame(step);
    };
    frameId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frameId);
  }, [isOrbiting]);

  // Sync camera from main map to compare split-curtain map
  const syncCompareCamera = useCallback(() => {
    const main = mapRef.current;
    const cmp = compareMapRef.current;
    if (!main || !cmp) return;
    cmp.jumpTo({
      center: main.getCenter(),
      zoom: main.getZoom(),
      bearing: main.getBearing(),
      pitch: main.getPitch(),
    });
  }, []);

  const flyToSite = useCallback((site: GlobalFacilitySite) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [site.center_lon, site.center_lat],
      zoom: site.camera.zoom,
      pitch: site.camera.pitch,
      bearing: site.camera.bearing,
      duration: 950,
      essential: true,
    });
  }, []);

  const handleSelectSite = useCallback(
    (siteId: string) => {
      setIsPlaying(false);
      setIsOrbiting(false);
      setSelectedSiteId(siteId);
      const site = siteById.get(siteId);
      if (site) {
        setBeforeYear(site.compare_years[0]);
        const pkt = packetById.get(siteId);
        if (pkt?.metrics.timeseries_frames?.length) {
          setActiveS2Idx(pkt.metrics.timeseries_frames.length - 1);
        }
        flyToSite(site);
      }
    },
    [siteById, packetById, flyToSite]
  );

  const handleInspectOnGlobe = useCallback(
    (siteId: string) => {
      setActiveView('geospatial');
      setDossierOpen(true);
      setSelectedSiteId(siteId);
      const site = siteById.get(siteId);
      if (site) {
        setBeforeYear(site.compare_years[0]);
        window.setTimeout(() => flyToSite(site), 80);
      }
    },
    [siteById, flyToSite]
  );

  const handleJumpToLocation = useCallback((res: GeocodeResult) => {
    setIsPlaying(false);
    setIsOrbiting(false);
    setActiveView('geospatial');
    setDossierOpen(true);
    const pad = 0.018;
    const bbox: [number, number, number, number] = res.bbox ?? [
      res.lon - pad,
      res.lat - pad,
      res.lon + pad,
      res.lat + pad,
    ];
    const target: GlobalFacilitySite = {
      id: 'custom_search_target',
      name: res.label,
      country: 'Global Target',
      region: 'On-Demand Recon',
      category: 'mega_infrastructure',
      tier: 'custom_target',
      center_lat: res.lat,
      center_lon: res.lon,
      bbox,
      camera: { zoom: 14.3, pitch: 54, bearing: -15 },
      compare_years: [2019, 2026],
      summary:
        'Ad-hoc global reconnaissance target. Full 13-year (2014–2026) sub-meter Esri Wayback time-travel, OpenFreeMap 3D extruded buildings, and 30m AWS Terrarium terrain active.',
    };
    setCustomSite(target);
    setSelectedSiteId(target.id);
    setBeforeYear(2019);
    window.setTimeout(() => {
      mapRef.current?.flyTo({
        center: [res.lon, res.lat],
        zoom: 14.3,
        pitch: 54,
        bearing: -15,
        duration: 1000,
      });
    }, 60);
  }, []);

  const handleFlyToPoint = useCallback((lat: number, lon: number, zoom = 16.0) => {
    setIsOrbiting(false);
    mapRef.current?.flyTo({
      center: [lon, lat],
      zoom,
      pitch: 58,
      duration: 850,
    });
  }, []);

  const handleResetWorldView = useCallback(() => {
    setIsPlaying(false);
    setIsOrbiting(false);
    setTemporalMode('wayback');
    setLegendCollapsed(false);
    mapRef.current?.flyTo({ center: [18, 22], zoom: 1.75, pitch: 12, bearing: 0, duration: 950 });
  }, []);

  const handleCameraPreset = useCallback(
    (preset: 'oblique' | 'nadir' | 'orbit' | 'global') => {
      const map = mapRef.current;
      if (!map) return;
      if (preset === 'global') {
        handleResetWorldView();
        return;
      }
      if (preset === 'orbit') {
        setIsOrbiting((v) => !v);
        if (map.getPitch() < 35) map.easeTo({ pitch: 56, duration: 550 });
        return;
      }
      setIsOrbiting(false);
      if (preset === 'oblique') {
        map.easeTo({ pitch: 56, bearing: -18, duration: 550 });
      } else {
        map.easeTo({ pitch: 0, bearing: 0, duration: 550 });
      }
    },
    [handleResetWorldView]
  );

  const handleToggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const handleToggleDossier = useCallback(() => setDossierOpen((v) => !v), []);
  const handleToggleLegend = useCallback(() => setLegendCollapsed((v) => !v), []);

  const handleSelectS2Idx = useCallback((idx: number) => {
    setActiveS2Idx(idx);
    setLayers((l) => (l.s2RawRaster ? l : { ...l, s2RawRaster: true }));
  }, []);

  const handleLaunchSplit = useCallback((yr: number) => {
    setIsPlaying(false);
    setBeforeYear(yr);
    setTemporalMode('curtain');
    setSwipePct(50);
  }, []);

  const handleChangeSwipePct = useCallback((pct: number) => {
    setTemporalMode('curtain');
    setSwipePct(pct);
  }, []);

  // Swap the imagery year in place on the single 'wayback-imagery' raster source.
  // setTiles() reloads the source's tiles from the new URL; old tiles stay on screen until new ones land,
  // so there is no flicker. imageryTiles() routes tiles through a protocol that drops late responses from
  // a previous year (see imageryProtocol.ts). It is deliberately NOT gated on map.isStyleLoaded(): that is false whenever any
  // source (DEM, vector tiles, imagery) has tiles in flight, which is almost always while a user scrubs.
  // Returns false only when the source does not exist yet (style still being built).
  const applyImageryUrl = useCallback((map: maplibregl.Map, tileUrl: string): boolean => {
    const src = map.getSource('wayback-imagery') as maplibregl.RasterTileSource | undefined;
    if (!src) return false;
    if (appliedUrlRef.current !== tileUrl) {
      src.setTiles(imageryTiles(tileUrl));
      appliedUrlRef.current = tileUrl;
    }
    return true;
  }, []);

  const currentStyleKey = `${basemapMode}|${projectionMode}|${layers.terrain3d}|${layers.buildings3d}|${layers.viirsNight}`;

  // Initialize Primary MapLibre GL v5 3D Terrain + 3D Buildings Globe (Fast First Paint!)
  useEffect(() => {
    if (activeView !== 'geospatial') return;
    if (!mapContainerRef.current || mapRef.current) return;

    const initialUrl = activeImageryUrl;
    styleKeyRef.current = currentStyleKey;
    appliedUrlRef.current = initialUrl;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildGlobeStyle({
        basemap: basemapMode,
        projection: projectionMode,
        terrain3d: layers.terrain3d,
        buildings3d: layers.buildings3d,
        viirsNight: layers.viirsNight,
        imageryUrl: initialUrl,
      }),
      center: selectedSite ? [selectedSite.center_lon, selectedSite.center_lat] : [-97.6186, 30.2208],
      zoom: selectedSite?.camera.zoom ?? 13.8,
      pitch: selectedSite?.camera.pitch ?? 52,
      bearing: selectedSite?.camera.bearing ?? -15,
      attributionControl: false,
      maxPitch: 75,
      fadeDuration: 0,
      cancelPendingTileRequestsWhileZooming: true,
      maxTileCacheZoomLevels: 12,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay as unknown as maplibregl.IControl);

    map.on('moveend', scheduleLocalQuery);
    const onZoomTerrain = () => {
      applyTerrainForZoom(map, terrainWantedRef.current);
      applyTerrainForZoom(compareMapRef.current, terrainWantedRef.current);
    };
    map.on('zoom', onZoomTerrain);
    map.on('styledata', onZoomTerrain);

    // Zero React state updates on move/zoom! Update HUD directly via DOM ref in rAF
    map.on('move', () => {
      syncCompareCamera();
      if (!moveRafRef.current) {
        moveRafRef.current = window.requestAnimationFrame(() => {
          moveRafRef.current = 0;
          updateCoordHudDom();
        });
      }
    });

    mapRef.current = map;
    // Test-only hook: lets the headless e2e harness drive the camera. Compiled out unless VITE_E2E_HOOKS=1.
    if (import.meta.env.VITE_E2E_HOOKS === '1') {
      (window as unknown as { __SFO_MAP__?: maplibregl.Map }).__SFO_MAP__ = map;
    }
    deckOverlayRef.current = overlay;
    updateCoordHudDom();

    return () => {
      if (moveRafRef.current) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = 0;
      }
      map.remove();
      mapRef.current = null;
      deckOverlayRef.current = null;
    };
  }, [activeView]);

  // Mount / Destroy Synchronized Secondary 3D Map for Razor-Sharp 0.3m Split Curtain Mode
  useEffect(() => {
    if (activeView !== 'geospatial' || temporalMode !== 'curtain' || basemapMode !== 'satellite') {
      if (compareMapRef.current) {
        compareMapRef.current.remove();
        compareMapRef.current = null;
      }
      return;
    }
    if (!compareContainerRef.current || !mapRef.current) return;

    const main = mapRef.current;
    const cmp = new maplibregl.Map({
      container: compareContainerRef.current,
      style: buildCompareStyle(beforeWaybackUrl, projectionMode, layers.terrain3d),
      center: main.getCenter(),
      zoom: main.getZoom(),
      pitch: main.getPitch(),
      bearing: main.getBearing(),
      interactive: false,
      attributionControl: false,
      maxPitch: 75,
      fadeDuration: 0,
      cancelPendingTileRequestsWhileZooming: true,
      maxTileCacheZoomLevels: 10,
    });

    compareMapRef.current = cmp;
    cmp.on('styledata', () => applyTerrainForZoom(cmp, terrainWantedRef.current));
    return () => {
      cmp.remove();
      compareMapRef.current = null;
    };
  }, [activeView, temporalMode, basemapMode, projectionMode, layers.terrain3d, beforeWaybackUrl]);

  // Resize maps smoothly when docked panels toggle
  useEffect(() => {
    const id = window.setTimeout(() => {
      mapRef.current?.resize();
      compareMapRef.current?.resize();
    }, 60);
    return () => window.clearTimeout(id);
  }, [sidebarOpen, dossierOpen, activeView, temporalMode]);

  // Update structural map style ONLY when user actually toggles basemap/projection/3D layers (NEVER redundantly on mount!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleKeyRef.current === currentStyleKey) return;
    styleKeyRef.current = currentStyleKey;
    appliedUrlRef.current = activeImageryUrl;
    map.setStyle(
      buildGlobeStyle({
        basemap: basemapMode,
        projection: projectionMode,
        terrain3d: layers.terrain3d,
        buildings3d: layers.buildings3d,
        viirsNight: layers.viirsNight,
        imageryUrl: activeImageryUrl,
      })
    );
  }, [currentStyleKey, basemapMode, projectionMode, layers.terrain3d, layers.buildings3d, layers.viirsNight, activeImageryUrl]);

  // Swap Wayback imagery in place when the timeline year changes. Rapid drags are coalesced: the first step
  // applies at once, later steps within IMAGERY_DEBOUNCE_MS apply when the drag pauses, so a 12-year drag
  // issues a couple of tile reloads instead of twelve.
  const imageryTimerRef = useRef<number>(0);
  const lastImageryApplyRef = useRef<number>(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || basemapMode !== 'satellite') return;
    if (appliedUrlRef.current === activeImageryUrl) return;
    const apply = () => {
      imageryTimerRef.current = 0;
      lastImageryApplyRef.current = performance.now();
      if (!applyImageryUrl(map, activeImageryUrl)) {
        // Style is mid-rebuild: the rebuilt style is created from activeImageryUrl, but re-check once it lands.
        map.once('style.load', () => applyImageryUrl(map, activeImageryUrl));
      }
    };
    window.clearTimeout(imageryTimerRef.current);
    const sinceLast = performance.now() - lastImageryApplyRef.current;
    if (sinceLast > IMAGERY_DEBOUNCE_MS) {
      apply();
    } else {
      imageryTimerRef.current = window.setTimeout(apply, IMAGERY_DEBOUNCE_MS - sinceLast);
    }
    return () => window.clearTimeout(imageryTimerRef.current);
  }, [activeImageryUrl, basemapMode, applyImageryUrl]);

  // Interactive Vertical Split Curtain Drag Handler directly on the 3D Globe
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingSplitRef.current || !stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      const pct = Math.min(96, Math.max(4, ((e.clientX - rect.left) / rect.width) * 100));
      setSwipePct(Math.round(pct));
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Build All-26 Global Facilities GeoJSON Polygons
  const allFacilitiesGeoJson = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: allSites.map((s) => {
        const [w, so, e, n] = s.bbox;
        const pkt = packetById.get(s.id);
        return {
          type: 'Feature' as const,
          properties: {
            id: s.id,
            name: s.name,
            tier: s.tier,
            status: pkt?.status ?? 'TRANSIENT_WATCH',
          },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [w, so],
                [e, so],
                [e, n],
                [w, n],
                [w, so],
              ],
            ],
          },
        };
      }),
    };
  }, [allSites, packetById]);

  // Update Deck.gl Planetary & AOI Overlay Stack
  useEffect(() => {
    const overlay = deckOverlayRef.current;
    if (!overlay) return;

    const deckLayers: Array<ArcLayer | BitmapLayer | GeoJsonLayer | ScatterplotLayer | TextLayer> = [];

    // 1. Optional Sentinel-2 Raw 10m Multispectral Overlay
    if (layers.s2RawRaster && selectedPacket) {
      const fList = selectedPacket.metrics.timeseries_frames ?? [];
      const activeF = fList[Math.min(activeS2Idx, Math.max(0, fList.length - 1))];
      const imgUrl = activeF
        ? `${dataBaseUrl}/${activeF.chip}`
        : `${dataBaseUrl}/${selectedPacket.evidence_chips.latest_rgb}`;
      deckLayers.push(
        new BitmapLayer({
          id: `s2-raw-${selectedPacket.aoi.id}-${activeF?.date ?? 'latest'}`,
          bounds: selectedPacket.aoi.bbox,
          image: imgUrl,
          opacity: 0.78,
          pickable: false,
        })
      );
    }

    // 2. Real Sentinel-2 2020->2026 Vector ΔNDBI & ΔNDVI Structural Change Polygons (99 real polygons)
    if (layers.s2ChangePolygons && s2Changes?.features.length) {
      deckLayers.push(
        new GeoJsonLayer({
          id: 's2-change-polygons',
          data: s2Changes,
          filled: true,
          stroked: true,
          lineWidthMinPixels: 1.5,
          getFillColor: (f: { properties?: S2ChangeFeature['properties'] }) =>
            f.properties?.change_type === 'built_up_expansion'
              ? [245, 158, 11, 78]
              : [56, 189, 248, 65],
          getLineColor: (f: { properties?: S2ChangeFeature['properties'] }) =>
            f.properties?.change_type === 'built_up_expansion'
              ? [251, 191, 36, 235]
              : [56, 189, 248, 220],
          pickable: true,
          onHover: (info) => {
            const obj = info.object as S2ChangeFeature | undefined;
            if (obj?.properties) {
              const p = obj.properties;
              const isBuilt = p.change_type === 'built_up_expansion';
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 's2_change',
                badge: isBuilt ? 'S2 BUILT-UP EXPANSION' : 'S2 EARTHWORKS / CLEARING',
                title: p.aoi_name,
                subtitle: `${p.baseline_date} → ${p.latest_date} (Sentinel-2 L2A)`,
                metrics: [
                  { label: 'Changed Area', value: `${p.area_ha.toFixed(1)} ha` },
                  {
                    label: isBuilt ? 'Peak ΔNDBI' : 'Peak ΔNDVI',
                    value: `${p.delta_value >= 0 ? '+' : ''}${p.delta_value.toFixed(2)}`,
                  },
                ],
                accentColor: isBuilt ? '#f59e0b' : '#38bdf8',
              });
            } else {
              scheduleHover(null);
            }
          },
        })
      );
    }

    // 3. Global Strategic Maritime & Supply Routes (Refined thin arcs + labeled Chokepoints)
    if (layers.maritimeCorridors && corridors) {
      deckLayers.push(
        new ArcLayer<CorridorArc>({
          id: 'global-corridor-arcs',
          data: corridors.arcs,
          getSourcePosition: (d) => d.from,
          getTargetPosition: (d) => d.to,
          getSourceColor: (d) =>
            d.kind === 'energy'
              ? [245, 158, 11, 125]
              : d.kind === 'supply'
                ? [168, 85, 247, 130]
                : [56, 189, 248, 115],
          getTargetColor: (d) =>
            d.kind === 'energy'
              ? [251, 191, 36, 165]
              : d.kind === 'supply'
                ? [56, 189, 248, 165]
                : [14, 165, 233, 155],
          getWidth: 1.5,
          getHeight: 0.28,
          greatCircle: true,
          pickable: true,
          onHover: (info) => {
            const obj = info.object as CorridorArc | undefined;
            if (obj) {
              const kindLabels: Record<CorridorArc['kind'], string> = {
                maritime: 'MARITIME SHIPPING CORRIDOR',
                energy: 'LNG / ENERGY TRANSIT ROUTE',
                supply: 'SEMICONDUCTOR SUPPLY CORRIDOR',
                aviation: 'STRATEGIC LOGISTICS CORRIDOR',
              };
              const accent =
                obj.kind === 'energy' ? '#f59e0b' : obj.kind === 'supply' ? '#a855f7' : '#38bdf8';
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 'corridor',
                badge: kindLabels[obj.kind],
                title: obj.name,
                subtitle: 'Geodesic strategic trade & infrastructure corridor',
                accentColor: accent,
              });
            } else {
              scheduleHover(null);
            }
          },
        }),
        new ScatterplotLayer<MaritimeChokepoint>({
          id: 'maritime-chokepoints',
          data: corridors.chokepoints,
          getPosition: (d) => [d.lon, d.lat],
          getRadius: 55000,
          radiusMinPixels: 4,
          radiusMaxPixels: 8,
          stroked: true,
          lineWidthMinPixels: 1.5,
          getFillColor: [14, 165, 233, 70],
          getLineColor: [56, 189, 248, 235],
          pickable: true,
          onHover: (info) => {
            const obj = info.object as MaritimeChokepoint | undefined;
            if (obj) {
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 'chokepoint',
                badge: 'MARITIME CHOKEPOINT',
                title: obj.name,
                subtitle: obj.volume,
                metrics: [
                  { label: 'Lat', value: `${obj.lat.toFixed(2)}°` },
                  { label: 'Lon', value: `${obj.lon.toFixed(2)}°` },
                ],
                accentColor: '#38bdf8',
              });
            } else {
              scheduleHover(null);
            }
          },
        }),
        new TextLayer<MaritimeChokepoint>({
          id: 'maritime-chokepoint-labels',
          data: corridors.chokepoints,
          getPosition: (d) => [d.lon, d.lat],
          getText: (d) => d.name,
          getSize: 10.5,
          getColor: [186, 230, 253, 220],
          getPixelOffset: [0, -13],
          background: true,
          getBackgroundColor: [10, 14, 20, 190],
          backgroundPadding: [4, 2],
          fontFamily: 'Inter, -apple-system, sans-serif',
          fontWeight: 600,
          pickable: false,
        })
      );
    }

    // 4. Live Global USGS M2.5+ 30-Day Earthquakes (Clean flat epicenter rings)
    if (layers.globalSeismic && globalSeismic.length) {
      deckLayers.push(
        new ScatterplotLayer<GlobalSeismicEvent>({
          id: 'global-seismic-epicenter-rings',
          data: globalSeismic,
          getPosition: (d) => [d.lon, d.lat],
          getRadius: (d) => Math.pow(Math.max(1.5, d.mag - 1.2), 2.1) * 14000,
          radiusMinPixels: 2.8,
          radiusMaxPixels: 13,
          stroked: true,
          filled: true,
          lineWidthMinPixels: 1.25,
          getFillColor: (d) =>
            d.mag >= 5.5
              ? [244, 63, 94, 75]
              : d.mag >= 4.2
                ? [249, 115, 22, 55]
                : [245, 158, 11, 35],
          getLineColor: (d) =>
            d.mag >= 5.5
              ? [251, 113, 133, 235]
              : d.mag >= 4.2
                ? [251, 146, 60, 210]
                : [245, 158, 11, 165],
          pickable: true,
          onHover: (info) => {
            const q = info.object as GlobalSeismicEvent | undefined;
            if (q) {
              const dt = q.time_ms ? new Date(q.time_ms).toISOString().slice(0, 10) : 'Recent';
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 'seismic',
                badge: 'USGS EARTHQUAKE (30D)',
                title: `M${q.mag.toFixed(1)} · ${q.place || 'Seismic Event'}`,
                subtitle: `Recorded ${dt} via USGS Real-Time Feed`,
                metrics: [
                  { label: 'Magnitude', value: `M${q.mag.toFixed(1)}` },
                  { label: 'Depth', value: `${q.depth_km.toFixed(1)} km` },
                ],
                accentColor: q.mag >= 5.5 ? '#f43f5e' : q.mag >= 4.2 ? '#f97316' : '#f59e0b',
              });
            } else {
              scheduleHover(null);
            }
          },
        })
      );
    }

    // 5. Live NASA EONET Global Environmental & Thermal Events
    if (layers.eonetEvents && eonetEvents.length) {
      deckLayers.push(
        new ScatterplotLayer<GlobalEonetEvent>({
          id: 'nasa-eonet-live-layer',
          data: eonetEvents,
          getPosition: (d) => [d.lon, d.lat],
          getRadius: 48000,
          radiusMinPixels: 4,
          radiusMaxPixels: 9.5,
          stroked: true,
          lineWidthMinPixels: 1.3,
          getFillColor: (d) => {
            if (d.category.includes('Volcano')) return [239, 68, 68, 210];
            if (d.category.includes('Wildfire')) return [249, 115, 22, 200];
            if (d.category.includes('Storm')) return [56, 189, 248, 195];
            return [148, 163, 184, 190];
          },
          getLineColor: [255, 255, 255, 200],
          pickable: true,
          onHover: (info) => {
            const ev = info.object as GlobalEonetEvent | undefined;
            if (ev) {
              const accent = ev.category.includes('Volcano')
                ? '#ef4444'
                : ev.category.includes('Wildfire')
                  ? '#f97316'
                  : '#38bdf8';
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 'eonet',
                badge: `NASA EONET · ${ev.category.toUpperCase()}`,
                title: ev.title,
                subtitle: `Active planetary event (${ev.date})`,
                accentColor: accent,
              });
            } else {
              scheduleHover(null);
            }
          },
        })
      );
    }

    // 6. All 26 Global Strategic Facility Boundaries & Interactive Pins
    if (layers.aoiPolygons && allSites.length) {
      deckLayers.push(
        new GeoJsonLayer({
          id: 'all-facility-bboxes',
          data: allFacilitiesGeoJson,
          filled: true,
          stroked: true,
          lineWidthMinPixels: 1.5,
          getFillColor: (f: { properties?: { id?: string; status?: keyof typeof STATUS_COLORS; tier?: string } }) => {
            const isSel = f.properties?.id === selectedSiteId;
            if (f.properties?.tier === 'global_horizon') {
              return isSel ? [56, 189, 248, 18] : [56, 189, 248, 8];
            }
            const rgba = STATUS_COLORS[f.properties?.status ?? 'NO_ALERT'].rgba;
            return [rgba[0], rgba[1], rgba[2], isSel ? 18 : 8];
          },
          getLineColor: (f: { properties?: { id?: string; status?: keyof typeof STATUS_COLORS; tier?: string } }) => {
            const isSel = f.properties?.id === selectedSiteId;
            if (f.properties?.tier === 'global_horizon' || f.properties?.tier === 'custom_target') {
              return isSel ? [125, 211, 252, 255] : [56, 189, 248, 195];
            }
            const rgba = STATUS_COLORS[f.properties?.status ?? 'NO_ALERT'].rgba;
            return isSel ? [255, 255, 255, 255] : rgba;
          },
          getLineWidth: (f: { properties?: { id?: string } }) => (f.properties?.id === selectedSiteId ? 2.5 : 1.5),
          pickable: true,
          onClick: (info) => {
            const id = (info.object as { properties?: { id?: string } } | undefined)?.properties?.id;
            if (id) handleSelectSite(id);
          },
          updateTriggers: {
            getFillColor: [selectedSiteId],
            getLineColor: [selectedSiteId],
            getLineWidth: [selectedSiteId],
          },
        }),
        new ScatterplotLayer<GlobalFacilitySite>({
          id: 'all-facility-pins',
          data: allSites,
          getPosition: (s) => [s.center_lon, s.center_lat],
          getRadius: (s) => (s.id === selectedSiteId ? 28000 : 18000),
          radiusMinPixels: 4.5,
          radiusMaxPixels: 9,
          stroked: true,
          lineWidthMinPixels: 1.5,
          getFillColor: (s) => {
            const pkt = packetById.get(s.id);
            if (pkt) return STATUS_COLORS[pkt.status].rgba;
            return s.tier === 'custom_target' ? [168, 85, 247, 240] : [56, 189, 248, 235];
          },
          getLineColor: (s) => (s.id === selectedSiteId ? [255, 255, 255, 255] : [10, 14, 20, 230]),
          pickable: true,
          onClick: (info) => {
            const obj = info.object as GlobalFacilitySite | undefined;
            if (obj) handleSelectSite(obj.id);
          },
          onHover: (info) => {
            const obj = info.object as GlobalFacilitySite | undefined;
            if (obj) {
              const pkt = packetById.get(obj.id);
              const bldgs = obj.structure_summary?.counts.buildings ?? 0;
              const accent = pkt ? STATUS_COLORS[pkt.status].hex : '#38bdf8';
              scheduleHover({
                x: info.x,
                y: info.y,
                kind: 'facility',
                badge: pkt ? STATUS_COLORS[pkt.status].label.toUpperCase() : 'GLOBAL HORIZON FACILITY',
                title: obj.name,
                subtitle: `${obj.country} · ${obj.region} (click to fly 3D)`,
                metrics: [
                  { label: 'OSM Bldgs', value: bldgs > 0 ? bldgs.toLocaleString() : '3D Global' },
                  {
                    label: pkt ? 'Gates' : 'Wayback',
                    value: pkt
                      ? `${Object.values(pkt.gates).filter(Boolean).length}/6`
                      : `${obj.compare_years[0]}–${obj.compare_years[1]}`,
                  },
                ],
                accentColor: accent,
              });
            } else {
              scheduleHover(null);
            }
          },
          updateTriggers: {
            getRadius: [selectedSiteId],
            getLineColor: [selectedSiteId],
          },
        })
      );
    }

    overlay.setProps({ layers: deckLayers });
  }, [
    layers,
    selectedPacket,
    selectedSiteId,
    activeS2Idx,
    dataBaseUrl,
    s2Changes,
    corridors,
    globalSeismic,
    eonetEvents,
    allSites,
    allFacilitiesGeoJson,
    packetById,
    handleSelectSite,
    scheduleHover,
  ]);

  // Year labels under the slider, each at the first release of that year. Annual: every other year.
  // Changed here: each year with a change, skipping labels that would sit closer than 6% of the track.
  const tickLabels: Array<{ year: number; index: number }> = [];
  {
    let lastFrac = -1;
    timeline.forEach((entry, i) => {
      if (i > 0 && timeline[i - 1].year === entry.year) return;
      const frac = timeline.length > 1 ? i / (timeline.length - 1) : 0.5;
      if (timelineIsLocal ? frac - lastFrac < 0.06 && i !== timeline.length - 1 : entry.year % 2 !== 0) return;
      if (timelineIsLocal && i === timeline.length - 1 && frac - lastFrac < 0.06 && tickLabels.length) tickLabels.pop();
      tickLabels.push({ year: entry.year, index: i });
      lastFrac = frac;
    });
  }
  const catalogCount = waybackCatalog?.length ?? waybackManifest?.total_wayback_releases ?? 0;
  let scopeLabel: string;
  let scopeTitle: string;
  if (timelineMode === 'annual') {
    scopeLabel = `Annual · ${annualTimeline.length} of ${catalogCount}`;
    scopeTitle = 'One Esri Wayback release per year';
  } else if (localChanges.status === 'loading') {
    scopeLabel = 'Checking releases here…';
    scopeTitle = `Asking Esri which releases changed tile z${localChanges.tile}`;
  } else if (timelineIsLocal) {
    scopeLabel = `${timeline.length} of ${catalogCount} changed here`;
    scopeTitle = `Releases whose imagery changed at the map centre, tile z${localChanges.tile}`;
  } else if (localChanges.status === 'zoom') {
    scopeLabel = `Annual · zoom to ${LOCAL_CHANGE_MIN_ZOOM}+ for local`;
    scopeTitle = 'Local-change check runs from zoom 10; showing one release per year';
  } else if (localChanges.status === 'error' || localChanges.status === 'unavailable') {
    scopeLabel = 'Annual · local check unavailable';
    scopeTitle = 'Esri Wayback catalog or tilemap could not be reached; showing one release per year';
  } else {
    scopeLabel = `Annual · ${annualTimeline.length} of ${catalogCount}`;
    scopeTitle = 'Waiting for the Wayback catalog';
  }

  return (
    <div className="workstation-shell">
      <FeedHealthBar
        manifest={manifest}
        activeView={activeView}
        onChangeView={setActiveView}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={handleToggleSidebar}
        dossierOpen={dossierOpen}
        onToggleDossier={handleToggleDossier}
        siteCount={allSites.length}
        globalQuakeCount={globalSeismic.length}
        eonetCount={eonetEvents.length}
        liveFeedStatus={liveFeedStatus}
        sites={allSites}
        onSelectSite={handleSelectSite}
        onJumpToLocation={handleJumpToLocation}
      />

      {activeView === 'geospatial' && (
        <div className="geospatial-grid">
          {sidebarOpen && (
            <AoiSidebar
              sites={allSites}
              packetById={packetById}
              selectedSiteId={selectedSiteId}
              tierFilter={tierFilter}
              searchQuery={searchQuery}
              layers={layers}
              basemapMode={basemapMode}
              projectionMode={projectionMode}
              s2PolyCount={s2Changes?.features.length ?? 0}
              globalQuakeCount={globalSeismic.length}
              eonetCount={eonetEvents.length}
              onSelectSite={handleSelectSite}
              onChangeTier={setTierFilter}
              onChangeSearch={setSearchQuery}
              onToggleLayer={handleToggleLayer}
              onToggleBasemap={setBasemapMode}
              onToggleProjection={setProjectionMode}
              onResetWorldView={handleResetWorldView}
            />
          )}

          {/* Center 3D Globe Viewport + Synchronized Sub-Meter Split Curtain + Always-Visible Drag-Bar Slider */}
          <div className="viewport-column">
            <div
              className="map-stage"
              ref={stageRef}
              onMouseLeave={() => scheduleHover(null)}
            >
              {/* Primary 3D Globe (Fast Esri CDN for 2026, in-place Wayback for 2014-2025) */}
              <div ref={mapContainerRef} className="map-canvas" id="observatory-map" />

              {/* Synchronized Secondary 3D Globe for Sub-Meter Split Curtain */}
              {temporalMode === 'curtain' && basemapMode === 'satellite' && (
                <>
                  <div
                    ref={compareContainerRef}
                    className="compare-map-canvas"
                    style={{ clipPath: `inset(0 ${100 - swipePct}% 0 0)` }}
                    aria-hidden="true"
                  />
                  <div
                    className="curtain-divider"
                    style={{ left: `${swipePct}%` }}
                    onPointerDown={() => {
                      draggingSplitRef.current = true;
                    }}
                    title="Drag to compare historical sub-meter satellite imagery against 2026"
                  >
                    <span className="curtain-badge left mono">{beforeYear}</span>
                    <div className="curtain-handle">⇄</div>
                    <span className="curtain-badge right mono">2026</span>
                  </div>
                </>
              )}

              {/* Collapsible Self-Documenting Map Legend */}
              <MapLegend
                layers={layers}
                collapsed={legendCollapsed}
                onToggleCollapsed={handleToggleLegend}
              />

              {/* Pointer-Following Rich Hover Tooltip */}
              <HoverTooltip
                info={hoverInfo}
                containerWidth={stageRef.current?.clientWidth}
                containerHeight={stageRef.current?.clientHeight}
              />

              {/* Compact 3D Camera Preset Strip */}
              <div className="camera-toolbar" aria-label="3D camera controls">
                <button
                  id="cam-oblique"
                  type="button"
                  className="cam-btn"
                  title="Tilt to 56° architectural 3D perspective"
                  onClick={() => handleCameraPreset('oblique')}
                >
                  3D 56°
                </button>
                <button
                  id="cam-nadir"
                  type="button"
                  className="cam-btn"
                  title="Top-down nadir view"
                  onClick={() => handleCameraPreset('nadir')}
                >
                  Nadir
                </button>
                <button
                  id="cam-orbit"
                  type="button"
                  className={isOrbiting ? 'cam-btn active' : 'cam-btn'}
                  title="Toggle 360° 3D turntable orbit"
                  onClick={() => handleCameraPreset('orbit')}
                >
                  {isOrbiting ? 'Stop' : '360°'}
                </button>
                <button
                  id="cam-global"
                  type="button"
                  className="cam-btn"
                  title="Zoom out to planetary globe view"
                  onClick={() => handleCameraPreset('global')}
                >
                  World
                </button>
              </div>

              {/* Zero-React-Render Direct DOM Coordinate HUD */}
              <div ref={coordHudRef} className="coord-hud mono">
                30.2208°, -97.6186° · Z13.8 · P52° · WB 2026-12-17
              </div>

              {loading && <div className="stage-banner">Syncing telemetry…</div>}
              {loadError && <div className="stage-banner error">{loadError}</div>}
            </div>

            {/* Docked Bottom Continuous Drag-Bar Timeline Slider (Always Visible in Both Time & Split Modes) */}
            <div className="filmstrip-bar slider-timeline" aria-label="13-year global sub-meter satellite timeline">
              <div className="filmstrip-controls">
                <button
                  id="btn-filmstrip-play"
                  type="button"
                  className={isPlaying ? 'play-btn active' : 'play-btn'}
                  title={isPlaying ? 'Pause 2014–2026 playback' : 'Play 2014–2026 sub-meter Wayback sequence globally'}
                  onClick={() => setIsPlaying((p) => !p)}
                >
                  {isPlaying ? '❚❚' : '▶'}
                </button>
                <div className="seg-group compact">
                  <button
                    id="film-mode-years"
                    type="button"
                    className={temporalMode === 'wayback' ? 'seg-item active' : 'seg-item'}
                    onClick={() => setTemporalMode('wayback')}
                  >
                    Timeline
                  </button>
                  <button
                    id="film-mode-curtain"
                    type="button"
                    className={temporalMode === 'curtain' ? 'seg-item active' : 'seg-item'}
                    onClick={() => {
                      setIsPlaying(false);
                      setTemporalMode('curtain');
                    }}
                  >
                    Split
                  </button>
                </div>
              </div>

              {temporalMode === 'curtain' ? (
                <div className="curtain-bar-wrap mono">
                  <label className="before-select-wrap">
                    <span className="muted">Before</span>
                    <select
                      id="split-before-year"
                      className="year-select mono"
                      value={beforeYear}
                      onChange={(e) => setBeforeYear(Number(e.target.value))}
                    >
                      {waybackReleases
                        .filter((r) => r.year < 2026)
                        .map((r) => (
                          <option key={r.year} value={r.year}>
                            {r.year}
                          </option>
                        ))}
                    </select>
                  </label>
                  <input
                    id="globe-timeline-slider"
                    type="range"
                    className="timeline-range"
                    min={4}
                    max={96}
                    value={swipePct}
                    onChange={(e) => setSwipePct(Number(e.target.value))}
                  />
                  <span className="split-after-label">2026 ({swipePct}%)</span>
                </div>
              ) : (
                <div className="time-slider-wrap">
                  <div className="time-slider-track-row">
                    <div className="seg-group compact" role="group" aria-label="Releases on the timeline">
                      <button
                        id="tl-mode-local"
                        type="button"
                        className={timelineMode === 'local' ? 'seg-item active' : 'seg-item'}
                        title="Only Wayback releases whose imagery changed at the map centre (Esri local-change check)"
                        onClick={() => setTimelineMode('local')}
                      >
                        Changed here
                      </button>
                      <button
                        id="tl-mode-annual"
                        type="button"
                        className={timelineMode === 'annual' ? 'seg-item active' : 'seg-item'}
                        title="One Wayback release per year, 2014 to 2026"
                        onClick={() => setTimelineMode('annual')}
                      >
                        Annual
                      </button>
                    </div>
                    <div className="timeline-range-wrap">
                      <input
                        id="globe-timeline-slider"
                        type="range"
                        className="timeline-range"
                        min={0}
                        max={Math.max(0, timeline.length - 1)}
                        step={1}
                        value={activeIndex}
                        aria-label="Scrub Wayback satellite imagery releases"
                        aria-valuetext={activeEntry?.date ?? ''}
                        onChange={(e) => {
                          setIsPlaying(false);
                          const entry = timeline[Number(e.target.value)];
                          if (entry) setActiveRid(entry.rid);
                        }}
                      />
                      <div className="timeline-marks" aria-hidden="true">
                        {timeline.map((entry, i) => (
                          <span
                            key={entry.rid}
                            className={i === activeIndex ? 'timeline-mark active' : 'timeline-mark'}
                            data-rid={entry.rid}
                            data-date={entry.date}
                            data-index={i}
                            style={{ left: markLeft(i, timeline.length) }}
                          />
                        ))}
                      </div>
                      <div className="time-ticks positioned mono">
                        {tickLabels.map(({ year, index }) => (
                          <button
                            key={year}
                            id={`wb-year-${year}`}
                            type="button"
                            style={{ left: markLeft(index, timeline.length) }}
                            className={
                              year === activeYear
                                ? 'time-tick active'
                                : selectedSite?.compare_years[0] === year
                                  ? 'time-tick anchor'
                                  : 'time-tick'
                            }
                            onClick={() => {
                              setIsPlaying(false);
                              setActiveRid(timeline[index].rid);
                            }}
                          >
                            {year}
                          </button>
                        ))}
                      </div>
                    </div>
                    <span className="time-active-badge mono" id="timeline-active-date">
                      {activeEntry ? activeEntry.date : activeYear}
                    </span>
                    <span className="timeline-scope mono" id="timeline-scope" title={scopeTitle}>
                      {scopeLabel}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {dossierOpen && (
            <EvidenceDrawer
              site={selectedSite}
              packet={selectedPacket}
              feature={selectedFeature}
              dataBaseUrl={dataBaseUrl}
              activeS2Idx={activeS2Idx}
              temporalMode={temporalMode}
              beforeYear={beforeYear}
              swipePct={swipePct}
              globalSeismic={globalSeismic}
              eonetEvents={eonetEvents}
              aoiQuakes={aoiQuakes}
              onSelectS2Idx={handleSelectS2Idx}
              onLaunchSplit={handleLaunchSplit}
              onChangeSwipePct={handleChangeSwipePct}
              onFlyToLandmark={handleFlyToPoint}
            />
          )}
        </div>
      )}

      {activeView === 'matrix' && (
        <PortfolioMatrix
          sites={allSites}
          packets={packets}
          packetById={packetById}
          selectedSiteId={selectedSiteId}
          onInspectOnGlobe={handleInspectOnGlobe}
        />
      )}

      {activeView === 'analytics' && (
        <SignalAnalytics
          sites={allSites}
          packets={packets}
          manifest={manifest}
          s2Changes={s2Changes}
          globalSeismicCount={globalSeismic.length}
          eonetCount={eonetEvents.length}
          onInspectOnGlobe={handleInspectOnGlobe}
        />
      )}
    </div>
  );
};
