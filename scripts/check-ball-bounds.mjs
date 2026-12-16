import assert from 'node:assert/strict';
import { BALL_WORLD_LIMITS, bAt, insideBallWorldLimits, isBallInsideGoal, proj, renderBallPosition, renderPlayerPosition, view } from '../src/engine.js';
import { goalBallPoint, mirrorBallPoint, mirrorPoint } from '../src/orientation.js';
import { buildPreset, outcomeBallPoint } from '../src/presets.js';

for (const field of ['full', 'home', 'away']) {
  const camera = view(field, 'stretch', false);
  for (const point of [[34, 110], [-3, 50], [72, 50], [34, -5]]) {
    const projected = proj(camera, point);
    assert.ok(projected.every(Number.isFinite), `${field}: ${point} must project finitely`);
  }
}

assert.ok(insideBallWorldLimits(view('away', 'stretch', false), goalBallPoint('A', false)),
  'the away goal camera allows the ball to travel inside its goal');
assert.ok(insideBallWorldLimits(view('home', 'stretch', true), goalBallPoint('A', true)),
  'the home goal camera allows the ball to travel inside its goal after the half change');

for (const point of [[34, 110], [-3, 50], [72, 50], [34, -5]]) {
  const mirrored = mirrorBallPoint(point);
  assert.deepEqual(mirrorBallPoint(mirrored), point, 'ball mirroring is reversible');
  assert.ok(mirrored[0] >= -25 && mirrored[0] <= 93, 'mirrored ball x remains in fallback range');
  assert.ok(mirrored[1] >= -30 && mirrored[1] <= 135, 'mirrored ball y remains in fallback range');
}

assert.deepEqual(goalBallPoint('A', false), [34, 109.5]);
assert.deepEqual(goalBallPoint('A', true), [34, -4.5]);
assert.ok(isBallInsideGoal('A', false, goalBallPoint('A', false)));
assert.ok(isBallInsideGoal('A', true, goalBallPoint('A', true)));

const penaltyContext = {
  side: 'A',
  sw: false,
  field: 'away',
  minute: 20,
  startT: 1,
  group: 'ball-check',
  teams: {
    A: { players: Array.from({ length: 11 }, (_, i) => ({ n: i + 1, name: `A${i}`, role: i === 0 ? 'GK' : i < 5 ? 'DEF' : i < 9 ? 'MID' : 'FWD' })) },
    B: { players: Array.from({ length: 11 }, (_, i) => ({ n: i + 1, name: `B${i}`, role: i === 0 ? 'GK' : i < 5 ? 'DEF' : i < 9 ? 'MID' : 'FWD' })) }
  },
  positions: {
    A: Array.from({ length: 11 }, (_, i) => [34, 8 + i * 4]),
    B: Array.from({ length: 11 }, (_, i) => [34, 97 - i * 4])
  },
  score: [0, 0],
  stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }
};
const wide = buildPreset('penalty', penaltyContext, { side: 'center', outcome: 'wide' }).at(-1);
assert.ok(wide.ball[0] < 27 || wide.ball[0] > 41, 'wide penalty ends outside the post width');
assert.ok(wide.ball[1] > 105, 'wide penalty/shot ends beyond the goal line');
const goalPoint = outcomeBallPoint({ side: 'A', sw: false }, 'goal', 'right-low');
assert.ok(goalPoint[1] > 105, 'goal ball is behind the goal line');

for (const field of ['full', 'home', 'away']) {
  const camera = view(field, 'stretch', false);
  const player = { size: 1 };
  assert.ok(renderPlayerPosition(camera, [-20, 50], player)[0] >= 0);
  assert.ok(renderPlayerPosition(camera, [90, 50], player)[0] <= 68);
}

const camera = view('full', 'stretch', false);
assert.deepEqual([BALL_WORLD_LIMITS.x.length, BALL_WORLD_LIMITS.y.length], [2, 2]);
for (const point of [[34, 110], [-3, 50], [72, 50], [34, -5]]) {
  const rendered = renderBallPosition(camera, point);
  assert.ok(rendered.every(Number.isFinite), 'rendered out-of-pitch ball is finite');
  assert.ok(insideBallWorldLimits(camera, point), 'requested test point is in the projection-safe window');
}

console.log('check-ball-bounds: ok');
