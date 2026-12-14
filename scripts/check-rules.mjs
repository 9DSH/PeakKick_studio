import assert from 'node:assert/strict';
import { BEHAVIOURS } from '../src/behaviours.js';
import { validateProject } from '../src/ai/validate.js';
import { demo } from '../src/engine.js';
import { auditProject } from '../src/simulationAudit.js';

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
  ['A-ZONES', 'A-SPEED', 'A-VISIBILITY', 'A-IDLE', 'A-SUBS']);
console.log('check-rules: behaviour catalogue, AI validation, and required audits passed');
