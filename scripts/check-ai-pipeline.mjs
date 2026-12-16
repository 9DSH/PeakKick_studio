import assert from 'node:assert/strict';
import { formationSlots } from '../src/simulation.js';
import { applyAuthoritativeScores, buildDirectorMoments, generateMatch } from '../src/ai/pipeline.js';
import { validateMomentScript } from '../src/ai/director.js';
import { validateFrames } from '../src/roleZones.js';
import { setEvents } from '../src/events.js';
import { shouldShowGoalTrail } from '../src/engine.js';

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
    const previousHolder = moment.previousEndingPossession?.[0] === side &&
      moment.activePlayers.includes(moment.previousEndingPossession)
      ? moment.previousEndingPossession : ids[0];
    let startIndex = Math.max(0, ids.indexOf(previousHolder));
    let from = previousHolder;
    for (let index = 0; index < 3; index++) {
      const receiver = ids[(startIndex + 1) % ids.length];
      actions.push({ type: 'pass', from, to: receiver, lane: 'center', tempo: 'measured' });
      from = receiver;
      startIndex = (startIndex + 1) % ids.length;
    }
  } else if (moment.apiFact?.kind === 'goal' && moment.apiFact.outcome === 'goal') {
    if (moment.apiFact.penalty) {
      actions.push({ type: 'shot', from: moment.apiFact.player, to: 'goal', lane: 'center', tempo: 'fast' });
    } else {
      actions.push(
        { type: 'pass', from: 'A1', to: 'A3', lane: 'left', tempo: 'normal' },
        { type: 'pass', from: 'A3', to: 'A9', lane: 'center', tempo: 'normal' },
        { type: 'pass', from: 'A9', to: 'A10', lane: 'right', tempo: 'fast' },
        { type: 'shot', from: 'A10', to: 'goal', lane: 'center', tempo: 'fast' }
      );
    }
  }
  return {
    momentType: moment.momentType, side, actions,
    outcome: moment.apiFact ? moment.apiFact.outcome || moment.apiFact.kind :
      moment.narration?.params?.outcome || null
  };
}

function scriptEndingPossession(script) {
  const action = script.actions.at(-1);
  if (!action) return null;
  if (action.type === 'pass' || action.type === 'cross' ||
      action.type === 'take' && /^[AB]\d+$/.test(action.to || '')) return action.to;
  if (['run', 'take', 'tackle', 'save'].includes(action.type)) return action.from;
  return null;
}

function scriptsForBatch(input) {
  let previous = input.previousMomentScripts.at(-1) || null;
  return input.moments.map((moment) => {
    const continues = previous && !previous.apiEvent &&
      previous.half === moment.half && previous.side === moment.side &&
      moment.momentType !== 'opening' && !moment.apiFact;
    const script = scriptFor({
      ...moment,
      previousEndingPossession: continues ? previous.endingPossession : null
    });
    previous = {
      half: moment.half,
      side: moment.side,
      apiEvent: !!moment.apiFact,
      endingPossession: scriptEndingPossession(script),
      script
    };
    return script;
  });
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
const promptLog = [];
globalThis.fetch = async (_url, options) => {
  const request = JSON.parse(options.body);
  const input = JSON.parse(request.messages[1].content);
  requestLog.push(request);
  promptLog.push(input);
  const scripts = scriptsForBatch(input);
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
assert.equal('score' in requestLog[0].response_format.json_schema.schema.properties, false,
  'the AI response schema cannot invent or override the API score');
assert.ok(promptLog.some((input) => input.previousMomentScripts.length &&
  input.previousMomentScripts.at(-1).endingPossession),
  'later director batches receive keyed prior scripts and their ending possession');
const goalPrompt = promptLog.flatMap((input) => input.moments)
  .find((moment) => moment.key === 'api-g1');
assert.ok(goalPrompt.activePlayers.includes('A11') && !goalPrompt.activePlayers.includes('A8'),
  'moment context reflects API substitutions when listing active players');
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
assert.equal(goalFrame.field, 'home', 'scored goals use the defending goal camera in the second half');
assert.equal(goalFrame.goalFor, 'A');
assert.equal(goalFrame.scorer, 'A10');
assert.equal(goalFrame.assister, 'A9');
assert.deepEqual(goalFrame.score, [1, 0]);
assert.deepEqual(goalFrame.ball, [34, -4.5], 'goal ball travels farther inside the goal');
assert.equal(shouldShowGoalTrail(project, goalFrame.t), false, 'goal trail is hidden once the ball reaches the goal');

const trailTimeline = {
  meta: { fit: 'stretch' }, teams: { A: { players: [] }, B: { players: [] } },
  kfs: [
    { t: 0, sw: false, ball: [34, 102] },
    { t: 1, sw: false, shot: true, comment: { type: 'shot' }, ball: [34, 104] },
    { t: 2, sw: false, goalFor: 'A', comment: { type: 'goal' }, ball: [34, 109.5] }
  ]
};
assert.equal(shouldShowGoalTrail(trailTimeline, 0.5), true, 'goal trail remains visible before the ball crosses the goal line');
assert.equal(shouldShowGoalTrail(trailTimeline, 1.9), false, 'goal trail switches off after the ball crosses the goal line');
assert.equal(project.kfs.at(-1).ph, 'FT');
assert.ok(project.kfs.at(-1).t > 60, 'uncapped match timelines extend beyond 60 seconds');
assert.equal(project.meta.replayLimit.enabled, false, 'the replay cap is disabled by default');
assert.equal(project.directorScripts.source, 'ai');
assert.ok(project.validationReport.length === 0,
  `generated project passes validation: ${JSON.stringify(project.validationReport)}`);
assert.deepEqual(validateFrames(project), [], 'inactive bench players do not produce role-zone violations');
assert.ok(progress.some((state) => state.stage === 'match-director' && state.phase === 'validating'));

const cachedCallCount = requestLog.length;
const cachedProject = await generateMatch(project);
assert.equal(requestLog.length, cachedCallCount, 'same match reuses the validated AI script cache');
assert.equal(cachedProject.directorScripts.cacheKey, project.directorScripts.cacheKey);
const cappedProject = await generateMatch(cachedProject, {
  replayLimit: { enabled: true, seconds: 60 }
});
assert.equal(requestLog.length, cachedCallCount, 'replay limiting reuses scripts without another AI request');
assert.equal(cappedProject.meta.replayLimit.enabled, true);
assert.ok(cappedProject.meta.replayLimit.dropped.length > 0,
  'replay limiting reports moments removed to fit the selected length');
assert.ok(cappedProject.kfs.some((frame) => frame.evId === 'g1'),
  'replay limiting preserves API-confirmed goals');
assert.ok(cappedProject.validationReport.length === 0,
  `replay-limited timelines pass validation: ${JSON.stringify(cappedProject.validationReport)}`);

const toggledProject = structuredClone(cachedProject);
const toggleMessage = setEvents(toggledProject, 'card', false);
assert.match(toggleMessage, /cached timeline was rebuilt without an AI request/);
assert.equal(toggledProject.kfs.some((frame) => frame.evId === 'c1'), false,
  'card switches rebuild generated timelines from cached scripts');
setEvents(toggledProject, 'card', true);
assert.equal(toggledProject.kfs.some((frame) => frame.evId === 'c1'), true,
  'card switches restore the API event from cached scripts');
assert.equal(requestLog.length, cachedCallCount, 'event switches never request new AI scripts');

const halfTimeMatch = makeMatch();
halfTimeMatch.events[0].m = 45;
const halfTimeProject = await generateMatch(halfTimeMatch, { maxRetries: 0 });
const secondHalfLineup = halfTimeProject.kfs.find((frame) => frame.lineupStart && frame.half === 2);
assert.ok(secondHalfLineup.htSubs?.some((swap) => swap.i === 'A11'),
  'an exact-45 substitution is applied silently at the half-time lineup');
assert.equal(halfTimeProject.kfs.some((frame) => frame.evId === 's1'), false,
  'half-time substitutions do not create an extra first-half event frame');
assert.ok(halfTimeProject.validationReport.length === 0,
  `half-time substitutions preserve roster validation: ${JSON.stringify(halfTimeProject.validationReport)}`);

const penaltyMatch = makeMatch();
penaltyMatch.events.push({
  id: 'p1', kind: 'goal', m: 70, h: 2, team: 'B', player: 'B10',
  scorer: 'B10', outcome: 'goal', penalty: true, score: [1, 1]
});
const penaltyProject = await generateMatch(penaltyMatch, { maxRetries: 0 });
const penaltyFrames = penaltyProject.kfs.filter((frame) => frame.momentId === 'api-p1');
assert.ok(penaltyFrames.some((frame) => frame.preset?.id === 'penalty'),
  'API penalties are written using the existing penalty set-piece preset');
assert.ok(penaltyFrames.some((frame) => frame.evId === 'p1' && frame.goalFor === 'B'),
  'the penalty template retains the authoritative API goal fact');
assert.ok(penaltyProject.validationReport.length === 0,
  `penalty sequences pass timeline validation: ${JSON.stringify(penaltyProject.validationReport)}`);

const redCardMatch = makeMatch();
redCardMatch.events.push({
  id: 'r1', kind: 'card', m: 55, h: 2, team: 'B', player: 'B5', red: true
});
const redCardProject = await generateMatch(redCardMatch, { maxRetries: 0 });
const redExit = redCardProject.kfs.find((frame) =>
  frame.comment?.text?.includes('leaves; the team reshapes defensively')
);
assert.ok(redExit?.movements?.B5, 'a sent-off player walks off the pitch');
assert.ok(Object.keys(redExit.movements).some((id) => id !== 'B5'),
  'the remaining players move into a compact defensive shape');
assert.ok(redCardProject.validationReport.length === 0,
  `red-card reshaping passes timeline validation: ${JSON.stringify(redCardProject.validationReport)}`);

let retryCalls = 0;
const retryProgress = [];
globalThis.fetch = async (_url, options) => {
  const request = JSON.parse(options.body);
  const input = JSON.parse(request.messages[1].content);
  const scripts = scriptsForBatch(input);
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
const postShotScript = structuredClone(project.directorScripts.scripts[goalIndex]);
postShotScript.actions.push({ type: 'pass', from: 'A10', to: 'A9', lane: 'center', tempo: 'normal' });
assert.ok(validateMomentScript(D, postShotScript, moments.find((moment) => moment.event?.id === 'g1'))
  .some((error) => error.includes('after a shot')),
'director validation rejects actions after the final shot');
const wrongMomentType = structuredClone(project.directorScripts.scripts[goalIndex]);
wrongMomentType.momentType = 'kickoff';
assert.ok(validateMomentScript(D, wrongMomentType, moments.find((moment) => moment.event?.id === 'g1'))
  .some((error) => error.includes('moment type')),
'director validation requires the requested moment type');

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
