import assert from 'node:assert/strict';
import { generateMatch } from '../src/ai/pipeline.js';
import { fieldForAttacker } from '../src/orientation.js';

function makeMatch(events) {
  const players = (team) => Array.from({ length: 11 }, (_, i) => ({
    role: i === 0 ? 'GK' : i < 4 ? 'CB' : i < 8 ? 'CM' : 'ST',
    row: i, col: 0, grid: `${i}:0`, name: `${team}${i}`, n: i + 1
  }));
  return {
    source: { id: 'goals' },
    match: { id: 'goals' },
    meta: {
      initialPassCount: 3, initialSequenceSeconds: 3, idleSequenceSeconds: 0,
      replayLimit: { enabled: false, seconds: 60 },
      ai: { model: 'test-model', maxRetries: 0, timeoutSec: 10 }
    },
    teams: {
      A: { name: 'Home', formation: '4-3-3', players: players('A') },
      B: { name: 'Away', formation: '4-3-3', players: players('B') }
    },
    events,
    narration: [],
    kfs: [{
      id: 1, t: 0, minute: 0, sw: false, half: 1, field: 'full', lineupStart: true,
      A: Array.from({ length: 11 }, () => [34, 52.5]),
      B: Array.from({ length: 11 }, () => [34, 52.5]),
      ball: [34, 52.5], score: [0, 0], comment: { type: 'info', text: 'Starting lineups' }
    }]
  };
}


const match = makeMatch([
  { id: 'g1', kind: 'goal', m: 18, h: 1, team: 'A', player: 'A9', scorer: 'A9', assister: 'A8', outcome: 'goal', score: [1, 0] },
  { id: 'p1', kind: 'goal', m: 35, h: 1, team: 'B', player: 'B9', scorer: 'B9', penalty: true, outcome: 'goal', score: [1, 1] },
  { id: 'c45', kind: 'card', m: '45+3', h: 1, team: 'A', player: 'A5', outcome: 'yellow', red: false },
  { id: 'o1', kind: 'goal', m: 62, h: 2, team: 'A', player: 'A6', ownGoal: true, outcome: 'goal', score: [1, 2] }
]);
match.narration = [{
  id: 'n1', minute: 18, side: 'home', text: 'A long combination opens the defence.',
  params: {
    sequence: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'],
    outcome: 'goal'
  }
}];
const project = await generateMatch(match);

const goalPresetFrames = project.kfs.filter((frame) =>
  frame.preset?.tactical && frame.momentId
);
assert.ok(goalPresetFrames.every((frame) =>
  frame.preset.momentKey === frame.momentId ||
  frame.preset.group === `director-${frame.momentId}`
), 'preset frames share one moment identifier');
const stoppageCardFrame = project.kfs.find((frame) => frame.evId === 'c45');
assert.ok(stoppageCardFrame, '45+3 card event has an event frame');
assert.equal(stoppageCardFrame.half, 1, '45+3 stoppage time stays in the first half');

for (const frame of project.kfs) {
  if (frame.ev === 'goal' || frame.goalFor || frame.momentType === 'penalty') {
    assert.ok(frame.preset?.id || frame.momentType === 'penalty',
      `goal/penalty frame ${frame.id} has preset metadata`);
  }
}

for (const event of project.events.filter((item) => item.kind === 'goal')) {
  const momentId = `api-${event.id}`;
  const goalFrames = project.kfs.filter((frame) =>
    frame.momentId === momentId && (frame.preset || frame.goalFor || frame.ev === 'goal')
  );
  assert.ok(goalFrames.length, `${event.id} has goal-moment keyframes`);
  const sides = new Set(goalFrames.map((frame) => frame.attackingSide));
  assert.equal(sides.size, 1, `${event.id} has one attacking side for its full goal moment`);
  const side = [...sides][0];
  const expected = fieldForAttacker(side, goalFrames[0].sw);
  const fields = new Set(goalFrames.map((frame) => frame.field));
  assert.ok(fields.size === 1, `${event.id} camera does not switch within the goal moment`);
  assert.ok(fields.has(expected),
    `goal moment ${event.id} stays in the defending-goal camera`);
  for (const frame of goalFrames) {
    assert.equal(frame.preset.tactical, true,
      `${event.id} enables movement and defensive behavior for preset participants`);
    assert.ok(Object.keys(frame.preset.participants || {}).length <= 10,
      `${event.id} keeps the acting group limited to ten players`);
  }
}
const tacticalErrors = project.validationReport.filter((item) =>
  ['goal-preset-camera', 'goal-preset-visibility', 'goal-preset-participants', 'speed']
    .includes(item.code)
);
assert.deepEqual(tacticalErrors, [],
  `goal presets satisfy movement and camera validation: ${JSON.stringify(tacticalErrors)}`);

for (const event of project.events.filter((item) => item.kind === 'goal' && item.outcome === 'goal')) {
  const goalIndex = project.kfs.findIndex((frame) =>
    frame.evId === event.id && frame.outcome === 'goal'
  );
  assert.ok(goalIndex >= 0, `${event.id} has an in-goal keyframe`);
  const celebrationFrames = project.kfs.slice(goalIndex + 1).filter((frame) =>
    frame.celebration && frame.momentId === `api-${event.id}`
  );
  assert.ok(celebrationFrames.length >= 2 && celebrationFrames.length <= 3,
    `${event.id} celebration is a fast two-step gather plus one hold`);
  const goalFrame = project.kfs[goalIndex];
  assert.ok(celebrationFrames.every((frame) =>
    frame.t > goalFrame.t
  ), `${event.id} celebration keyframes follow the in-goal keyframe`);
  if (!event.ownGoal) {
    const side = event.team || event.k || 'A';
    const scorer = event.scorer || event.player;
    const scorerIndex = Number(String(scorer).slice(1));
    const gathered = celebrationFrames.at(-1);
    assert.ok(gathered, `${event.id} has a gathered celebration frame`);
    assert.ok(gathered[side][scorerIndex].every((value) => Number.isFinite(value)),
      `${event.id} scorer has a finite gathered position`);
  }
}

const openPlayFrames = project.kfs.filter((frame) =>
  frame.momentId === 'api-g1' && frame.preset?.tactical
);
const defendingSide = 'B';
const attackingParticipants = Object.keys(openPlayFrames[0].preset.participants)
  .filter((id) => id[0] === 'A');
assert.ok(attackingParticipants.length <= 5,
  'long narrated sequences are capped at five visible attackers');
assert.ok(attackingParticipants.includes('A9') && attackingParticipants.includes('A8'),
  'the scoring player and API assister remain in the limited attacking group');
const defendingIds = Object.keys(openPlayFrames[0].preset.participants)
  .filter((id) => id[0] === defendingSide);
assert.ok(defendingIds.some((id) => {
  const index = Number(id.slice(1));
  const start = openPlayFrames[0][defendingSide][index];
  return openPlayFrames.slice(1).some((frame) =>
    Math.hypot(
      frame[defendingSide][index][0] - start[0],
      frame[defendingSide][index][1] - start[1]
    ) > 0.1
  );
}), 'selected defenders move during the tactical goal preset');

const cornerMatch = makeMatch([{
  id: 'c1', kind: 'goal', m: 24, h: 1, team: 'A',
  player: 'A9', scorer: 'A9', assister: 'A8', outcome: 'goal', score: [1, 0]
}]);
cornerMatch.narration = [{
  id: 'corner-narration', minute: 24, side: 'home', preset: 'corner',
  text: 'A corner is delivered and scored.',
  params: { preset: 'corner', outcome: 'goal' }
}];
const cornerProject = await generateMatch(cornerMatch);
const cornerFrames = cornerProject.kfs.filter((frame) =>
  frame.momentId === 'api-c1' && frame.preset?.tactical
);
assert.ok(cornerFrames.length, 'corner goals use a tactical scoring preset');
assert.ok(cornerFrames.every((frame) =>
  Object.keys(frame.preset.participants || {}).length <= 10
), 'corner goal presets cap the players inside the defending-goal camera');
assert.ok(cornerFrames.every((frame) =>
  frame.field === fieldForAttacker('A', frame.sw)
), 'corner goals remain in the defending-goal camera');

const freeKickMatch = makeMatch([{
  id: 'f1', kind: 'goal', m: 30, h: 1, team: 'B',
  player: 'B9', scorer: 'B9', assister: 'B8', outcome: 'goal', score: [0, 1]
}]);
freeKickMatch.narration = [{
  id: 'freekick-narration', minute: 30, side: 'away', preset: 'freeKick',
  text: 'A free kick is scored.',
  params: { preset: 'freeKick', outcome: 'goal' }
}];
const freeKickProject = await generateMatch(freeKickMatch);
const freeKickFrames = freeKickProject.kfs.filter((frame) =>
  frame.momentId === 'api-f1' && frame.preset?.tactical
);
assert.ok(freeKickFrames.length, 'free-kick goals use a tactical scoring preset');
assert.ok(freeKickFrames.every((frame) =>
  Object.keys(frame.preset.participants || {}).length <= 10
), 'free-kick goals keep a limited visible group');
assert.ok(freeKickFrames.every((frame) =>
  frame.field === fieldForAttacker('B', frame.sw)
), 'free-kick goals remain in the defending-goal camera');

const restartExpectations = [
  ['g1', 'B'],
  ['p1', 'A'],
  ['o1', 'A']
];
restartExpectations.forEach(([eventId, side]) => {
  const restart = project.kfs.find((frame) =>
    frame.kickoffRestart && frame.momentId === `restart-api-${eventId}`
  );
  assert.ok(restart, `${eventId} has a kickoff restart keyframe`);
  assert.equal(restart.hold?.[0], side, `${eventId} restart possession goes to the conceding side`);
  assert.deepEqual(restart[side][Number(restart.hold.slice(1))], [34, 52.5],
    `${eventId} restart player takes the center spot`);
  const restartIndex = project.kfs.indexOf(restart);
  const goalIndex = project.kfs.reduce((last, frame, index) =>
    frame.momentId === `api-${eventId}` && frame.preset ? index : last, -1);
  assert.ok(restartIndex > goalIndex,
    `${eventId} restart follows its goal preset and fast celebration`);
  ['A', 'B'].forEach((team) => project.teams[team].players.forEach((player, index) => {
    if (player.bench || player.join === 'never') return;
    const point = restart[team][index];
    const ownsTopHalf = (team === 'A') !== !!restart.sw;
    assert.ok(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5,
      `${team}${index} is in its own half at ${eventId} restart`);
  }));
});
