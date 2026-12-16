import assert from 'node:assert/strict';
import { validateChunk } from '../src/ai/validate.js';
import { repairFrames } from '../src/ai/repair.js';

const D = {
  teams: {
    A: { formation: '4-3-3', players: [
      { role: 'GK', row: 1, col: 1, grid: '1:1' },
      { role: 'FWD', row: 4, col: 2, grid: '4:2' }
    ] },
    B: { formation: '4-3-3', players: [{ role: 'GK', row: 1, col: 1, grid: '1:1' }] }
  },
  meta: {}
};
const frame = {
  id: 2, t: 1, minute: 1, field: 'home', sw: false,
  A: [[34, 5], [34, 5]], B: [[34, 100]], ball: [34, 52.5],
  comment: { type: 'pass', text: '' }, actor: 'A0', hold: null
};
const errors = validateChunk(D, [frame]);
assert.ok(errors.some((error) => error.code === 'zone'));
assert.ok(!errors.some((error) => error.code === 'visibility'),
  'home camera covers the physical y=0 half of the pitch');
const repaired = repairFrames(D, [frame]);
assert.deepEqual(validateChunk(D, repaired).filter((error) => error.code === 'zone'), []);
assert.ok(!validateChunk(D, [{ ...frame, t: 61 }]).some((error) => error.code === 'time'),
  'uncapped timelines may exceed 60 seconds');
D.meta.replayLimit = { enabled: true, seconds: 60 };
assert.ok(validateChunk(D, [{ ...frame, t: 61 }]).some((error) => error.code === 'time'),
  'the optional replay cap is still validated');
D.meta.replayLimit.enabled = false;

const nearbyEvents = [
  { id: 'e1', kind: 'card', m: 1, h: 1, team: 'A', player: 'A0', red: false },
  { id: 'e2', kind: 'card', m: 1, h: 1, team: 'A', player: 'A0', red: false }
];
const eventFrames = nearbyEvents.map((event, index) => ({
  ...frame,
  id: index + 10,
  t: 1 + index * 0.2,
  minute: event.m,
  half: 1,
  field: 'full',
  actor: event.player,
  evId: event.id,
  ev: event.kind,
  apiFact: true,
  comment: { type: 'yellow', text: 'API card' }
}));
const nearbyProject = { ...D, events: nearbyEvents, kfs: eventFrames };
assert.ok(!validateChunk(nearbyProject, eventFrames, { project: true })
  .some((error) => error.code === 'idle-sequence'),
'back-to-back API facts are not required to fit a full quiet phase between them');
console.log('AI validation checks passed.');
