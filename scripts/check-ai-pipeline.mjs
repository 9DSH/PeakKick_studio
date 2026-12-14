import assert from 'node:assert/strict';
import { applyAuthoritativeScores, generateMatch } from '../src/ai/pipeline.js';

const keeper = { role: 'GK', row: 1, col: 1, grid: '1:1', name: 'Keeper', n: 1 };
const D = {
  source: { id: 'fixture' },
  match: { id: 'fixture' },
  meta: { initialPassCount: 3, initialSequenceSeconds: 3, idleSequenceSeconds: 2, ai: { model: 'test-model', maxRetries: 0, timeoutSec: 10 } },
  teams: {
    A: {
      name: 'Home', formation: '4-3-3', players: [{ ...keeper }],
      stats: { full: { poss: 61, shots: 8, sot: 4, big: 3 } }
    },
    B: {
      name: 'Away', formation: '4-3-3', players: [{ ...keeper }],
      stats: { full: { poss: 39, shots: 5, sot: 2, big: 1 } }
    }
  },
  events: [],
  kfs: [{
    id: 1, t: 0, minute: 0, sw: false, half: 1, field: 'full', lineupStart: true,
    A: [[34, 5.5]], B: [[34, 99.5]], ball: [34, 52.5],
    comment: { type: 'info', text: 'Starting lineups' }
  }]
};

const requestLog = [];
globalThis.fetch = async (url, options) => {
  const request = JSON.parse(options.body);
  const payload = JSON.parse(request.messages[1].content);
  requestLog.push(payload);
  let frames = [];
  if (payload.task === 'opening') {
    const half = payload.chunkDetails.half;
    const sw = half === 2;
    const firstT = half === 1 ? 0.6 : 30;
    frames = Array.from({ length: 3 }, (_, index) => ({
      t: firstT + index * 0.6, minute: half === 1 ? index + 1 : 46 + index,
      field: 'full', sw, half, sl: half === 1 ? '1H' : '2H',
      score: [99, 99],
      hold: index % 2 ? 'B0' : 'A0', actor: index % 2 ? 'B0' : 'A0',
      comment: { type: 'pass', text: 'Pass' }
    }));
  }
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ frames }) } }],
    usage: { total_tokens: 12 }
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const progress = [];
const project = await generateMatch(D, {}, (state) => progress.push(state));
assert.equal(requestLog.length, 3, 'pipeline plans H1, H2, and match chunks');
assert.equal(project.kfs.filter((frame) => frame.lineupStart && frame.half === 1).length, 1);
assert.equal(project.kfs.filter((frame) => frame.lineupStart && frame.half === 2).length, 1);
assert.deepEqual(project.kfs.find((frame) => frame.lineupStart && frame.half === 1).A[0], [34, 5.5],
  'first-half opening retains the deterministic home lineup');
assert.deepEqual(project.kfs.find((frame) => frame.lineupStart && frame.half === 1).B[0], [34, 99.5],
  'first-half opening retains the deterministic away lineup');
assert.equal(project.kfs.filter((frame) => frame.half === 1 && frame.comment.type === 'pass').length, 3);
assert.equal(project.kfs.filter((frame) => frame.half === 2 && frame.comment.type === 'pass').length, 3);
assert.equal(project.kfs.at(-1).ph, 'FT');
assert.ok(project.kfs.at(-1).t <= 58.8);
for (const frame of project.kfs) {
  assert.deepEqual(frame.score, [0, 0], `generated frame ${frame.id} keeps the authoritative score`);
  for (const key of ['poss', 'shots', 'sot', 'big']) {
    assert.ok(Array.isArray(frame.stats?.[key]) && frame.stats[key].length === 2,
      `generated frame ${frame.id} has complete ${key} stats for the renderer`);
  }
}
assert.deepEqual(project.kfs.at(-1).stats, {
  poss: [61, 39], shots: [8, 5], sot: [4, 2], big: [3, 1]
}, 'full-time API statistics remain authoritative');
const scoredFrames = applyAuthoritativeScores([
  { t: 0, score: [99, 99] },
  { t: 5, apiFact: true, ev: 'goal', outcome: 'goal', goalFor: 'A', score: [1, 0] },
  { t: 6, score: [99, 99] }
]);
assert.deepEqual(scoredFrames.map((frame) => frame.score), [[0, 0], [1, 0], [1, 0]],
  'API goal scores override AI values and carry forward to later frames');
assert.deepEqual(progress.map(({ stage }) => stage), [
  'opening-first-half', 'opening-first-half',
  'opening-second-half', 'opening-second-half',
  'match-build-up', 'match-build-up', 'finalizing'
], 'generation reports each AI request, validation phase, and final assembly');
assert.deepEqual(progress.map(({ phase }) => phase), [
  'generating', 'validating', 'generating', 'validating', 'generating', 'validating', 'finalizing'
]);
assert.ok(progress.every(({ total }) => total === 4), 'progress steps use a consistent four-stage total');
assert.deepEqual(project.validationReport, []);

const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(() => generateMatch(D, { signal: cancelled.signal }), { name: 'AbortError' });
console.log('AI pipeline checks passed without network access.');
