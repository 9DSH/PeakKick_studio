import assert from 'node:assert/strict';
import { cumulativeXg, linkGoalToShot, shotMatchMinute } from '../src/overlays/stats.js';
import { buildNotifications } from '../src/overlays/notifications.js';
import { buildPresentationHolds, mapPresentationTime, getPresentationDuration } from '../src/overlays/presentationClock.js';
import { normalize } from '../src/engine.js';

const shot = (patch = {}) => ({
  id: 's1', playerId: 'A3', teamId: 'A', minute: 10, minuteAdded: 0,
  expectedGoals: 0.25, eventType: 'Goal', isOwnGoal: false, ...patch
});

const mock = {
  meta: { overlays: { summary: { enabled: false, seconds: 4 }, goalPopup: { enabled: false, duration: 2, delay: 1 } } },
  teams: {
    A: { name: 'Home', color: '#00e5ff', players: [{ name: 'A Player', n: 3 }, { name: 'A Two', n: 7 }] },
    B: { name: 'Away', color: '#f5c542', players: [{ name: 'B Player', n: 9 }] }
  },
  source: { shots: [
    shot(),
    shot({ id: 's2', playerId: 'B1', teamId: 'B', minute: 20, expectedGoals: 0.4 }),
    shot({ id: 's3', playerId: 'A3', teamId: 'A', minute: 45, minuteAdded: 2, expectedGoals: 0.1 }),
    shot({ id: 's4', teamId: 'A', isOwnGoal: true, expectedGoals: 0.9 })
  ] },
  events: [
    { id: 'sub1', kind: 'sub', m: 12, h: 1, team: 'A', swaps: [{ k: 'A', o: 'A0', i: 'A1' }] },
    { id: 'card1', kind: 'card', m: 20, h: 1, team: 'B', player: 'B0', red: false },
    { id: 'card2', kind: 'card', m: 70, h: 2, team: 'A', player: 'A0', red: true }
  ],
  kfs: [
    { id: 1, t: 0, minute: 0, ph: null, A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {} },
    { id: 2, t: 30, minute: 45, ph: 'HT', A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {} },
    { id: 3, t: 31, minute: 45, ph: 'H2', A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {} },
    { id: 4, t: 60, minute: 90, ph: 'FT', A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {} }
  ]
};

assert.equal(shotMatchMinute({ minute: 45, minuteAdded: 2 }), 47);
assert.deepEqual(cumulativeXg(mock, 30), { A: 0.25, B: 0.4 });
assert.equal(cumulativeXg(mock, 47).A, 0.35);

const penalty = { minute: 12, minuteAdded: 0, playerId: 'A3', ownGoal: false };
const linked = linkGoalToShot({ source: { shots: [shot({ minute: 12, playerId: 'A3', expectedGoals: 0.71, eventType: 'Goal' })] } }, penalty);
assert.equal(linked, 0.71);
assert.equal(linkGoalToShot({ source: { shots: [] } }, penalty), null);

const notifications = buildNotifications(mock);
assert.equal(notifications.length, 3);
assert.equal(notifications[0].type, 'sub');
assert.ok(notifications.every((item, index) => index === 0 || notifications[index - 1].minute <= item.minute));

const holds = buildPresentationHolds(mock);
assert.deepEqual(holds, []);
mock.meta.overlays.summary.enabled = true;
mock.meta.overlays.summary.firstHalfEnabled = true;
mock.meta.overlays.summary.seconds = 5;
const summaryHolds = buildPresentationHolds(mock);
assert.ok(summaryHolds.length >= 1);
const atStart = mapPresentationTime(mock, 30);
assert.equal(atStart.matchTime, 30);

const duration = getPresentationDuration(mock);
assert.equal(duration, 71.2);

const normalized = normalize({
  meta: { overlays: {}, sound: {}, visual: {} },
  teams: mock.teams,
  kfs: [
    { id: 1, t: 0, spotlights: { A0: { visible: true, x: 100, y: 200, size: 220 } }, A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {}, comment: { type: 'info', text: '' } },
    { id: 2, t: 1, A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {}, comment: { type: 'info', text: '' } }
  ]
});
assert.equal(normalized.kfs[0].spotlights.A0.visible, true);
assert.equal(normalized.kfs[1].spotlights, undefined);

console.log('check-overlays: xG, notifications, clock, and spotlights passed');
