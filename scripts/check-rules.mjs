import assert from 'node:assert/strict';
import { BEHAVIOURS } from '../src/behaviours.js';
import { validateProject } from '../src/ai/validate.js';
import { demo } from '../src/engine.js';
import { auditProject } from '../src/simulationAudit.js';
import { minuteAt } from '../src/engine.js';

const expected = [
  'dribble_past', 'press_carrier', 'cover_lane', 'compact_shift', 'support_run',
  'ball_side_drift', 'loose_ball_attach', 'gk_track', 'recover_to_role', 'celebration'
];
assert.deepEqual(BEHAVIOURS.map((behaviour) => behaviour.id), expected);
assert.ok(BEHAVIOURS.every((behaviour) => behaviour.trigger && behaviour.effect && behaviour.limits));
const project = demo();
assert.ok(Array.isArray(validateProject(project)), 'project validation returns structured errors');
const audit = auditProject(project, { hz: 10 });
assert.deepEqual(audit.rules.map((rule) => rule.id),
  ['A-ZONES', 'A-SPEED', 'A-VISIBILITY', 'A-IDLE', 'A-SUBS', 'A-GAP', 'A-HALF', 'A-POSSESSION', 'A-SUB-BALL', 'A-TURNOVER', 'A-CAMERA']);
const halfClock = {
  kfs: [
    { id: 1, t: 0, minute: 0, half: 1, sw: false, sl: '1H' },
    { id: 2, t: 4, minute: 45, half: 1, sw: false, sl: '1H' },
    { id: 3, t: 5, minute: 48, half: 1, sw: false, sl: '1H' },
    { id: 4, t: 5.5, minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT' },
    { id: 5, t: 6, minute: 45, half: 2, sw: true, sl: '2H' },
    { id: 6, t: 10, minute: 77, half: 2, sw: true, sl: '2H' }
  ]
};
for (let time = 0; time <= 10; time += 0.1) {
  const minute = minuteAt(halfClock, time);
  const firstHalf = time < 5.5;
  if (firstHalf) assert.ok(minute <= 48, `H1 clock sample ${minute}' at ${time}s`);
  else assert.ok(minute >= 45, `H2 clock sample ${minute}' at ${time}s`);
}
console.log('check-rules: behaviour catalogue, AI validation, and required audits passed');
