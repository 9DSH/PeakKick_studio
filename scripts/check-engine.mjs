import assert from 'node:assert/strict';
import rules, { describePlayerRule, roleAcceleration, roleLeash, roleReactionRadius, roleSpeed, validateMatchRules } from '../src/rules/matchRules.js';
import { applyMovementEngine, stepPlayer, validateFrames } from '../src/movementEngine.js';
import { auditProject } from '../src/simulationAudit.js';
import { protectedTurnover, resolveTurnover } from '../src/engine/turnover.js';

validateMatchRules(rules);
assert.equal(roleReactionRadius('CB'), 6);
assert.equal(roleReactionRadius('ST'), 6);
assert.equal(roleLeash('CB'), 12);
assert.equal(roleSpeed('GK'), 5);
assert.equal(roleSpeed('ST'), 8);
assert.throws(() => validateMatchRules({ ...rules, tickSeconds: 0 }), /tickSeconds must be a positive number/);
assert.throws(() => validateMatchRules({
  ...rules, reaction: { ...rules.reaction, exitRadius: 4 }
}), /exitRadius must be greater than or equal to reaction.enterRadius/);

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
assert.equal(attackStart.kfs[1].A[2][1] > attackStart.kfs[0].A[2][1], true,
  'carrier advances toward the opponent goal');
assert.equal(describePlayerRule(attackStart, attackStart.kfs[1], 'A2').rule, 'carry');

const traced = structuredClone(D);
applyMovementEngine(traced, { seed: 1, trace: true });
assert.equal(traced.kfs[1].engineTargets.A2.rule, 'carry',
  're-simulation traces the active player rule');
assert.equal(describePlayerRule(traced, traced.kfs[1], 'A2').rule, 'carry',
  'the player inspector uses the movement engine trace');
assert.ok(Array.isArray(traced.kfs[1].engineTargets.A2.target),
  're-simulation records targets for the debug overlay');

const longCarry = structuredClone(D);
longCarry.kfs[1].t = 2;
applyMovementEngine(longCarry, { seed: 1, validate: false });
assert.ok(longCarry.kfs[1].A[2][1] > 72, 'carry movement continues beyond the authored position');

const continuousCarry = structuredClone(D);
continuousCarry.kfs = [0, 0.5, 1, 1.5].map((t, index) => ({
  ...structuredClone(D.kfs[0]), id: index + 1, t
}));
applyMovementEngine(continuousCarry, { seed: 1, validate: false });
const carryDepths = continuousCarry.kfs.map((frame) => frame.A[2][1]);
assert.ok(carryDepths[3] > carryDepths[0] + 1,
  'repeated carrier keyframes continue movement instead of resetting to authored coordinates');
assert.ok(carryDepths.every((depth, index) => index === 0 || depth >= carryDepths[index - 1]),
  'carry movement remains continuous toward the opponent goal');

const accelerationState = { pos: [34, 50], vel: [0, 0] };
const accelerated = stepPlayer(D, D.kfs[0], 'A', 1, accelerationState, [34, 80], 0.1);
assert.ok(Math.hypot(accelerated[0] - 34, accelerated[1] - 50) <=
  roleAcceleration('CM') * 0.1 * 0.1 / 2 + 1e-6,
  'player acceleration is bounded per simulation tick');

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
assert.equal(validateFrames(defenceStart).length, 0,
  'defenders remain inside their zones while reacting to the carrier');

const delayedDefence = structuredClone(D);
delayedDefence.kfs = [0, 0.2, 0.4, 2].map((t, index) => {
  const frame = structuredClone(D.kfs[0]);
  frame.id = index + 1;
  frame.t = t;
  frame.actor = 'A2';
  frame.hold = 'A2';
  frame.A[2] = [34, 86];
  frame.ball = [34, 86];
  frame.B[1] = [34, 85];
  return frame;
});
applyMovementEngine(delayedDefence, { seed: 1, validate: false });
const initialDefenderDistance = Math.hypot(
  delayedDefence.kfs[0].B[1][0] - delayedDefence.kfs[0].A[2][0],
  delayedDefence.kfs[0].B[1][1] - delayedDefence.kfs[0].A[2][1]
);
const delayedDefenderDistance = Math.hypot(
  delayedDefence.kfs[3].B[1][0] - delayedDefence.kfs[3].A[2][0],
  delayedDefence.kfs[3].B[1][1] - delayedDefence.kfs[3].A[2][1]
);
assert.ok(delayedDefenderDistance < initialDefenderDistance,
  'defenders begin following after the configured reaction delay');

const looseBall = structuredClone(D);
looseBall.kfs = [0, 1, 2].map((t, index) => {
  const frame = structuredClone(D.kfs[0]);
  frame.id = index + 1;
  frame.t = t;
  frame.hold = null;
  frame.ball = t === 0 ? [34, 40] : [34, 68];
  frame.B[1] = [34, 66];
  return frame;
});
applyMovementEngine(looseBall, { seed: 1, validate: false });
const looseBallDistance = (frame) => Math.hypot(
  frame.B[1][0] - frame.ball[0], frame.B[1][1] - frame.ball[1]
);
assert.ok(looseBallDistance(looseBall.kfs[1]) < looseBallDistance(looseBall.kfs[0]) &&
  looseBallDistance(looseBall.kfs[2]) <= rules.reaction.exitRadius,
  'nearby defenders engage and remain within the loose-ball reaction radius');

const keeperTracking = structuredClone(D);
keeperTracking.kfs[1].ball = [20, 68];
applyMovementEngine(keeperTracking, { seed: 1, validate: false });
assert.ok(keeperTracking.kfs[1].A[0][0] < keeperTracking.kfs[0].A[0][0],
  'goalkeeper tracks the ball-to-goal line laterally');
assert.ok(keeperTracking.kfs[1].A[0][1] < 6,
  'goalkeeper remains on the goal-line side of the six-yard area');

const advancedLine = structuredClone(D);
const retreatingLine = structuredClone(D);
for (const frame of advancedLine.kfs) {
  frame.A[2] = [34, 25];
  frame.ball = [34, 25];
}
for (const frame of retreatingLine.kfs) {
  frame.A[2] = [34, 80];
  frame.ball = [34, 80];
}
advancedLine.kfs[1].t = 2;
retreatingLine.kfs[1].t = 2;
applyMovementEngine(advancedLine, { seed: 1, validate: false });
applyMovementEngine(retreatingLine, { seed: 1, validate: false });
assert.ok(advancedLine.kfs[1].B[1][1] < retreatingLine.kfs[1].B[1][1],
  'defensive lines shift together with the ball and compactness rules');

const crowded = structuredClone(D);
crowded.kfs[0].A[1] = [34, 48];
crowded.kfs[0].A[2] = [34, 48];
crowded.kfs[1].A[1] = [34, 48];
crowded.kfs[1].A[2] = [34, 48];
crowded.kfs[1].t = 2;
applyMovementEngine(crowded, { seed: 1, validate: false });
assert.ok(Math.hypot(
  crowded.kfs[1].A[1][0] - crowded.kfs[1].A[2][0],
  crowded.kfs[1].A[1][1] - crowded.kfs[1].A[2][1]
) >= rules.spacing.minDistance - 0.05, 'active players separate instead of overlapping');

const secondCarrier = structuredClone(D);
secondCarrier.kfs[1].hold = 'A1';
secondCarrier.kfs[1].ball = [34, 52];
applyMovementEngine(secondCarrier, { seed: 1, validate: false });
assert.ok(secondCarrier.kfs[1].A[1][1] > 48, 'teammate support reacts toward the carrier');
assert.ok(secondCarrier.kfs[1].A[1][1] <= 52.5,
  'support runs stay onside when the ball and defensive line are in the attacking half');

const pressuredPass = structuredClone(D);
pressuredPass.kfs[1].generated = { source: 'engine' };
pressuredPass.kfs[1].B[1] = [34, 70];
applyMovementEngine(pressuredPass, { seed: 1, validate: false });
assert.equal(pressuredPass.kfs[1].hold, 'A1', 'a pressured carrier passes to an onside teammate');
assert.equal(pressuredPass.kfs[1].actor, 'A2', 'automatic pass preserves the passer as the actor');
assert.equal('ball' in pressuredPass.kfs[1], false,
  'pass interpolation derives its receiver endpoint from hold without a conflicting ball field');

const protectedApiFact = structuredClone(D);
protectedApiFact.kfs[1].generated = { source: 'engine' };
protectedApiFact.kfs[1].B[1] = [34, 70];
protectedApiFact.kfs[1].apiFact = true;
applyMovementEngine(protectedApiFact, { seed: 1, validate: false });
assert.equal(protectedApiFact.kfs[1].hold, 'A2', 'automatic passes never rewrite API-confirmed facts');

const auditFixture = structuredClone(D);
auditFixture.kfs[0].A[1] = [34, 60];
auditFixture.kfs[0].A[2] = [34, 60];
auditFixture.kfs[0].B[1] = [34, 62];
auditFixture.kfs[1] = {
  ...structuredClone(auditFixture.kfs[0]), id: 2, t: 1,
  hold: null, ball: [34, 62]
};
const auditMetrics = auditProject(auditFixture, { hz: 10 }).metrics;
assert.ok(auditMetrics.pressingSeconds >= 0.9 && auditMetrics.pressingSeconds <= 1.1,
  `audit reports time spent pressing during the controlled possession interval (${auditMetrics.pressingSeconds}s)`);
assert.ok(auditMetrics.leashBreaks > 0, 'audit counts entries into leash violations');
assert.ok(auditMetrics.overlaps > 0, 'audit counts overlapping player-pair episodes');

const turnoverFixture = structuredClone(D);
turnoverFixture.meta = { ...(turnoverFixture.meta || {}), rules: { seed: 1 } };
const successFrame = structuredClone(turnoverFixture.kfs[0]);
successFrame.narration = { params: { turnover: 'success' } };
successFrame.momentId = 'turnover-success';
assert.equal(resolveTurnover(turnoverFixture, successFrame, 0, 1, 'B1').kind, 'success');
const missFrame = structuredClone(turnoverFixture.kfs[0]);
missFrame.narration = { params: { turnover: 'fail' } };
missFrame.momentId = 'turnover-miss';
assert.equal(resolveTurnover(turnoverFixture, missFrame, 0, 1, 'B1').kind, 'near-miss');
const protectedFrame = structuredClone(turnoverFixture.kfs[0]);
protectedFrame.goalFor = 'A';
protectedFrame.comment = { type: 'goal' };
assert.equal(protectedTurnover(protectedFrame), true);
const seededFrame = structuredClone(turnoverFixture.kfs[0]);
seededFrame.narration = undefined;
seededFrame.momentId = 'seeded-turnover';
const seedOutcomes = [];
for (let seed = 1; seed <= 100; seed++) {
  const seedProject = structuredClone(turnoverFixture);
  seedProject.meta.rules.seed = seed;
  seedOutcomes.push(resolveTurnover(seedProject, structuredClone(seededFrame), 0, 1, 'B1').kind);
}
const firstSuccess = seedOutcomes.indexOf('success');
const firstMiss = seedOutcomes.indexOf('near-miss');
assert.ok(firstSuccess >= 0 && firstMiss >= 0, 'seeded turnover has both success and near-miss outcomes');
const seedA = structuredClone(turnoverFixture);
const seedB = structuredClone(turnoverFixture);
seedA.meta.rules.seed = firstSuccess + 1;
seedB.meta.rules.seed = firstMiss + 1;
const seedOne = resolveTurnover(seedA, structuredClone(seededFrame), 0, 1, 'B1').kind;
const seedOneRepeat = resolveTurnover(seedA, structuredClone(seededFrame), 0, 1, 'B1').kind;
const seedTwo = resolveTurnover(seedB, structuredClone(seededFrame), 0, 1, 'B1').kind;
assert.equal(seedOne, seedOneRepeat, 'turnover draws are deterministic for the same seed');
assert.notEqual(seedOne, seedTwo, 'turnover draws differ when the seed changes');

console.log('check-engine: rules, attack, defence, and support scenarios passed');
