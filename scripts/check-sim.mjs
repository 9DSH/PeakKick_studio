import assert from 'node:assert/strict';
import { buildMatch, toLineup, MAX_SECONDS, MAX_PLAYER_SPEED } from '../src/importer.js';
import { auditProject } from '../src/simulationAudit.js';

const createLineup = (id, name) => toLineup({ id, name }, {
  formation: '4-3-3',
  starters: Array.from({ length: 11 }, (_, index) => ({
    player_id: `${id}-${index}`,
    name: `${name} ${index}`,
    shirt_number: index + 1,
    position: index === 0 ? 'Goalkeeper' : index < 5 ? 'Defender' : index < 8 ? 'Midfielder' : 'Forward',
    position_id: index + 1
  })),
  subs: [{
    player_id: `${id}-sub`,
    name: `${name} Sub`,
    shirt_number: 12,
    position: 'Forward',
    position_id: 3
  }]
});
const lineups = [createLineup(1, 'Home'), createLineup(2, 'Away')];
const events = [
  { time: { elapsed: 18, extra: 0 }, team: { id: 1 }, player: { id: '1-8' }, type: 'Goal', detail: 'Normal Goal' },
  { time: { elapsed: 55, extra: 0 }, team: { id: 2 }, player: { id: '2-4' }, type: 'Card', detail: 'Red Card' },
  { time: { elapsed: 70, extra: 0 }, team: { id: 1 }, player: { id: '1-5' }, assist: { id: '1-sub' }, type: 'subst' }
];
const shell = buildMatch({
  fixture: { id: 'shell-fixture', date: '2026-12-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, events, [], {}, { shellOnly: true });

assert.equal(MAX_SECONDS, 60);
assert.equal(MAX_PLAYER_SPEED, 8);
assert.equal(shell.kfs.length, 1, 'import creates the lineup shell only');
assert.equal(shell.kfs[0].lineupStart, true);
assert.equal(shell.kfs[0].field, 'full');
assert.equal(shell.kfs[0].sw, false);
assert.equal(shell.events.length, 3, 'all source events are preserved in the shell');
assert.equal(shell.events.find((event) => event.kind === 'goal').player, 'A8');
assert.deepEqual(shell.events.find((event) => event.kind === 'goal').score, [1, 0]);
assert.equal(shell.events.find((event) => event.kind === 'card').red, true);
assert.equal(shell.events.find((event) => event.kind === 'sub').swaps[0].i, 'A11');
assert.equal(auditProject(shell).rules.find((rule) => rule.id === 'A-SPEED').pass, true);
console.log('Match import returns the API-fact shell; replay keyframes are generated separately.');
