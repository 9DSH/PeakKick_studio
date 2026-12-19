import assert from 'node:assert/strict';
import { buildGoalPopupData, computeGoalDistance } from '../src/overlays/goalPopup.js';
import { periodStats } from '../src/overlays/summary.js';
import { buildNotifications } from '../src/overlays/notifications.js';
import { buildPresentationHolds } from '../src/overlays/presentationClock.js';
import {
  captureManualGoalPopups,
  regenerateDirectorMoment,
  restoreManualGoalPopups
} from '../src/ai/directorPipeline.js';

const D = {
  teams: {
    A: { id: 1, name: 'Home', color: '#00e5ff', players: [
      { name: 'Ada', surname: 'Sama', n: 9 },
      { name: 'Bea', surname: 'Assist', n: 10 }
    ] },
    B: { id: 2, name: 'Away', color: '#f5c542', players: [{ name: 'Cian', surname: 'Away', n: 7 }] }
  },
  events: [
    { id: 'g1', kind: 'goal', m: 18, team: 'A', scorer: 'A0', assister: 'A1', xg: 0.31 },
    { id: 's1', kind: 'sub', m: 55, h: 2, team: 'A', swaps: [
      { k: 'A', i: 'A1', o: 'A0' },
      { k: 'A', i: 'A0', o: 'A1' }
    ] },
    { id: 'c1', kind: 'card', m: 20, h: 1, team: 'A', player: 'A0', red: false },
    { id: 'c2', kind: 'card', m: 70, h: 2, team: 'B', player: 'B0', red: true }
  ],
  source: {
    shots: [{ id: 'shot1', playerId: 'A0', teamId: 'A', minute: 18, distance: 18 }],
    fullStats: [
      { team: { id: 1 }, firstHalf: [{ name: 'General', items: [
        { key: 'ball_possession', title: 'Ball possession', value: '55%' },
        { key: 'expected_goals', title: 'Expected goals', value: '1.2' },
        { key: 'shots_on_target', title: 'Shots on target', value: '4' },
        { key: 'passes', title: 'Passes', value: '220' },
        { key: 'accurate_passes', title: 'Accurate passes', value: '180' },
        { key: 'duels_won', title: 'Duels won', value: '30' },
        { key: 'saves', title: 'Keeper saves', value: '2' }
      ] }], statistics: [{ name: 'General', items: [
        { key: 'ball_possession', title: 'Ball possession', value: '52%' },
        { key: 'expected_goals', title: 'Expected goals', value: '2.1' },
        { key: 'shots_on_target', title: 'Shots on target', value: '7' },
        { key: 'passes', title: 'Passes', value: '500' },
        { key: 'accurate_passes', title: 'Accurate passes', value: '420' },
        { key: 'duels_won', title: 'Duels won', value: '70' },
        { key: 'saves', title: 'Keeper saves', value: '5' }
      ] }] },
      { team: { id: 2 }, firstHalf: [{ name: 'General', items: [
        { key: 'ball_possession', title: 'Ball possession', value: '45%' },
        { key: 'expected_goals', title: 'Expected goals', value: '0.8' },
        { key: 'shots_on_target', title: 'Shots on target', value: '2' },
        { key: 'passes', title: 'Passes', value: '180' },
        { key: 'accurate_passes', title: 'Accurate passes', value: '140' },
        { key: 'duels_won', title: 'Duels won', value: '25' },
        { key: 'saves', title: 'Keeper saves', value: '3' }
      ] }], statistics: [{ name: 'General', items: [
        { key: 'ball_possession', title: 'Ball possession', value: '48%' },
        { key: 'expected_goals', title: 'Expected goals', value: '1.4' },
        { key: 'shots_on_target', title: 'Shots on target', value: '4' },
        { key: 'passes', title: 'Passes', value: '430' },
        { key: 'accurate_passes', title: 'Accurate passes', value: '350' },
        { key: 'duels_won', title: 'Duels won', value: '62' },
        { key: 'saves', title: 'Keeper saves', value: '7' }
      ] }] }
    ]
  },
  kfs: [
    { id: 'ht', t: 45, ph: 'HT', score: [1, 0] },
    { id: 'h2', t: 46, ph: 'H2', score: [1, 0] },
    { id: 'ft', t: 90, ph: 'FT', score: [2, 1] }
  ],
  meta: { overlays: { summary: { enabled: true, firstHalfEnabled: true, fullTimeEnabled: true, seconds: 5 } } }
};

const goalFrame = { id: 'gkf', evId: 'g1', goalFor: 'A', scorer: 'A0', A: [[34, 87], [34, 70]], B: [], minute: 18, sw: false };
const popup = buildGoalPopupData(D, goalFrame);
assert.ok(popup.stats.some((row) => row.label === 'Distance'));
assert.ok(popup.stats.some((row) => row.label === 'Assist by'));
assert.ok(!popup.stats.some((row) => /Goal type|Shot outcome/i.test(row.label)));
assert.equal(popup.stats.find((row) => row.label === 'Distance').value, '18 m');
assert.equal(popup.stats.find((row) => row.label === 'Assist by').value, 'Assist');

goalFrame.popup = { distance: 22, assist: 'A1' };
const manualPopup = buildGoalPopupData(D, goalFrame);
assert.equal(manualPopup.stats.find((row) => row.label === 'Distance').value, '22 m');
assert.equal(manualPopup.stats.find((row) => row.label === 'Assist by').value, 'Assist');
goalFrame.popup.assist = null;
assert.equal(buildGoalPopupData(D, goalFrame).stats.find((row) => row.label === 'Assist by').value, '–');

assert.equal(computeGoalDistance(goalFrame, 'A0', false), 18);
assert.equal(computeGoalDistance({ ...goalFrame, A: [[34, 18]], sw: true }, 'A0', true), 18);

const h1 = periodStats(D, 'h1');
const full = periodStats(D, 'full');
assert.deepEqual(h1.map((row) => row.name), [
  'Ball possession', 'Expected goals (xG)', 'Shots on target', 'Passes',
  'Accurate passes', 'Duels won', 'Keeper saves', 'Yellow cards', 'Red cards'
]);
assert.deepEqual(full.map((row) => row.name), h1.map((row) => row.name));
assert.equal(h1.find((row) => row.name === 'Ball possession').values.A, '55%');
assert.equal(full.find((row) => row.name === 'Ball possession').values.A, '52%');
assert.equal(h1.find((row) => row.name === 'Yellow cards').values.A, 1);
assert.equal(full.find((row) => row.name === 'Red cards').values.B, 1);
assert.equal(h1.find((row) => row.name === 'Red cards').values.B, 0);

const notifications = buildNotifications(D);
const sub = notifications.find((item) => item.type === 'sub');
assert.ok(sub);
assert.deepEqual(sub.swaps.map((swap) => [swap.incoming, swap.outgoing]), [['A1', 'A0'], ['A0', 'A1']]);

const holds = buildPresentationHolds(D);
assert.ok(holds.some((hold) => hold.type === 'summary' && hold.data.period === 'h1' && hold.atMatchTime === 45));
assert.ok(holds.some((hold) => hold.type === 'summary' && hold.data.period === 'full' && hold.atMatchTime === 90));

const noPopup = structuredClone(D);
noPopup.directorScripts = { scripts: [], cacheKey: 'test', fallbackCount: 0, momentKeys: ['g'] };
noPopup.kfs = [{ id: 'gkf', t: 18, minute: 18, momentId: 'g', goalFor: 'A', scorer: 'A0', popup: { distance: 23, assist: 'A1' } }];
noPopup.events = [{ id: 'g1', kind: 'goal', m: 18, team: 'A', scorer: 'A0', assister: 'A1' }];
assert.throws(() => regenerateDirectorMoment(noPopup, 'g'), /No cached|director moment/i);

const manualFrames = [{ evId: 'g1', minute: 18, goalFor: 'A', scorer: 'A0', popup: { distance: 23, assist: 'A1' } }];
const captured = captureManualGoalPopups(manualFrames);
assert.deepEqual(captured[0].popup, { distance: 23, assist: 'A1' });
const regeneratedFrames = [{ evId: 'g1', minute: 18, goalFor: 'A', scorer: 'A0', popup: {} }];
restoreManualGoalPopups(regeneratedFrames, captured);
assert.equal(regeneratedFrames[0].popup.distance, 23);
assert.equal(regeneratedFrames[0].popup.assist, 'A1');

console.log('check-stats-cards: goal, stats cards, regenerate fields, and sub swaps passed');
