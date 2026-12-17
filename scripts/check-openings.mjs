import assert from 'node:assert/strict';
import { buildManualOpeningSequence } from '../src/openingSequence.js';
import { formationSlots, positionForFormationSlot } from '../src/simulation.js';
import { fieldForDefender } from '../src/orientation.js';
import { applyMovementEngine } from '../src/movementEngine.js';

const teams = {};
for (const team of ['A', 'B']) {
  const slots = formationSlots('4-3-3');
  teams[team] = {
    name: team,
    formation: '4-3-3',
    players: slots.map((slot, index) => ({
      role: slot.role,
      row: slot.row,
      col: slot.col,
      name: `${team}${index}`,
      bench: false
    }))
  };
}
const positions = (team, sw) => teams[team].players.map((_, index) =>
  positionForFormationSlot(formationSlots('4-3-3')[index], team, sw)
);
const project = {
  teams,
  kfs: [{
    id: 1, t: 10, minute: 20, half: 1, sw: false,
    A: positions('A', false),
    B: positions('B', false),
    ball: [34, 52.5],
    score: [0, 0],
    comment: { type: 'info', text: 'Anchor' }
  }]
};

const options = {
  anchorIndex: 0,
  side: 'A',
  participantCount: 4,
  passCount: 5,
  starterId: 'A9',
  positionStyle: 'keep-current',
  firstId: 2
};
const sequence = buildManualOpeningSequence(project, options);
assert.equal(sequence.participants.length, 4);
assert.equal(sequence.frames.filter((frame) => frame.pass).length, 5);
assert.equal(sequence.frames[0].hold, 'A9', 'selected passer receives initial possession');
assert.equal(sequence.frames[1].actor, 'A9', 'the selected player makes the first pass');
assert.ok(sequence.frames.every((frame) => frame.momentType === 'opening'));
assert.ok(sequence.frames.every((frame) => frame.minute === 20 && frame.half === 1));
assert.ok(sequence.frames.every((frame) =>
  frame.openingSequence.participants.length === 4
));
sequence.frames.filter((frame) => frame.pass).forEach((frame, index) => {
  const duration = frame.t - sequence.frames[index].t;
  const movement = frame.ballMovement;
  const speed = Math.hypot(
    movement.end[0] - movement.start[0],
    movement.end[1] - movement.start[1]
  ) / duration;
  assert.ok(speed <= 18.02, 'manual pass ball speed stays within the configured pass limit');
});

const blended = buildManualOpeningSequence(project, {
  ...options, positionStyle: 'role-blend'
});
assert.deepEqual(
  blended.frames[0].A,
  buildManualOpeningSequence(project, { ...options, positionStyle: 'role-blend' }).frames[0].A,
  'role blend placement is reproducible'
);
assert.ok(blended.participants.every((id) =>
  blended.frames[0][id[0]][Number(id.slice(1))][1] <= 52.5
));
assert.notDeepEqual(
  blended.frames[0].A,
  buildManualOpeningSequence(project, {
    ...options, positionStyle: 'role-blend', firstId: 20
  }).frames[0].A,
  'new insertions use a different deterministic random blend seed'
);
assert.notDeepEqual(
  blended.frames[0].A,
  sequence.frames[0].A,
  'role blend changes the selected players from their current positions'
);

const simulated = structuredClone(project);
simulated.kfs.splice(1, 0, ...buildManualOpeningSequence(project, options).frames);
applyMovementEngine(simulated, { trace: true });
for (const team of ['A', 'B']) {
  const nonParticipantMoved = simulated.teams[team].players.some((_, index) =>
    !sequence.participants.includes(`${team}${index}`) &&
    simulated.kfs.slice(1).some((frame) =>
      Math.hypot(frame[team][index][0] - simulated.kfs[0][team][index][0],
        frame[team][index][1] - simulated.kfs[0][team][index][1]) > 0.1
    )
  );
  assert.ok(nonParticipantMoved, `${team} nonparticipants move under engine behavior during the sequence`);
}
assert.ok(simulated.kfs.slice(1).some((frame) =>
  frame.engineTargets && Object.keys(frame.engineTargets).length > 0
), 'inserted frames record applied movement behavior targets');
const blendedRun = structuredClone(project);
blendedRun.kfs.splice(1, 0, ...blended.frames);
applyMovementEngine(blendedRun);
assert.notDeepEqual(
  blendedRun.kfs[1].A,
  simulated.kfs[1].A,
  'random role blend remains visible after applying movement behavior'
);

const ownHalf = fieldForDefender('A', false);
assert.equal(ownHalf, 'home');
console.log('Manual opening sequence participant, possession, role placement, and ball speed checks passed.');
