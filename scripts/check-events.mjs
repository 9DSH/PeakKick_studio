import assert from 'node:assert/strict';
import { normalizeEvent, normalizeEvents } from '../src/events.js';

const shell = normalizeEvent({
  id: 'g1', kind: 'goal', m: '22', h: 1, team: 'A', player: 'A9',
  assister: 'A10', ownGoal: false, penalty: false, outcome: 'goal'
});
assert.equal(shell.kind, 'goal');
assert.equal(shell.team, 'A');
assert.equal(shell.player, 'A9');
assert.equal(shell.h, 1);

const legacyCard = normalizeEvent({ id: 'c1', kind: 'Card', m: 34, k: 'B', i: 4, red: false });
assert.equal(legacyCard.team, 'B');
assert.equal(legacyCard.player, 'B4');
assert.equal(legacyCard.red, false);

const legacySub = normalizeEvent({
  id: 's1', kind: 'sub', m: 34, h: 1, team: 'A',
  swaps: [{ k: 'A', o: 'A2', i: 'A8' }]
});
assert.deepEqual(legacySub.swaps, [{ k: 'A', o: 'A2', i: 'A8' }]);

const stoppage = normalizeEvent({ kind: 'card', m: '45+3', h: 1, team: 'A', i: 3 });
assert.equal(stoppage.h, 1);

assert.equal(normalizeEvents([shell, legacyCard, legacySub]).length, 3);
console.log('Canonical event normalization round-trips passed.');
