import assert from 'node:assert/strict';
import { copyKeyframeState, H, inView, insideBallWorldLimits, proj, view } from '../src/engine.js';
import { buildMatch } from '../src/importer.js';
import { mergeNarration } from '../src/narrationMerge.js';
import { PRESET_LIST, buildPreset } from '../src/presets.js';
import {
  attackDir,
  attackerForField,
  cameraFieldAtY,
  depthOf,
  fieldForAttacker,
  fieldForDefender,
  frameSw,
  goalBallPoint,
  mirrorPoint,
  normalizeSecondHalfFrames,
  otherTeam,
  opponentGoalY,
  sideDefendingHalf,
  setFrameOrientation,
  swapFrameOrientation,
  yAtDepth
} from '../src/orientation.js';

const roster = (team) => Array.from({ length: 11 }, (_, index) => ({
  n: index + 1,
  name: `${team} Player ${index + 1}`,
  role: index === 0 ? 'GK' : index < 5 ? 'DEF' : index < 9 ? 'MID' : 'FWD'
}));

const teams = { A: { name: 'Home', players: roster('Home') }, B: { name: 'Away', players: roster('Away') } };
const basePositions = {
  A: [[34, 8], [10, 24], [25, 20], [43, 20], [58, 24], [20, 42], [34, 38], [48, 42], [14, 76], [34, 80], [54, 76]],
  B: [[34, 97], [10, 81], [25, 85], [43, 85], [58, 81], [20, 63], [34, 67], [48, 63], [14, 29], [34, 25], [54, 29]]
};
const orientedPositions = (sw) => Object.fromEntries(['A', 'B'].map((team) => [
  team,
  basePositions[team].map((point) => sw ? mirrorPoint(point) : [...point])
]));
const meanDepth = (side, positions, sw) => positions[side]
  .slice(1)
  .reduce((sum, point) => sum + depthOf(side, point, sw), 0) / 10;
const goalPoint = (team, sw, x) => goalBallPoint(team, sw, x);

const expectedFields = {
  false: { A: 'away', B: 'home' },
  true: { A: 'home', B: 'away' }
};
for (const sw of [false, true]) {
  for (const attacker of ['A', 'B']) {
    const defender = otherTeam(attacker);
    const field = expectedFields[String(sw)][attacker];
    assert.equal(fieldForDefender(defender, sw), field);
    assert.equal(fieldForAttacker(attacker, sw), field);
    assert.equal(attackerForField(field, sw), attacker);
    assert.equal(attackerForField(fieldForAttacker(attacker, sw), sw), attacker);
  }
}
assert.equal(cameraFieldAtY(0), 'home', 'physical bottom maps to the home background');
assert.equal(cameraFieldAtY(105), 'away', 'physical top maps to the away background');

for (const [field, y0, y1] of [['home', 0, 52.5], ['away', 52.5, 105]]) {
  const firstHalfView = view(field, 'stretch', false);
  const secondHalfView = view(field, 'stretch', true);
  assert.equal(firstHalfView.y0, y0);
  assert.equal(firstHalfView.y1, y1);
  assert.equal(firstHalfView.rotate, false);
  assert.deepEqual(
    [secondHalfView.y0, secondHalfView.y1, secondHalfView.rotate],
    [y0, y1, false],
    `${field} view geometry does not depend on the half`
  );
}
const fullView = view('full', 'stretch', false);
assert.deepEqual([fullView.y0, fullView.y1, fullView.rotate], [0, 105, false],
  'full-pitch geometry remains unchanged');
assert.ok(proj(view('home'), [34, 0])[1] > H * 0.55,
  'home goal is near the bottom of the home-background view');
assert.ok(proj(view('away'), [34, 105])[1] < H * 0.45,
  'away goal is near the top of the away-background view');
for (const sw of [false, true]) {
  for (const attacker of ['A', 'B']) {
    const field = fieldForAttacker(attacker, sw);
    const camera = view(field, 'stretch', sw);
    const near = proj(camera, [34, yAtDepth(attacker, 55, sw)])[1];
    const far = proj(camera, [34, yAtDepth(attacker, 80, sw)])[1];
    const fullNear = proj(view('full', 'stretch', sw), [34, yAtDepth(attacker, 55, sw)])[1];
    const fullFar = proj(view('full', 'stretch', sw), [34, yAtDepth(attacker, 80, sw)])[1];
    const direction = attackDir(attacker, sw) > 0 ? -1 : 1;
    assert.ok((far - near) * direction > 0,
      `${attacker} field-view attack direction matches the ${field} background`);
    assert.ok((fullFar - fullNear) * direction > 0,
      `${attacker} full-view attack direction matches its field view`);
  }
}

for (const sw of [false, true]) {
  for (const side of ['A', 'B']) {
    const defender = side === 'A' ? 'B' : 'A';
    const ctx = {
      side,
      sw,
      field: fieldForAttacker(side, sw),
      minute: sw ? 56 : 20,
      startT: 1,
      group: `orientation-${side}-${sw}`,
      teams,
      positions: orientedPositions(sw),
      score: [0, 0],
      stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }
    };

    for (const definition of PRESET_LIST) {
      const frames = buildPreset(definition.id, ctx, { outcome: 'goal' });
      assert.ok(frames.length > 0, `${definition.id} ${side} sw=${sw}: preset generated`);
      const final = frames.at(-1);
      assert.equal(final.goalFor, side, `${definition.id} ${side} sw=${sw}: scorer side retained`);
      assert.equal(final.sw, sw, `${definition.id} ${side} sw=${sw}: target orientation retained`);
      assert.equal(final.ball[1], goalPoint(side, sw, final.ball[0])[1],
        `${definition.id} ${side} sw=${sw}: goal ball is behind the opponent goal`);
      assert.ok(attackDir(side, sw) > 0
        ? final.ball[1] > opponentGoalY(side, sw)
        : final.ball[1] < opponentGoalY(side, sw),
      `${definition.id} ${side} sw=${sw}: goal is beyond the opponent goal line`);

      const firstMean = meanDepth(side, frames[0], sw);
      const lastMean = meanDepth(side, final, sw);
      assert.ok(lastMean > firstMean,
        `${definition.id} ${side} sw=${sw}: attackers advance toward the opponent goal (${firstMean.toFixed(1)} -> ${lastMean.toFixed(1)})`);

      for (const frame of frames) {
        assert.equal(frame.field, fieldForAttacker(side, sw),
          `${definition.id} ${side} sw=${sw}: camera stays on the defender's physical half`);
        assert.ok(depthOf(defender, frame[defender][0], sw) <= 12,
          `${definition.id} ${side} sw=${sw}: defending keeper remains near own goal`);
        assert.ok(depthOf(side, frame[side][0], sw) <= 12,
          `${definition.id} ${side} sw=${sw}: attacking keeper stays by own goal`);
        assert.notEqual(frame.actor, `${side}0`,
          `${definition.id} ${side} sw=${sw}: attacking keeper is not an event actor`);
        assert.notEqual(frame.hold, `${side}0`,
          `${definition.id} ${side} sw=${sw}: attacking keeper is not a ball carrier`);
        const camera = view(frame.field, 'stretch', sw);
        assert.ok(insideBallWorldLimits(camera, frame.ball) && proj(camera, frame.ball).every(Number.isFinite),
          `${definition.id} ${side} sw=${sw}: ball remains visible`);
        [frame.actor, frame.hold].filter(Boolean).forEach((id) => {
          assert.ok(inView(camera, frame[id[0]][Number(id.slice(1))], 2.5),
            `${definition.id} ${side} sw=${sw}: ${id} remains visible`);
        });
        ['A', 'B'].forEach((team) => frame[team].forEach((position, index) => {
          const id = `${team}${index}`;
          if (frame.hidden?.includes(id) || position[1] < 0) return;
          assert.ok(inView(camera, position, 2.5),
            `${definition.id} ${side} sw=${sw}: visible participant ${id} remains in view`);
        }));
      }
    }
  }
}

function lineup(id, name) {
  const roles = [
    ['GK', '1:1'], ['DEF', '2:1'], ['DEF', '2:2'], ['DEF', '2:3'], ['DEF', '2:4'],
    ['MID', '3:1'], ['MID', '3:2'], ['MID', '3:3'], ['MID', '3:4'], ['FWD', '4:1'], ['FWD', '4:2']
  ];
  return {
    team: { id, name },
    formation: '4-4-2',
    startXI: roles.map(([role, grid], index) => ({
      player: {
        id: `${id}-${index}`,
        name: `${name} Player ${index + 1}`,
        number: index + 1,
        position: role === 'GK' ? 'Goalkeeper' : role === 'DEF' ? 'Defender' :
          role === 'MID' ? 'Midfielder' : 'Forward',
        grid
      }
    })),
    substitutes: []
  };
}
const fixtures = {
  fixture: { id: 'orientation-check', date: '2026-01-01' },
  league: { name: 'Orientation check' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
};
const events = [
  [20, 1, 'Normal Goal'],
  [30, 2, 'Normal Goal'],
  [45, 1, 'Normal Goal', 2],
  [70, 2, 'Penalty'],
  [88, 2, 'Normal Goal']
].map(([minute, teamId, detail, extra = null]) => ({
  type: 'Goal',
  detail,
  time: { elapsed: extra == null ? minute : 45, extra },
  team: { id: teamId },
  player: { id: `${teamId}-10` }
}));
events.push(
  { type: 'Card', detail: 'Yellow Card', time: { elapsed: 46 }, team: { id: 2 }, player: { id: '2-10' } },
  { type: 'Card', detail: 'Yellow Card', time: { elapsed: 90, extra: 3 }, team: { id: 1 }, player: { id: '1-10' } }
);
const imported = buildMatch(fixtures, [lineup(1, 'Home'), lineup(2, 'Away')], events, []);
imported.kfs.filter((frame) =>
  frame.field !== 'full' && !frame.bridge && (frame.actor || frame.hold)
).forEach((frame) => {
  const attacker = (frame.hold || frame.actor)?.[0];
  if (attacker === 'A' || attacker === 'B') {
    assert.equal(frame.field, fieldForAttacker(attacker, frame.sw),
      `imported frame ${frame.id}: camera follows the attacker's defending half`);
  }
});
const score = [0, 0];
for (const [minute, teamId] of [[20, 1], [30, 2], [47, 1], [70, 2], [88, 2]]) {
  const side = teamId === 1 ? 'A' : 'B';
  const sw = minute >= 70;
  score[side === 'A' ? 0 : 1]++;
  const goal = imported.kfs.find((frame) =>
    frame.minute === minute && frame.goalFor === side && frame.comment?.type === 'goal'
  );
  assert.ok(goal, `imported match: goal at ${minute}' belongs to ${side}`);
  assert.equal(frameSw(goal), sw, `imported match: goal at ${minute}' has the correct half`);
  assert.deepEqual(goal.ball, goalPoint(side, sw, goal.ball[0]),
    `imported match: ${side}'s goal at ${minute}' ends behind the opponent goal`);
  assert.deepEqual(goal.score, score, `imported match: score after ${minute}' is correct`);
}
const firstHalfStoppageGoal = imported.kfs.find((frame) =>
  frame.minute === 47 && frame.goalFor === 'A' && frame.comment?.type === 'goal'
);
const firstHalfTimeIndex = imported.kfs.findIndex((frame) => frame.ph === 'HT');
assert.equal(firstHalfStoppageGoal.sw, false, '45+2 event remains in the first half');
assert.equal(firstHalfStoppageGoal.sl, '1H', '45+2 event retains first-half labels');
assert.ok(imported.kfs.indexOf(firstHalfStoppageGoal) < firstHalfTimeIndex,
  '45+2 event is before the half-time keyframe');
const secondHalfCard = imported.kfs.find((frame) => frame.ev === 'card' && frame.minute === 46);
assert.equal(secondHalfCard.sw, true, '46-minute event occurs after the half-time swap');
assert.equal(secondHalfCard.sl, '2H', '46-minute event uses second-half labels');
const secondHalfStoppageCard = imported.kfs.find((frame) => frame.ev === 'card' && frame.minute === 93);
assert.equal(secondHalfStoppageCard.sw, true, '90+3 event remains in the second half');
assert.equal(secondHalfStoppageCard.sl, '2H', '90+3 event retains second-half labels');
const expandedMatch = mergeNarration(imported, { version: 2, narration: [] });
const expandedRestart = expandedMatch.kfs.find((frame) => frame.ph === 'H2');
assert.ok(expandedMatch.kfs.filter((frame) => frame.t >= expandedRestart.t && frame.ph !== 'FT')
  .every((frame) => frame.sw === true),
  'narration merging preserves the H2 anchor orientation for all later generated frames');
for (const [minute, teamId] of [[20, 1], [30, 2], [47, 1], [88, 2]]) {
  const side = teamId === 1 ? 'A' : 'B';
  const sw = minute >= 70;
  const sequence = expandedMatch.kfs.filter((frame) =>
    frame.minute >= minute - 1 && frame.minute <= minute &&
    frame.sw === sw &&
    ['pass', 'shot', 'goal'].includes(frame.comment?.type)
  );
  assert.ok(sequence.filter((frame) => frame.comment?.type === 'pass').length >= 2 &&
    sequence.some((frame) => frame.comment?.type === 'shot'),
  `API goal at ${minute}' retains multiple passes and a shot`);
  assert.ok(sequence.every((frame) => frame.sw === sw),
    `API goal at ${minute}' retains its half orientation`);
  assert.ok(meanDepth(side, sequence.at(-1), sw) > meanDepth(side, sequence[0], sw),
    `API goal at ${minute}' advances the attacking team`);
  const defendingKeeper = expandedMatch.teams[side === 'A' ? 'B' : 'A'].players.findIndex((player) => player.role === 'GK');
  const defending = side === 'A' ? 'B' : 'A';
  assert.ok(sequence.every((frame) =>
    depthOf(defending, frame[defending][defendingKeeper], sw) <= 12
  ), `API goal at ${minute}' keeps the defending goalkeeper at its own goal`);
  for (const frame of sequence) {
    assert.equal(frame.field, fieldForAttacker(side, sw),
      `API goal at ${minute}' uses the attacker's defending-half camera`);
    const camera = view(frame.field, 'stretch', sw);
    if (frame.comment.type === 'shot' || frame.comment.type === 'goal') {
      assert.ok(inView(camera, frame[defending][defendingKeeper]),
        `API goal at ${minute}' keeps the defending goalkeeper visible at the shot`);
    }
    if (frame.comment.type !== 'goal') {
      const actor = frame.actor;
      const actorPosition = frame[actor[0]][Number(actor.slice(1))];
      assert.ok(inView(camera, frame.ball),
        `API goal at ${minute}' keeps the buildup ball visible`);
      assert.ok(inView(camera, actorPosition, 2.5),
        `API goal at ${minute}' keeps the active attacker visible`);
    }
  }
}
const anchorMismatchMatch = {
  teams,
  events: [{ id: 'goal-50', kind: 'goal', m: 50, team: 'A', i: 9, scorer: 'A9' }],
  kfs: [
    { id: 1, t: 1, minute: 44, sw: false, field: 'full', A: orientedPositions(false).A,
      B: orientedPositions(false).B, ball: [34, 52.5], score: [0, 0], manual: { modified: true },
      stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }, comment: { type: 'info', text: '' } },
    { id: 2, t: 2, minute: 45, sw: true, ph: 'H2', field: 'full', A: orientedPositions(true).A,
      B: orientedPositions(true).B, ball: [34, 52.5], score: [0, 0],
      stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }, comment: { type: 'info', text: '' } },
    { id: 3, t: 3, minute: 48, sw: false, field: 'full', A: orientedPositions(false).A,
      B: orientedPositions(false).B, ball: [34, 52.5], score: [0, 0], manual: { modified: true },
      stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }, comment: { type: 'info', text: '' } },
    { id: 4, t: 4, minute: 50, sw: true, field: 'full', A: orientedPositions(true).A,
      B: orientedPositions(true).B, ball: goalPoint('A', true, 34), score: [1, 0],
      stats: { poss: [50, 50], shots: [1, 0], sot: [1, 0], big: [0, 0] },
      ev: 'goal', evId: 'goal-50', goalFor: 'A', actor: 'A9', comment: { type: 'goal', text: 'Goal' } }
  ],
  meta: {}
};
const anchorAligned = mergeNarration(anchorMismatchMatch, {
  version: 2,
  narration: [{ minute: 50, side: 'home', preset: 'counter', params: { outcome: 'goal' } }]
});
const alignedGroup = anchorAligned.kfs.filter((frame) => frame.preset?.group === 'narration-0');
assert.ok(alignedGroup.length, 'narrated goal replacement creates its preset sequence');
assert.ok(alignedGroup.every((frame) => frame.sw === true),
  'goal replacement uses the target frame orientation rather than its differently oriented anchor');
const alignedGoal = alignedGroup.at(-1);
assert.deepEqual(alignedGoal.ball, goalPoint('A', true, alignedGoal.ball[0]));
assert.ok(depthOf('B', alignedGoal.B[0], true) <= 12,
  'goal replacement keeps the defending goalkeeper at its own second-half goal');

const centroidIsHalf = (frame, team, sw) => {
  const active = frame[team].slice(0, imported.teams[team].starterCount);
  const y = active.reduce((sum, point) => sum + point[1], 0) / active.length;
  return sideDefendingHalf(team, sw) === 'bottom' ? y < 52.5 : y > 52.5;
};
const kickoff = imported.kfs.find((frame) => frame.minute === 0);
const restart = imported.kfs.find((frame) => frame.ph === 'H2');
const halfTime = imported.kfs.find((frame) => frame.ph === 'HT');
assert.equal(frameSw(halfTime), false, 'half-time frame keeps the first-half orientation');
assert.equal(frameSw(restart), true, 'second-half restart switches orientation after half-time');
for (const [label, frame, sw] of [['kick-off', kickoff, false], ['second-half restart', restart, true]]) {
  assert.ok(frame, `imported match: ${label} exists`);
  for (const team of ['A', 'B']) {
    assert.ok(centroidIsHalf(frame, team, sw), `${label}: ${team} centroid is in its defending half`);
  }
}
const secondHalfOpening = imported.kfs.filter((frame) => frame.initial && frame.half === 2);
assert.ok(secondHalfOpening.length, 'second-half opening sequence is generated');
assert.ok(secondHalfOpening.every((frame) => frame.sw === true),
  'second-half opening sequence uses the swapped orientation');
assert.ok(secondHalfOpening.every((frame) => depthOf('A', frame.A[0], true) <= 12),
  'second-half opening sequence keeps the defending goalkeeper at its own goal');
const postRestart = imported.kfs.filter((frame) =>
  frame.t >= restart.t && frame.ph !== 'HT' && frame.ph !== 'FT'
);
assert.ok(postRestart.every((frame) => frame.sw === true),
  'every generated keyframe after the H2 anchor inherits the second-half orientation');
for (const frame of postRestart) {
  for (const team of ['A', 'B']) {
    const keeperIndex = imported.teams[team].players.findIndex((player) => player.role === 'GK');
    const position = frame[team][keeperIndex];
    if (position[1] >= 0 && position[1] <= 105) {
      assert.ok(depthOf(team, position, true) <= 12,
        `second-half frame ${frame.id}: ${team} goalkeeper remains at its own goal`);
    }
  }
}

const swapFixture = {
  sw: false,
  field: 'away',
  A: [[12, 24], [34, -6], [65.5, 56.5]],
  B: [[44, 80]],
  ball: [20, 30],
  hold: 'A0',
  actor: 'A0',
  hidden: ['B2'],
  visiblePlayers: ['A3'],
  manual: { modified: false, players: ['A4'] },
  preset: { id: 'counter', group: 'keep-this' },
  movements: { A0: { start: [12, 24], end: [20, 30] }, A1: { start: [34, -6], end: [34, -6], benchPoint: [34, -6] } },
  ballMovement: { start: [20, 30], end: [25, 35] }
};
const once = swapFrameOrientation(swapFixture);
const twice = swapFrameOrientation(once);
assert.equal(once.sw, true);
assert.equal(once.field, 'home', 'manual swaps flip the physical camera half');
assert.deepEqual(once.A[1], swapFixture.A[1], 'off-pitch parking players do not move');
assert.deepEqual(once.A[2], swapFixture.A[2], 'bench players do not move');
assert.deepEqual(once.movements.A1.benchPoint, swapFixture.movements.A1.benchPoint,
  'substitution bench points are preserved');
assert.equal(twice.sw, swapFixture.sw, 'swapping twice restores the orientation flag');
assert.equal(twice.field, swapFixture.field, 'swapping twice restores the physical camera half');
for (const key of ['A', 'B', 'ball', 'movements', 'ballMovement']) {
  assert.deepEqual(twice[key], swapFixture[key], `swapping twice restores ${key}`);
}
assert.equal(twice.hold, swapFixture.hold);
assert.equal(twice.actor, swapFixture.actor);
assert.deepEqual(twice.hidden, swapFixture.hidden);
assert.deepEqual(twice.visiblePlayers, swapFixture.visiblePlayers);
assert.deepEqual(twice.preset, swapFixture.preset);
assert.deepEqual(twice.manual.players, swapFixture.manual.players);

const mixedOrientationFrames = [
  { sw: true, A: [[34, 90]], B: [[34, 15]], ball: [34, 80] },
  { sw: false, A: [[34, 15]], B: [[34, 90]], ball: [34, 25] }
];
const targetOrientation = true;
const normalizedFrames = mixedOrientationFrames.map((kf) =>
  setFrameOrientation(kf, targetOrientation)
);
assert.ok(normalizedFrames.every((kf) => kf.sw === targetOrientation),
  'the second-half anchor orientation is forced on every later frame');
assert.deepEqual(normalizedFrames.map((kf) => kf.A), [[[34, 90]], [[34, 90]]],
  'later frames are mirrored into the second-half anchor orientation');
const repairedSecondHalf = normalizeSecondHalfFrames([
  { minute: 44, sw: false, A: [[34, 15]], B: [[34, 90]], ball: [34, 20] },
  { minute: 45, sw: true, ph: 'H2', A: [[34, 90]], B: [[34, 15]], ball: [34, 80] },
  { minute: 58, sw: false, A: [[34, 15]], B: [[34, 90]], ball: [34, 25], goalFor: 'A', manual: { source: 'preset' } }
]);
assert.deepEqual(repairedSecondHalf.map((kf) => kf.sw), [false, true, true],
  'persisted second-half frames are normalized from the H2 anchor');
assert.deepEqual(repairedSecondHalf[2].A, [[34, 90]],
  'normalization mirrors a later stale frame into the second-half orientation');
assert.deepEqual(repairedSecondHalf[2].ball, goalPoint('A', true, 34),
  'normalization moves a goal ball behind the correct second-half goal');
assert.equal(repairedSecondHalf[2].manual.source, 'preset',
  'normalization preserves existing manual metadata');
const legacySecondHalf = normalizeSecondHalfFrames([
  { minute: 44, sw: false, A: [[34, 15]], B: [[34, 90]], ball: [34, 20] },
  { minute: 45, sw: false, ph: 'HT', A: [[34, 15]], B: [[34, 90]], ball: [34, 20] },
  { minute: 46, sw: false, A: [[34, 15]], B: [[34, 90]], ball: [34, 25] }
]);
assert.deepEqual(legacySecondHalf.map((kf) => kf.sw), [false, false, true],
  'legacy projects without an H2 marker infer the second-half start from the minute');
const uniformFrames = [false, false].map((sw) => ({
  ...swapFixture,
  sw,
  A: structuredClone(swapFixture.A),
  B: structuredClone(swapFixture.B),
  ball: [...swapFixture.ball]
}));
const swapSequence = (frames) => {
  const desired = !frameSw(frames[0]);
  return frames.map((kf) => setFrameOrientation(kf, desired));
};
const sequenceTwice = swapSequence(swapSequence(uniformFrames));
assert.deepEqual(sequenceTwice.map((kf) => ({ sw: kf.sw, A: kf.A, B: kf.B, ball: kf.ball })),
  uniformFrames.map(({ sw, A, B, ball }) => ({ sw, A, B, ball })),
  'swapping an oriented sequence twice restores every frame');

const source = {
  sw: false,
  A: [[10, 20], [34, -6], [65.5, 56.5]],
  B: [[40, 70]],
  ball: [22, 32],
  hold: null
};
const destination = { sw: true, A: [], B: [], ball: [0, 0], manual: {} };
const copied = copyKeyframeState(source, destination);
assert.deepEqual(copied.A[0], [58, 85], 'copy across halves mirrors on-pitch players');
assert.deepEqual(copied.A[1], [34, -6], 'copy across halves preserves off-pitch players');
assert.deepEqual(copied.A[2], [65.5, 56.5], 'copy across halves preserves bench players');
assert.deepEqual(copied.ball, [46, 73], 'copy across halves mirrors the free ball');

function narrationFixture() {
  const makeFrame = (id, minute, sw, extra = {}) => ({
    id,
    t: id,
    minute,
    sw,
    field: 'full',
    score: [0, 0],
    stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] },
    A: orientedPositions(sw).A,
    B: orientedPositions(sw).B,
    ball: [34, 52.5],
    comment: { type: 'info', text: '' },
    ...extra
  });
  return {
    teams,
    events: [],
    kfs: [
      makeFrame(1, 44, false),
      makeFrame(2, 45, false, { ph: 'HT' }),
      makeFrame(3, 45, true, { ph: 'H2' }),
      makeFrame(4, 46, true),
      makeFrame(5, 50, true)
    ],
    meta: {}
  };
}
for (const minute of [45, 46, 48]) {
  const merged = mergeNarration(narrationFixture(), {
    version: 2,
    narration: [{ minute, side: 'home', preset: 'longShot', params: { outcome: 'goal' } }]
  });
  const narrated = merged.kfs.filter((frame) => frame.narrated);
  assert.ok(narrated.length, `narration at ${minute}' creates keyframes`);
  assert.ok(narrated.every((frame) => frame.sw === true),
    `narration at ${minute}' after half-time uses second-half orientation`);
  assert.ok(narrated.every((frame) => frame.field === fieldForAttacker('A', true)),
    `narration at ${minute}' keeps the camera on one physical half`);
  assert.ok(narrated.every((frame) => frame.ball[1] < 52.5),
    `narration at ${minute}' has Home attacking the correct goal`);
}

assert.equal(frameSw({ minute: 56, sw: false }), false,
  'an explicit manual orientation overrides the minute-based fallback');

const firstHalfHome = [34, 8], secondHalfHome = [34, 97];
const firstHalfFullPoint = proj(view('full', 'stretch', false), firstHalfHome);
const secondHalfFullPoint = proj(view('full', 'stretch', true), secondHalfHome);
assert.ok(firstHalfFullPoint[1] > 960 && secondHalfFullPoint[1] < 960,
  'full-pitch rendering shows Home in opposite physical halves after the half-time swap');
assert.deepEqual(
  proj(view('home', 'stretch', false), [34, 8]),
  proj(view('home', 'stretch', true), [34, 8]),
  'home background projection is independent of the half'
);
assert.deepEqual(
  proj(view('away', 'stretch', false), [34, 97]),
  proj(view('away', 'stretch', true), [34, 97]),
  'away background projection is independent of the half'
);

const manuallySwappedSecondHalf = normalizeSecondHalfFrames([
  { minute: 45, ph: 'H2', sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] },
  setFrameOrientation({ minute: 60, sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] }, false),
  { minute: 75, sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] }
]);
assert.deepEqual(manuallySwappedSecondHalf.map((kf) => kf.sw), [true, false, false],
  'manual orientation override persists from the selected second-half frame onward');
const onlyOneSwapped = normalizeSecondHalfFrames([
  { minute: 45, ph: 'H2', sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] },
  setFrameOrientation({ minute: 60, sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] }, false, true, true),
  { minute: 75, sw: true, A: [[34, 97]], B: [[34, 8]], ball: [34, 52.5] }
]);
assert.deepEqual(onlyOneSwapped.map((kf) => kf.sw), [true, false, true],
  'a one-keyframe manual override does not change later second-half frames');
console.log(`Checked ${PRESET_LIST.length} presets, imported goal sequences, half boundaries, swaps, and cross-half copies.`);
