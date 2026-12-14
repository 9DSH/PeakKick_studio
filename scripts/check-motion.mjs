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
assert.ok(Math.hypot(
  cappedTrack.players.A1.samples.at(-1)[0] - cappedTrack.players.A1.samples[0][0],
  cappedTrack.players.A1.samples.at(-1)[1] - cappedTrack.players.A1.samples[0][1]
) <= 8.001, 'outfield movement is limited to 8 m/s');

const gk = structuredClone(D);
gk.kfs[1].A[0] = [42, 5.5];
const keeperTrack = bakeSegment(gk, 0, 1);
assert.ok(keeperTrack.players.A0.samples.at(-1)[0] <= 39.001,
  'goalkeeper movement is limited to 5 m/s');

const outside = structuredClone(D);
outside.kfs[1].A[1] = [34, 5];
const zoneTrack = bakeSegment(outside, 0, 1);
assert.ok(zoneTrack.players.A1.samples.at(-1)[1] > 50,
  'non-exempt outfield keyframes are clamped to the role zone');
console.log('check-motion: AI interpolation, ball attachment, zone clamp, speed caps, and specials passed');
