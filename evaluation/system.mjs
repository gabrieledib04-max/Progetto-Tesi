import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

Object.assign(process.env, {
  MOCK_EXTERNAL_PROVIDERS: 'true', LOG_LEVEL: 'silent',
  MONGODB_URI: process.env.EVALUATION_MONGODB_URI || 'mongodb://127.0.0.1:27017/eventspot_evaluation',
});
const { connectIngestionDatabase, EventsCacheModel, WeatherCacheModel } =
  await import('../services/ingestion-service/dist/db/mongodb.js');
assert(await connectIngestionDatabase(), 'A real MongoDB connection is required');
const { buildIngestionApp } = await import('../services/ingestion-service/dist/server.js');
const { buildRecommendationApp } = await import('../services/recommendation-service/dist/server.js');
const ingestion = await buildIngestionApp();
const recommendation = await buildRecommendationApp();
const apps = [ingestion, recommendation];
const listen = app => app.listen({ host: '127.0.0.1', port: 0 });
const mongoose = (await import('mongoose')).default;
const stats = {};
const request = async (url, options) => {
  const started = performance.now();
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
  const body = await response.json();
  assert(response.ok, JSON.stringify(body));
  return { body, response, ms: performance.now() - started };
};
try {
  process.env.INGESTION_SERVICE_URL = await listen(ingestion);
  process.env.RECOMMENDATION_SERVICE_URL = await listen(recommendation);
  const { connectGatewayDatabase } = await import('../services/api-gateway/dist/db/mongodb.js');
  assert(await connectGatewayDatabase(), 'A real MongoDB connection is required');
  const { buildGatewayApp } = await import('../services/api-gateway/dist/server.js');
  const gateway = await buildGatewayApp();
  apps.push(gateway);
  const base = await listen(gateway);
  // Isolated evaluation database. Force cold logical caches without deleting collections.
  await EventsCacheModel.updateMany({}, { $set: { freshUntil: new Date(0), staleUntil: new Date(0) } });
  await WeatherCacheModel.updateMany({}, { $set: { fetchedAt: new Date(0) } });
  const { eventAggregatorService } = await import('../services/ingestion-service/dist/services/event-aggregator.service.js');
  const search = eventAggregatorService.searchEvents.bind(eventAggregatorService);
  let searches = 0;
  let hits = 0;
  eventAggregatorService.searchEvents = async params => {
    const result = await search(params);
    searches++;
    if (result.cacheHit) hits++;
    return result;
  };
  const query = '/v1/matches?lat=45.4642&lon=9.19&radiusKm=50&dateFrom=2026-12-01T00:00:00Z&dateTo=2026-12-31T23:59:59Z';
  stats.cold = (await request(base + query)).ms;
  const login = await request(base + '/v1/auth/mock-login', { method: 'POST' });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  const personalized = await request(base + query, { headers: { cookie } });
  assert.equal(personalized.body.meta.scoringMode, 'context_driven');
  assert(personalized.body.matches.length > 0);
  const latencies = [];
  let failures = 0;
  const started = performance.now();
  // 50 requests/s, 10 seconds, through real HTTP and three services.
  const pending = [];
  for (let i = 0; i < 500; i++) {
    const delay = started + i * 20 - performance.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    pending.push(request(base + query).then(result => latencies.push(result.ms)).catch(() => { failures++; }));
  }
  await Promise.all(pending);
  latencies.sort((a, b) => a - b);
  stats.warm = { requests: 500, failures, achievedRps: 500000 / (performance.now() - started),
    p95: latencies[Math.ceil(latencies.length * .95) - 1],
    p99: latencies[Math.ceil(latencies.length * .99) - 1] };
  const cached = await request(process.env.INGESTION_SERVICE_URL + query.replace('/v1/matches', '/internal/events/search'));
  assert(cached.body.cacheHit);
  stats.eventCacheHitCheck = true;
  stats.eventCacheHitRatio = hits / searches;
  // Simulate provider outage with a stale snapshot and a failing adapter.
  const { config } = await import('../services/ingestion-service/dist/config.js');
  await EventsCacheModel.updateMany({}, { $set: { freshUntil: new Date(0), staleUntil: new Date(Date.now() + 60000) } });
  const adapters = eventAggregatorService.adapters;
  eventAggregatorService.adapters = [{ isEnabled: () => true, fetchEvents: async () => { throw Error('Simulated outage'); } }];
  config.mockExternalProviders = false;
  // Copy the demo snapshot into the isolated live namespace solely for this fault test.
  const snapshot = await EventsCacheModel.findOne({ cacheKey: /^demo:/ }).lean();
  await EventsCacheModel.create({ ...snapshot, _id: undefined, cacheKey: snapshot.cacheKey.replace('demo:', 'live:') });
  const stale = await request(base + query);
  assert(stale.body.meta.isEventsCacheStale);
  stats.staleIfError = true;
  config.mockExternalProviders = true;
  eventAggregatorService.adapters = adapters;
  await request(base + '/v1/auth/logout', { method: 'POST', headers: { cookie } });
  assert.equal((await request(base + '/v1/auth/session', { headers: { cookie } })).body.authenticated, false);
  stats.logout = true;
  stats.environment = { node: process.version, providers: 'simulated', database: 'MongoDB', timezone: 'UTC' };
  stats.targets = { warmP95: stats.warm.p95 <= 300, warmP99: stats.warm.p99 <= 600,
    cold: stats.cold <= 3000, cache: stats.eventCacheHitRatio >= .8, errors: failures === 0 };
  writeFileSync('evaluation/results/system.json', JSON.stringify(stats, null, 2));
  console.log(JSON.stringify(stats, null, 2));
} finally {
  await Promise.all(apps.map(app => app.close()));
  await mongoose.disconnect();
}
