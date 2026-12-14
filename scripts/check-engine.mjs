import assert from 'node:assert/strict';
import rules, { describePlayerRule, roleLeash, roleReactionRadius, roleSpeed, validateMatchRules } from '../src/rules/matchRules.js';
import { applyMovementEngine } from '../src/movementEngine.js';

validateMatchRules(rules);
assert.equal(roleReactionRadius('CB'), 6);
assert.equal(roleReactionRadius('ST'), 6);
assert.equal(roleLeash('CB'), 12);
assert.equal(roleSpeed('GK'), 5);
assert.equal(roleSpeed('ST'), 8);

const player = (role, row, col) => ({ role, row, col, grid: `${row}:${col}` });
const D = {
  meta: {},
  teams: {
    A: { formation: '4-3-3', players: [player('GK', 1, 1), player('CM', 3, 2), player('ST', 4, 2)] },
    B: { formation: '4-3-3', players: [player('GK', 1, 1), player('CB', 2, 2), player('ST', 4, 2)] }
  },
  kfs: [
    { id: 1, t: 0, sw: false, field: 'full', ball: [34, 68], hold: 'A2',
      A: [[34, 5.5], [34, 48], [34, 68]], B: [[34, 99.5], [34, 54], [34, 88]] },
    { id: 2, t: 1, sw: false, field: 'full', ball: [34, 72], hold: 'A2',
      A: [[34, 5.5], [34, 48], [34, 72]], B: [[34, 99.5], [34, 54], [34, 88]] }
  ]
};

const attackStart = structuredClone(D);
applyMovementEngine(attackStart, { seed: 1, validate: false });
assert.equal(attackStart.kfs[1].A[2][1] > 72, true, 'carrier advances toward the opponent goal');
assert.equal(describePlayerRule(attackStart, attackStart.kfs[1], 'A2').rule, 'carry');

const shortStep = structuredClone(D);
shortStep.kfs[1].t = 0.04;
applyMovementEngine(shortStep, { seed: 1, validate: false });
const shortStepDistance = Math.hypot(
  shortStep.kfs[1].A[2][0] - shortStep.kfs[0].A[2][0],
  shortStep.kfs[1].A[2][1] - shortStep.kfs[0].A[2][1]
);
assert.ok(shortStepDistance <= roleSpeed('ST') * 0.04 + 1e-6,
  'short keyframe intervals use their actual elapsed time for speed limits');

const defenceStart = structuredClone(D);
defenceStart.kfs[0].hold = 'A2';
defenceStart.kfs[1].hold = 'A2';
defenceStart.kfs[1].B[1] = [34, 66];
applyMovementEngine(defenceStart, { seed: 1, validate: false });
const cb = defenceStart.kfs[1].B[1];
assert.ok(cb[1] >= 48 && cb[1] <= 66, 'the nearest defender follows in reaction but remains bounded');

const secondCarrier = structuredClone(D);
secondCarrier.kfs[1].hold = 'A1';
secondCarrier.kfs[1].ball = [34, 52];
applyMovementEngine(secondCarrier, { seed: 1, validate: false });
assert.ok(secondCarrier.kfs[1].A[1][1] > 48, 'teammate support reacts toward the carrier');

console.log('check-engine: rules, attack, defence, and support scenarios passed');
