import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Navigation,
  Maximize2,
  MapPin,
  Heart,
  ExternalLink,
  Calendar,
  ShieldCheck,
  Sun,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { ScoredEvent } from '@eventspot/shared';
import { SearchFilters } from '../api/client.js';

interface HeatPoint {
  lat: number;
  lon: number;
  intensity: number; // Combined density + affinity [0.22, 0.96]
}

interface VenueGroup {
  key: string;
  lat: number;
  lon: number;
  venueName: string;
  city: string;
  maxScore: number;
  matches: ScoredEvent[];
  intensity: number;
}

/**
 * Generates a 256-entry RGBA lookup table with smooth atmospheric transitions:
 * Deep Sapphire Haze -> Cyan -> Carta da Zucchero (#6bb8d9) -> Stage Gold -> Coral Hotspot -> Soft Core
 */
function buildThermalPalette(): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Uint8ClampedArray(256 * 4);

  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, 'rgba(15, 23, 42, 0)');
  grad.addColorStop(0.22, 'rgba(56, 189, 248, 0.42)');
  grad.addColorStop(0.48, 'rgba(107, 184, 217, 0.72)');
  grad.addColorStop(0.72, 'rgba(251, 191, 36, 0.86)');
  grad.addColorStop(0.90, 'rgba(244, 63, 94, 0.94)');
  grad.addColorStop(1.0, 'rgba(255, 241, 242, 0.98)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 1);
  return ctx.getImageData(0, 0, 256, 1).data;
}

class ThermalCanvasLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private points: HeatPoint[] = [];
  private palette: Uint8ClampedArray;
  private mapRef: L.Map | null = null;

  constructor(points: HeatPoint[]) {
    super();
    this.points = points;
    this.palette = buildThermalPalette();
  }

  public setPoints(points: HeatPoint[]) {
    this.points = points;
    this.redraw();
  }

  override onAdd(map: L.Map): this {
    this.mapRef = map;
    const canvas = L.DomUtil.create('canvas', 'eventspot-heatmap-canvas');
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '250';
    canvas.style.opacity = '0.84';
    this.canvas = canvas;

    map.getPanes().overlayPane.appendChild(canvas);
    map.on('move', this.redraw, this);
    map.on('moveend', this.redraw, this);
    map.on('zoomend', this.redraw, this);
    map.on('resize', this.redraw, this);

    this.redraw();
    return this;
  }

  override onRemove(map: L.Map): this {
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    map.off('move', this.redraw, this);
    map.off('moveend', this.redraw, this);
    map.off('zoomend', this.redraw, this);
    map.off('resize', this.redraw, this);
    this.canvas = null;
    this.mapRef = null;
    return this;
  }

  private drawGaussianSpot(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    peakAlpha: number
  ) {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${peakAlpha})`);
    grad.addColorStop(0.28, `rgba(255, 255, 255, ${peakAlpha * 0.62})`);
    grad.addColorStop(0.56, `rgba(255, 255, 255, ${peakAlpha * 0.24})`);
    grad.addColorStop(0.84, `rgba(255, 255, 255, ${peakAlpha * 0.05})`);
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  private redraw = () => {
    const map = this.mapRef;
    const canvas = this.canvas;
    if (!map || !canvas) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);

    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, size.x, size.y);
    if (this.points.length === 0) return;

    const zoom = map.getZoom();
    const baseRadius = Math.max(38, Math.min(86, 24 + zoom * 3.8));
    const ambientRadius = baseRadius * 1.45;
    const coreRadius = baseRadius * 0.72;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const pt of this.points) {
      const p = map.latLngToContainerPoint([pt.lat, pt.lon]);
      if (
        p.x < -ambientRadius ||
        p.y < -ambientRadius ||
        p.x > size.x + ambientRadius ||
        p.y > size.y + ambientRadius
      ) {
        continue;
      }

      const peak = Math.max(0.18, Math.min(0.82, pt.intensity * 0.78));
      // Two-pass smooth bloom: wide atmospheric halo + radiant venue core
      this.drawGaussianSpot(ctx, p.x, p.y, ambientRadius, peak * 0.38);
      this.drawGaussianSpot(ctx, p.x, p.y, coreRadius, peak * 0.76);
    }
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, size.x, size.y);
    const pixels = imgData.data;

    for (let i = 0; i < pixels.length; i += 4) {
      const heat = pixels[i];
      if (heat < 5) {
        pixels[i + 3] = 0;
        continue;
      }
      const idx = heat * 4;
      pixels[i] = this.palette[idx];
      pixels[i + 1] = this.palette[idx + 1];
      pixels[i + 2] = this.palette[idx + 2];
      pixels[i + 3] = this.palette[idx + 3];
    }

    ctx.putImageData(imgData, 0, 0);
  };
}

interface EventHeatmapViewProps {
  matches: ScoredEvent[];
  filters: SearchFilters;
  loading: boolean;
  isFavorite: (eventId: string) => boolean;
  onToggleFavorite: (match: ScoredEvent) => void;
  onSelectEvent: (match: ScoredEvent) => void;
  onChangeLocation: (lat: number, lon: number) => void;
}

const QUICK_CITIES = [
  { name: 'Milano', lat: 45.4642, lon: 9.1900 },
  { name: 'Bari', lat: 41.1171, lon: 16.8719 },
  { name: 'Roma', lat: 41.9028, lon: 12.4964 },
  { name: 'Bologna', lat: 44.4949, lon: 11.3426 },
];

export const EventHeatmapView: React.FC<EventHeatmapViewProps> = ({
  matches,
  filters,
  loading,
  isFavorite,
  onToggleFavorite,
  onSelectEvent,
  onChangeLocation,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const heatLayerRef = useRef<ThermalCanvasLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);

  const [selectedVenueKey, setSelectedVenueKey] = useState<string | null>(null);
  const [venueSlideIndex, setVenueSlideIndex] = useState<number>(0);

  // Unified density + match affinity grouping by venue coordinates
  const venueGroups = useMemo<VenueGroup[]>(() => {
    const grouped = new Map<
      string,
      { lat: number; lon: number; venueName: string; city: string; maxScore: number; matches: ScoredEvent[] }
    >();

    for (const m of matches) {
      const { lat, lon, name, city } = m.event.venue;
      if (!lat || !lon) continue;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, {
          lat,
          lon,
          venueName: name,
          city,
          maxScore: m.score,
          matches: [m],
        });
      } else {
        existing.maxScore = Math.max(existing.maxScore, m.score);
        existing.matches.push(m);
      }
    }

    return Array.from(grouped.entries()).map(([key, g]) => {
      const sortedMatches = [...g.matches].sort((a, b) => b.score - a.score);
      const affinityFactor = g.maxScore / 100;
      const densityFactor = Math.min(1.0, Math.log2(g.matches.length + 1) / 3.0);
      const combinedIntensity = Math.max(
        0.24,
        Math.min(0.95, 0.55 * affinityFactor + 0.45 * densityFactor)
      );

      return {
        key,
        lat: g.lat,
        lon: g.lon,
        venueName: g.venueName,
        city: g.city,
        maxScore: g.maxScore,
        matches: sortedMatches,
        intensity: combinedIntensity,
      };
    });
  }, [matches]);

  const selectedVenue = useMemo(
    () => venueGroups.find((v) => v.key === selectedVenueKey) || null,
    [venueGroups, selectedVenueKey]
  );

  const activeMatch = useMemo(() => {
    if (!selectedVenue || selectedVenue.matches.length === 0) return null;
    const safeIdx = Math.min(venueSlideIndex, selectedVenue.matches.length - 1);
    return selectedVenue.matches[safeIdx];
  }, [selectedVenue, venueSlideIndex]);

  const heatPoints = useMemo<HeatPoint[]>(
    () =>
      venueGroups.map((v) => ({
        lat: v.lat,
        lon: v.lon,
        intensity: v.intensity,
      })),
    [venueGroups]
  );

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [filters.lat, filters.lon],
      zoom: 12,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const mapTilerKey = import.meta.env.VITE_MAPTILER_API_KEY as string | undefined;
    if (mapTilerKey && !mapTilerKey.startsWith('your_')) {
      L.tileLayer(`https://api.maptiler.com/maps/dataviz-dark/256/{z}/{x}/{y}.png?key=${mapTilerKey}`, {
        maxZoom: 19,
        className: 'eventspot-base-tiles',
        attribution: '&copy; MapTiler &copy; OpenStreetMap',
      }).addTo(map);
    } else {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 16,
          maxZoom: 18,
          className: 'eventspot-base-tiles',
          attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap',
        }
      ).addTo(map);
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 16,
          maxZoom: 18,
          pane: 'overlayPane',
        }
      ).addTo(map);
    }

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    const heatLayer = new ThermalCanvasLayer([]);
    heatLayer.addTo(map);

    const userGroup = L.layerGroup().addTo(map);
    const markersGroup = L.layerGroup().addTo(map);

    map.on('click', () => {
      setSelectedVenueKey(null);
    });

    mapInstanceRef.current = map;
    heatLayerRef.current = heatLayer;
    userLayerRef.current = userGroup;
    markersLayerRef.current = markersGroup;

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
      heatLayerRef.current = null;
      userLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Update layers when venue data or location changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const heatLayer = heatLayerRef.current;
    const userLayer = userLayerRef.current;
    const markersLayer = markersLayerRef.current;

    if (!map || !heatLayer || !userLayer || !markersLayer) return;

    heatLayer.setPoints(heatPoints);

    // Search perimeter & pulsing user GPS dot
    userLayer.clearLayers();
    L.circle([filters.lat, filters.lon], {
      radius: filters.radiusKm * 1000,
      color: '#6bb8d9',
      weight: 1.25,
      opacity: 0.25,
      dashArray: '5 7',
      fillColor: '#6bb8d9',
      fillOpacity: 0.015,
      interactive: false,
    }).addTo(userLayer);

    const userDotIcon = L.divIcon({
      className: 'eventspot-user-pin',
      html: `<div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
        <div class="eventspot-user-pulse" style="position:absolute;width:22px;height:22px;border-radius:9999px;background:rgba(107,184,217,0.45);"></div>
        <div style="position:relative;width:12px;height:12px;border-radius:9999px;background:#6bb8d9;border:2.5px solid #06131a;box-shadow:0 0 12px rgba(107,184,217,0.9);"></div>
      </div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
    L.marker([filters.lat, filters.lon], { icon: userDotIcon, interactive: false }).addTo(userLayer);

    // Sleek grouped venue markers
    markersLayer.clearLayers();
    venueGroups.forEach((group) => {
      const isSelected = group.key === selectedVenueKey;
      const count = group.matches.length;
      const bg = isSelected ? '#6bb8d9' : 'rgba(15, 17, 22, 0.88)';
      const fg = isSelected ? '#06131a' : '#ffffff';
      const border = isSelected ? '#ffffff' : 'rgba(107, 184, 217, 0.55)';
      const countChip =
        count > 1
          ? `<span style="margin-left:5px;padding:1px 5px;border-radius:9999px;background:${
              isSelected ? 'rgba(6,19,26,0.18)' : 'rgba(107,184,217,0.22)'
            };color:${isSelected ? '#06131a' : '#6bb8d9'};font-size:10px;font-weight:700;">${count}</span>`
          : '';

      const pinIcon = L.divIcon({
        className: 'eventspot-event-pin',
        html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:4px 9px;border-radius:9999px;background:${bg};color:${fg};border:1.5px solid ${border};backdrop-filter:blur(10px);font-weight:800;font-size:11px;font-family:'Plus Jakarta Sans',sans-serif;box-shadow:0 6px 18px rgba(0,0,0,0.65);white-space:nowrap;cursor:pointer;${
          isSelected ? 'transform:scale(1.12);' : ''
        }"><span>${group.maxScore}%</span>${countChip}</div>`,
        iconSize: [count > 1 ? 64 : 46, 24],
        iconAnchor: [count > 1 ? 32 : 23, 12],
      });

      const marker = L.marker([group.lat, group.lon], { icon: pinIcon });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        setSelectedVenueKey(group.key);
        setVenueSlideIndex(0);
        map.panTo([group.lat, group.lon], { animate: true });
      });
      marker.addTo(markersLayer);
    });
  }, [venueGroups, heatPoints, filters.lat, filters.lon, filters.radiusKm, selectedVenueKey]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setView([filters.lat, filters.lon], filters.radiusKm >= 100 ? 10 : 12, {
      animate: true,
    });
  }, [filters.lat, filters.lon]);

  const handleFitEvents = () => {
    const map = mapInstanceRef.current;
    if (!map || venueGroups.length === 0) return;

    const coords: [number, number][] = venueGroups.map((v) => [v.lat, v.lon]);
    coords.push([filters.lat, filters.lon]);

    map.fitBounds(L.latLngBounds(coords), { padding: [55, 55], maxZoom: 13 });
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      onChangeLocation(
        Math.round(pos.coords.latitude * 10000) / 10000,
        Math.round(pos.coords.longitude * 10000) / 10000
      );
    });
  };

  return (
    <div className="space-y-4">
      {/* Clean Header (unified map — no technical jargon) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Mappa concerti <span className="text-accent-primary">live</span>
          </h1>
          <p className="text-xs sm:text-sm text-text-secondary mt-0.5">
            Densità degli eventi e affinità con i tuoi gusti entro {filters.radiusKm} km.
          </p>
        </div>

        <span className="text-xs text-text-muted">
          {matches.length} concerti in {venueGroups.length} locali
        </span>
      </div>

      {/* Interactive Map Stage */}
      <div className="relative w-full h-[64vh] min-h-[460px] max-h-[700px] rounded-3xl overflow-hidden border border-white/10 ring-1 ring-white/5 shadow-popover bg-[#08090b]">
        {/* Top Floating Controls Dock */}
        <div className="absolute top-3.5 left-3.5 right-3.5 z-[350] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto p-1 rounded-full bg-[#0e1015]/80 backdrop-blur-2xl border border-white/10 shadow-card">
            <button
              onClick={handleLocateMe}
              className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-full hover:bg-white/10 text-xs font-semibold text-white transition-colors"
            >
              <Navigation className="w-3.5 h-3.5 text-accent-primary" />
              <span>GPS</span>
            </button>

            {QUICK_CITIES.map((city) => {
              const active =
                Math.abs(filters.lat - city.lat) < 0.05 &&
                Math.abs(filters.lon - city.lon) < 0.05;
              return (
                <button
                  key={city.name}
                  onClick={() => onChangeLocation(city.lat, city.lon)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-accent-primary text-on-accent font-bold shadow-subtle'
                      : 'text-text-secondary hover:text-white hover:bg-white/5'
                  }`}
                >
                  {city.name}
                </button>
              );
            })}
          </div>

          <button
            onClick={handleFitEvents}
            disabled={venueGroups.length === 0}
            className="pointer-events-auto inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-full bg-[#0e1015]/80 hover:bg-[#161920] backdrop-blur-2xl border border-white/10 text-xs font-semibold text-white shadow-card disabled:opacity-40 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5 text-accent-primary" />
            <span>Adatta vista</span>
          </button>
        </div>

        {/* Leaflet Container */}
        <div ref={mapContainerRef} className="w-full h-full z-10" />

        {/* Subtle Inner Edge Vignette for seamless OLED blend */}
        <div className="pointer-events-none absolute inset-0 z-[260] shadow-[inset_0_0_48px_rgba(0,0,0,0.55)]" />

        {/* Loading Overlay */}
        {loading && (
          <div className="absolute inset-0 z-[360] bg-black/45 backdrop-blur-[2px] flex items-center justify-center pointer-events-none">
            <div className="px-4 py-2 rounded-full bg-card border border-border-active text-xs font-semibold text-accent-primary shadow-popover">
              Aggiornamento mappa...
            </div>
          </div>
        )}

        {/* Unified Thermal Legend Pill */}
        {!activeMatch && (
          <div className="absolute bottom-4 left-3.5 z-[350] bg-[#0e1015]/85 backdrop-blur-2xl border border-white/10 rounded-2xl px-3.5 py-2.5 text-[11px] space-y-1.5 shadow-card pointer-events-auto">
            <div className="flex items-center justify-between gap-4 font-semibold text-white">
              <span>Densità e affinità</span>
              <span className="text-text-muted">{venueGroups.length} locali</span>
            </div>
            <div className="w-40 h-2 rounded-full bg-gradient-to-r from-[#38bdf8] via-[#6bb8d9] via-[#fbbf24] to-[#f43f5e]" />
            <div className="flex justify-between text-[10px] text-text-muted">
              <span>Bassa</span>
              <span>Media</span>
              <span>Hotspot</span>
            </div>
          </div>
        )}

        {/* Floating Bottom Event Sheet when a Venue Pin is clicked */}
        {selectedVenue && activeMatch && (
          <div className="absolute bottom-3.5 left-3.5 right-3.5 sm:right-auto sm:w-[400px] z-[400] bg-[#101216]/92 backdrop-blur-2xl border border-white/15 rounded-2xl p-4 shadow-popover space-y-3 overflow-hidden">
            {/* Multi-concert venue switcher when the venue hosts more than 1 show */}
            {selectedVenue.matches.length > 1 && (
              <div className="flex items-center justify-between pb-2 border-b border-white/10 text-[11px]">
                <span className="font-semibold text-accent-primary">
                  {selectedVenue.matches.length} concerti in questo locale
                </span>
                <div className="flex items-center space-x-1.5">
                  <button
                    onClick={() =>
                      setVenueSlideIndex(
                        (i) => (i - 1 + selectedVenue.matches.length) % selectedVenue.matches.length
                      )
                    }
                    className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white"
                    aria-label="Concerto precedente"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-text-secondary">
                    {venueSlideIndex + 1}/{selectedVenue.matches.length}
                  </span>
                  <button
                    onClick={() =>
                      setVenueSlideIndex((i) => (i + 1) % selectedVenue.matches.length)
                    }
                    className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white"
                    aria-label="Concerto successivo"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center space-x-3 min-w-0">
                <img
                  src={
                    activeMatch.event.imageUrl ||
                    'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?w=800&q=80'
                  }
                  alt={activeMatch.event.name}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src =
                      'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?w=800&q=80';
                  }}
                  className="w-14 h-14 rounded-xl object-cover flex-shrink-0 bg-card-subtle ring-1 ring-white/10"
                />
                <div className="min-w-0">
                  <div className="flex items-center space-x-2 mb-0.5">
                    <span className="px-2 py-0.5 rounded-full bg-accent-primary text-on-accent text-[11px] font-extrabold">
                      {activeMatch.score}% per te
                    </span>
                    <span className="text-[11px] text-text-muted flex items-center space-x-1">
                      <MapPin className="w-3 h-3 text-accent-primary" />
                      <span>{activeMatch.distanceKm} km</span>
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-white truncate">
                    {activeMatch.event.name}
                  </h4>
                  <p className="text-xs text-text-secondary truncate">
                    {activeMatch.event.venue.name}, {activeMatch.event.venue.city}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setSelectedVenueKey(null)}
                className="p-1.5 rounded-full bg-white/10 text-text-secondary hover:text-white flex-shrink-0"
                aria-label="Chiudi anteprima"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-text-secondary">
              <span className="inline-flex items-center space-x-1">
                <Calendar className="w-3.5 h-3.5 text-accent-primary" />
                <span>
                  {new Date(activeMatch.event.startDateTime).toLocaleDateString('it-IT', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </span>
              <span className="inline-flex items-center space-x-1">
                {activeMatch.event.venue.isOutdoor ? (
                  <>
                    <Sun className="w-3.5 h-3.5 text-accent-amber" />
                    <span>All'aperto</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-accent-primary" />
                    <span>Al coperto</span>
                  </>
                )}
              </span>
            </div>

            <p className="text-xs text-text-secondary line-clamp-2 bg-white/5 rounded-xl px-3 py-2">
              {activeMatch.naturalLanguageReason}
            </p>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                onClick={() => onToggleFavorite(activeMatch)}
                className={`p-2 rounded-full border transition-colors ${
                  isFavorite(activeMatch.event.id)
                    ? 'bg-accent-rose border-accent-rose text-white'
                    : 'bg-card-subtle border-border-subtle text-white hover:border-border-active'
                }`}
                aria-label="Salva nei preferiti"
              >
                <Heart
                  className={`w-4 h-4 ${isFavorite(activeMatch.event.id) ? 'fill-current' : ''}`}
                />
              </button>

              <div className="flex items-center space-x-2">
                <button
                  onClick={() => onSelectEvent(activeMatch)}
                  className="px-3.5 py-1.5 rounded-full bg-card-subtle hover:bg-[#25282e] border border-border-subtle text-xs font-semibold text-white"
                >
                  Dettagli
                </button>
                <a
                  href={activeMatch.event.ticketUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1 px-4 py-1.5 rounded-full bg-accent-primary hover:bg-accent-primary-hover text-on-accent font-bold text-xs"
                >
                  <span>Biglietti</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
