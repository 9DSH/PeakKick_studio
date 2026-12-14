import assert from 'node:assert/strict';
import { buildMatch, toLineup } from '../src/importer.js';
import { buildPreset } from '../src/presets.js';
import { GOALKEEPER_DEPTH_M } from '../src/presetUtils.js';
import { presence } from '../src/engine.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from '../src/roleZones.js';
import {
  setTeamFormation,
  formationSlots,
  firstVacantFormationSlot
} from '../src/simulation.js';

function lineup(id, name, includePositions = true) {
  const players = [
    ['DEF', '2:1'], ['DEF', '2:2'], ['DEF', '2:3'], ['DEF', '2:4'],
    ['MID', '3:1'], ['MID', '3:2'], ['MID', '3:3'], ['MID', '3:4'],
    ['FWD', '4:1'], ['FWD', '4:2'], ['GK', '1:1']
  ];
  return {
    team: { id, name },
    formation: '4-4-2',
    startXI: players.map(([role, grid], index) => ({
      player: {
        id: `${id}-${index}`,
        name: index === 0 ? 'Fullback' : `${name} Player ${index}`,
        number: index + 1,
        ...(includePositions ? {
          position: role === 'GK' ? 'Goalkeeper' : role === 'DEF' ? 'Defender' : role === 'MID' ? 'Midfielder' : 'Forward'
        } : {}),
        grid
      }
    })),
    substitutes: []
  };
}

const lineups = [lineup(1, 'Home'), lineup(2, 'Away', false)];
const match = buildMatch({
  fixture: { id: 1, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, [], []);

const shell = buildMatch({
  fixture: { id: 2, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, [{
  type: 'Goal', detail: 'Normal Goal', time: { elapsed: 12, extra: 0 },
  team: { id: 1 }, player: { id: '1-8' }, assist: { id: '1-5' }
}, {
  type: 'Card', detail: 'Yellow Card', time: { elapsed: 20, extra: 0 },
  team: { id: 2 }, player: { id: '2-1' }
}], [], {}, { shellOnly: true });
assert.equal(shell.kfs.length, 1, 'API import returns only the deterministic lineup shell');
assert.equal(shell.events.find((event) => event.kind === 'goal').player, 'A8',
  'shell keeps the API goal scorer as an immutable player id');
assert.deepEqual(shell.events.find((event) => event.kind === 'goal').score, [1, 0],
  'shell records the authoritative score at the goal');
assert.equal(shell.events.find((event) => event.kind === 'card').player, 'B1',
  'shell keeps the API card recipient');

assert.equal(match.teams.A.players[0].role, 'DEF', 'roster order does not turn a defender into a goalkeeper');
assert.equal(match.teams.A.players[10].role, 'GK', 'API goalkeeper position is honored even when listed last');
assert.equal(match.teams.B.players[0].role, 'DEF', 'grid inference does not treat the first roster entry as goalkeeper');
assert.equal(match.teams.B.players[10].role, 'GK', 'the unique goalkeeper grid row identifies the keeper without position labels');
assert.deepEqual(match.kfs[0].A[10], [34, 5.5], 'home keeper starts at the configured own-goal depth');
assert.deepEqual(match.kfs[0].B[10], [34, 105 - 5.5], 'away keeper starts at the opposite own-goal depth');
assert.ok(match.kfs[0].A[0][1] > GOALKEEPER_DEPTH_M, 'defender retains a defender formation position');

const manualRoleMatch = buildMatch({
  fixture: { id: 4, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, [], [], { A: { 0: 'GK' }, B: {} });
assert.equal(manualRoleMatch.teams.A.players[0].role, 'GK',
  'a manually locked goalkeeper role overrides the API lineup role');
assert.equal(manualRoleMatch.teams.A.players[0].roleLocked, true,
  'manual role overrides remain marked for re-simulation');
assert.equal(manualRoleMatch.teams.A.players.filter((player) => player.role === 'GK').length, 1,
  'manually selecting a goalkeeper demotes the previous automatic goalkeeper');
assert.deepEqual(manualRoleMatch.kfs[0].A[0], [34, 5.5],
  'the manually locked goalkeeper is placed on the six-yard line');
assert.ok(manualRoleMatch.kfs[0].A[10][1] > GOALKEEPER_DEPTH_M,
  'the previous automatic goalkeeper is placed back in the outfield');

const codedPositions = ['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD'];
const codedLineup = toLineup({ id: 8 }, {
  formation: '4-4-2',
  starters: codedPositions.map((position, index) => ({
    player_id: `coded-${index}`,
    shirt_number: index + 1,
    name: `Coded ${position} ${index}`,
    position
  })),
  subs: []
});
const codedMatch = buildMatch({
  fixture: { id: 8, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 8, name: 'Coded Home' }, away: { id: 9, name: 'Coded Away' } }
}, [codedLineup, codedLineup], [], []);
assert.deepEqual(codedMatch.teams.A.players.map((player) => player.role), codedPositions,
  'short role codes are normalized into goalkeeper, defender, midfielder, and forward roles');
const codedDefenderMax = Math.max(...codedMatch.kfs[0].A.slice(1, 5).map((position) => position[1]));
const codedForwardMin = Math.min(...codedMatch.kfs[0].A.slice(9).map((position) => position[1]));
assert.ok(codedDefenderMax < 42,
  'coded defenders retain a defensive line rather than being mapped as midfielders');
assert.ok(codedForwardMin > codedDefenderMax,
  'coded forwards retain positions ahead of defenders at kickoff');

const preset = buildPreset('counter', {
  side: 'B',
  field: 'home',
  teams: match.teams,
  positions: { A: match.kfs[0].A, B: match.kfs[0].B },
  minute: 20,
  startT: 1,
  score: [0, 0],
  stats: { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }
}, { attackers: 3, defenders: 3, outcome: 'saved' });

const firstPresetFrame = preset[0];
const defenders = match.teams.A.players
  .map((player, index) => ({ player, index }))
  .filter(({ player }) => player.role === 'DEF')
  .slice(0, 3);
assert.equal(defenders.filter(({ index }) => !firstPresetFrame.hidden.includes(`A${index}`)).length, 3,
  'counter preset displays the requested outfield defenders');
assert.equal(match.teams.B.players.filter((player, index) =>
  player.role !== 'GK' && !firstPresetFrame.hidden.includes(`B${index}`)
).length, 3, 'counter preset displays only the requested outfield attackers');
assert.ok(firstPresetFrame.hidden.includes('B10'), 'the attacking goalkeeper is not mistaken for an attacker');
assert.ok(defenders.every(({ index }) => firstPresetFrame.A[index][1] < 52.5),
  'counter defenders are positioned inside the defending team field');
assert.ok(!firstPresetFrame.hidden.includes('A10'), 'the defending keeper remains visible in addition to the outfield defenders');
assert.deepEqual(firstPresetFrame.A[10], [34, GOALKEEPER_DEPTH_M], 'preset keeps the actual API goalkeeper on the six-yard line');
assert.deepEqual(defenders.map(({ index }) => firstPresetFrame.A[index]), defenders.map(({ index }) => match.kfs[0].A[index]),
  'preset setup preserves the defenders imported formation positions');
for (const frame of preset) {
  for (const { index } of defenders) {
    assert.ok(frame.A[index][1] <= 52.5, 'defenders remain inside their own half');
  }
}
assert.ok(preset.slice(1).some((frame) => defenders.some(({ index }) =>
  frame.A[index][0] !== firstPresetFrame.A[index][0] || frame.A[index][1] !== firstPresetFrame.A[index][1]
)), 'defenders adjust their shape across multiple counter-attack frames');

const apiStarters = [
  { player_id: 'keeper', shirt_number: 13, name: 'Goalkeeper', position: 'Goalkeeper', pitch_x: 0.5, pitch_y: 0.05 },
  ...Array.from({ length: 4 }, (_, index) => ({
    player_id: `def-${index}`, shirt_number: 1 + index, name: `Defender ${index}`,
    position: 'Defender', pitch_x: (index + 1) / 5, pitch_y: 0.25
  })),
  ...Array.from({ length: 4 }, (_, index) => ({
    player_id: `mid-${index}`, shirt_number: 5 + index, name: `Midfielder ${index}`,
    position: 'Midfielder', pitch_x: (index + 1) / 5, pitch_y: 0.5
  })),
  ...Array.from({ length: 2 }, (_, index) => ({
    player_id: `fwd-${index}`, shirt_number: 9 + index, name: `Forward ${index}`,
    position: 'Attacker', pitch_x: (index + 1) / 3, pitch_y: 0.78
  }))
].map((player, index) => ({ ...player, position_id: index + 1 }));
const apiLineup = toLineup({ id: 3 }, { formation: '4-4-2', starters: apiStarters, subs: [] });
assert.equal(apiLineup.startXI.find(({ player }) => player.id === 'keeper').player.positionId,
  apiStarters.find((player) => player.player_id === 'keeper').position_id,
  'PitchAPI numeric position IDs are retained without assuming an undocumented enum');
assert.equal(apiLineup.startXI.find(({ player }) => player.id === 'keeper').player.pitchX, 0.5,
  'PitchAPI pitch coordinates remain available in the imported lineup');
assert.equal(apiLineup.startXI.find(({ player }) => player.id === 'keeper').player.grid, undefined,
  'API import does not invent a formation grid before row validation');
const partialCoordinateLineup = toLineup({ id: 6 }, {
  formation: '4-4-2',
  starters: apiStarters.map((player, index) => ({
    ...player,
    player_id: `partial-${player.player_id}`,
    ...(index === 1 ? { pitch_x: null } : {})
  })),
  subs: []
});
const partialCoordinateMatch = buildMatch({
  fixture: { id: 6, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 6, name: 'Partial Home' }, away: { id: 3, name: 'API Away' } }
}, [partialCoordinateLineup, apiLineup], [], []);
assert.ok(partialCoordinateMatch.kfs[0].A[1][0] >= 6 && partialCoordinateMatch.kfs[0].A[1][0] <= 62,
  'missing horizontal coordinates are spread within the assigned row');
const positionlessLineup = toLineup({ id: 4 }, {
  formation: '4-4-2',
  starters: apiStarters.map(({ position, ...player }) => player),
  subs: []
});
assert.equal(positionlessLineup.startXI.find(({ player }) => player.id === 'keeper').player.grid, undefined,
  'raw coordinates stay separate from validated formation row metadata');
const shortCodeStarters = apiStarters.map((player) => ({
  ...player,
  position: player.position === 'Goalkeeper' ? 'G' :
    player.position === 'Defender' ? 'D' :
      player.position === 'Midfielder' ? 'M' : 'F',
  pitch_x: player.pitch_x * 100,
  pitch_y: player.pitch_y * 100
}));
const shortCodeLineup = toLineup({ id: 5 }, {
  formation: '4-4-2',
  starters: shortCodeStarters,
  subs: []
});
assert.equal(shortCodeLineup.startXI.find(({ player }) => player.id === 'keeper').player.pitchY, 5,
  'scaled API coordinates are preserved raw for normalized-coordinate diagnostics');
const apiMatch = buildMatch({
  fixture: { id: 2, date: '2026-01-01' },
  league: { name: 'Test League' },
  teams: { home: { id: 3, name: 'API Home' }, away: { id: 4, name: 'API Away' } }
}, [apiLineup, toLineup({ id: 4 }, { formation: '4-4-2', starters: apiStarters.map((player) => ({ ...player, player_id: `away-${player.player_id}` })), subs: [] })], [], []);
assert.equal(apiMatch.teams.A.players.find((player) => player.role === 'GK').apiPositionId,
  apiStarters.find((player) => player.player_id === 'keeper').position_id,
  'the roster retains the source position ID for manual diagnosis');
for (const team of ['A', 'B']) {
  const keeperIndex = apiMatch.teams[team].players.findIndex((player) => player.role === 'GK');
  const defenseIndexes = apiMatch.teams[team].players
    .map((player, index) => player.role === 'DEF' ? index : -1)
    .filter((index) => index >= 0);
  const forwardIndexes = apiMatch.teams[team].players
    .map((player, index) => player.role === 'FWD' ? index : -1)
    .filter((index) => index >= 0);
  const ownGoalY = team === 'A' ? 0 : 105;
  const ownDepth = (y) => ownGoalY === 0 ? y : 105 - y;
  assert.ok(ownDepth(apiMatch.kfs[0][team][keeperIndex][1]) < 10, `${team} goalkeeper occupies own goal`);
  assert.ok(defenseIndexes.every((index) => ownDepth(apiMatch.kfs[0][team][index][1]) < 52.5),
    `${team} defenders stay on their team's side of halfway`);
  assert.ok(forwardIndexes.length >= 2, `${team} has two forward-slot players`);
}
for (const team of ['A', 'B']) {
  const source = team === 'A' ? apiStarters : apiStarters.map((player) => ({ ...player, player_id: `away-${player.player_id}` }));
  source.forEach((player, index) => {
    if (team === 'A' && apiMatch.kfs[0].hold === `A${index}`) {
      assert.deepEqual(apiMatch.kfs[0].A[index], [34, 52.5],
        'the Home forward starts at the center circle with the ball');
      return;
    }
    const expected = formationSlots('4-4-2')[index].ownHalfPos;
    const worldExpected = team === 'A' ? expected : [68 - expected[0], 105 - expected[1]];
    const expectedZone = zoneFor(apiMatch.teams[team].players[index], team, '4-4-2', false);
    const projectedExpected = pointWorld(team,
      projectIntoZone(expectedZone, pointTeamFrame(team, worldExpected, false)), false);
    assert.ok(Math.abs(apiMatch.kfs[0][team][index][0] - projectedExpected[0]) < 1e-6,
      `${team} starter ${index} keeps its normalized formation lateral position inside its role zone`);
    assert.ok(Math.abs(apiMatch.kfs[0][team][index][1] - projectedExpected[1]) < 1e-6,
      `${team} starter ${index} uses its role-zone projection from the formation slot`);
  });
}
for (const half of [1, 2]) {
  const opening = apiMatch.kfs.filter((frame) => frame.initial && frame.half === half);
  assert.equal(opening.length, half === 1 ? 4 : 3,
    `half ${half} keeps its opening passes without classifying the restart as movement`);
  for (const frame of opening) {
    for (const team of ['A', 'B']) {
      const visible = apiMatch.teams[team].players.filter((player, index) =>
        !frame.hidden?.includes(`${team}${index}`) && presence(apiMatch, player, frame.t, true) > 0
      );
      assert.equal(visible.length, 11, `half ${half} opening frame keeps all 11 ${team} starters visible`);
    }
  }
}
  const shortCodeMatch = buildMatch({
    fixture: { id: 3, date: '2026-01-01' },
    league: { name: 'Test League' },
    teams: { home: { id: 5, name: 'Short Home' }, away: { id: 6, name: 'Short Away' } }
  }, [
    shortCodeLineup,
    toLineup({ id: 6 }, {
      formation: '4-4-2',
      starters: shortCodeStarters.map((player) => ({ ...player, player_id: `short-away-${player.player_id}` })),
      subs: []
    })
  ], [], []);
  for (const team of ['A', 'B']) {
    const players = shortCodeMatch.teams[team].players;
    assert.equal(players.filter((player) => player.role === 'GK').length, 1, `${team} short-code lineup has one goalkeeper`);
    assert.equal(players.filter((player) => player.role === 'DEF').length, 4, `${team} short-code lineup has four defenders`);
    assert.equal(players.filter((player) => player.role === 'MID').length, 4, `${team} short-code lineup has four midfielders`);
    assert.equal(players.filter((player) => player.role === 'FWD').length, 2, `${team} short-code lineup has two forwards`);
  }
  const formationBaseFrame = structuredClone(apiMatch.kfs[0]);
  const formedMatch = {
    teams: structuredClone(apiMatch.teams),
    kfs: [
      { ...structuredClone(formationBaseFrame), id: 1, minute: 0, sw: false, ph: '1H' },
      { ...structuredClone(formationBaseFrame), id: 2, minute: 46, sw: true, ph: 'H2' }
    ]
  };
  assert.equal(setTeamFormation(formedMatch, 'A', 'first', '4-4-2'), true);
  assert.equal(setTeamFormation(formedMatch, 'B', 'first', '4-4-2'), true);
  assert.equal(setTeamFormation(formedMatch, 'A', 'second', '4-4-2'), true);
  assert.equal(setTeamFormation(formedMatch, 'B', 'second', '4-4-2'), true);
  for (const [team, half, expectedGoalY] of [['A', 'first', 5.5], ['B', 'first', 99.5], ['A', 'second', 99.5], ['B', 'second', 5.5]]) {
    const players = formedMatch.teams[team].players;
    const frame = formedMatch.kfs.find((kf) =>
      half === 'second'
        ? kf.ph === 'H2' || kf.sw || (kf.minute || 0) >= 45
        : !(kf.ph === 'H2' || kf.sw || (kf.minute || 0) >= 45)
    );
    const goalkeeper = players.findIndex((player) => player.role === 'GK');
    assert.ok(Math.abs(frame[team][goalkeeper][1] - expectedGoalY) < 1e-6,
      `${team} formation places the identified goalkeeper in goal`);
    assert.equal(players.filter((player) => player.role === 'GK').length, 1,
      `${team} formation application keeps exactly one identified goalkeeper`);
    assert.ok(players.every((player) => ['GK', 'DEF', 'MID', 'FWD'].includes(player.role)),
      `${team} player roles remain unchanged after applying a formation`);
  }

const slots = formationSlots('4-4-2');
assert.equal(firstVacantFormationSlot(apiMatch.teams.A.players, '4-4-2'), null,
  'a full formation has no vacant slot');
const vacantForward = firstVacantFormationSlot(apiMatch.teams.A.players.slice(0, 10), '4-4-2', 'FWD');
assert.equal(vacantForward?.role, 'FWD',
  'a joining forward is assigned to an unoccupied forward slot');

const editedFrame = structuredClone(formedMatch.kfs[0]);
editedFrame.A[1] = [4, 60];
editedFrame.A[2] = [5, 61];
editedFrame.A[3] = [6, 62];
editedFrame.actor = 'A1';
editedFrame.hold = 'A1';
editedFrame.manual = { players: ['A2'] };
editedFrame.preset = { id: 'counter', group: 'layout-preservation' };
const editedProject = {
  teams: structuredClone(formedMatch.teams),
  kfs: [editedFrame]
};
assert.equal(setTeamFormation(editedProject, 'A', 'first', '4-4-2', false, {
  preserveEventPlayers: true,
  preserveManualPlayers: true
}), true);
assert.deepEqual(editedProject.kfs[0].A[1], [4, 60],
  'formation enforcement preserves the event actor position');
assert.deepEqual(editedProject.kfs[0].A[2], [5, 61],
  'formation enforcement preserves manually positioned preset participants');
const backgroundSlot = slots.find((slot) => slot.row === 2 && slot.col === 3);
assert.deepEqual(editedProject.kfs[0].A[3], backgroundSlot.ownHalfPos,
  'formation enforcement returns preset background players to their formation slots');

console.log('API goalkeeper selection, formation roles, and counter-attack defenders passed.');
