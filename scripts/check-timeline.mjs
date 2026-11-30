import assert from 'node:assert/strict';
import { copyKeyframeState } from '../src/engine.js';

const source = {
  A: [[10, 20], [30, 40]],
  B: [[50, 60]],
  ball: [34, 52.5],
  hold: 'A1',
  hidden: ['B0'],
  visiblePlayers: ['A1'],
  manual: { players: ['A1'] }
};
const destination = {
  id: 12,
  t: 4.5,
  score: [2, 1],
  comment: { type: 'goal', text: 'Keep destination event' },
  goalFor: 'A',
  movements: { A1: { start: [1, 2], end: [3, 4] } },
  hidden: ['A0']
};
const copied = copyKeyframeState(source, destination);

assert.deepEqual(copied.A, source.A);
assert.deepEqual(copied.B, source.B);
assert.deepEqual(copied.ball, source.ball);
assert.equal(copied.hold, source.hold);
assert.deepEqual(copied.hidden, source.hidden);
assert.deepEqual(copied.visiblePlayers, source.visiblePlayers);
assert.notEqual(copied.A, source.A, 'copied player positions do not share array references');
assert.equal(copied.id, destination.id);
assert.equal(copied.t, destination.t);
assert.deepEqual(copied.score, destination.score);
assert.deepEqual(copied.comment, destination.comment);
assert.equal(copied.goalFor, destination.goalFor);
assert.deepEqual(copied.movements, {});
assert.equal(copied.manual.modified, true);
assert.equal(copied.manual.source, 'manual');
assert.deepEqual(copied.manual.players, source.manual.players);

console.log('Keyframe copy preserves destination metadata and copies on-pitch state.');
