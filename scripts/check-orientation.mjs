import assert from 'node:assert/strict';
import {
  attackDir, fieldForAttacker, frameSw, goalBallPoint, normalizeSecondHalfFrames,
  setFrameOrientation
} from '../src/orientation.js';

assert.equal(attackDir('A', false), 1);
assert.equal(attackDir('A', true), -1);
assert.equal(fieldForAttacker('A', false), 'away');
assert.equal(fieldForAttacker('A', true), 'home');
assert.deepEqual(goalBallPoint('A', false), [34, 109.5]);
assert.deepEqual(goalBallPoint('A', true), [34, -4.5]);

const source = {
  id: 2, t: 30, minute: 46, sw: false, field: 'away',
  A: [[10, 20]], B: [[58, 85]], ball: [20, 40]
};
const oriented = setFrameOrientation(source, true, false);
assert.equal(oriented.field, 'away', 'changing half orientation never flips the selected field view');
assert.equal(frameSw(oriented), true);
assert.deepEqual(oriented.A[0], [58, 85], 'team positions mirror to swap ends');
const normalized = normalizeSecondHalfFrames([
  { ...source, ph: '1H' },
  { ...source, id: 3, t: 30, minute: 46, ph: 'H2', sw: true }
]);
assert.equal(normalized[1].field, 'away');
assert.equal(normalized[1].sw, true);
console.log('Orientation checks passed: half directions change without rotating the field view.');
