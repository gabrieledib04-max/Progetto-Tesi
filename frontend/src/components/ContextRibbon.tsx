import React from 'react';
import {
  CloudOff,
  CloudRain,
  Sun,
  Clock,
  Radio,
  Zap,
  Compass,
} from 'lucide-react';
import { MatchesResponse } from '@eventspot/shared';

interface ContextRibbonProps {
  data?: MatchesResponse | null;
  loading: boolean;
}

export const ContextRibbon: React.FC<ContextRibbonProps> = ({
  data,
  loading,
}) => {
  if (loading && !data) {
    return (
      <div className="bg-card border border-border-subtle rounded-2xl p-5 animate-pulse">
        <div className="h-4 bg-card-subtle rounded w-1/4 mb-3" />
        <div className="h-6 bg-card-subtle rounded w-3/4" />
      </div>
    );
  }

  if (!data) return null;

  const isPersonalized = data.meta.scoringMode !== 'spatio_temporal_fallback';
  const weather = data.contextSummary.weather;
  const timeSlot = data.contextSummary.timeSlot;
  const sessionTags = data.contextSummary.sessionTags || [];

  const dayNames = [
    'Domenica',
    'Lunedì',
    'Martedì',
    'Mercoledì',
    'Giovedì',
    'Venerdì',
    'Sabato',
  ];
  const dayName = dayNames[timeSlot.dayOfWeek] || 'Oggi';

  return (
    <section className="bg-card border border-border-subtle rounded-2xl p-4 sm:p-5 shadow-card">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        {/* Left: Status & Count */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                isPersonalized
                  ? 'bg-accent-primary/15 text-accent-primary border border-accent-primary/30'
                  : 'bg-card-subtle text-text-secondary border border-border-subtle'
              }`}
            >
              {isPersonalized ? (
                <>
                  <Zap className="w-3.5 h-3.5" />
                  <span>Personalizzato su Spotify</span>
                </>
              ) : (
                <>
                  <Compass className="w-3.5 h-3.5 text-accent-primary" />
                  <span>Eventi vicino a te</span>
                </>
              )}
            </span>

            <span className="text-xs text-text-muted">
              {data.meta.totalMatches} concerti disponibili
            </span>
          </div>

          <h2 className="text-base sm:text-lg font-bold text-white">
            Intorno a te adesso
          </h2>
        </div>

        {/* Right: Sensors */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          {/* Weather */}
          <div className="bg-card-subtle border border-border-subtle rounded-xl p-2.5 flex items-center space-x-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                weather.isAdverse
                  ? 'bg-accent-rose/15 text-accent-rose'
                  : 'bg-accent-primary/15 text-accent-primary'
              }`}
            >
              {weather.tempC === null ? (
                <CloudOff className="w-4 h-4" />
              ) : weather.isAdverse ? (
                <CloudRain className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-white truncate">
                {weather.tempC === null ? 'Non disponibile' : `${weather.tempC} °C`}
              </div>
              <div className="text-text-muted truncate">
                {weather.tempC === null ? 'Meteo attuale' : weather.description}
              </div>
            </div>
          </div>

          {/* Time Slot */}
          <div className="bg-card-subtle border border-border-subtle rounded-xl p-2.5 flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-accent-sky/15 text-accent-sky flex items-center justify-center flex-shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-white truncate">
                {dayName} {timeSlot.hourOfDay.toString().padStart(2, '0')}:00
              </div>
              <div className="text-text-muted truncate">
                {timeSlot.isWeekend ? 'Weekend' : 'Infrasettimanale'}
                {timeSlot.isEvening ? ' serale' : ''}
              </div>
            </div>
          </div>

          {/* Spatial Scope */}
          <div className="col-span-2 sm:col-span-1 bg-card-subtle border border-border-subtle rounded-xl p-2.5 flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-accent-emerald/15 text-accent-emerald flex items-center justify-center flex-shrink-0">
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-white truncate">
                Raggio {data.meta.searchContext.radiusKm} km
              </div>
              <div className="text-text-muted truncate">
                {data.meta.searchContext.lat.toFixed(2)}, {data.meta.searchContext.lon.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {data.meta.isEventsCacheStale && (
        <p role="status" className="mt-3 text-sm text-accent-amber">Catalogo in cache. Orari e disponibilità potrebbero essere cambiati.</p>
      )}

      {/* Musical Footprint */}
      <div className="mt-4 pt-3.5 border-t border-border-subtle flex flex-wrap items-center gap-2">
        <span className="text-xs text-text-muted flex items-center space-x-1.5 font-medium mr-1">
          <Radio className="w-3.5 h-3.5 text-accent-primary" />
          <span>Dai tuoi ascolti recenti:</span>
        </span>

        {sessionTags.length > 0 ? (
          sessionTags.slice(0, 6).map((tag, idx) => (
            <span
              key={idx}
              className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-card-subtle text-text-primary text-xs border border-border-subtle"
            >
              <span className="font-medium capitalize">{tag.name}</span>
            </span>
          ))
        ) : (
          <span className="text-xs text-text-muted">
            Nessun genere recente disponibile. Gli eventi sono ordinati usando il contesto locale.
          </span>
        )}
      </div>
    </section>
  );
};
