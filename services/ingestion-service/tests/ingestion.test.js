import { buildIngestionApp } from '../dist/server.js';
import { connectIngestionDatabase } from '../dist/db/mongodb.js';
import { encodeGeohash, bucketRadius } from '../dist/utils/geohash.js';
import { eventAggregatorService } from '../dist/services/event-aggregator.service.js';

async function testIngestion() {
  console.log('🧪 Starting Ingestion Service Integration Verification...');

  // 1. Verify Geohash & Radius Bucketing
  const gh5 = encodeGeohash(45.4642, 9.1900, 5);
  const gh4 = encodeGeohash(45.4642, 9.1900, 4);
  if (!gh5 || gh5.length !== 5 || !gh4 || gh4.length !== 4) {
    throw new Error(`Geohash encoding error: gh5=${gh5}, gh4=${gh4}`);
  }
  if (bucketRadius(18) !== 25 || bucketRadius(45) !== 50 || bucketRadius(150) !== 200) {
    throw new Error('Radius bucketing error');
  }
  console.log(`✅ Geohash encoding (Milan: ${gh5}) & Radius bucketing verified`);

  await connectIngestionDatabase();
  const app = await buildIngestionApp();

  // 2. Health check
  const healthRes = await app.inject({ method: 'GET', url: '/health' });
  if (healthRes.statusCode !== 200) {
    throw new Error(`/health returned ${healthRes.statusCode}`);
  }
  console.log('✅ Health check /health: 200 OK');

  // 3. Build Context Vector
  const contextRes = await app.inject({
    method: 'POST',
    url: '/internal/context/build',
    payload: {
      sessionIdHash: 'test_session_hash_123',
      lat: 45.4642,
      lon: 9.1900,
      maxPrice: 50,
      includeUnpriced: true,
    },
  });
  if (contextRes.statusCode !== 200) {
    throw new Error(`/internal/context/build returned ${contextRes.statusCode}: ${contextRes.payload}`);
  }
  const context = JSON.parse(contextRes.payload);
  if (!context.sessionTags || context.sessionTags.length === 0) {
    throw new Error('Context sessionTags should not be empty in mock mode');
  }
  if (!context.timeSlot || typeof context.timeSlot.dayOfWeek !== 'number') {
    throw new Error('TimeSlot weekday-hour discretization missing');
  }
  if (!context.weather || typeof context.weather.isAdverse !== 'boolean') {
    throw new Error('Weather condition missing');
  }
  console.log('✅ Context build verified:');
  console.log(`   - TimeSlot: day=${context.timeSlot.dayOfWeek}, hour=${context.timeSlot.hourOfDay}, isWeekend=${context.timeSlot.isWeekend}`);
  console.log(`   - Session Tags (top 3): ${context.sessionTags.slice(0, 3).map((t) => `${t.name} (${t.weight})`).join(', ')}`);
  console.log(`   - Weather: temp=${context.weather.tempC}°C, isAdverse=${context.weather.isAdverse}`);

  // 4. Search Candidate Events
  const eventsRes = await app.inject({
    method: 'GET',
    url: '/internal/events/search?lat=45.4642&lon=9.1900&radiusKm=50&dateFrom=2026-12-01T00:00:00Z&dateTo=2026-12-31T23:59:59Z',
  });
  if (eventsRes.statusCode !== 200) {
    throw new Error(`/internal/events/search returned ${eventsRes.statusCode}`);
  }
  const eventsPayload = JSON.parse(eventsRes.payload);
  if (!eventsPayload.events || eventsPayload.events.length === 0) {
    throw new Error('Events search returned 0 events');
  }
  console.log(`✅ Candidate events search verified: ${eventsPayload.events.length} events found (cacheHit: ${eventsPayload.cacheHit})`);

  // Verify second call hits cache
  const eventsCachedRes = await app.inject({
    method: 'GET',
    url: '/internal/events/search?lat=45.4642&lon=9.1900&radiusKm=50&dateFrom=2026-12-01T00:00:00Z&dateTo=2026-12-31T23:59:59Z',
  });
  const cachedPayload = JSON.parse(eventsCachedRes.payload);
  if (!cachedPayload.cacheHit) {
    throw new Error('Second call for identical parameters should hit cache!');
  }
  console.log('✅ Events cache hit verified (cache-aside with fresh/stale TTL)');

  const narrow = await eventAggregatorService.searchEvents({ lat: 45.4642, lon: 9.19, radiusKm: 50,
    dateFrom: '2026-12-10T00:00:00Z', dateTo: '2026-12-10T19:00:00Z' });
  if (narrow.events.length) throw new Error('Date filter included a later concert');
  const evening = await eventAggregatorService.searchEvents({ lat: 45.4642, lon: 9.19, radiusKm: 50,
    dateFrom: '2026-12-10T19:00:00Z', dateTo: '2026-12-10T23:59:59Z' });
  if (!evening.cacheHit || !evening.events.some(e => e.id === 'tm_ev_milan_2')) {
    throw new Error('Cached catalog lost a concert later on the same day');
  }

  // 5. Get Single Event by ID
  const eventId = eventsPayload.events[0].id;
  const singleEventRes = await app.inject({
    method: 'GET',
    url: `/internal/events/${eventId}`,
  });
  if (singleEventRes.statusCode !== 200) {
    throw new Error(`/internal/events/${eventId} returned ${singleEventRes.statusCode}`);
  }
  const singleEvent = JSON.parse(singleEventRes.payload);
  if (singleEvent.id !== eventId) {
    throw new Error('Single event lookup returned mismatching ID');
  }
  console.log(`✅ Single event lookup verified: ${singleEvent.name} (venue: ${singleEvent.venue.name}, outdoor: ${singleEvent.venue.isOutdoor})`);

  // 6. Verify Multi-Provider Deterministic Deduplication (FR-13)
  const deduped = eventAggregatorService.deduplicateEvents([
    {
      id: 'mb_dup_1',
      name: 'Indie Club Live',
      artistNames: ['Calcutta'],
      genres: ['it-pop'],
      startDateTime: '2026-12-15T21:00:00Z',
      venue: { name: 'Eremo Club', city: 'Molfetta', country: 'IT', lat: 41.1869, lon: 16.6186, isOutdoor: false },
      priceStatus: 'UNAVAILABLE',
      ticketUrl: 'https://musicbrainz.org/event/1',
      imageUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?auto=format&fit=crop&w=1200&q=80',
    },
    {
      id: 'jb_dup_1',
      name: 'Calcutta Tour',
      artistNames: ['Calcutta', 'Gazzelle'],
      genres: ['indie pop italiano'],
      startDateTime: '2026-12-15T21:30:00Z',
      venue: { name: 'Eremo Club', city: 'Molfetta', country: 'IT', lat: 41.18691, lon: 16.61861, isOutdoor: false },
      priceRange: { min: 22, max: 30, currency: 'EUR' },
      priceStatus: 'AVAILABLE',
      ticketUrl: 'https://jambase.com/1',
      imageUrl: 'https://example.com/poster.jpg',
    },
  ]);
  if (
    deduped.length !== 1 ||
    !deduped[0].genres.includes('it-pop') ||
    !deduped[0].genres.includes('indie pop italiano') ||
    deduped[0].priceRange?.min !== 22
  ) {
    throw new Error(`Multi-provider deduplication failed: ${JSON.stringify(deduped)}`);
  }
  console.log('✅ Multi-provider deterministic deduplication verified (merged genres + priceRange)');

  // 7. Verify Organizer Portal Submission (FR-13)
  const orgRes = await app.inject({
    method: 'POST',
    url: '/internal/events/organizer',
    payload: {
      name: 'PoliBa Indie Acoustic Night',
      artistNames: ['Nuovi Talenti Bari'],
      genres: ['indie rock', 'acoustic'],
      startDateTime: new Date(Date.now() + 3 * 86400000).toISOString(),
      venueName: 'Auditorium Campus Bari',
      city: 'Bari',
      lat: 41.1092,
      lon: 16.8789,
      isOutdoor: false,
      priceMin: 10,
      priceMax: 15,
    },
  });
  if (orgRes.statusCode !== 201) {
    throw new Error(`/internal/events/organizer returned ${orgRes.statusCode}: ${orgRes.payload}`);
  }
  const orgCreated = JSON.parse(orgRes.payload);
  const orgLookupRes = await app.inject({
    method: 'GET',
    url: `/internal/events/${orgCreated.event.id}`,
  });
  if (orgLookupRes.statusCode !== 200) {
    throw new Error('Organizer-submitted event not found via /internal/events/:id');
  }
  console.log(`✅ Organizer Portal submission & lookup verified: ${orgCreated.event.id}`);

  // 8. Purge session context cache
  const purgeRes = await app.inject({
    method: 'DELETE',
    url: '/internal/context/cache/test_session_hash_123',
  });
  if (purgeRes.statusCode !== 200) {
    throw new Error(`/internal/context/cache returned ${purgeRes.statusCode}`);
  }
  console.log('✅ Session context cache purge verified (GDPR Right to Erasure)');

  console.log('\n🎉 ALL INGESTION SERVICE TESTS PASSED SUCCESSFULLY!');
  process.exit(0);
}

testIngestion().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
