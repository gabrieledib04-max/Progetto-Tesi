import { NormalizedEvent, TTL_SECONDS } from '@eventspot/shared';
import { createHash } from 'node:crypto';
import { encodeGeohash } from '../utils/geohash.js';
import { SingleFlight } from '../utils/single-flight.js';
import {
  EventsCacheModel,
  inMemoryIngestionStore,
  isIngestionDbInMemory,
} from '../db/mongodb.js';
import { config } from '../config.js';
import {
  EventSourceAdapter,
  EventSearchQuery,
  calculateHaversineKm,
  DEFAULT_CONCERT_IMAGE,
} from '../adapters/event-source.interface.js';
import { ticketmasterAdapter } from '../adapters/ticketmaster.adapter.js';
import { jamBaseAdapter } from '../adapters/jambase.adapter.js';
import { musicBrainzEventsAdapter } from '../adapters/musicbrainz.adapter.js';
import { jsonLdScraperAdapter } from '../adapters/jsonld.adapter.js';
import { organizerEventsAdapter } from '../adapters/organizer.adapter.js';
import { MOCK_NORMALIZED_EVENTS } from '../adapters/mock-data.js';
import { enrichEventCovers } from '../utils/cover-image.js';

export interface SearchEventsResult {
  events: NormalizedEvent[];
  isStale: boolean;
  cacheHit: boolean;
  sourcesUsed?: string[];
}

export class EventAggregatorService {
  private singleFlight = new SingleFlight<SearchEventsResult>();
  private adapters: EventSourceAdapter[] = [
    ticketmasterAdapter,
    jamBaseAdapter,
    musicBrainzEventsAdapter,
    jsonLdScraperAdapter,
    organizerEventsAdapter,
  ];

  /**
   * Aggregates normalized live music events across all enabled providers
   * with Cache-Aside, Single-Flight, Stale-if-error & Deterministic Deduplication (FR-13)
   */
  async searchEvents(params: {
    lat: number;
    lon: number;
    radiusKm: number;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<SearchEventsResult> {
    const area = createHash('sha256').update(`${params.lat},${params.lon}`).digest('hex');
    const dateFrom = params.dateFrom || new Date().toISOString();
    const dateTo = params.dateTo || new Date(Date.now() + 30 * 86400000).toISOString();

    const dateFromDay = dateFrom.split('T')[0];
    const dateToDay = dateTo.split('T')[0];
    const catalog = config.mockExternalProviders ? 'demo' : 'live';
    const cacheKey = `${catalog}:${area}:${params.radiusKm}:${dateFromDay}:${dateToDay}`;
    const from = Date.parse(dateFrom);
    const to = Date.parse(dateTo);
    const inWindow = (event: NormalizedEvent) => {
      const start = Date.parse(event.startDateTime);
      return start >= from && start <= to;
    };

    // 1. Check Cache
    const cached = await this.getCachedEvents(cacheKey);
    const now = Date.now();

    if (cached && now <= new Date(cached.freshUntil).getTime()) {
      return {
        events: cached.events.filter(inWindow),
        isStale: false,
        cacheHit: true,
        sourcesUsed: ['cache'],
      };
    }

    // 2. Single-Flight Multi-Provider Fetch
    const result = await this.singleFlight.do(cacheKey, async () => {
      const query: EventSearchQuery = {
        lat: params.lat,
        lon: params.lon,
        radiusKm: params.radiusKm,
        dateFrom: `${dateFromDay}T00:00:00.000Z`,
        dateTo: `${dateToDay}T23:59:59.999Z`,
      };

      try {
        const collected: NormalizedEvent[] = [];
        const sourcesUsed: string[] = [];

        if (config.mockExternalProviders) {
          // Include local organizer events even in mock mode
          const orgEvents = await organizerEventsAdapter.fetchEvents(query);
          collected.push(...orgEvents, ...MOCK_NORMALIZED_EVENTS);
          sourcesUsed.push('organizer_portal', 'mock');
        } else {
          const enabled = this.adapters.filter((a) => a.isEnabled());
          const settled = await Promise.allSettled(
            enabled.map(async (adapter) => ({
              sourceId: adapter.sourceId,
              events: await adapter.fetchEvents(query),
            }))
          );

          let failedCount = 0;
          for (const outcome of settled) {
            if (outcome.status === 'fulfilled') {
              if (outcome.value.events.length > 0) {
                collected.push(...outcome.value.events);
                sourcesUsed.push(outcome.value.sourceId);
              }
            } else {
              failedCount++;
              console.warn(`[EventAggregator] Adapter failed: ${outcome.reason?.message || outcome.reason}`);
            }
          }

          // If all adapters threw errors and we have stale cache, trigger stale-if-error
          if (failedCount === enabled.length && enabled.length > 0) {
            throw new Error('All configured external event providers failed');
          }

        }

        const nearby = collected.filter(event =>
          calculateHaversineKm(query.lat, query.lon, event.venue.lat, event.venue.lon) <= query.radiusKm
        );
        const deduplicated = this.deduplicateEvents(nearby);
        const enriched = await enrichEventCovers(deduplicated, !config.mockExternalProviders);

        await this.saveCachedEvents(cacheKey, enriched);

        return {
          events: enriched,
          isStale: false,
          cacheHit: false,
          sourcesUsed,
        };
      } catch (err: any) {
        if (cached && now <= new Date(cached.staleUntil).getTime()) {
          console.warn(`[EventAggregator] Serving stale cache for ${cacheKey}: ${err.message}`);
          return {
            events: cached.events,
            isStale: true,
            cacheHit: true,
            sourcesUsed: ['stale_cache'],
          };
        }
        throw new Error(`Event providers unavailable: ${err.message}`);
      }
    });
    return { ...result, events: result.events.filter(inWindow) };
  }

  /**
   * Retrieves a single normalized event by ID across organizer portal, mock fixtures, and cache
   */
  async getEventById(eventId: string): Promise<NormalizedEvent | null> {
    const orgEvent = await organizerEventsAdapter.getEventById(eventId);
    if (orgEvent) return orgEvent;

    if (config.mockExternalProviders) {
      const mock = MOCK_NORMALIZED_EVENTS.find((e) => e.id === eventId);
      if (mock) return mock;
    }

    if (isIngestionDbInMemory()) {
      for (const [key, entry] of inMemoryIngestionStore.events) {
        if (!key.startsWith(config.mockExternalProviders ? 'demo:' : 'live:')) continue;
        const found = entry.events.find((e) => e.id === eventId);
        if (found) return found;
      }
      return null;
    }

    const doc = (await EventsCacheModel.findOne({
      cacheKey: config.mockExternalProviders ? /^demo:/ : /^live:/,
      'events.id': eventId,
    }).lean()) as any;
    if (doc) {
      const found = (doc.events as NormalizedEvent[]).find((e) => e.id === eventId);
      if (found) return found;
    }

    return null;
  }

  /**
   * Deterministic deduplication merging multi-provider records of the same live show (FR-13)
   */
  deduplicateEvents(events: NormalizedEvent[]): NormalizedEvent[] {
    const map = new Map<string, NormalizedEvent>();

    for (const ev of events) {
      const artistNorm = (ev.artistNames[0] || ev.name)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 24);
      const geo6 = encodeGeohash(ev.venue.lat, ev.venue.lon, 6);
      const day = ev.startDateTime.slice(0, 10);
      const dedupKey = `${artistNorm}|${geo6}|${day}`;

      const existing = map.get(dedupKey);
      if (!existing) {
        map.set(dedupKey, ev);
        continue;
      }

      // Merge metadata from duplicate source
      const mergedGenres = Array.from(new Set([...existing.genres, ...ev.genres]));
      const mergedArtists = Array.from(new Set([...existing.artistNames, ...ev.artistNames]));
      const mergedPrice = existing.priceRange || ev.priceRange;
      const mergedImage =
        existing.imageUrl === DEFAULT_CONCERT_IMAGE && ev.imageUrl !== DEFAULT_CONCERT_IMAGE
          ? ev.imageUrl
          : existing.imageUrl;

      map.set(dedupKey, {
        ...existing,
        artistNames: mergedArtists,
        genres: mergedGenres,
        priceRange: mergedPrice,
        priceStatus: mergedPrice ? 'AVAILABLE' : 'UNAVAILABLE',
        imageUrl: mergedImage,
      });
    }

    return Array.from(map.values());
  }

  private async getCachedEvents(cacheKey: string): Promise<any | null> {
    if (isIngestionDbInMemory()) {
      return inMemoryIngestionStore.events.get(cacheKey) || null;
    }
    return EventsCacheModel.findOne({ cacheKey }).lean();
  }

  private async saveCachedEvents(cacheKey: string, events: NormalizedEvent[]): Promise<void> {
    const freshUntil = new Date(Date.now() + TTL_SECONDS.EVENTS_FRESH * 1000);
    const staleUntil = new Date(Date.now() + TTL_SECONDS.EVENTS_STALE_MAX * 1000);

    if (isIngestionDbInMemory()) {
      inMemoryIngestionStore.events.set(cacheKey, { events, freshUntil, staleUntil });
      return;
    }

    await EventsCacheModel.findOneAndUpdate(
      { cacheKey },
      { $set: { events, freshUntil, staleUntil } },
      { upsert: true }
    );
  }
}

export const eventAggregatorService = new EventAggregatorService();
