import assert from 'node:assert/strict';
import {
  applyReplayLimit, eventHalf, isHalfTimeSubstitution, parseMatchMinute
} from '../src/timelineEngine.js';
import { copyKeyframeState } from '../src/engine.js';
import {
  createEmptyKeyframe,
  ensureFormationResetKeyframes,
  formationSlots
} from '../src/simulation.js';

const source = {
  A: [[10, 20], [30, 40]],
  B: [[50, 60]],
  ball: [34, 52.5],
  hold: 'A1',
  hidden: ['B0'],
  visiblePlayers: ['A1'],
  manual: { players: ['A1'] }
};
const destination = {
  id: 12,
  t: 4.5,
  score: [2, 1],
  comment: { type: 'goal', text: 'Keep destination event' },
  goalFor: 'A',
  movements: { A1: { start: [1, 2], end: [3, 4] } },
  hidden: ['A0']
};
const copied = copyKeyframeState(source, destination);

assert.deepEqual(copied.A, source.A);
assert.deepEqual(copied.B, source.B);
assert.deepEqual(copied.ball, source.ball);
assert.equal(copied.hold, source.hold);
assert.deepEqual(copied.hidden, source.hidden);
assert.deepEqual(copied.visiblePlayers, source.visiblePlayers);
assert.notEqual(copied.A, source.A, 'copied player positions do not share array references');
assert.equal(copied.id, destination.id);
assert.equal(copied.t, destination.t);
assert.deepEqual(copied.score, destination.score);
assert.deepEqual(copied.comment, destination.comment);
assert.equal(copied.goalFor, destination.goalFor);
assert.deepEqual(copied.movements, {});
assert.equal(copied.manual.modified, true);
assert.equal(copied.manual.source, 'manual');
assert.deepEqual(copied.manual.players, source.manual.players);

assert.deepEqual(parseMatchMinute('45+3'), {
  minute: 45, added: 3, elapsed: 48, label: '45+3'
});
assert.equal(eventHalf({ h: 1, m: '45+3' }), 1, 'stoppage-time events honor their explicit half');
assert.equal(isHalfTimeSubstitution({ kind: 'sub', h: 1, m: 45 }), true);
assert.equal(isHalfTimeSubstitution({ kind: 'sub', h: 1, m: '45+3' }), false,
  'first-half stoppage substitutions are not moved to half time');

const teams = {
  A: { formation: '4-4-2', players: [] },
  B: { formation: '4-4-2', players: [] }
};
const roles = ['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD'];
roles.forEach((role, index) => {
  const slot = formationSlots('4-4-2')[index];
  ['A', 'B'].forEach((team) => teams[team].players.push({
    role,
    row: slot.row,
    col: slot.col,
    grid: `${slot.row}:${slot.col}`
  }));
});
const sourceFrame = {
  id: 3,
  t: 1,
  minute: 20,
  score: [0, 0],
  stats: { poss: [50, 50] },
  field: 'away',
  sw: false,
  A: teams.A.players.map(() => [10, 20]),
  B: teams.B.players.map(() => [10, 20]),
  ball: [20, 30],
  hold: 'A1',
  actor: 'A1',
  goalFor: 'A',
  preset: { id: 'counter', group: 'empty-check' },
  hidden: ['A3'],
  movements: { A1: { start: [10, 20], end: [20, 30] } },
  comment: { type: 'goal', text: 'Goal' }
};
const empty = createEmptyKeyframe(sourceFrame, teams, 4, 1.5);
assert.ok(empty.A.every(([x, y]) => x === 34 && y === -6));
assert.ok(empty.B.every(([x, y]) => x === 34 && y === -6));
assert.deepEqual(empty.ball, [34, 52.5]);
assert.equal(empty.hold, null);
assert.equal(empty.goalFor, undefined);
assert.equal(empty.preset, undefined);
assert.equal(empty.comment.type, 'info');

const project = {
  teams,
  kfs: [
    { ...sourceFrame, id: 1, t: 0, sw: false, ph: '1H', preset: undefined, goalFor: undefined, comment: { type: 'info' } },
    { ...sourceFrame, id: 2, t: 1, sw: false, ph: '1H', goalFor: undefined, comment: { type: 'info' } },
    { ...sourceFrame, id: 3, t: 2, sw: false, ph: '1H', goalFor: undefined, comment: { type: 'info' } },
    { ...sourceFrame, id: 4, t: 3, minute: 60, sw: true, ph: 'H2', preset: undefined, comment: { type: 'info' } },
    { ...sourceFrame, id: 5, t: 4, minute: 60, sw: true, ph: 'H2', preset: undefined, comment: { type: 'goal', text: 'Goal' } },
    { ...sourceFrame, id: 6, t: 5, minute: 61, sw: true, ph: 'H2', preset: undefined, goalFor: undefined, comment: { type: 'info' } }
  ]
};
project.kfs[1].preset = { id: 'counter', group: 'saved-preset' };
project.kfs[2].preset = { id: 'counter', group: 'saved-preset' };
project.kfs[4].goalFor = 'B';
project.kfs[4].preset = undefined;
project.kfs[4].hidden = ['A0', 'B0'];
ensureFormationResetKeyframes(project);
const firstReset = project.kfs.find((frame) => frame.reset && frame.minute === 20);
const secondReset = project.kfs.find((frame) => frame.reset && frame.minute === 60);
assert.ok(firstReset, 'preset group gets a reset keyframe');
assert.equal(firstReset.preset, undefined, 'reset keyframe is outside its preset group');
assert.ok(secondReset, 'scored goal gets a reset keyframe');
assert.equal(secondReset.field, 'full');
assert.deepEqual(secondReset.hidden, undefined);
assert.deepEqual(secondReset.A[0], [34, 99.5], 'second-half home keeper resets to the swapped formation');
assert.deepEqual(secondReset.B[0], [34, 5.5], 'second-half away keeper resets to the swapped formation');
assert.ok(project.kfs.every((frame, index) => index === 0 || frame.t > project.kfs[index - 1].t),
  'reset frames retain strictly increasing timeline times');

const limited = {
  meta: { replayLimit: { enabled: true, seconds: 60 } },
  kfs: [
    { id: 1, t: 0, momentId: 'opening-1', ph: '1H', lineupStart: true, comment: { type: 'info', text: 'Opening' } },
    { id: 2, t: 1, momentId: 'quiet-1', minute: 10, idle: true, momentType: 'quiet', comment: { type: 'info', text: 'Quiet play' } },
    { id: 3, t: 60, momentId: 'quiet-1', minute: 20, idle: true, momentType: 'quiet', comment: { type: 'info', text: 'Quiet play' } },
    { id: 4, t: 62, momentId: 'goal-1', minute: 60, goalFor: 'A', comment: { type: 'goal', text: 'Goal' } },
    { id: 5, t: 64.5, momentId: 'goal-1', minute: 60, comment: { type: 'info', text: 'Goal reaction' } },
    { id: 6, t: 65, momentId: 'halftime', minute: 45, ph: 'HT', comment: { type: 'info', text: 'Half time' } },
    { id: 7, t: 65.5, momentId: 'opening-2', minute: 45, ph: 'H2', lineupStart: true, momentType: 'opening', comment: { type: 'info', text: 'Second-half kickoff' } },
    { id: 8, t: 70, momentId: 'fulltime', minute: 90, ph: 'FT', comment: { type: 'info', text: 'Full time' } }
  ]
};
applyReplayLimit(limited);
assert.ok(limited.kfs.some((frame) => frame.lineupStart), '60-second limit keeps opening');
assert.ok(limited.kfs.some((frame) => frame.ph === 'FT'), '60-second limit keeps full time');
assert.ok(limited.kfs.some((frame) => frame.goalFor), '60-second limit keeps goals');
assert.deepEqual(limited.meta.replayLimit.dropped.map((item) => item.id), ['quiet-1'],
  '60-second limit removes lower-priority moments as a whole');
assert.equal(limited.meta.replayLimit.goalsAloneDoNotFit, false);
const retainedGoal = limited.kfs.filter((frame) => frame.momentId === 'goal-1');
assert.equal(retainedGoal.at(-1).t - retainedGoal[0].t, 2.5,
  'replay limiting preserves the duration inside retained moments');

const requiredOverLimit = {
  meta: { replayLimit: { enabled: true, seconds: 60 } },
  kfs: [
    { id: 1, t: 0, momentId: 'opening-1', lineupStart: true, momentType: 'opening' },
    { id: 2, t: 2, momentId: 'goal-1', goalFor: 'A', comment: { type: 'goal' } },
    { id: 3, t: 33, momentId: 'goal-1', comment: { type: 'goal' } },
    { id: 4, t: 34, momentId: 'goal-2', goalFor: 'B', comment: { type: 'goal' } },
    { id: 5, t: 65, momentId: 'goal-2', comment: { type: 'goal' } },
    { id: 6, t: 66, momentId: 'halftime', ph: 'HT' },
    { id: 7, t: 66.5, momentId: 'opening-2', lineupStart: true, momentType: 'opening' },
    { id: 8, t: 90, momentId: 'fulltime', ph: 'FT' }
  ]
};
applyReplayLimit(requiredOverLimit);
assert.equal(requiredOverLimit.meta.replayLimit.goalsAloneDoNotFit, true,
  'the length report identifies when required goals and match boundaries exceed the cap');
assert.equal(requiredOverLimit.meta.replayLimit.overLimit, true);

const boundariesOverLimit = {
  meta: { replayLimit: { enabled: true, seconds: 20 } },
  kfs: [
    { id: 1, t: 0, momentId: 'opening-1', lineupStart: true, momentType: 'opening' },
    { id: 2, t: 2, momentId: 'goal-1', goalFor: 'A', comment: { type: 'goal' } },
    { id: 3, t: 12, momentId: 'goal-1', comment: { type: 'goal' } },
    { id: 4, t: 15, momentId: 'halftime', ph: 'HT' },
    { id: 5, t: 20, momentId: 'halftime', ph: 'HT' },
    { id: 6, t: 20.5, momentId: 'opening-2', lineupStart: true, momentType: 'opening' },
    { id: 7, t: 25.5, momentId: 'opening-2', momentType: 'opening' },
    { id: 8, t: 30, momentId: 'fulltime', ph: 'FT' }
  ]
};
applyReplayLimit(boundariesOverLimit);
assert.equal(boundariesOverLimit.meta.replayLimit.goalsAloneDoNotFit, false,
  'required boundaries do not count as goals when checking whether goals alone fit');
assert.equal(boundariesOverLimit.meta.replayLimit.overLimit, true,
  'required boundaries can keep a replay over the cap even when goals alone fit');

console.log('Keyframe copy, empty insertion state, preset resets, and goal resets passed.');
