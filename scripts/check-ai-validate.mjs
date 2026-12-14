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
const repaired = repairFrames(D, [frame]);
assert.deepEqual(validateChunk(D, repaired).filter((error) => error.code === 'zone'), []);
assert.ok(validateChunk(D, [{ ...frame, t: 59 }]).some((error) => error.code === 'time'));
console.log('AI validation checks passed.');
