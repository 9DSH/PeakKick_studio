import assert from 'node:assert/strict';
import { buildMatch, toLineup, MAX_SECONDS, MAX_PLAYER_SPEED } from '../src/importer.js';
import { presence } from '../src/engine.js';

const makeLineup = (id, name) => {
  const starters = [
    ['Goalkeeper', 1], ['Defender', 2], ['Defender', 3], ['Defender', 4], ['Defender', 5],
    ['Midfielder', 6], ['Midfielder', 7], ['Midfielder', 8], ['Forward', 9], ['Forward', 10], ['Forward', 11]
  ].map(([position, positionId], index) => ({
    player_id: `${id}-${index}`, shirt_number: index + 1, name: `${name} ${index}`,
    position, position_id: positionId,
    pitch_x: index === 0 ? 0.5 : index <= 4 ? [0.15, 0.38, 0.62, 0.85][index - 1] :
      index <= 7 ? [0.25, 0.5, 0.75][index - 5] : [0.2, 0.5, 0.8][index - 8],
    pitch_y: index === 0 ? 0.05 : index <= 4 ? 0.25 : index <= 7 ? 0.5 : 0.78
  }));
  return toLineup({ id, name }, { formation: '4-3-3', starters, subs: [
    { player_id: `${id}-sub-gk`, shirt_number: 12, name: `${name} Sub GK`, position: 'Goalkeeper', position_id: 0 },
    { player_id: `${id}-sub-def`, shirt_number: 13, name: `${name} Sub DEF`, position: 'Defender', position_id: 1 }
  ] });
};

const lineups = [makeLineup(1, 'Home'), makeLineup(2, 'Away')];
const events = [];
const add = (m, type, detail, team = 1, player = 8, assist) => events.push({
  time: { elapsed: m, extra: 0 }, team: { id: team }, player: { id: `${team}-${player}` },
  assist: assist != null ? { id: `${team}-${assist}` } : undefined,
  type, detail
});

add(18, 'Goal', 'Penalty', 1);
add(27, 'Goal', 'Normal Goal', 1);
add(32, 'Goal', 'Own Goal', 2);
add(38, 'Goal', 'Missed Penalty', 2);
add(50, 'Card', 'Yellow Card', 1);
add(55, 'Card', 'Red Card', 2);
for (let i = 0; i < 2; i++) events.push({
  time: { elapsed: 20 + i * 10, extra: 0 }, team: { id: i % 2 ? 2 : 1 },
  player: { id: i % 2 ? `2-${i % 11}` : `1-${i % 11}` },
  assist: { id: i % 2 ? '2-sub-def' : '1-sub-def' }, type: 'subst'
});
events.sort((a, b) => a.time.elapsed - b.time.elapsed);

const match = buildMatch({
  fixture: { id: 100, date: '2026-11-30' },
  league: { name: 'Fixture League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, events, []);

for (const frame of match.kfs) {
  for (const team of ['A', 'B']) {
    const keepers = match.teams[team].players
      .map((player, index) => player.role === 'GK' && !player.bench && player.join !== 'never' ? index : -1)
      .filter((index) => index >= 0);
    assert.equal(keepers.length, 1, `exactly one ${team} keeper metadata`);
  }
  assert.ok(Number.isFinite(frame.t));
}
for (let i = 1; i < match.kfs.length; i++) {
  assert.ok(match.kfs[i].t >= match.kfs[i - 1].t);
  assert.ok(match.kfs[i].minute >= match.kfs[i - 1].minute - 1e-6);
}
assert.ok(match.kfs.at(-1).t <= 58.8, `final replay ${match.kfs.at(-1).t} <= 58.8`);
for (const half of [1, 2]) {
  const opening = match.kfs.filter((frame) => frame.initial && frame.half === half);
  assert.equal(opening.length, 4, `half ${half} has one formation frame plus three movement frames`);
  for (const frame of opening) {
    for (const team of ['A', 'B']) {
      const visible = match.teams[team].players.filter((player, index) =>
        !frame.hidden?.includes(`${team}${index}`) && presence(match, player, frame.t, true) > 0
      );
      assert.equal(visible.length, 11, `half ${half} opening frame keeps all 11 ${team} starters visible`);
    }
  }
}

const redCardFrame = match.kfs.find((frame) => frame.ev === 'card' && frame.comment?.type === 'red');
assert.ok(redCardFrame, 'simulation includes the fixture red card');
const awayAfterRed = match.teams.B.players.filter((player, index) =>
  !redCardFrame.hidden?.includes(`B${index}`) && presence(match, player, redCardFrame.t, true) > 0
);
assert.equal(awayAfterRed.length, 10, 'a dismissed player leaves the pitch after a red card');

const apiPresets = match.kfs.filter((frame) => frame.preset);
assert.ok(apiPresets.every((frame) => frame.preset.id === 'penalty'));
const goals = match.kfs.filter((frame) => frame.comment?.type === 'goal');
assert.ok(goals.length >= 1);
goals.forEach((goal) => {
  const index = match.kfs.indexOf(goal);
  assert.equal(match.kfs[index + 1]?.reset, true,
    'every scored goal is followed by a formation reset keyframe');
});
const presetGroups = new Map();
match.kfs.forEach((frame, index) => {
  if (frame.preset?.group) presetGroups.set(frame.preset.group, index);
});
for (const index of presetGroups.values()) {
  assert.equal(match.kfs[index + 1]?.reset, true,
    'every preset group is followed by an ungrouped formation reset keyframe');
  assert.equal(match.kfs[index + 1]?.preset, undefined);
}
console.log(`Simulation fixture passed: ${match.kfs.length} frames, ${match.kfs.at(-1).t.toFixed(1)} s.`);
