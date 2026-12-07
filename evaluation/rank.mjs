import { readFileSync } from 'node:fs';
import { scoringEngine } from '../services/recommendation-service/dist/engine/scoring.js';
import { computeSemanticSimilarity } from '../services/recommendation-service/dist/engine/semantic.js';
import { config } from '../services/recommendation-service/dist/config.js';

const dataset = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const NativeDate = Date;
const weights = { ...config.weights };
const fallback = { ...config.fallbackWeights };
const variants = {
  full: null, without_music: 'sessionSemantic', without_time: 'timeCongruence',
  without_distance: 'spatialDecay', without_weather: 'weatherCompatibility',
};
const rankings = [];
for (const query of dataset.queries) {
  const timestamp = NativeDate.parse(query.now);
  if (!Number.isFinite(timestamp)) throw Error('Invalid timestamp');
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [timestamp])); }
    static now() { return timestamp; }
  };
  const candidates = dataset.events.filter(event => query.candidateIds.includes(event.id));
  const row = { id: query.id, variants: {} };
  for (const [name, disabled] of Object.entries(variants)) {
    Object.assign(config.weights, weights);
    Object.assign(config.fallbackWeights, fallback);
    if (disabled) config.weights[disabled] = 0;
    const key = { timeCongruence: 'time', spatialDecay: 'spatial', weatherCompatibility: 'weather' }[disabled];
    if (key) config.fallbackWeights[key] = 0;
    row.variants[name] = scoringEngine.rankEvents(query.context, candidates, 'relevance', query.radiusKm)
      .matches.map(match => match.event.id);
  }
  const eligible = new Set(row.variants.full);
  row.variants.baseline_static = candidates.filter(event => eligible.has(event.id))
    .map(event => ({ id: event.id, score: computeSemanticSimilarity(
      query.staticProfile.tags, query.staticProfile.artists, event.genres, event.artistNames,
    ) })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map(event => event.id);
  rankings.push(row);
}
globalThis.Date = NativeDate;
console.log(JSON.stringify(rankings));
