import assert from 'node:assert/strict';
import { bakeSegment, getBakedPosition, MAX_PLAYER_SPEED, normalizeMotionSettings, seedFrom } from '../src/motion.js';
import { pos } from '../src/engine.js';
import { depthScale, proj, view } from '../src/engine.js';

const players = (count = 11) => Array.from({ length: count }, (_, i) => ({
  n: i + 1,
  name: `P${i}`,
  role: i === 0 ? 'GK' : i < 5 ? 'DEF' : i < 9 ? 'MID' : 'FWD'
}));
const makeFrame = (t, hold = 'A8') => ({
  id: t,
  t,
  field: 'full',
  sw: false,
  A: Array.from({ length: 11 }, (_, i) => [34 + (i % 4) * 8 - 12, 20 + i * 5]),
  B: Array.from({ length: 11 }, (_, i) => [34 + (i % 4) * 8 - 12, 85 - i * 5]),
  ball: [34, 52.5],
  hold
});

const D = {
  id: 'motion-check',
  meta: { motion: normalizeMotionSettings({}) },
  teams: { A: { players: players() }, B: { players: players() } },
  kfs: [makeFrame(0, 'A8'), makeFrame(3, 'A9')]
};

const first = bakeSegment(D, 0, 1);
const second = bakeSegment(D, 0, 1);
assert.ok(first && second, 'segment bakes');
assert.deepEqual(first.players.A8.samples, second.players.A8.samples, 'same seed and state is deterministic');
assert.equal(seedFrom(D.id, 0), seedFrom(D.id, 0), 'seed is stable');

const flight = first.holderSamples.findIndex((holder) => holder == null);
assert.ok(flight > 0 && flight < first.holderSamples.length - 1, 'possession change contains a free-ball flight');
assert.notDeepEqual(first.ball[flight], first.ball[flight - 1], 'ball advances during the pass flight');
assert.equal(first.holderSamples.at(-1), 'A9', 'possession switches after the flight');

for (const [id, track] of Object.entries(first.players)) {
  let previous = track.samples[0];
  for (let i = 1; i < track.samples.length; i++) {
    const point = track.samples[i];
    const speed = Math.hypot(point[0] - previous[0], point[1] - previous[1]) * 30;
    assert.ok(speed <= MAX_PLAYER_SPEED + 1e-6, `${id} stays under maximum speed`);
    previous = point;
  }
}

const pinned = makeFrame(0, 'A8');
pinned.manual = { modified: true, source: 'manual', players: ['A8'] };
const pinnedEnd = makeFrame(3, 'A8');
pinnedEnd.manual = { modified: true, source: 'manual', players: ['A8'] };
pinnedEnd.A[8] = [61, 70];
const pinnedD = { ...D, kfs: [pinned, pinnedEnd] };
const pinnedTrack = bakeSegment(pinnedD, 0, 1);
assert.deepEqual(pinnedTrack.players.A8.samples.at(-1), [61, 70], 'manual player follows its pinned target');

const spinFrame = makeFrame(0, 'A8');
spinFrame.specials = { A8: { type: 'spin', start: 0.2, duration: 1, dir: 'forward', vfx: true, sound: true } };
const spinD = { ...D, kfs: [spinFrame, makeFrame(3, 'A8')] };
const spinTrack = bakeSegment(spinD, 0, 1);
assert.ok(spinTrack.specialEvents.length === 1 && spinTrack.specialEvents[0].playerId === 'A8', 'spin is generated once and only for holder');
const spinBefore = pos(spinD, 'ball', 0.3);
const spinAfter = pos(spinD, 'ball', 0.7);
assert.notDeepEqual(spinBefore, spinAfter, 'ball orbits around the player during spin');
const camera = view('full', 'stretch', false);
const playerAtSpin = pos(spinD, 'A8', 0.3);
const playerPixel = proj(camera, playerAtSpin);
const ballPixel = proj(camera, spinBefore);
assert.ok(Math.hypot(playerPixel[0] - ballPixel[0], playerPixel[1] - ballPixel[1]) >
  27 * depthScale(camera, playerAtSpin), 'attached ball remains outside the player circle');

for (const [id, track] of Object.entries(first.players)) {
  const anchor = D.kfs[0][id[0]][+id.slice(1)];
  for (const point of track.samples) {
    assert.ok(Math.hypot(point[0] - anchor[0], point[1] - anchor[1]) <= 7 + 1e-6,
      `${id} remains within its role anchor radius`);
  }
}

const distantStart = makeFrame(10, null);
distantStart.A[8] = [60, 85];
const returnEnd = makeFrame(25, null);
returnEnd.A[8] = [60, 85];
const returnD = {
  ...D,
  meta: { motion: normalizeMotionSettings({ idleWanderRadius: 0 }) },
  kfs: [makeFrame(0, null), distantStart, returnEnd]
};
const returnTrack = bakeSegment(returnD, 1, 2).players.A8.samples;
const lineupAnchor = returnD.kfs[0].A[8];
assert.ok(Math.hypot(
  returnTrack.at(-1)[0] - lineupAnchor[0],
  returnTrack.at(-1)[1] - lineupAnchor[1]
) <= 7, 'a player far from their lineup role returns to its anchor');

for (const point of [[34, 108], [-3, 50], [72, 50], [34, -5]]) {
  const D2 = { ...D, kfs: [{ ...makeFrame(0), ball: point, hold: null }, { ...makeFrame(3), ball: point, hold: null }] };
  const sampled = getBakedPosition(D2, 'ball', 1);
  assert.ok(Array.isArray(sampled) && sampled.every(Number.isFinite), 'baked ball samples are finite');
}

console.log('check-motion: ok');
