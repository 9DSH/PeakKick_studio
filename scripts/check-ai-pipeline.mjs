import assert from 'node:assert/strict';
import { formationSlots } from '../src/simulation.js';
import { applyAuthoritativeScores, buildDirectorMoments, generateMatch } from '../src/ai/pipeline.js';
import { validateMomentScript } from '../src/ai/director.js';
import { validateFrames } from '../src/roleZones.js';

const slots = formationSlots('4-3-3');
const players = (team) => slots.map((slot, index) => ({
  role: slot.role, row: slot.row, col: slot.col, grid: `${slot.row}:${slot.col}`,
  name: `${team} player ${index}`, surname: `Surname${index}`, n: index + 1
}));
const makeMatch = () => ({
  source: { id: 'fixture' },
  match: { id: 'fixture' },
  meta: {
    initialPassCount: 3, initialSequenceSeconds: 3,
    ai: { model: 'test-model', maxRetries: 0, timeoutSec: 10 }
  },
  teams: {
    A: {
      name: 'Home', formation: '4-3-3',
      players: [...players('A'), { role: 'FWD', row: 4, col: 1, grid: '4:1', name: 'A substitute', n: 12, bench: true }],
      stats: { full: { poss: 61, shots: 8, sot: 4, big: 3 } }
    },
    B: { name: 'Away', formation: '4-3-3', players: players('B'), stats: { full: { poss: 39, shots: 5, sot: 2, big: 1 } } }
  },
  events: [
    { id: 's1', kind: 'sub', m: 35, h: 1, team: 'A', player: 'A8', incoming: 'A11',
      swaps: [{ k: 'A', o: 'A8', i: 'A11', m: 35 }] },
    { id: 'c1', kind: 'card', m: 50, h: 1, team: 'A', player: 'A5', red: false },
    { id: 'g1', kind: 'goal', m: 60, h: 2, team: 'A', player: 'A10', scorer: 'A10', assister: 'A9', outcome: 'goal', score: [1, 0] }
  ],
  narration: [{
    id: 'n1', minute: 60, side: 'home', text: 'A quick attacking combination.',
    params: { sequence: ['A1', 'A3', 'A9'], outcome: 'goal' }
  }],
  kfs: [{
    id: 1, t: 0, minute: 0, sw: false, half: 1, field: 'full', lineupStart: true,
    A: [...slots.map((slot) => [...slot.ownHalfPos]), [34, -6]],
    B: slots.map((slot) => [68 - slot.ownHalfPos[0], 105 - slot.ownHalfPos[1]]),
    ball: [34, 52.5], score: [0, 0], comment: { type: 'info', text: 'Starting lineups' }
  }]
});

function scriptFor(moment) {
  const side = moment.side === 'neutral' ? 'A' : moment.side;
  const actions = [];
  if (moment.momentType === 'opening' || moment.momentType === 'quiet') {
    const ids = [1, 2, 3, 4].map((index) => `${side}${index}`);
    for (let index = 0; index < 3; index++) {
      actions.push({ type: 'pass', from: ids[index], to: ids[index + 1], lane: 'center', tempo: 'measured' });
    }
  } else if (moment.apiFact?.kind === 'goal' && moment.apiFact.outcome === 'goal') {
    actions.push(
      { type: 'pass', from: 'A1', to: 'A3', lane: 'left', tempo: 'normal' },
      { type: 'pass', from: 'A3', to: 'A9', lane: 'center', tempo: 'normal' },
      { type: 'pass', from: 'A9', to: 'A10', lane: 'right', tempo: 'fast' },
      { type: 'shot', from: 'A10', to: 'goal', lane: 'center', tempo: 'fast' }
    );
  }
  return {
    momentType: moment.momentType, side, actions,
    outcome: moment.apiFact ? moment.apiFact.outcome || moment.apiFact.kind :
      moment.narration?.params?.outcome || null
  };
}

const D = makeMatch();
const moments = buildDirectorMoments(D);
assert.equal(moments.filter((moment) => moment.event?.id === 'g1').length, 1,
  'API goals and matching narration form one director moment');
assert.equal(moments.find((moment) => moment.event?.id === 'g1').narration.params.sequence[1], 'A3',
  'narration parameters are available to the matching event');
assert.equal(moments.find((moment) => moment.event?.id === 'c1').half, 1,
  'explicit API half wins over stoppage-time minute inference');

const requestLog = [];
globalThis.fetch = async (_url, options) => {
  const request = JSON.parse(options.body);
  const input = JSON.parse(request.messages[1].content);
  requestLog.push(request);
  const scripts = input.moments.map(scriptFor);
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ scripts }) } }],
    usage: { total_tokens: 12 }
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const progress = [];
const project = await generateMatch(D, {}, (state) => progress.push(state));
assert.ok(requestLog.length > 0, 'match director requests action-only scripts');
assert.ok(requestLog.every((request) => request.response_format.json_schema.strict === true),
  'director requests use strict JSON schema output');
assert.ok(requestLog.every((request) => request.response_format.json_schema.schema.properties.scripts),
  'the schema requires a batch of moment scripts');
assert.equal('coordinates' in requestLog[0].response_format.json_schema.schema.properties, false,
  'the AI response schema does not accept player coordinates');
assert.equal(project.kfs.filter((frame) => frame.lineupStart && frame.half === 1).length, 1);
assert.equal(project.kfs.filter((frame) => frame.lineupStart && frame.half === 2).length, 1);
assert.equal(project.kfs.filter((frame) => frame.half === 1 && frame.comment.type === 'pass').length >= 3, true,
  'first-half opening contains completed passes');
assert.equal(project.kfs.filter((frame) => frame.half === 2 && frame.comment.type === 'pass').length >= 6, true,
  'second-half opening and goal build-up contain completed passes');
assert.ok(project.kfs.some((frame, index) => frame.idle && index > 0 &&
  frame.A.some((point, player) =>
    Math.hypot(point[0] - project.kfs[index - 1].A[player][0],
      point[1] - project.kfs[index - 1].A[player][1]) > 0.05
  )), 'players continue moving through generated idle-time keyframes');
const substitutionFrame = project.kfs.find((frame) => frame.evId === 's1');
assert.equal(substitutionFrame.subs[0].i, 'A11');
assert.ok(substitutionFrame.A[11][1] >= 0, 'API substitute enters the field at the API substitution frame');
assert.deepEqual(substitutionFrame.A[8], [65.5, 52.5], 'outgoing API player transitions to the bench');
const cardFrame = project.kfs.find((frame) => frame.evId === 'c1');
const goalFrame = project.kfs.find((frame) => frame.evId === 'g1');
assert.equal(cardFrame.half, 1, 'stoppage-time event retains its API half');
assert.equal(cardFrame.comment.type, 'yellow');
assert.equal(goalFrame.half, 2);
assert.equal(goalFrame.goalFor, 'A');
assert.equal(goalFrame.scorer, 'A10');
assert.equal(goalFrame.assister, 'A9');
assert.deepEqual(goalFrame.score, [1, 0]);
assert.equal(project.kfs.at(-1).ph, 'FT');
assert.ok(project.kfs.at(-1).t <= 60);
assert.equal(project.directorScripts.source, 'ai');
assert.ok(project.validationReport.length === 0,
  `generated project passes validation: ${JSON.stringify(project.validationReport)}`);
assert.deepEqual(validateFrames(project), [], 'inactive bench players do not produce role-zone violations');
assert.ok(progress.some((state) => state.stage === 'match-director' && state.phase === 'validating'));

const cachedCallCount = requestLog.length;
const cachedProject = await generateMatch(project);
assert.equal(requestLog.length, cachedCallCount, 'same match reuses the validated AI script cache');
assert.equal(cachedProject.directorScripts.cacheKey, project.directorScripts.cacheKey);

let retryCalls = 0;
const retryProgress = [];
globalThis.fetch = async (_url, options) => {
  const request = JSON.parse(options.body);
  const input = JSON.parse(request.messages[1].content);
  const scripts = input.moments.map(scriptFor);
  if (!input.validationErrors.length) {
    const goal = input.moments.findIndex((moment) => moment.apiFact?.kind === 'goal');
    if (goal >= 0) scripts[goal].actions.at(-1).from = 'A3';
  } else {
    retryCalls++;
  }
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ scripts }) } }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const retried = await generateMatch(makeMatch(), {}, (state) => retryProgress.push(state));
assert.equal(retryCalls, 1, 'invalid model scripts are retried once with validation feedback');
assert.ok(retryProgress.some((state) => state.phase === 'retrying'));
assert.equal(retried.directorScripts.source, 'ai');

const goalIndex = moments.findIndex((moment) => moment.event?.id === 'g1');
const invalidScript = structuredClone(project.directorScripts.scripts[goalIndex]);
invalidScript.actions[3].from = 'A3';
assert.ok(validateMomentScript(D, invalidScript, moments.find((moment) => moment.event?.id === 'g1')).length > 0,
  'director validation rejects a shot not taken by the API scorer');
const wrongSideScript = structuredClone(project.directorScripts.scripts[goalIndex]);
wrongSideScript.actions[0].from = 'B1';
wrongSideScript.actions[0].to = 'B3';
assert.ok(validateMomentScript(D, wrongSideScript, moments.find((moment) => moment.event?.id === 'g1')).length > 0,
  'director validation rejects actions assigned to the wrong side');

const scoreFrames = applyAuthoritativeScores([
  { t: 0, score: [99, 99] },
  { t: 5, apiFact: true, ev: 'goal', outcome: 'goal', goalFor: 'A', score: [1, 0] },
  { t: 6, score: [99, 99] }
]);
assert.deepEqual(scoreFrames.map((frame) => frame.score), [[0, 0], [1, 0], [1, 0]],
  'API goal scores override generated scores and carry forward');

const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(() => generateMatch(D, { signal: cancelled.signal }), { name: 'AbortError' });

globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'No API key' } }), {
  status: 401, headers: { 'Content-Type': 'application/json' }
});
const fallback = await generateMatch(makeMatch(), { maxRetries: 0 });
assert.equal(fallback.directorScripts.source, 'rule',
  'API failures are reported through rule-based director cache metadata');
assert.ok(fallback.directorScripts.scripts.length >= 4);
const fallbackMoments = buildDirectorMoments(makeMatch());
const fallbackQuietMoments = fallbackMoments.filter((moment) => moment.momentType === 'quiet');
assert.ok(fallbackQuietMoments.length > 0, 'match director inserts quiet-play moments between API events');
fallbackQuietMoments.forEach((moment) => {
  const index = fallbackMoments.findIndex((item) => item.key === moment.key);
  assert.ok(fallback.directorScripts.scripts[index].actions.filter((action) => action.type === 'pass').length >= 3,
    'rule fallback keeps quiet-play segments active with completed passes');
});
assert.ok(fallback.kfs.some((frame) => frame.evId === 'g1' && frame.goalFor === 'A'),
  'rule-based fallback still writes the authoritative API goal frame');
console.log('AI director pipeline checks passed without network access.');
