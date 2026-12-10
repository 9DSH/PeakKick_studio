import assert from 'node:assert/strict';
import { normalizeNarration, parseNarration, resolvePlayer, validateNarration } from '../src/narration.js';
import { allocateReplayBudget, mergeNarration } from '../src/narrationMerge.js';
import { fieldForAttacker } from '../src/orientation.js';
import { MAX_PLAYER_SPEED } from '../src/presetUtils.js';

const players = (team) => Array.from({ length: 11 }, (_, i) => ({
  n: i + 1,
  name: i === 9 ? 'Kylian Mbappé' : `${team} Player ${i + 1}`,
  role: i === 0 ? 'GK' : i > 7 ? 'FWD' : 'MID'
}));

const teamPositions = (side) => Array.from({ length: 11 }, (_, i) =>
  [10 + (i % 5) * 10, side === 'A' ? 12 + i * 6 : 93 - i * 6]
);

function fixture() {
  const teams = { A: { name: 'Home', players: players('Home') }, B: { name: 'Away', players: players('Away') } };
  const kfs = Array.from({ length: 8 }, (_, i) => ({
    id: i + 1,
    t: i * 0.8,
    minute: 54 + i * 0.25,
    score: i === 7 ? [1, 0] : [0, 0],
    stats: { poss: [55, 45], shots: [4, 2], sot: [2, 1], big: [1, 0] },
    field: 'away',
    sw: false,
    A: teamPositions('A'),
    B: teamPositions('B'),
    ball: i === 7 ? [35, 106] : [34, 60 + i],
    actor: i === 7 ? 'A9' : 'A7',
    hold: null,
    ...(i === 7 ? { ev: 'goal', evId: 'goal-1', goalFor: 'A' } : {}),
    comment: { type: i === 7 ? 'goal' : 'pass', text: i === 7 ? 'API scorer: Mbappé' : 'API build-up' }
  }));
  return {
    teams,
    kfs,
    events: [{ id: 'goal-1', kind: 'goal', m: 56, team: 'A', i: 9, scorer: 'A9', text: 'Mbappé scores' }],
    match: { id: 'test-match' },
    meta: {}
  };
}

const parsed = parseNarration('```json\n{\n // goal detail\n "version": 2,\n "narration": [{"minute": 56, "side": "home", "preset": "counter", "params": {"outcome": "goal",},},],\n}\n```');
assert.equal(parsed.error, null);
assert.equal(parsed.data.narration.length, 1);
assert.match(parseNarration('{\n "narration": [\n}').error, /line \d+, column \d+/);

const D = fixture();
assert.equal(resolvePlayer(D, 'home', 'mbappe').status, 'resolved');
assert.equal(resolvePlayer(D, 'A', 'A9').index, 9);
D.teams.A.players[8].name = 'Mbappe';
assert.equal(resolvePlayer(D, 'A', 'mbappe').status, 'ambiguous');

const document = {
  version: 2,
  narration: [{
    minute: 56,
    side: 'home',
    preset: 'counter',
    text: 'Counter, scored by a different player in the narration',
    params: {
      attackers: 3,
      defenders: 3,
      sequence: ['A7', 'A8', 'A9'],
      finisher: 'A8',
      shotTarget: 'right-low',
      outcome: 'goal'
    }
  }]
};
const validation = validateNarration(D, document);
assert.equal(validation.events[0].status, 'ready');
assert.equal(validateNarration(D, {
  version: 2,
  narration: [{ minute: null, side: 'home', preset: 'counter' }]
}).events[0].status, 'warning');
const noisyDocument = {
  version: 2,
  narration: [
    { minute: 20, side: 'home', preset: 'counter', params: {
      sequence: ['FILL_ME_ALAVES_RIGHT_WINGER', 'A8'],
      finisher: 'null',
      startZone: '6-yard box',
      steps: [{ player: 'A7' }],
      outcome: 'saved'
    } },
    { minute: 30, side: 'home', preset: 'buildUp', params: {
      sequence: ['FILL_ME_ALAVES_LEFT_SIDE_TEAMMATE', 'A8'],
      scorer: 'null',
      steps: [{ receiver: 'A7' }],
      lanes: { A7: 'left' },
      shotFrom: '6-yard box',
      finishZone: '6-yard box',
      shotTarget: 'left-high',
      dribblePast: true,
      disallowReason: 'Offside',
      countsAsGoal: false,
      outcome: 'goal'
    } },
    { minute: 40, side: 'away', preset: 'corner', params: {
      variant: 'short',
      sequence: ['FILL_ME_CORNER_RUNNER', 'B8'],
      steps: [{ playerId: 'B7' }],
      outcome: 'cleared'
    } }
  ]
};
const normalized = normalizeNarration(noisyDocument);
assert.deepEqual(normalized.narration[0].params.sequence, ['A8', 'A7']);
assert.equal(normalized.narration[0].params.startZone, undefined, 'invalid narrative zones fall back to the preset default');
assert.equal(normalized.narration[1].params.scorer, undefined, 'null-like player references are treated as omitted');
assert.equal(normalized.narration[1].params.outcome, 'offside', 'disallowed, non-scoring goals are normalized to offside');
const noisyValidation = validateNarration(D, noisyDocument);
assert.ok(noisyValidation.events.every((event) => event.status === 'ready'),
  'supported narration aliases and placeholder refs do not create spurious validation errors');
assert.ok(!noisyValidation.warnings.some((warning) => /Unknown parameter|FILL_ME|null"/.test(warning)));
const merged = mergeNarration(D, document);
assert.ok(merged.kfs.some((frame) => frame.preset?.id === 'counter'));
const goal = merged.kfs.find((frame) => frame.evId === 'goal-1');
assert.equal(goal.goalFor, 'A');
assert.equal(goal.score[0], 1);
assert.equal(goal.actor, 'A9');
assert.ok(merged.narrationWarnings.some((warning) => warning.includes('API scorer is')));

const rawMerged = mergeNarration(fixture(), {
  version: 2,
  narration: [],
  kfs: [{ minute: 56, mv: { A0: [30, 20], A7: [42, 84], ball: [40, 90] }, comment: { type: 'shot', text: 'Raw override' } }]
});
const rawFrame = rawMerged.kfs.find((frame) => frame.manual?.source === 'narration');
assert.ok(rawFrame);
assert.deepEqual(rawFrame.A[0], [38, 85],
  'second-half raw coordinates are mirrored when the stale first-half flag is repaired');
assert.ok(rawFrame.manual.players.includes('A0'));
assert.deepEqual(rawFrame.A[7], [26, 21]);
assert.deepEqual(rawFrame.ball, [35, -1.2],
  'second-half goal ball is placed behind the opponent goal after orientation repair');
assert.equal(rawMerged.kfs.find((frame) => frame.evId === 'goal-1').score[0], 1);

const defaulted = mergeNarration(fixture(), { version: 2, narration: [] });
assert.ok(defaulted.kfs.some((frame) => frame.comment?.type === 'goal'));
assert.equal(defaulted.kfs.find((frame) => frame.evId === 'goal-1').score[0], 1);

const sparseGoal = fixture();
sparseGoal.kfs = [structuredClone(sparseGoal.kfs[0]), structuredClone(sparseGoal.kfs[7])];
sparseGoal.kfs[1].t = 1.2;
const expandedGoal = mergeNarration(sparseGoal, { version: 2, narration: [] });
const expandedGoalFrames = expandedGoal.kfs.filter((frame) => frame.preset?.id === 'buildUp');
assert.ok(expandedGoal.kfs.filter((frame) => frame.comment?.type === 'pass').length >= 2,
  'a sparse API goal retains multiple pass keyframes before the shot');
assert.equal(expandedGoal.kfs.find((frame) => frame.evId === 'goal-1').id, sparseGoal.kfs[1].id,
  'goal replacement preserves the API goal keyframe ID');
assert.ok(expandedGoal.kfs.every((frame, index, frames) => index === 0 || frame.t > frames[index - 1].t),
  'expanded goal stages preserve strict timeline order');

const secondHalf = fixture();
secondHalf.kfs = secondHalf.kfs.map((frame) => ({ ...frame, sw: true, sl: '2H', field: 'away' }));
const swappedGoal = mergeNarration(secondHalf, { version: 2, narration: [] });
assert.ok(swappedGoal.kfs.filter((frame) => frame.preset?.id === 'buildUp').every((frame) =>
  frame.field === fieldForAttacker('A', true) && frame.sw === true
), 'second-half goal replay keeps one physical defending half for the whole attack');

const missed = fixture();
missed.kfs[7] = {
  ...missed.kfs[7],
  score: [0, 0],
  goalFor: undefined,
  pen: true,
  actor: 'A9',
  comment: { type: 'shot', text: 'Penalty missed' }
};
missed.events = [{ id: 'miss-1', kind: 'goal', m: 56, team: 'A', i: 9, penalty: true, missed: true, text: 'Penalty missed' }];
const missedResult = mergeNarration(missed, { version: 2, narration: [] });
const missedFrame = missedResult.kfs.find((frame) => frame.evId === 'miss-1');
assert.ok(missedFrame);
assert.equal(missedFrame.goalFor, undefined);
assert.equal(missedFrame.pen, true);
assert.equal(missedFrame.comment.type, 'shot');

const manual = fixture();
manual.kfs[7].manual = { modified: true };
const manualResult = mergeNarration(manual, document);
assert.equal(manualResult.kfs.find((frame) => frame.evId === 'goal-1').actor, 'A9');
assert.ok(manualResult.narrationWarnings.some((warning) => warning.includes('Manual keyframe edits')));

const noGoal = fixture();
noGoal.events = [];
noGoal.kfs = noGoal.kfs.map((frame) => ({ ...frame, goalFor: undefined, ev: undefined, evId: undefined, comment: { type: 'info', text: 'Idle' } }));
const inserted = mergeNarration(noGoal, {
  version: 2,
  narration: [{ minute: 55, side: 'away', preset: 'longShot', text: 'Saved shot', params: { shooter: 'B8', outcome: 'saved' } }]
});
assert.ok(inserted.kfs.some((frame) => frame.narrated && frame.preset?.id === 'longShot'));
const narratedPresetIndex = inserted.kfs.findLastIndex((frame) => frame.narrated && frame.preset?.id === 'longShot');
const narratedResetIndex = inserted.kfs[narratedPresetIndex + 1]?.reset ? narratedPresetIndex + 1 : narratedPresetIndex;
assert.equal(inserted.kfs[narratedResetIndex + 1]?.generated?.source, 'idle-event',
  'narration-added presets are followed by a full-view idle keyframe');
assert.equal(inserted.kfs[narratedResetIndex + 1]?.field, 'full');
assert.ok(inserted.kfs.at(-1).t + 1.2 <= 60);

const noQuiet = fixture();
noQuiet.events = [];
noQuiet.kfs = noQuiet.kfs.map((frame) => ({
  ...frame,
  goalFor: undefined,
  ev: undefined,
  evId: undefined,
  preset: { id: 'existing', group: `existing-${frame.id}`, params: {} },
  comment: { type: 'info', text: 'Protected existing frame' }
}));
const forcedInsert = mergeNarration(noQuiet, {
  version: 2,
  narration: [noisyDocument.narration[1]]
});
assert.ok(forcedInsert.kfs.some((frame) => frame.narrated && frame.comment.type === 'offside'),
  'narration is inserted even when no quiet keyframe can be replaced');
assert.ok(forcedInsert.kfs.every((frame, index, frames) => index === 0 || frame.t >= frames[index - 1].t),
  'fallback narration insertion preserves timeline order');
assert.ok(!forcedInsert.narrationWarnings.some((warning) => warning.includes('No quiet keyframe window')));

const filler = fixture();
filler.events = [];
filler.meta = { statFiller: true };
filler.kfs = filler.kfs.map((frame) => ({ ...frame, goalFor: undefined, ev: undefined, evId: undefined, comment: { type: 'info', text: 'Idle' } }));
filler.kfs.at(-1).stats.shots = [8, 6];
const filled = mergeNarration(filler, { version: 2, narration: [] });
const estimated = filled.kfs.filter((frame) => frame.generated?.source === 'stat-filler');
const estimatedGroups = new Set(estimated.map((frame) => frame.preset.group));
assert.equal(estimatedGroups.size, 0, 'automatic stat-filler presets are disabled');
estimated.forEach((frame) => {
  const index = filled.kfs.indexOf(frame);
  const previous = filled.kfs[index - 1];
  const duration = frame.t - previous.t;
  for (const team of ['A', 'B']) {
    frame[team].forEach((position, player) => {
      const start = previous[team][player];
      const speed = Math.hypot(position[0] - start[0], position[1] - start[1]) / duration;
      assert.ok(speed <= MAX_PLAYER_SPEED + 1e-6);
    });
  }
});

const budget = fixture();
const budgetTemplate = budget.kfs[0];
budget.kfs = Array.from({ length: 80 }, (_, i) => ({
  ...structuredClone(budgetTemplate),
  id: i + 1,
  t: i * 1.1,
  ev: i === 20 ? 'goal' : i === 45 ? 'card' : i === 70 ? 'sub' : undefined,
  evId: i === 20 ? 'protected-goal' : undefined,
  goalFor: i === 20 ? 'A' : undefined,
  reset: i === 21,
  comment: { type: i === 20 ? 'goal' : i === 45 ? 'red' : i === 70 ? 'sub' : 'info', text: 'Budget test' }
}));
const budgetWarnings = allocateReplayBudget(budget);
assert.ok(budget.kfs.at(-1).t <= 58.8);
assert.ok(budget.kfs.some((frame) => frame.evId === 'protected-goal'));
assert.ok(budget.kfs.some((frame) => frame.ev === 'card'));
assert.ok(budget.kfs.some((frame) => frame.ev === 'sub'));
assert.ok(budget.kfs.some((frame) => frame.reset), 'formation reset keyframes are protected from replay-budget removal');
assert.ok(budgetWarnings.length > 0);

console.log('Narration parsing, goal preservation, raw keyframes, stat filler, and replay budgeting passed.');
