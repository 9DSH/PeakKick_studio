import assert from 'node:assert/strict';
import { buildMatch, toLineup, MAX_SECONDS, MAX_PLAYER_SPEED } from '../src/importer.js';
import { presence } from '../src/engine.js';
import { setEvents } from '../src/events.js';
import { allocateReplayBudget, mergeNarration } from '../src/narrationMerge.js';
import { auditProject } from '../src/simulationAudit.js';
import { attackerForField, depthOf } from '../src/orientation.js';
import { validateFrames } from '../src/roleZones.js';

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
    { player_id: `${id}-sub-def`, shirt_number: 13, name: `${name} Sub DEF`, position: 'Defender', position_id: 1 },
    { player_id: `${id}-sub-mid`, shirt_number: 14, name: `${name} Sub MID`, position: 'Midfielder', position_id: 2 }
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
add(60, 'Card', 'Yellow Card', 2, 4);
[
  { minute: 20, team: 1, outgoing: 1, incoming: '1-sub-def' },
  { minute: 45, team: 2, outgoing: 2, incoming: '2-sub-def' },
  { minute: 70, team: 1, outgoing: 5, incoming: '1-sub-mid' }
].forEach(({ minute, team, outgoing, incoming }) => events.push({
  time: { elapsed: minute, extra: 0 },
  team: { id: team },
  player: { id: `${team}-${outgoing}` },
  assist: { id: incoming },
  type: 'subst'
}));
events.sort((a, b) => a.time.elapsed - b.time.elapsed);

const match = buildMatch({
  fixture: { id: 100, date: '2026-11-30' },
  league: { name: 'Fixture League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, events, []);
assert.ok(events.filter((event) => event.type === 'Goal').length >= 2);
assert.ok(events.filter((event) => event.type === 'subst').length >= 3);
assert.ok(events.filter((event) => event.type === 'Card').length >= 3);
const matchAudit = auditProject(match, { hz: 10 });
assert.deepEqual(matchAudit.rules.filter((rule) => !rule.pass).map((rule) => rule.id), [],
  'an imported match with goals, substitutions, and cards passes the baked-track audit');
assert.equal(matchAudit.rules.find((rule) => rule.id === 'A-SUBS').metrics.frames, 3,
  'the audit structurally checks all three substitution frames');
const budgetFixture = {
  fixture: { id: 101, date: '2026-11-30' },
  league: { name: 'Fixture League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
};
const budgetEvents = [10, 80].map((minute, index) => ({
  type: 'Goal', detail: 'Normal Goal', time: { elapsed: minute, extra: 0 },
  team: { id: index ? 2 : 1 }, player: { id: `${index ? 2 : 1}-8` }
}));
const normalIdleMatch = buildMatch(budgetFixture, lineups, budgetEvents, []);
const reducedIdleMatch = buildMatch(budgetFixture, lineups, budgetEvents, [], {}, {
  idleSequenceSeconds: 0.9,
  idleMinimumShareSeconds: 0.7
});
const disabledIdleMatch = buildMatch(budgetFixture, lineups, budgetEvents, [], {}, {
  idleSequenceSeconds: 0
});
const fillerCount = (project) => project.kfs.filter((frame) => frame.generated?.source === 'time-filler').length;
assert.ok(fillerCount(normalIdleMatch) > fillerCount(reducedIdleMatch),
  'idle sequence duration proportionally reduces filler chain length');
assert.equal(reducedIdleMatch.meta.idleMinimumShareSeconds, 0.7,
  'minimum idle share is carried into the generated project');
assert.equal(fillerCount(disabledIdleMatch), 0,
  'zero idle sequence duration disables optional quiet-period filler');
assert.ok(reducedIdleMatch.kfs.at(-1).t <= 58.8, 'reduced idle allocation preserves the replay cap');
assert.deepEqual(validateFrames(match), [], 'all generated simulation frames stay inside player role zones');
assert.deepEqual(match.meta.simulationFrameVisibility, {
  firstHalfOpening: true,
  secondHalfOpening: true,
  goals: true,
  fittingIdle: true,
  eventIdle: true
}, 'generated timeline categories are enabled by default');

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
  assert.equal(opening.length, half === 1 ? 4 : 3,
    `half ${half} has the expected number of movement frames`);
  assert.ok(opening.every((frame) => frame.field === 'full'), `half ${half} opening movement stays in full view`);
  assert.ok(opening.every((frame) => !frame.htSubs), `half ${half} opening movements are separate from substitutions`);
  for (const frame of opening) {
    for (const team of ['A', 'B']) {
      const visible = match.teams[team].players.filter((player, index) =>
        !frame.hidden?.includes(`${team}${index}`) && presence(match, player, frame.t, true) > 0
      );
      assert.equal(visible.length, 11, `half ${half} opening frame keeps all 11 ${team} starters visible`);
    }
  }
  const lineup = match.kfs.find((frame) => frame.lineupStart && frame.half === half);
  assert.ok(lineup, `half ${half} starts with a dedicated lineup frame`);
  assert.equal(lineup.field, 'full', `half ${half} lineup uses full view`);
  assert.equal(lineup.hold, null, `half ${half} lineup frame remains a formation snapshot`);
  if (half === 1) {
    assert.equal(match.kfs[0].id, lineup.id, 'the first match keyframe is the H1 formation snapshot');
  } else {
    const firstH2Restart = match.kfs.findIndex((frame) => frame.ph === 'H2');
    assert.ok(match.kfs.indexOf(lineup) < firstH2Restart,
      'the H2 formation snapshot precedes the second-half restart');
  }
  for (const team of ['A', 'B']) {
    const visible = match.teams[team].players.filter((player, index) =>
      !lineup.hidden?.includes(`${team}${index}`) && presence(match, player, lineup.t, true) > 0
    );
    assert.equal(visible.length, 11, `half ${half} lineup frame shows all 11 ${team} starters`);
  }
  if (half === 2) {
    assert.equal(lineup.sw, true, 'second-half lineup starts after teams swap ends');
    const firstLineup = match.kfs.find((frame) => frame.lineupStart && frame.half === 1);
    for (let index = 1; index < 11; index++) {
      if (match.teams.A.players[index].leave != null ||
        lineup.hidden?.includes(`A${index}`)) continue;
      assert.deepEqual(lineup.A[index], [68 - firstLineup.A[index][0], 105 - firstLineup.A[index][1]],
        `second-half lineup mirrors Home player A${index} into the opposite half`);
    }
  }
  const firstKickoff = match.kfs.find((frame) => frame.minute === 0 && frame.initial && frame.half === 1);
  assert.equal(firstKickoff.field, 'full');
  assert.equal(firstKickoff.hold[0], 'A');
  assert.equal(match.teams.A.players[+firstKickoff.hold.slice(1)].role, 'FWD',
    'first-half kickoff carrier is a Home forward');
  assert.deepEqual(firstKickoff.A[+firstKickoff.hold.slice(1)], [34, 52.5],
    'Home forward starts at the center circle with the ball attached');
  assert.deepEqual(firstKickoff.ball, [34, 52.5]);
  const secondKickoff = match.kfs.find((frame) => frame.ph === 'H2');
  assert.equal(secondKickoff.initial, undefined, 'half-time restart/substitutions are not tagged as opening movement');
  assert.equal(secondKickoff.field, 'full');
  assert.equal(secondKickoff.hold[0], 'B');
  assert.equal(match.teams.B.players[+secondKickoff.hold.slice(1)].role, 'FWD',
    'second-half kickoff carrier is an Away forward');
  assert.deepEqual(secondKickoff.B[+secondKickoff.hold.slice(1)], [34, 52.5],
    'Away forward starts at the center circle with the ball attached');
  assert.ok(secondKickoff.htSubs?.length, 'half-time substitutions remain on the restart keyframe');
  const secondHalfPasses = match.kfs.filter((frame) => frame.initial && frame.half === 2);
  let previousCarrier = secondKickoff.hold;
  secondHalfPasses.forEach((frame) => {
    assert.notEqual(frame.hold, previousCarrier, 'second-half opening passes transfer possession');
    previousCarrier = frame.hold;
  });
  assert.ok(match.kfs.filter((frame) => frame.initial && frame.half === 1).slice(1)
    .every((frame, index, frames) => frame.hold !== (index ? frames[index - 1].hold : firstKickoff.hold)),
  'opening pass keyframes transfer possession to a different player');
}
assert.equal(match.meta.autoFitOnSimulate, false, 'simulation does not auto-fit by default');
assert.ok(match.kfs.some((frame) => frame.generated?.source === 'idle-event' && frame.field === 'full'),
  'event idle keyframes are generated in full view');
const mergedMatch = mergeNarration(match, { version: 2, narration: [] });
for (const half of [1, 2]) {
  const preservedOpeningPasses = mergedMatch.kfs.filter((frame) =>
    frame.initial && frame.half === half && !frame.kickoff
  );
  assert.equal(preservedOpeningPasses.length, 3,
    `narration merge preserves all three half-${half} opening passes`);
  assert.ok(preservedOpeningPasses.every((frame) => frame.field === 'full'),
    `narration merge preserves half-${half} full-view opening passes`);
  assert.ok(mergedMatch.kfs.some((frame) => frame.lineupStart && frame.half === half),
    `narration merge preserves the half-${half} lineup snapshot`);
}
assert.ok(mergedMatch.kfs.some((frame) => frame.generated?.source === 'idle-event'),
  'narration merge retains event-idle snapshots without duplicating them');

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
const openPlayGoal = goals.find((goal) => goal.minute === 27 && !goal.pen);
assert.ok(openPlayGoal, 'fixture includes an open-play goal sequence');
const openPlayGoalIndex = match.kfs.indexOf(openPlayGoal);
const goalPassFrames = match.kfs.slice(Math.max(0, openPlayGoalIndex - 14), openPlayGoalIndex)
  .filter((frame) => frame.minute >= openPlayGoal.minute - 4 &&
    frame.comment?.type === 'pass');
const finalGoalPasses = goalPassFrames.slice(-5);
assert.ok(finalGoalPasses.length >= 4, 'open-play goal includes more than three completed passes');
const attackingTeam = attackerForField(openPlayGoal.field, !!openPlayGoal.sw);
assert.ok(new Set(finalGoalPasses.map((frame) => frame.hold).filter((id) => id?.[0] === attackingTeam)).size >= 3,
  'open-play goal passes involve at least three attacking players');
finalGoalPasses.slice(-3).forEach((frame) => {
  const visibleAttackers = match.teams[attackingTeam].players.filter((player, index) =>
    player.role !== 'GK' && presence(match, player, frame.t, true) > 0 &&
    depthOf(attackingTeam, frame[attackingTeam][index], !!frame.sw) >= 54
  );
  assert.ok(visibleAttackers.length >= 3,
    `attacking half-view keeps at least three outfield attackers in the defender half (t=${frame.t}, ${frame.comment.text}, visible=${visibleAttackers.length})`);
});
const presetGroups = new Map();
match.kfs.forEach((frame, index) => {
  if (frame.preset?.group) presetGroups.set(frame.preset.group, index);
});
for (const index of presetGroups.values()) {
  assert.equal(match.kfs[index + 1]?.reset, true,
    'every preset group is followed by an ungrouped formation reset keyframe');
  assert.equal(match.kfs[index + 1]?.preset, undefined);
  assert.equal(match.kfs[index + 2]?.generated?.source, 'idle-event',
    'every preset group is followed by a full-view idle keyframe');
  assert.equal(match.kfs[index + 2]?.field, 'full');
  assert.notEqual(match.kfs[index + 3]?.generated?.source, 'idle-event',
    'preset groups do not receive duplicate idle keyframes');
}
match.kfs.filter((frame) => frame.subs?.length || frame.htSubs?.length).forEach((frame) => {
  const index = match.kfs.indexOf(frame);
  assert.equal(match.kfs[index + 1]?.generated?.source, 'idle-event',
    'substitution keyframes are followed by a full-view idle keyframe');
  assert.equal(match.kfs[index + 1]?.field, 'full');
});

const restart = {
  id: 2, t: 1.8, ph: 'H2', A: [[34, -6], [12, 24]], B: [[34, 52.5]],
  htSubs: [{ o: 'A0', i: 'A1', k: 'A' }], actor: 'A1', hold: null,
  comment: { type: 'sub', text: 'Substitution' }
};
const halftimeSubMatch = {
  meta: {}, evOn: { sub: true }, events: [],
  teams: { A: { players: [{}, {}] }, B: { players: [{}] } },
  kfs: [
    { id: 1, t: 0, ph: 'HT', A: [[12, 24], [34, -6]], B: [[34, 52.5]] },
    restart,
    { id: 3, t: 3, A: [[34, -6], [13, 26]], B: [[34, 52.5]] }
  ]
};
const beforeRestart = structuredClone(halftimeSubMatch.kfs);
setEvents(halftimeSubMatch, 'sub', false);
assert.equal(halftimeSubMatch.kfs[1].htSubs, undefined, 'disabled half-time substitution metadata is removed');
assert.deepEqual(halftimeSubMatch.kfs[1].A, [[12, 24], [34, -6]], 'disabled half-time substitution restores the outgoing player');
assert.equal(halftimeSubMatch.kfs[1].comment.type, 'info', 'disabled half-time substitution restores kick-off commentary');
setEvents(halftimeSubMatch, 'sub', true);
assert.deepEqual(halftimeSubMatch.kfs, beforeRestart, 're-enabling half-time substitutions restores their keyframe data');

const toggledMatch = structuredClone(match);
const originalSubCount = toggledMatch.kfs.filter((frame) => frame.ev === 'sub').length;
assert.ok(originalSubCount > 0, 'simulation fixture includes API substitutions');
setEvents(toggledMatch, 'sub', false);
assert.equal(toggledMatch.kfs.some((frame) => frame.ev === 'sub'), false, 'disabling substitutions removes their timeline keyframes');
setEvents(toggledMatch, 'sub', true);
assert.equal(toggledMatch.kfs.filter((frame) => frame.ev === 'sub').length, originalSubCount,
  're-enabling substitutions restores their timeline keyframes');

const longReplay = {
  kfs: Array.from({ length: 620 }, (_, index) => ({
    id: index + 1,
    t: index * 0.12,
    ...(index < 4 ? { initial: true } : { generated: { source: 'time-filler' } }),
    comment: { type: 'pass', text: 'pass' }
  }))
};
const initialIds = longReplay.kfs.filter((frame) => frame.initial).map((frame) => frame.id);
allocateReplayBudget(longReplay);
assert.ok(initialIds.every((id) => longReplay.kfs.some((frame) => frame.id === id)),
  'fitting removes idle frames before any initial opening keyframe');
assert.ok(longReplay.kfs.at(-1).t <= 58.8, 'idle removal makes the replay fit the time limit');

const unfitReplay = {
  kfs: Array.from({ length: 600 }, (_, index) => ({
    id: index + 1,
    t: index * 0.12,
    ev: 'goal',
    comment: { type: 'goal', text: 'Goal' }
  }))
};
const unfitEnd = unfitReplay.kfs.at(-1).t;
const fitWarnings = allocateReplayBudget(unfitReplay);
assert.equal(unfitReplay.kfs.length, 600, 'unfit event-heavy replay retains all protected frames');
assert.equal(unfitReplay.kfs.at(-1).t, unfitEnd, 'unfit replay timing remains available for manual editing');
assert.ok(fitWarnings.some((warning) => warning.includes('edit the timeline')),
  'unfit replay clearly reports that manual timeline editing is required');

const fiveSecondOpening = buildMatch({
  fixture: { id: 101, date: '2026-11-30' },
  league: { name: 'Fixture League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, events, [], {}, { initialSequenceSeconds: 5 });
assert.equal(fiveSecondOpening.kfs.filter((frame) => frame.initial && frame.half === 1).length, 6,
  'five-second opening contains five pass keyframes plus the lineup kickoff frame');
assert.equal(fiveSecondOpening.kfs.filter((frame) => frame.initial && frame.half === 2).length, 5,
  'five-second second-half opening contains five pass keyframes');
const configuredOpening = buildMatch({
  fixture: { id: 102, date: '2026-11-30' },
  league: { name: 'Fixture League' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, lineups, events, [], {}, { initialPassCount: 5, initialSequenceSeconds: 3 });
assert.equal(configuredOpening.kfs.filter((frame) => frame.initial && frame.half === 1).length, 6,
  'configured five-pass opening keeps all five passes plus kickoff');
assert.equal(configuredOpening.meta.initialPassCount, 5, 'configured opening pass count is stored in project metadata');
console.log(`Simulation fixture passed: ${match.kfs.length} frames, ${match.kfs.at(-1).t.toFixed(1)} s.`);
