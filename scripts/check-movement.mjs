import assert from 'node:assert/strict';
import { projectIntoZone, isInZone, validateFrames, zoneFor } from '../src/roleZones.js';
import { applyMovementEngine, limitSpeed } from '../src/movementEngine.js';
import { applySpecialMove } from '../src/specialMoves.js';
import { mirrorPoint, depthOf, yAtDepth } from '../src/orientation.js';

const formations = ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '3-4-3', '5-3-2'];
const player = (role, row = 2, col = 1) => ({ role, row, col, grid: `${row}:${col}` });

for (const formation of formations) {
  for (const team of ['A', 'B']) {
    for (const sw of [false, true]) {
      const D = {
        meta: {},
        teams: {
          A: { formation, players: [player('GK'), player('CB', 2, 1), player('CB', 2, 2), player('FB', 2, 3), player('FB', 2, 4), player('CM', 3, 1), player('CM', 3, 2), player('CM', 3, 3), player('ST', 4, 1), player('W', 4, 2), player('W', 4, 3)] },
          B: { formation, players: [player('GK'), player('CB', 2, 1), player('CB', 2, 2), player('FB', 2, 3), player('FB', 2, 4), player('CM', 3, 1), player('CM', 3, 2), player('CM', 3, 3), player('ST', 4, 1), player('W', 4, 2), player('W', 4, 3)] }
        },
        kfs: []
      };
      D.kfs.push({
        id: 1, t: 0, sw, field: 'full', ball: [34, 52.5], hold: 'A8',
        A: D.teams.A.players.map((p, i) => i === 0 ? [34, yAtDepth(team, 3, sw)] : [34 + (i % 5) * 6, yAtDepth(team, 28 + i * 7, sw)]),
        B: D.teams.B.players.map((p, i) => i === 0 ? [34, yAtDepth(team, 102, sw)] : [34 + (i % 5) * 6, yAtDepth(team, 48 + i * 4, sw)])
      });
      D.kfs.push({ ...structuredClone(D.kfs[0]), id: 2, t: 1, ball: [34, 75], hold: 'A8' });
      applyMovementEngine(D, { validate: false });
      assert.equal(validateFrames(D).length, 0, `${formation} ${team} sw=${sw} is zone invariant`);
    }
  }
}

const current = [34, 52.5];
const moved = limitSpeed(current, [34, 105], 8, 0.1);
assert.ok(Math.hypot(moved[0] - current[0], moved[1] - current[1]) <= 0.800001);

const zone = { u: [10, 26], d: [20, 60] };
assert.deepEqual(projectIntoZone(zone, [5, 80]), [10, 60], 'zone target is projected to nearest boundary');
assert.equal(isInZone(zone, [20, 40]), true);

const gkZone = zoneFor(player('GK'), 'A', '4-3-3', false);
assert.ok(gkZone.d[0] === 0.5 && gkZone.d[1] === 5.5);
assert.ok(gkZone.u[0] === 24.84 && gkZone.u[1] === 43.16);
const strikerZone = zoneFor(player('FWD', 4, 2), 'A', '4-3-3', false);
const leftWingZone = zoneFor(player('FWD', 4, 1), 'A', '4-3-3', false);
assert.ok(strikerZone.anchor.d > 65, 'striker anchor uses its actual formation depth');
assert.equal(leftWingZone.cls, 'W', 'outer attacker slot is a winger');
assert.equal(strikerZone.cls, 'ST', 'central attacker slot is a striker');
const attackingMidZone = zoneFor(player('MID', 4, 2), 'A', '4-2-3-1', false);
assert.equal(attackingMidZone.cls, 'AM', 'attacking midfield row retains its role');

const broken = {
  meta: {}, teams: { A: { formation: 'broken', players: [player('GK'), player('CB')] }, B: { formation: 'broken', players: [player('GK'), player('CB')] } },
  kfs: [{ id: 1, t: 0, sw: false, field: 'full', ball: [34, 52.5], A: [[34, 3], [34, 30]], B: [[34, 102], [34, 75]] }]
};
assert.equal(validateFrames(broken).length, 0, 'broken lineup coordinates use role fallback');

const feintFrame = { sw: false, field: 'full', hold: 'A1', actor: 'A1', ball: [34, 52.5], A: [[34, 3], [34, 52.5]], B: [[34, 80]] };
const feintD = { teams: { A: { formation: '4-3-3', players: [player('GK'), player('ST', 4, 2)] }, B: { formation: '4-3-3', players: [player('GK')] } }, kfs: [feintFrame] };
assert.equal(applySpecialMove(feintD, feintFrame, 'A', 1, 'feint').applied, true);
feintFrame.zoneExempt = { A1: 'manual' };
assert.equal(applySpecialMove(feintD, feintFrame, 'A', 1, 'feint').applied, false);

const keeperSwap = {
  meta: {},
  teams: {
    A: { formation: '4-3-3', players: [{ role: 'GK', row: 1, col: 1, grid: '1:1' }, { role: 'GK', row: 1, col: 1, grid: '1:1', join: 'never', bench: true }] },
    B: { formation: '4-3-3', players: [{ role: 'GK', row: 1, col: 1, grid: '1:1' }] }
  },
  kfs: [
    { id: 1, t: 0, sw: false, field: 'full', A: [[34, 5.5], [65.5, 56.5]], B: [[34, 99.5]], ball: [34, 52.5] },
    { id: 2, t: 1, sw: false, field: 'full', isolation: 'substitution', subs: [{ o: 'A0', i: 'A1', k: 'A' }], subDuration: 1.8,
      movements: { A0: { start: [34, 5.5], end: [65.5, 56.5] }, A1: { start: [65.5, 56.5], end: [34, 5.5] } },
      A: [[65.5, 56.5], [34, 5.5]], B: [[34, 99.5]], ball: [34, 52.5] },
    { id: 3, t: 2, sw: false, field: 'full', A: [[65.5, 56.5], [34, 5.5]], B: [[34, 99.5]], ball: [34, 52.5] }
  ]
};
keeperSwap.teams.A.players[1].role = 'GK';
keeperSwap.teams.A.players[1].join = 2;
applyMovementEngine(keeperSwap, { validate: false });
assert.deepEqual(keeperSwap.kfs[1].A[1], [34, 5.5], 'incoming goalkeeper starts inside the six-yard zone');
assert.equal(validateFrames(keeperSwap).length, 0, 'goalkeeper swap leaves no zone violations');

const reset = structuredClone(keeperSwap);
reset.kfs = [
  { ...structuredClone(keeperSwap.kfs[0]), A: [[20, 1], [65.5, 56.5]] },
  { ...structuredClone(keeperSwap.kfs[0]), id: 2, t: 0.1, reset: true, instant: true, A: [[34, 5.5], [65.5, 56.5]] }
];
reset.kfs[0].generated = { source: 'api' };
reset.kfs[1].generated = { source: 'time-filler' };
applyMovementEngine(reset, { validate: false });
assert.deepEqual(reset.kfs[1].A[0], [34, 5.5], 'instant formation resets bypass speed limiting and stay zone-valid');
assert.equal(reset.kfs[0].generated.source, 'api', 'API frame source marker is preserved');
assert.equal(reset.kfs[1].generated.source, 'time-filler', 'time filler source marker is preserved');

const halftime = structuredClone(keeperSwap);
halftime.kfs = [
  { ...structuredClone(keeperSwap.kfs[0]), ph: 'HT', instant: true, A: [[60.5, 52.5], [65.5, 56.5]] },
  structuredClone(keeperSwap.kfs[2])
];
applyMovementEngine(halftime, { validate: false });
assert.equal(halftime.kfs[0].zoneExempt.A0, 'half-time gather', 'half-time gather is explicitly zone-exempt');
assert.deepEqual(halftime.kfs[0].A[0], [60.5, 52.5], 'half-time gather positions are not projected away');

const manuallyEditedPreset = {
  meta: {},
  teams: {
    A: { formation: '4-3-3', players: [player('GK'), player('FWD', 4, 2)] },
    B: { formation: '4-3-3', players: [player('GK'), player('DEF', 2, 1)] }
  },
  kfs: [
    { id: 1, t: 0, field: 'full', A: [[34, 5.5], [34, 45]], B: [[34, 99.5], [34, 60]], ball: [34, 45] },
    {
      id: 2, t: 2, field: 'full', A: [[34, 5.5], [42, 48]], B: [[34, 99.5], [34, 65]],
      ball: [42, 48], hold: 'A1', actor: 'A1',
      preset: { tactical: true, participants: { A1: true, B1: true } },
      manual: { modified: true, source: 'manual', players: ['A1'] }
    }
  ]
};
applyMovementEngine(manuallyEditedPreset, { validate: false });
assert.deepEqual(manuallyEditedPreset.kfs[1].A[1], [42, 48],
  'manual player positions on tactical AI presets survive movement simulation');

console.log('check-movement: ok');
