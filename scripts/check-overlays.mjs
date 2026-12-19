import assert from 'node:assert/strict';
import { cumulativeXg, linkGoalToShot, shotMatchMinute } from '../src/overlays/stats.js';
import { buildNotifications } from '../src/overlays/notifications.js';
import { buildPresentationHolds, mapPresentationTime, getPresentationDuration } from '../src/overlays/presentationClock.js';
import { normalize } from '../src/engine.js';
import { buildGoalPopupData } from '../src/overlays/goalPopup.js';
import { captureManualGoalPopups, restoreManualGoalPopups } from '../src/ai/directorPipeline.js';
import { drawNotifications } from '../src/overlays/notifications.js';
import { getSummaryLayout } from '../src/overlays/summary.js';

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
assert.equal(normalize({
  meta: { overlays: {}, sound: {}, visual: {} },
  teams: mock.teams,
  kfs: [{ id: 1, t: 0, showBallTrail: true, A: [[34, 50]], B: [[34, 55]], ball: [34, 52.5], stats: {} }]
}).kfs[0].showBallTrail, undefined);

const manualPopupMock = structuredClone(mock);
manualPopupMock.meta.overlays.goalPopup.enabled = true;
manualPopupMock.kfs[1].popup = { enabled: true, kind: 'goal', score: [3, 1], minute: 46, xg: 0.74, distance: 18, assist: 'A1', scorer: 'A1' };
assert.ok(buildPresentationHolds(manualPopupMock).some((hold) =>
  hold.type === 'goal' && hold.data.frameId === 2
), 'a manual popup on a non-goal keyframe creates a goal hold');

const popupData = buildGoalPopupData(manualPopupMock, manualPopupMock.kfs[1]);
assert.ok(popupData.stats.some((stat) => stat.label === 'Score' && stat.value === '3–1'));
assert.ok(popupData.stats.some((stat) => stat.label === 'Minute' && stat.value === "46'"));
assert.ok(popupData.stats.some((stat) => stat.label === 'xG' && stat.value === '0.74'));
delete manualPopupMock.kfs[1].popup.score;
delete manualPopupMock.kfs[1].popup.minute;
delete manualPopupMock.kfs[1].popup.xg;
const automaticPopupData = buildGoalPopupData(manualPopupMock, manualPopupMock.kfs[1]);
assert.ok(automaticPopupData.stats.some((stat) => stat.label === 'Score'));
assert.ok(!automaticPopupData.stats.some((stat) => stat.label === 'Minute' && stat.value === "46'"));

const suppressedGoal = structuredClone(mock);
suppressedGoal.kfs[1].goalFor = 'A';
suppressedGoal.kfs[1].popup = { enabled: false, kind: 'goal' };
suppressedGoal.meta.overlays.goalPopup.enabled = true;
assert.ok(!buildPresentationHolds(suppressedGoal).some((hold) =>
  hold.type === 'goal' && hold.data.frameId === 2
), 'removing an API goal popup suppresses its automatic hold');

const bannerMock = structuredClone(mock);
bannerMock.meta.overlays.notifications = {
  enabled: true, duration: 2.5, width: 720, height: 100, y: 298,
  accent: { substitution: '#22d3ee', yellow: '#f5c542', red: '#ff4d4d' },
  fontSize: 23, animation: 'none',
  fields: { avatar: true, name: true, number: true, minute: true }
};
bannerMock.kfs[1].banner = {
  type: 'sub', visible: true, minute: 45, duration: 2.5,
  swaps: [{ team: 'A', incoming: 'A1', outgoing: 'A0' }]
};
let notificationFillCount = 0;
const notificationCtx = {
  save() {}, restore() {}, translate() {}, beginPath() {}, arc() {}, quadraticCurveTo() {}, closePath() {},
  clip() {}, roundRect() {}, fill() { notificationFillCount++; },
  stroke() {}, fillRect() {}, measureText(text) { return { width: String(text).length * 10 }; },
  drawImage() {}, fillText() {}, setLineDash() {}, moveTo() {}, lineTo() {},
  set globalAlpha(value) {}, set fillStyle(value) {}, set strokeStyle(value) {},
  set lineWidth(value) {}, set lineJoin(value) {}, set lineCap(value) {},
  set textAlign(value) {}, set textBaseline(value) {}, set font(value) {}
};
drawNotifications(notificationCtx, bannerMock, 30, true, bannerMock.kfs[1]);
assert.ok(notificationFillCount > 0, 'a self-contained frame.banner renders without an event');

const overlayFrame = {
  id: 99, minute: 33, popup: { enabled: true, kind: 'goal', score: [2, 1], minute: 34, xg: 0.6, distance: 12, assist: 'A1', scorer: 'A0', extraStats: [{ label: 'Shots', value: 4 }] },
  banner: { type: 'yellow', visible: true, player: 'A0', minute: 33, duration: 3, text: 'Booked' }
};
const savedOverlays = captureManualGoalPopups([overlayFrame]);
const restoredOverlays = { ...overlayFrame, popup: null, banner: null };
restoreManualGoalPopups([restoredOverlays], savedOverlays);
assert.deepEqual(restoredOverlays.popup, overlayFrame.popup);
assert.deepEqual(restoredOverlays.banner, overlayFrame.banner);

const summaryLayoutNine = getSummaryLayout({
  teams: mock.teams,
  source: mock.source,
  events: mock.events,
  kfs: [
    { ph: 'HT', score: [1, 0] },
    { ph: 'FT', score: [2, 1] }
  ]
}, 'full', 0.78);
assert.equal(summaryLayoutNine.panelH, 220 + 9 * 68 + 36);
assert.equal(summaryLayoutNine.y + summaryLayoutNine.panelH / 2, 960);
const summaryLayoutOne = getSummaryLayout(mock, 'full', 0.78, [
  { name: 'One', values: { A: 1, B: 0 } }
]);
assert.ok(summaryLayoutOne.panelH < summaryLayoutNine.panelH);

console.log('check-overlays: xG, notifications, clock, and spotlights passed');
