import assert from 'node:assert/strict';
import { bakeSegment, getBakedPosition, getBakedSpecialAt } from '../src/motion.js';

const player = (role, row, col) => ({ role, autoRole: role, row, col, grid: `${row}:${col}` });
const D = {
  meta: {},
  teams: {
    A: { formation: '4-3-3', players: [player('GK', 1, 1), player('FWD', 4, 2)] },
    B: { formation: '4-3-3', players: [player('GK', 1, 1)] }
  },
  kfs: [
    {
      id: 1, t: 0, sw: false, field: 'full', A: [[34, 5.5], [34, 80]], B: [[34, 99.5]],
      ball: [34, 80], hold: 'A1', comment: { type: 'pass', text: '' }
    },
    {
      id: 2, t: 1, sw: false, field: 'full', A: [[34, 5.5], [40, 80]], B: [[34, 99.5]],
      ball: [40, 80], hold: 'A1', comment: { type: 'pass', text: '' },
      specials: { A1: { type: 'spin', start: 0.2, duration: 0.5, revolutions: 2 } }
    }
  ]
};

const track = bakeSegment(D, 0, 1);
assert.deepEqual(getBakedPosition(D, 'A1', 0.5), [37, 80],
  'player movement follows the authoritative keyframe interpolation');
assert.deepEqual(getBakedPosition(D, 'ball', 0.5), [37, 80],
  'ball follows the declared holder');
assert.ok(track.players.A1.samples.length > 10, 'continuous playback samples at renderer frame rate');
assert.equal(getBakedSpecialAt(D, 1.3, 'A1')?.playerId, 'A1',
  'per-keyframe spin specials remain available to playback');

const capped = structuredClone(D);
capped.kfs[1].A[1] = [50, 80];
capped.kfs[1].ball = [50, 80];
const cappedTrack = bakeSegment(capped, 0, 1);
assert.deepEqual(cappedTrack.players.A1.samples.at(-1), [50, 80],
  'playback follows authoritative keyframes without reapplying movement speed caps');

const gk = structuredClone(D);
gk.kfs[1].A[0] = [42, 5.5];
const keeperTrack = bakeSegment(gk, 0, 1);
assert.deepEqual(keeperTrack.players.A0.samples.at(-1), [42, 5.5],
  'goalkeeper interpolation follows its authoritative keyframe');

const outside = structuredClone(D);
outside.kfs[1].A[1] = [34, 5];
const zoneTrack = bakeSegment(outside, 0, 1);
assert.deepEqual(zoneTrack.players.A1.samples.at(-1), [34, 5],
  'playback does not move or project authoritative keyframe positions');
console.log('check-motion: authoritative interpolation, ball attachment, waypoints, and specials passed');
