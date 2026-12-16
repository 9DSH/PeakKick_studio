import assert from 'node:assert/strict';
import { buildDirectorContext, buildMatchContext } from '../src/ai/context.js';

const player = (role, row, col) => ({ role, row, col, grid: `${row}:${col}`, name: `${role} ${row}`, n: row });
const D = {
  teams: {
    A: { name: 'Home', formation: '4-3-3', players: [player('GK', 1, 1), player('FWD', 4, 2)] },
    B: { name: 'Away', formation: '4-4-2', players: [player('GK', 1, 1)] }
  },
  events: [
    { id: 'g1', kind: 'goal', m: 20, h: 1, team: 'A', player: 'A1', score: [1, 0], penalty: true },
    { id: 's1', kind: 'sub', m: 30, h: 1, swaps: [{ k: 'A', o: 'A1', i: 'A2' }] }
  ],
  match: { id: 'fixture' },
  narration: [{ minute: 20, tempo: 'fast', buildUp: 'counter', passOrder: ['A1'], pressure: 'high', params: { outcome: 'goal' } }],
  meta: { initialPassCount: 4 }
};

const context = buildMatchContext(D);
assert.deepEqual(context.coordinatePack.world, { x: [0, 68], y: [0, 105] });
assert.deepEqual(context.teams.A.players[1].zone.u.length, 2);
assert.equal(context.immutableFacts.events[0].source, 'PitchAPI');
assert.equal(context.immutableFacts.events[0].penalty, true);
assert.deepEqual(context.immutableFacts.events[1].swaps[0], {
  team: 'A', outgoing: 'A1', incoming: 'A2'
});
assert.equal(context.timeBudget.initialPassCount, 4);
assert.equal(context.narration.events[0].buildUp, 'counter');
assert.ok(context.behaviours.some((item) => item.id === 'press_carrier'));
const director = buildDirectorContext(D);
assert.equal(director.apiFacts.events[0].half, 1);
assert.deepEqual(director.narration.events[0].params, { outcome: 'goal' });
assert.deepEqual(director.teams.A.players[1].id, 'A1');
assert.equal(JSON.stringify(director).includes('"x"'), false,
  'director context contains no AI-generated position coordinates');
console.log('AI context checks passed.');
