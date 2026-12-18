import assert from 'node:assert/strict';
import { PRESET_LIST, buildPreset } from '../src/presets.js';
import { GOALKEEPER_DEPTH_M, MAX_PLAYER_SPEED } from '../src/presetUtils.js';
import { yAtDepth } from '../src/orientation.js';
import { isVisibleAt } from '../src/engine.js';

const roster = (team) => Array.from({ length: 11 }, (_, index) => ({
  n: index + 1,
  name: `${team} Player ${index + 1}`,
  role: index === 0 ? 'GK' : index < 5 ? 'DEF' : index < 9 ? 'MID' : 'FWD'
}));

const ctx = {
  side: 'A',
  minute: 56,
  startT: 12,
  group: 'preset-check',
  teams: { A: { players: roster('Home') }, B: { players: roster('Away') } },
  positions: {
    A: [[34, 8], [10, 24], [25, 20], [43, 20], [58, 24], [20, 42], [34, 38], [48, 42], [14, 76], [34, 80], [54, 76]],
    B: [[34, 97], [10, 81], [25, 85], [43, 85], [58, 81], [20, 63], [34, 67], [48, 63], [14, 29], [34, 25], [54, 29]]
  }
};

const visibilityTeams = structuredClone(ctx.teams);
visibilityTeams.A.players[10].join = 'never';
const visibilityFrames = [
  { id: 1, t: 0, visiblePlayers: ['A10'], hidden: [] },
  { id: 2, t: 1, hidden: [] }
];
const visibilityState = { teams: visibilityTeams, kfs: visibilityFrames };
assert.ok(isVisibleAt(visibilityState, 'A10', 0, visibilityFrames[0]),
  'a frame-local visibility override can add a player who is globally on the bench');
assert.ok(!isVisibleAt(visibilityState, 'A10', 1, visibilityFrames[1]),
  'the frame-local visibility override does not make the player appear in later keyframes');

const edgeParams = {
  corner: { side: 'right', taker: 'unknown', target: 'Home Player 11', attackersInBox: 20, defendersInBox: 20, edgeOfBox: 5, outcome: 'cleared' },
  counter: { attackers: 20, defenders: 20, startZone: 'attacking-half', sequence: ['unknown'], lanes: {}, finisher: 'unknown', shotTarget: 'left-high', outcome: 'saved' },
  penalty: { taker: 'unknown', keeper: 'unknown', side: 'left', outcome: 'saved' },
  buildUp: { defenders: 20, attackers: 20, sequence: ['unknown'], passes: 10, scorer: 'unknown', outcome: 'saved' },
  freeKick: { distance: 16.5, lateral: 0, taker: 'unknown', wallSize: 10, attackersInBox: 20, defendersInBox: 20, kind: 'cross', outcome: 'cleared' },
  longShot: { shooter: 'unknown', distance: 17, angle: 60, blockers: 20, shotTarget: 'left-high', outcome: 'saved' }
};

function checkPreset(definition, params, label, testCtx = ctx) {
  const frames = buildPreset(definition.id, testCtx, params);
  assert.ok(Array.isArray(frames), `${label}: build returns an array`);
  assert.ok(frames.length > 0, `${label}: build returns at least one keyframe`);
  assert.ok(Array.isArray(frames.warnings), `${label}: warnings are available`);
  let prevT = testCtx.startT;
  let prev = testCtx.positions;
  const groups = new Set();
  for (const frame of frames) {
    assert.ok(frame.t > prevT, `${label}: keyframe time is increasing`);
    assert.equal(frame.A.length, testCtx.teams.A.players.length, `${label}: home player count is preserved`);
    assert.equal(frame.B.length, testCtx.teams.B.players.length, `${label}: away player count is preserved`);
    assert.equal(frame.preset.id, definition.id, `${label}: preset metadata is present`);
    assert.ok(frame.preset.role, `${label}: keyframe has a role`);
    assert.ok(Array.isArray(frame.stats.poss), `${label}: renderer stats are present`);
    assert.ok(Array.isArray(frame.hidden), `${label}: preset visibility is explicit`);
    assert.ok(frame.preset.participants && typeof frame.preset.participants === 'object',
      `${label}: active preset participants are identified for playback`);
    for (const team of ['A', 'B']) {
      frame[team].forEach((_, index) => {
        const id = `${team}${index}`;
        if (!frame.hidden.includes(id) && testCtx.teams[team].players[index].join !== 'never') {
          assert.ok(frame.preset.participants[id], `${label}: visible active participant ${id} is exempt from role-zone projection`);
        }
      });
    }
    for (const side of ['A', 'B']) {
      const keeper = frame.hidden.includes(`${side}0`);
      if (testCtx.teams[side].players[0].role === 'GK') {
        assert.ok(Math.abs(frame[side][0][1] - yAtDepth(side, GOALKEEPER_DEPTH_M, !!testCtx.sw)) < 1e-6,
          `${label}: goalkeeper stays at the six-yard area`);
      }
      if (frame.goalFor && frame.goalFor !== side && testCtx.teams[side].players[0].role === 'GK') {
        assert.equal(keeper, false, `${label}: defending goalkeeper remains visible`);
      }
    }
    groups.add(frame.preset.group);
    for (const team of ['A', 'B']) {
      frame[team].forEach((q, index) => {
        assert.ok(q[0] >= 0 && q[0] <= 68 && q[1] >= 0 && q[1] <= 105, `${label}: ${team}${index} is inside the pitch`);
        if (frame.instant) return;
        const speed = Math.hypot(q[0] - prev[team][index][0], q[1] - prev[team][index][1]) / (frame.t - prevT);
        assert.ok(speed <= MAX_PLAYER_SPEED + 1e-6, `${label}: ${team}${index} speed ${speed.toFixed(2)} exceeds limit`);
      });
    }
    if (frame.goalFor) {
      assert.ok(frame.ball[0] >= 30.34 && frame.ball[0] <= 37.66, `${label}: goal ball is within the goal mouth`);
      const attacksUp = (frame.goalFor === 'A') !== !!testCtx.sw;
      assert.ok(attacksUp ? frame.ball[1] > 105 : frame.ball[1] < 0, `${label}: goal ball is beyond the goal line`);
      assert.ok(frames.slice(0, frames.indexOf(frame)).some((item) => item.comment.type === 'shot'), `${label}: goal has a preceding shot`);
      if (!['corner', 'freeKick', 'penalty', 'longShot'].includes(definition.id)) {
        const completedPasses = frames.slice(0, frames.indexOf(frame)).filter((item) => item.comment.type === 'pass').length;
        assert.ok(completedPasses >= 3, `${label}: goal has at least three completed passes`);
      }
    }
    prevT = frame.t;
    prev = frame;
  }
  assert.equal(groups.size, 1, `${label}: frames share a preset group`);
  return frames;
}

for (const definition of PRESET_LIST) {
  checkPreset(definition, {}, `${definition.id} defaults`);
  checkPreset(definition, {}, `${definition.id} away-side / swapped`, { ...ctx, side: 'B', sw: true });
  const edgeFrames = checkPreset(definition, edgeParams[definition.id], `${definition.id} edge params`);
  assert.ok(edgeFrames.warnings.length > 0, `${definition.id}: invalid/oversized edge params report warnings`);
}

const counter = buildPreset('counter', ctx, {
  attackers: 3, defenders: 3,
  sequence: ['A7', 'A8', 'A9'],
  finisher: 'A9',
  outcome: 'saved'
});
const counterHidden = counter[0].hidden;
assert.ok(counterHidden.includes('A0'), 'counter hides the attacking goalkeeper');
assert.ok(counterHidden.includes('A4'), 'counter hides attackers outside the selected three');
assert.ok(counterHidden.includes('B4'), 'counter hides defenders outside the selected three');
assert.ok(!counterHidden.includes('B0'), 'counter includes the defending goalkeeper in addition to three defenders');
assert.deepEqual(counter[0].A[4], ctx.positions.A[4], 'hidden players are not silently moved into preset formations');
assert.deepEqual(counter[0].B[4], ctx.positions.B[4], 'hidden opposition players retain their source positions');
assert.equal(counter[0].A[0][1], GOALKEEPER_DEPTH_M, 'attacking goalkeeper remains at the six-yard area while hidden');

const twoAttackers = structuredClone(ctx.teams);
twoAttackers.A.players.forEach((player, index) => {
  if (index !== 0 && index !== 9 && index !== 10) player.join = 'never';
});
const shortCounter = buildPreset('counter', { ...ctx, teams: twoAttackers }, {
  attackers: 2, defenders: 3, finisher: 'A10', outcome: 'goal'
});
assert.ok(shortCounter.filter((frame) => frame.comment.type === 'pass').length >= 3,
  'a counter with only two active attackers alternates valid passers to keep three passes');
const shortBuildUp = buildPreset('buildUp', { ...ctx, teams: twoAttackers }, {
  attackers: 2, scorer: 'A10', outcome: 'goal'
});
assert.ok(shortBuildUp.filter((frame) => frame.comment.type === 'pass').length >= 3,
  'a build-up with only two active attackers alternates valid passers to keep three passes');
for (const [label, frames] of [['counter', shortCounter], ['build-up', shortBuildUp]]) {
  const passIndexes = frames.map((frame, index) => frame.comment.type === 'pass' ? index : -1)
    .filter((index) => index >= 0);
  assert.ok(passIndexes.slice(0, 3).every((index) => frames[index - 1]?.hold !== frames[index].hold),
    `${label} completed passes change the ball carrier`);
}

const lateKeeperTeams = structuredClone(ctx.teams);
lateKeeperTeams.A.players[0].role = 'MID';
lateKeeperTeams.A.players[4].role = 'GK';
lateKeeperTeams.B.players[0].role = 'DEF';
lateKeeperTeams.B.players[4].role = 'GK';
const lateKeeper = buildPreset('counter', { ...ctx, teams: lateKeeperTeams }, {
  attackers: 3, defenders: 3, outcome: 'saved'
});
assert.ok(lateKeeper[0].hidden.includes('A4'), 'metadata goalkeeper is excluded from the attacking count');
assert.ok(!lateKeeper[0].hidden.includes('A0'), 'metadata outfielder at roster index zero remains eligible');
assert.ok(!lateKeeper[0].hidden.includes('B4'), 'metadata goalkeeper is visible on the defending team');
assert.equal(lateKeeper[0].B[4][1], 105 - GOALKEEPER_DEPTH_M, 'metadata goalkeeper is positioned at the six-yard area');

const noKeeperTeams = structuredClone(ctx.teams);
noKeeperTeams.A.players.forEach((player) => { player.role = 'MID'; });
noKeeperTeams.B.players.forEach((player) => { player.role = 'MID'; });
const noKeeper = buildPreset('counter', { ...ctx, teams: noKeeperTeams }, {
  attackers: 3, defenders: 3, outcome: 'saved'
});
assert.equal(noKeeper[0].hidden.filter((id) => id[0] === 'A').length, noKeeperTeams.A.players.length - 3,
  'position metadata prevents treating roster index zero as a goalkeeper when no goalkeeper is identified');
assert.equal(noKeeper[0].hidden.filter((id) => id[0] === 'B').length, noKeeperTeams.B.players.length - 3,
  'requested defenders are selected from all position-identified outfield players');

const counterHalf = buildPreset('counter', { ...ctx, sw: true, field: 'away' }, {
  attackers: 3, defenders: 3,
  sequence: ['A7', 'A8', 'A9'], finisher: 'A9', outcome: 'saved'
});
assert.ok(counterHalf.every((frame) => frame.sw === true && frame.field === 'home'),
  'preset field follows the defender physical half after the half-time side swap');
const manuallyMovedKeeper = buildPreset('counter', {
  ...ctx,
  manualPlayers: ['B0'],
  positions: { ...ctx.positions, B: ctx.positions.B.map((q, index) => index === 0 ? [40, 90] : q) }
}, { attackers: 3, defenders: 3, outcome: 'saved' });
assert.deepEqual(manuallyMovedKeeper[0].B[0], [40, 90], 'explicit manual goalkeeper position is preserved');

const unknown = buildPreset('not-a-preset', ctx);
assert.equal(unknown.length, 0);
assert.match(unknown.warnings[0], /Unknown preset/);
console.log(`Checked ${PRESET_LIST.length} presets with defaults and edge parameters.`);
