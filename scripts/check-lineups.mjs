import assert from 'node:assert/strict';
import { buildMatch, toLineup } from '../src/importer.js';
import { presence } from '../src/engine.js';
import { buildStarterLayout } from '../src/lineupLayout.js';
import { isInZone, pointTeamFrame, zoneFor } from '../src/roleZones.js';
import { formationSlots, positionForFormationSlot } from '../src/simulation.js';

const rowDepths = [0.05, 0.25, 0.5, 0.75, 0.95];
const expectedRoles = (row, rowCount) =>
  row === 0 ? 'GK' : row === rowCount - 1 ? 'FWD' : row === 1 ? 'DEF' : 'MID';

function rawLineup(teamId, formation, { reverse = false, missingY = -1, duplicateRow = false, includeFallbackData = true } = {}) {
  const rows = [1, ...formation.split('-').map(Number)];
  let slot = 1;
  const starters = rows.flatMap((size, row) => Array.from({ length: size }, (_, col) => {
    const index = slot - 1;
    const normX = size === 1 ? 0.5 : (col + 1) / (size + 1);
    const normalY = rowDepths[Math.min(row, rowDepths.length - 1)];
    let pitchY = reverse ? 1 - normalY : normalY;
    if (duplicateRow && row === 1 && col === 0) pitchY = reverse ? 1 - rowDepths[0] : rowDepths[0];
    if (index === missingY) pitchY = null;
    const player = {
      player_id: `${teamId}-p${index}`,
      name: `${teamId} Player ${index}`,
      shirt_number: index === 0 ? 1 : index + 10,
      position_id: 40 + index * 3,
      pitch_x: normX,
      pitch_y: pitchY
    };
    if (includeFallbackData) player.grid = `${row + 1}:${col + 1}`;
    slot++;
    return player;
  }));
  return { team: { id: teamId, name: `Team ${teamId}` }, formation, starters, subs: [] };
}

function checkLayout(formation, options = {}) {
  const raw = rawLineup('home', formation, options);
  const result = buildStarterLayout(toLineup(raw.team, raw));
  const expected = [1, ...formation.split('-').map(Number)];
  assert.deepEqual(result.diagnostics.detectedRowSizes, expected, `${formation} row sizes`);
  assert.equal(result.layout.filter((entry) => entry.role === 'GK').length, 1, `${formation} has exactly one goalkeeper`);
  assert.deepEqual(result.layout.find((entry) => entry.role === 'GK').ownHalfPos, [34, 5.5]);
  if (!options.missingY && !options.duplicateRow) {
    assert.equal(result.repaired, false, `${formation} uses its coordinate rows without repair`);
  }
  expected.forEach((size, row) => {
    const entries = result.layout.filter((entry) => entry.row === row + 1);
    assert.equal(entries.length, size, `${formation} row ${row + 1}`);
    assert.ok(entries.every((entry) => entry.role === expectedRoles(row, expected.length)));
  });
  return result;
}

for (const formation of ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '3-4-3', '5-3-2']) {
  for (const slot of formationSlots(formation)) {
    const player = { role: slot.role, row: slot.row, col: slot.col, grid: `${slot.row}:${slot.col}` };
    const zone = zoneFor(player, 'A', formation, false);
    for (const team of ['A', 'B']) {
      const position = positionForFormationSlot(slot, team, false);
      assert.ok(isInZone(zoneFor(player, team, formation, false), pointTeamFrame(team, position)),
        `${formation} ${team}${slot.row}:${slot.col} formation slot starts in its role zone`);
    }
    if (zone.cls === 'ST') assert.ok(slot.ownHalfPos[1] >= 78, `${formation} strikers start beyond midfield`);
    if (zone.cls === 'W') assert.ok(slot.ownHalfPos[1] >= 70, `${formation} wingers start in the attacking lanes`);
  }
}

for (const formation of ['4-2-3-1', '5-3-2', '4-3-3', '3-5-2']) {
  checkLayout(formation);
}

const normal = checkLayout('4-2-3-1');
const reversed = checkLayout('4-2-3-1', { reverse: true });
assert.deepEqual(reversed.layout, normal.layout, 'reversing pitch_y keeps the same own-half layout');
assert.equal(normal.diagnostics.keeperPitchYEnd, 'lowest');
assert.equal(reversed.diagnostics.keeperPitchYEnd, 'highest');
const normalRaw = rawLineup('ordered', '4-2-3-1');
const shuffledRaw = rawLineup('ordered', '4-2-3-1');
shuffledRaw.starters.reverse();
const byPlayer = (raw, result) => result.layout.map((entry) => ({
  playerId: raw.starters[entry.index].player_id,
  role: entry.role,
  row: entry.row,
  col: entry.col,
  ownHalfPos: entry.ownHalfPos
})).sort((a, b) => a.playerId.localeCompare(b.playerId));
assert.deepEqual(
  byPlayer(shuffledRaw, buildStarterLayout(toLineup(shuffledRaw.team, shuffledRaw))),
  byPlayer(normalRaw, buildStarterLayout(toLineup(normalRaw.team, normalRaw))),
  'starter array order does not change coordinate-derived roles or positions'
);

const nullCoordinate = checkLayout('4-3-3', { missingY: 6 });
assert.equal(nullCoordinate.diagnostics.fallbackSource, 'lineup grid');
assert.equal(nullCoordinate.repaired, true);
assert.ok(nullCoordinate.warnings.some((warning) => /unusable pitch_y/i.test(warning)));

const duplicateRows = checkLayout('5-3-2', { duplicateRow: true });
assert.equal(duplicateRows.diagnostics.fallbackSource, 'lineup grid');
assert.equal(duplicateRows.repaired, true);
assert.ok(duplicateRows.warnings.some((warning) => /Coordinate row sizes/i.test(warning)));

const noFallback = buildStarterLayout(toLineup(
  { id: 'plain' },
  rawLineup('plain', '4-3-3', { missingY: 5, includeFallbackData: false })
));
assert.equal(noFallback.diagnostics.fallbackSource, 'position_id');
assert.ok(noFallback.warnings.some((warning) => /position_id values as slot order/i.test(warning)));

const arraySource = rawLineup('array', '4-3-3', { missingY: 5, includeFallbackData: false });
arraySource.starters.forEach((player) => { delete player.position_id; });
const arrayLayout = buildStarterLayout(toLineup({ id: 'array' }, arraySource));
assert.equal(arrayLayout.diagnostics.fallbackSource, 'array order');
assert.ok(arrayLayout.warnings.some((warning) => /starter array order/i.test(warning)));

const homeRaw = rawLineup(1, '4-2-3-1');
const awayRaw = rawLineup(2, '5-3-2');
homeRaw.subs = [
  { player_id: 'home-gk-sub', name: 'GK sub', shirt_number: 20, position_id: 0 },
  { player_id: 'home-def-sub', name: 'DEF sub', shirt_number: 21, position_id: 1 },
  { player_id: 'home-mid-sub', name: 'MID sub', shirt_number: 22, position_id: 2 },
  { player_id: 'home-fwd-sub', name: 'FWD sub', shirt_number: 23, position_id: 3 },
  { player_id: 'home-unknown-sub', name: 'Unknown sub', shirt_number: 24, position_id: -1 }
];
awayRaw.subs = [];
const lineups = [toLineup(homeRaw.team, homeRaw), toLineup(awayRaw.team, awayRaw)];
const events = [{
  time: { elapsed: 45, extra: 0 },
  team: { id: 1 },
  player: { id: '1-p1' },
  assist: { id: 'home-def-sub' },
  type: 'subst'
}];
const fixture = {
  fixture: { id: 1, date: '2026-01-01' },
  league: { name: 'Lineup test' },
  teams: { home: { id: 1, name: 'Team 1' }, away: { id: 2, name: 'Team 2' } }
};
const match = buildMatch(fixture, lineups, events, []);
const repeated = buildMatch(fixture, lineups, events, []);
assert.deepEqual(match.kfs[0].A, repeated.kfs[0].A, 're-simulation preserves the home kickoff layout');
assert.deepEqual(match.kfs[0].B, repeated.kfs[0].B, 're-simulation preserves the away kickoff layout');
const h1Lineup = match.kfs[0];
assert.equal(h1Lineup.lineupStart, true, 'the first match keyframe is the H1 formation snapshot');
assert.equal(h1Lineup.field, 'full');
assert.equal(h1Lineup.hold, null, 'the lineup snapshot is not replaced by a kickoff carrier');
const h1Kickoff = match.kfs.find((frame) => frame.kickoff);
assert.ok(h1Kickoff && h1Kickoff.t > h1Lineup.t, 'the kickoff follows the initial lineup snapshot');
assert.equal(h1Kickoff.hold[0], 'A');
assert.equal(match.teams.A.players[+h1Kickoff.hold.slice(1)].role, 'FWD');
assert.deepEqual(h1Kickoff.A[+h1Kickoff.hold.slice(1)], [34, 52.5],
  'Home forward starts at the center circle on the separate kickoff keyframe');
const h2Restart = match.kfs.find((frame) => frame.ph === 'H2');
const repeatedH2 = repeated.kfs.find((frame) => frame.ph === 'H2');
assert.deepEqual(h2Restart.A, repeatedH2.A, 're-simulation preserves the second-half home restart layout');
assert.deepEqual(h2Restart.B, repeatedH2.B, 're-simulation preserves the second-half away restart layout');
const h2Lineup = match.kfs.find((frame) => frame.lineupStart && frame.half === 2);
assert.ok(h2Lineup && h2Lineup.t < h2Restart.t, 'the H2 formation snapshot precedes the restart');
assert.equal(h2Lineup.field, 'full');
const h1Visible = ['A', 'B'].reduce((sum, team) => sum + match.teams[team].players.filter((player, index) =>
  presence(match, player, h1Lineup.t, true) > 0 && !h1Lineup.hidden?.includes(`${team}${index}`)
).length, 0);
assert.equal(h1Visible, 22, 'first-half lineup snapshot shows all 22 players');

for (const team of ['A', 'B']) {
  const players = match.teams[team].players;
  assert.equal(players.filter((player, index) => !player.bench && player.role === 'GK').length, 1);
  const lineup = h1Lineup[team];
  const ownsTopHalf = (team === 'A') !== !!h1Lineup.sw;
  const rowDepths = new Map();
  assert.equal(lineup.length, players.length);
  for (let i = 0; i < match.teams[team].starterCount; i++) {
    const [x, y] = lineup[i];
    const slot = formationSlots(match.teams[team].formation).find((candidate) =>
      candidate.row === players[i].row && candidate.col === players[i].col && candidate.role === players[i].role
    );
    assert.ok(slot, `${team}${i} has a slot in the initial formation`);
    const expected = positionForFormationSlot(slot, team, !!h1Lineup.sw);
    const ownsTopHalf = (team === 'A') !== !!h1Lineup.sw;
    assert.ok(Math.abs(x - expected[0]) <= 10,
      `${team}${i} remains near its formation lane`);
    assert.ok(ownsTopHalf ? y <= 52.5 : y >= 52.5,
      `${team}${i} stays in its own half at the H1 opening`);
    const depth = ownsTopHalf ? y : 105 - y;
    const row = rowDepths.get(slot.row) || [];
    row.push(depth);
    rowDepths.set(slot.row, row);
    for (let j = 0; j < i; j++) {
      assert.ok(Math.hypot(x - lineup[j][0], y - lineup[j][1]) >= 3,
        `${team}${i} does not overlap ${team}${j}: ${JSON.stringify(lineup[i])} / ${JSON.stringify(lineup[j])}`);
    }
  }
  const formationRows = [...rowDepths.entries()].sort((a, b) => a[0] - b[0]);
  for (let row = 1; row < formationRows.length; row++) {
    const previousDepth = formationRows[row - 1][1].reduce((sum, value) => sum + value, 0) /
      formationRows[row - 1][1].length;
    const currentDepth = formationRows[row][1].reduce((sum, value) => sum + value, 0) /
      formationRows[row][1].length;
    assert.ok(currentDepth > previousDepth,
      `${team} formation rows retain increasing depth toward the center`);
  }
}

for (const team of ['A', 'B']) {
  const ownsTopHalf = (team === 'A') !== !!h2Lineup.sw;
  match.teams[team].players.forEach((player, index) => {
    if (presence(match, player, h2Lineup.t, true) <= 0) return;
    const point = h2Lineup[team][index];
    assert.ok(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5,
      `${team}${index} starts in its own half at the H2 opening`);
  });
}

assert.ok(h2Restart, 'second-half restart keyframe exists');
assert.equal(h2Restart.initial, undefined, 'second-half restart is not tagged as opening movement');
assert.equal(h2Restart.sw, true);
assert.equal(match.teams.B.players[+h2Restart.hold.slice(1)].role, 'FWD');
assert.deepEqual(h2Restart.B[+h2Restart.hold.slice(1)], [34, 52.5],
  'Away forward starts the second half at the center circle');
const homeKeeper = match.teams.A.players.findIndex((player) => player.role === 'GK');
assert.deepEqual(h2Restart.A[homeKeeper], [34, 99.5], 'second-half goalkeeper is the rotated starter-layout keeper');
const awayKeeper = match.teams.B.players.findIndex((player) => player.role === 'GK');
assert.deepEqual(h2Restart.B[awayKeeper], [34, 5.5], 'away goalkeeper uses the rotated second-half layout');
const incomingIndex = match.teams.A.players.findIndex((player) => player.name === 'DEF sub');
assert.ok(presence(match, match.teams.A.players[incomingIndex], h2Restart.t, true) > 0,
  'half-time substitute is on the pitch at the restart');
const incomingPoint = h2Restart.A[match.teams.A.players.findIndex((player) => player.name === 'DEF sub')];
assert.ok(incomingPoint[1] >= 52.5,
  'half-time substitute joins inside the home team’s own half');
for (const team of ['A', 'B']) {
  const outgoingIndex = team === 'A' ? 1 : -1;
  for (let index = 0; index < match.teams[team].starterCount; index++) {
    if (index === outgoingIndex || h2Restart.hold === `${team}${index}` ||
      h1Lineup.hold === `${team}${index}`) continue;
    const h1 = h1Lineup[team][index];
    const point = h2Restart[team][index];
    const ownsTopHalf = team === 'B';
    assert.ok(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5,
      `${team}${index} uses its own half in the second-half kickoff layout`);
    assert.ok(Math.abs(point[0] - (68 - h1[0])) <= 10,
      `${team}${index} stays near its rotated formation lane`);
    for (let other = 0; other < index; other++) {
      if (other === outgoingIndex || h2Restart.hold === `${team}${other}`) continue;
      assert.ok(Math.hypot(
        point[0] - h2Restart[team][other][0],
        point[1] - h2Restart[team][other][1]
      ) >= 3, `${team}${index} does not overlap ${team}${other} at H2 kickoff`);
    }
  }
}
for (const team of ['A', 'B']) {
  const visible = match.teams[team].players.filter((player, index) =>
    presence(match, player, h2Lineup.t, true) > 0 && !h2Lineup.hidden?.includes(`${team}${index}`)
  );
  assert.equal(visible.length, 11, `${team} has 11 players at the second-half lineup snapshot`);
  visible.forEach((player) => {
    const index = match.teams[team].players.indexOf(player);
    const slot = formationSlots(match.teams[team].formation).find((candidate) =>
      candidate.row === player.row && candidate.col === player.col && candidate.role === player.role
    );
    assert.ok(slot, `${team}${index} has a second-half formation slot`);
    const point = h2Lineup[team][index];
    const expected = positionForFormationSlot(slot, team, true);
    const ownsTopHalf = team === 'B';
    assert.ok(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5,
      `${team}${index} starts H2 in its own half`);
    if (h2Lineup.hold !== `${team}${index}`) {
      assert.ok(Math.abs(point[0] - expected[0]) <= 10,
        `${team}${index} remains near its rotated formation lane`);
    } else {
      assert.deepEqual(point, [34, 52.5]);
    }
  });
}
for (const team of ['A', 'B']) {
  const visible = match.teams[team].players.filter((player, index) =>
    presence(match, player, h2Restart.t, true) > 0 && !h2Restart.hidden?.includes(`${team}${index}`)
  );
  assert.equal(visible.length, 11, `${team} has 11 players at the second-half restart`);
}
const allKickoffPositions = [
  ...h1Lineup.A.slice(0, match.teams.A.starterCount),
  ...h1Lineup.B.slice(0, match.teams.B.starterCount)
];
const carrierIndex = -1;
for (let i = 0; i < allKickoffPositions.length; i++) {
  for (let j = 0; j < i; j++) {
    if (i === carrierIndex || j === carrierIndex) continue;
    const distance = Math.hypot(
      allKickoffPositions[i][0] - allKickoffPositions[j][0],
      allKickoffPositions[i][1] - allKickoffPositions[j][1]
    );
    assert.ok(distance >= 3,
      `kickoff players ${i} and ${j} do not overlap (${JSON.stringify(allKickoffPositions[i])} / ${JSON.stringify(allKickoffPositions[j])}, ${distance.toFixed(2)}m)`);
  }
}

for (const [positionId, role] of [[0, 'GK'], [1, 'DEF'], [2, 'MID'], [3, 'FWD'], [-1, 'MID']]) {
  const player = match.teams.A.players.find((entry) => entry.apiPositionId === positionId);
  assert.equal(player?.role, role, `substitute position_id ${positionId} maps to ${role}`);
}
assert.ok(match.meta.lineupWarnings.A.some((warning) => /position_id -1/i.test(warning)));
assert.equal(match.teams.A.players.filter((player) => player.role === 'GK' && !player.bench).length, 1);

console.log('Formation-row layout, fallback order, H1/H2 lineup-first positions, and keeper roles passed.');
