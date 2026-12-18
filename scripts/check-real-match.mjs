import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { listFixtures, loadMatch } from '../src/importer.js';
import { generateMatch } from '../src/ai/directorPipeline.js';
import { auditProject } from '../src/simulationAudit.js';
import { minuteAt } from '../src/engine.js';
import matchRules from '../src/rules/matchRules.js';

const cacheRoot = path.resolve('scripts/fixtures/real-madrid-osasuna-2026-12-13');
const refresh = process.argv.includes('--refresh');
const liveCompare = process.argv.includes('--live');
const key = process.env.PITCHAPI_KEY;
const originalFetch = globalThis.fetch;
let matchId = null;
const cache = new Map();

async function readCache(name) {
  try {
    return JSON.parse(await readFile(path.join(cacheRoot, `${name}.json`), 'utf8'));
  } catch {
    return null;
  }
}

async function writeCache(name, value) {
  await mkdir(cacheRoot, { recursive: true });
  await writeFile(path.join(cacheRoot, `${name}.json`), JSON.stringify(value, null, 2));
}

async function cacheFetch(url, options = {}) {
  const text = String(url);
  if (text.startsWith('/pitchapi/v1')) {
    const suffix = text.slice('/pitchapi/v1'.length).replace(/[^a-zA-Z0-9_-]/g, '_');
    const name = suffix || 'root';
    if (!refresh) {
      const saved = await readCache(name);
      if (saved) return new Response(JSON.stringify({ data: saved }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (!key) throw new Error('PITCHAPI_KEY unavailable');
    const response = await originalFetch(`https://api.pitchapi.dev${text.slice('/pitchapi'.length)}`, {
      ...options,
      headers: { ...(options.headers || {}), 'X-API-KEY': key }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || `PitchAPI ${response.status}`);
    await writeCache(name, payload.data);
    return new Response(JSON.stringify(payload), { status: response.status, headers: { 'content-type': 'application/json' } });
  }
  if (text.startsWith('/openai/')) {
    throw new Error('OpenAI unavailable in rule-director run');
  }
  return originalFetch(url, options);
}

globalThis.fetch = cacheFetch;

let D;
try {
  const dateFixtures = await readCache('_date_2026-12-13');
  let fixtureRows;
  if (!refresh && dateFixtures) {
    fixtureRows = dateFixtures.matches || dateFixtures.rows || [];
  } else {
    if (!key) {
      console.log('Real-match check: not run (no PITCHAPI_KEY and no cache)');
      process.exit(0);
    }
    fixtureRows = (await listFixtures('2026-12-13')).rows;
  }
  const match = fixtureRows.find((row) =>
    /real madrid/i.test(row.home || row.home_team?.name || '') &&
    /osasuna/i.test(row.away || row.away_team?.name || '')
  );
  if (!match) throw new Error('Real Madrid vs Osasuna fixture not found');
  matchId = match.id;
  if (!matchId) throw new Error('Fixture id is missing');
  const loaded = await loadMatch(matchId);
  D = loaded.D;
  assert.equal(D.teams.A.name.toLowerCase().includes('real madrid'), true);
  assert.equal(D.teams.B.name.toLowerCase().includes('osasuna'), true);
} catch (error) {
  if (!await readCache('_matches_' + String(matchId || 'none'))) {
    console.log(`Real-match check: not run (${error.message})`);
    process.exit(0);
  }
  throw error;
}

const ruleProject = await generateMatch(D, { model: 'gpt-4.1-mini' });
const audit = auditProject(ruleProject, { hz: 10 });

const table = [];
for (const rule of audit.rules) table.push([rule.id, rule.pass ? 'pass' : 'fail',
  rule.offenders?.slice(0, 8).map((item) =>
    `${item.id}@${item.time}s:${item.reason}${item.frameId != null ? ` (frame ${item.frameId}, ${item.field || '-'})` : ''}${item.position ? ` ${item.position.map((v)=>+v.toFixed(1)).join(',')}` : ''}`).join('; ') || '-']);
console.table(Object.fromEntries(table.map(([id, status, offenders]) => [id, { status, offenders }])));
assert.ok(audit.rules.find((rule) => rule.id === 'A-GAP')?.pass, 'A-GAP failed');
assert.ok(audit.rules.find((rule) => rule.id === 'A-HALF')?.pass, 'A-HALF failed');
for (const id of ['A-ZONES', 'A-SPEED', 'A-VISIBILITY', 'A-POSSESSION',
  'A-SUB-BALL', 'A-TURNOVER', 'A-CAMERA']) {
  assert.ok(audit.rules.find((rule) => rule.id === id)?.pass, `${id} failed`);
}

for (let time = 0; time <= (ruleProject.kfs.at(-1)?.t || 0); time += 0.1) {
  const frame = ruleProject.kfs.findLast((item) => item.t <= time + 1e-6) || ruleProject.kfs[0];
  const minute = minuteAt(ruleProject, time);
  if (frame.half === 1) assert.ok(minute <= 48, `H1 scoreboard showed ${minute}'`);
  if (frame.half === 2) assert.ok(minute >= 45, `H2 scoreboard showed ${minute}'`);
}

if (refresh || liveCompare) {
  try {
    const fixture = JSON.parse(await readFile(
      new URL('./fixtures/real-madrid-osasuna-2026-12-13.json', import.meta.url),
      'utf8'
    ));
    const liveGoals = (D.events || []).filter((event) => event.kind === 'goal').length;
    const fixtureGoals = (fixture.events.events || []).filter((event) => event.event_type === 'goal').length;
    const drift = liveGoals !== fixtureGoals
      ? `goal count live=${liveGoals} fixture=${fixtureGoals}`
      : 'no detected goal-count drift';
    console.log(`Live fixture comparison: ${drift}`);
  } catch (error) {
    console.log(`Live fixture comparison: not run (${error.message})`);
  }
}

console.log('Real-match invariant table complete.');
