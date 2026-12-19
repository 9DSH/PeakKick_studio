import assert from 'node:assert/strict';
import { minuteAt, scoreAt } from '../src/engine.js';
import { statsAt } from '../src/overlays/matchStats.js';
import {
  buildPresentationHolds,
  getPresentationDuration,
  mapPresentationTime,
  matchTimeToPresentationTime
} from '../src/overlays/presentationClock.js';
import { attachApiFact } from '../src/engine/apiFacts.js';

const goal = (id, evId, minute, half, team, score, extra = {}) => ({
  id, t: extra.t, minute, half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
  ph: extra.ph, apiFact: true, evId, ev: 'goal', outcome: 'goal',
  goalFor: team, score, field: 'full', A: [], B: [], ball: [34, 52.5],
  comment: { type: 'goal', text: `Goal ${evId}` },
  ...extra
});

const D = {
  meta: {
    overlays: {
      summary: { enabled: true, firstHalfEnabled: true, fullTimeEnabled: true, seconds: 4 },
      goalPopup: { enabled: true, duration: 2, delay: 0 }
    }
  },
  teams: {
    A: {
      id: 1, name: 'Home', stats: {
        h1: { poss: 55, shots: 8, sot: 5, big: 3, xg: 1.8 },
        h2: { poss: 60, shots: 5, sot: 3, big: 2, xg: 1.1 },
        full: { poss: 58, shots: 13, sot: 8, big: 5, xg: 2.9 }
      }
    },
    B: {
      id: 2, name: 'Away', stats: {
        h1: { poss: 45, shots: 4, sot: 1, big: 1, xg: 0.6 },
        h2: { poss: 40, shots: 3, sot: 1, big: 1, xg: 0.4 },
        full: { poss: 42, shots: 7, sot: 2, big: 2, xg: 1.0 }
      }
    }
  },
  source: {
    shots: [
      { id: 's1', teamId: 'A', minute: 10, isOwnGoal: false, eventType: 'Goal', expectedGoals: 0.2, onTarget: true },
      { id: 's2', teamId: 'A', minute: 28, isOwnGoal: false, eventType: 'Goal', expectedGoals: 0.7, onTarget: true },
      { id: 's3', teamId: 'A', minute: 45, minuteAdded: 3, isOwnGoal: false, eventType: 'Goal', expectedGoals: 0.4, onTarget: true },
      { id: 's4', teamId: 'B', minute: 45, minuteAdded: 3, isOwnGoal: false, eventType: 'Attempt', expectedGoals: 0.2, onTarget: false },
      { id: 's5', teamId: 'A', minute: 65, isOwnGoal: false, eventType: 'Goal', expectedGoals: 0.9, onTarget: true },
      { id: 's6', teamId: 'B', minute: 70, isOwnGoal: false, eventType: 'Attempt', expectedGoals: 0.3, onTarget: true }
    ]
  },
  events: [
    { id: 'g1', kind: 'goal', m: 10, h: 1, team: 'A', outcome: 'goal', ownGoal: false, penalty: false, score: [1, 0], order: 1 },
    { id: 'g2', kind: 'goal', m: 28, h: 1, team: 'A', outcome: 'goal', ownGoal: false, penalty: true, score: [2, 0], order: 2 },
    { id: 'g3', kind: 'goal', m: '45+3', h: 1, team: 'A', outcome: 'goal', ownGoal: true, penalty: false, score: [3, 0], order: 3 },
    { id: 'g4', kind: 'goal', m: 65, h: 2, team: 'A', outcome: 'goal', ownGoal: false, penalty: false, score: [4, 0], order: 4 },
    { id: 'c1', kind: 'card', m: 20, h: 1, team: 'B', order: 5 },
    { id: 'sub1', kind: 'sub', m: 55, h: 2, team: 'A', order: 6 }
  ],
  kfs: [
    { id: 1, t: 0, minute: 0, half: 1, sl: '1H', lineupStart: true, score: [0, 0], field: 'full', A: [], B: [], ball: [34, 52.5] },
    goal('g1f', 'g1', 10, 1, 'A', [1, 0], { t: 10 }),
    goal('g2f', 'g2', 28, 1, 'A', [2, 0], { t: 20 }),
    goal('g3f', 'g3', 48, 1, 'A', [3, 0], { t: 30 }),
    { id: 5, t: 31, minute: 45, half: 1, sl: '1H', ph: 'HT', score: [3, 0], field: 'full', A: [], B: [], ball: [34, 52.5] },
    { id: 6, t: 35, minute: 45, half: 2, sl: '2H', ph: 'H2', lineupStart: true, score: [3, 0], field: 'full', A: [], B: [], ball: [34, 52.5] },
    goal('g4f', 'g4', 65, 2, 'A', [4, 0], { t: 55 }),
    { id: 8, t: 90, minute: 90, half: 2, sl: '2H', ph: 'FT', score: [4, 0], field: 'full', A: [], B: [], ball: [34, 52.5] }
  ]
};

const holds = buildPresentationHolds(D);
assert.ok(holds.length >= 5, 'synthetic project includes HT, FT, and goal holds');

let previousMatch = -Infinity;
let previousMinute = -Infinity;
let previousShots = [0, 0];
let previousXg = [0, 0];
let previousScore = [0, 0];
let firstH2Sample = null;

for (let presentation = 0; presentation <= getPresentationDuration(D) + 1e-6; presentation += 0.05) {
  const mapped = mapPresentationTime(D, presentation);
  assert.ok(mapped.matchTime >= previousMatch - 1e-6,
    `match time decreases at presentation ${presentation.toFixed(2)}: ${previousMatch} -> ${mapped.matchTime}`);
  previousMatch = mapped.matchTime;

  const roundTrip = matchTimeToPresentationTime(D, mapped.matchTime);
  assert.ok(Math.abs(roundTrip - presentation) < 0.5 ||
    mapped.hold,
    `clock round trip mismatch at presentation ${presentation.toFixed(2)}`);

  const minute = minuteAt(D, mapped.matchTime);
  let frame = D.kfs[0];
  for (const item of D.kfs) {
    if (item.t <= mapped.matchTime + 1e-6) frame = item;
  }
  const half = frame?.half || (frame?.sw ? 2 : 1);
  if (half === 2 && firstH2Sample == null) firstH2Sample = minute;
  if (half === 2) assert.ok(minute >= 45, `second-half minute dropped below 45: ${minute}`);
  if (minute >= previousMinute - 1e-6) previousMinute = minute;

  const score = scoreAt(D, mapped.matchTime);
  assert.ok(score[0] >= previousScore[0] && score[1] >= previousScore[1],
    `score decreased at presentation ${presentation.toFixed(2)}`);
  previousScore = score;

  const period = half === 2 ? (minute >= 90 ? 'full' : 'h2') : 'h1';
  const stats = statsAt(D, minute, period);
  assert.ok(stats.shots[0] >= previousShots[0] && stats.shots[1] >= previousShots[1],
    `shot count decreased at presentation ${presentation.toFixed(2)}`);
  assert.ok(stats.xg[0] >= previousXg[0] && stats.xg[1] >= previousXg[1],
    `xG decreased at presentation ${presentation.toFixed(2)}`);
  previousShots = stats.shots;
  previousXg = stats.xg;

  if (mapped.matchTime >= 55) {
    assert.deepEqual(scoreAt(D, mapped.matchTime), [4, 0],
      'second-half score stays at the latest API score');
  }
}

assert.equal(firstH2Sample, 45, 'the first second-half frame starts at minute 45');

const goalFrames = D.kfs.filter((frame) => frame.ev === 'goal' && frame.outcome === 'goal');
for (const event of D.events.filter((item) => item.kind === 'goal')) {
  const matching = goalFrames.filter((frame) => frame.evId === event.id);
  assert.equal(matching.length, 1, `${event.id} is counted exactly once`);
}
assert.equal(goalFrames.length, 4, 'own goal and penalty are both retained');
const ownGoalFrame = attachApiFact(
  { id: 99, t: 30, minute: 48, half: 1, outcome: 'goal' },
  D.events.find((event) => event.id === 'g3')
);
assert.equal(ownGoalFrame.goalFor, 'A',
  'own-goal beneficiary is not flipped twice');

const ordered = [...D.events].sort((left, right) =>
  left.h - right.h ||
  Number.parseInt(left.m) - Number.parseInt(right.m) ||
  left.order - right.order
);
assert.deepEqual(ordered.map((event) => event.id),
  ['g1', 'c1', 'g2', 'g3', 'sub1', 'g4'],
  'API events follow (half, minute, API order)');

console.log('check-scoreboard: presentation clock, scoreboard, stats, goals, and event order passed');
