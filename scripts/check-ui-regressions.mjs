import assert from 'node:assert/strict';
import { normalizeProjectMeta } from '../src/projectMeta.js';
import { normalizeEvents } from '../src/events.js';
import { stripEventKeys, attachApiFact } from '../src/engine/apiFacts.js';
import { buildPresentationHolds } from '../src/overlays/presentationClock.js';
import { scoreAt, minuteAt } from '../src/engine.js';

const meta = normalizeProjectMeta({});
assert.ok(meta.overlays.notifications);
assert.ok(meta.overlays.summary);
assert.ok(meta.overlays.goalPopup);
assert.equal(meta.ai.model, 'gpt-4.1-mini');

const events = normalizeEvents([
  { kind: 'goal', m: 22, h: 1, team: 'A', player: 'A9', outcome: 'goal', score: [1, 0] },
  { kind: 'card', m: 34, h: 1, team: 'A', player: 'A5', red: false },
  { kind: 'sub', m: 34, h: 1, team: 'A', swaps: [{ k: 'A', o: 'A8', i: 'A11' }] }
]);
assert.equal(events.length, 3);
assert.equal(events[0].h, 1);

const goal = { id: 'g1', kind: 'goal', m: 22, h: 1, team: 'A', player: 'A9', outcome: 'goal', score: [1, 0] };
const frame = attachApiFact({ preset: { tactical: true, role: 'finish', group: 'director-api-g1' } }, goal, 'api-g1');
assert.equal(frame.evId, 'g1');
assert.equal(frame.goalFor, 'A');
assert.equal(frame.preset.momentKey, 'api-g1');
const bridge = stripEventKeys({ ...frame, t: 2, reset: true });
assert.equal(bridge.goalFor, undefined);
assert.equal(bridge.evId, undefined);
assert.equal(bridge.apiFact, undefined);

const project = {
  meta: normalizeProjectMeta({ overlays: { summary: { enabled: true, firstHalfEnabled: true, fullTimeEnabled: true, seconds: 1 }, goalPopup: { enabled: true, duration: 2, delay: 0 } } }),
  kfs: [
    { id: 1, t: 0, ph: 'HT', minute: 45, half: 1 },
    { id: 2, t: 1, ph: 'FT', minute: 90, half: 2 },
    { id: 3, t: 2, apiFact: true, ev: 'goal', goalFor: 'A', evId: 'g1', outcome: 'goal', comment: { type: 'goal' } }
  ]
};
const holds = buildPresentationHolds(project);
assert.equal(holds.filter((hold) => hold.type === 'goal').length, 1);
assert.equal(holds.find((hold) => hold.type === 'summary' && hold.data.period === 'h1').data.frameId, 1);
assert.equal(holds.find((hold) => hold.type === 'summary' && hold.data.period === 'full').data.frameId, 2);

const duplicateGoalProject = {
  ...project,
  events: [
    { id: 'g1', kind: 'goal', team: 'A', player: 'A9', outcome: 'goal', score: [1, 0], m: 22, h: 1 }
  ],
  kfs: [
    { id: 3, t: 2, apiFact: true, evId: 'g1', ev: 'goal', goalFor: 'A', actor: 'A9', outcome: 'goal', comment: { type: 'goal' } },
    { id: 4, t: 3, goalFor: 'A', actor: 'A9', outcome: 'goal', comment: { type: 'goal' } }
  ],
  teams: { A: { players: [{ name: 'Mbappe', n: 9 }] }, B: { players: [] } }
};
const duplicateHolds = buildPresentationHolds(duplicateGoalProject);
assert.equal(duplicateHolds.filter((hold) => hold.type === 'goal').length, 1,
  'duplicate preset goal stages produce only one pop-up');
assert.deepEqual(scoreAt(duplicateGoalProject, 2.5), [1, 0]);

const halftimeClock = {
  kfs: [
    { id: 1, t: 0, minute: 0, half: 1, sw: false },
    { id: 2, t: 5, minute: 45, half: 1, sw: false, ph: 'HT' },
    { id: 3, t: 6, minute: 45, half: 2, sw: true, ph: 'H2' },
    { id: 4, t: 10, minute: 60, half: 2, sw: true }
  ]
};
for (let time = 6; time <= 10; time += 0.1) {
  assert.ok(minuteAt(halftimeClock, time) >= 45,
    'second-half clock never resets below 45');
}

console.log('UI/meta, notification, reset and pop-up regression checks passed.');
