import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPreset } from '../src/presets.js';
import { formationSlots, positionForFormationSlot } from '../src/simulation.js';
import { validateFrames, zoneFor } from '../src/roleZones.js';
import { ensureIdleKeyframes } from '../src/importer.js';
import { fieldForAttacker } from '../src/orientation.js';
import { kickoffPlayerId } from '../src/ai/lineups.js';
import { applyMovementEngine } from '../src/movementEngine.js';
import { validateChunk } from '../src/ai/validate.js';
import { auditProject } from '../src/simulationAudit.js';

const formation = '4-3-3';
const slots = formationSlots(formation);
const team = (name, color) => ({
  name,
  color,
  formation,
  players: slots.map((slot, index) => ({
    n: index + 1,
    name: `${name} ${slot.role === 'GK' ? 'Keeper' : slot.role === 'FWD' ? 'Forward' : slot.role === 'MID' ? 'Midfielder' : 'Defender'} ${index + 1}`,
    role: slot.role,
    row: slot.row,
    col: slot.col,
    grid: `${slot.row}:${slot.col}`
  }))
});

const teams = {
  A: team('Northbridge', '#ff594f'),
  B: team('Riverside', '#35a7ff')
};
const allPlayers = ['A', 'B'].flatMap((side) =>
  teams[side].players.map((_, index) => `${side}${index}`)
);
const positions = (sw) => ({
  A: slots.map((slot) => positionForFormationSlot(slot, 'A', sw)),
  B: slots.map((slot) => positionForFormationSlot(slot, 'B', sw))
});
const lineupPositions = (half) => {
  const sw = half === 2;
  const result = { A: [], B: [] };
  ['A', 'B'].forEach((side) => slots.forEach((slot, index) => {
    const point = positionForFormationSlot(slot, side, sw);
    const ownHalfTowardTop = (side === 'A') !== sw;
    const depth = ownHalfTowardTop ? point[1] : 105 - point[1];
    const roleDepth = slot.role === 'GK'
      ? 5.5
      : Math.max(5.5, Math.min(48.5, 5.5 + (depth - 5.5) * 0.6));
    result[side][index] = [point[0], ownHalfTowardTop ? roleDepth : 105 - roleDepth];
  }));
  return result;
};
const D = {
  schemaVersion: 3,
  meta: {
    fit: 'stretch',
    showNames: true,
    showZoneDebug: true,
    showLineupDebug: true,
    fieldSemantics: 2,
    motion: { spinEnabled: false },
    initialPassCount: 3,
    idleForwardBlend: 0.65,
    autoFitOnSimulate: false,
    simulationFrameVisibility: {
      firstHalfOpening: true,
      secondHalfOpening: true,
      goals: true,
      fittingIdle: true,
      eventIdle: true
    }
  },
  events: [],
  match: { id: 'scenario-2-2', league: 'PeakKick Studio case study', date: '2026-12-10', venue: 'Northbridge Ground' },
  teams,
  kfs: []
};

let id = 1;
let time = 0;
let score = [0, 0];
const stats = { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] };
const kickoffPositions = lineupPositions(1);
D.kfs.push({
  id: id++,
  t: time,
  minute: 0,
  score: [...score],
  stats: structuredClone(stats),
  ph: '1H',
  half: 1,
  field: 'full',
  sw: false,
  ...kickoffPositions,
  ball: [34, 52.5],
  hold: null,
  actor: null,
  lineupStart: true,
  reset: true,
  instant: true,
  comment: { type: 'info', text: 'First-half starting lineup · full view' },
  hidden: [],
  visiblePlayers: [...allPlayers],
  generated: { source: 'scenario' }
});
const firstKickoffHolder = kickoffPlayerId(D, 'A');
const firstKickoff = {
  ...structuredClone(D.kfs[0]),
  id: id++,
  t: 0.05,
  lineupStart: false,
  kickoff: true,
  reset: true,
  hold: firstKickoffHolder,
  actor: firstKickoffHolder,
  ball: undefined,
  comment: { type: 'info', text: 'First-half kick-off · Home start' },
  zoneExempt: { [firstKickoffHolder]: 'kickoff lineup' }
};
firstKickoff[firstKickoffHolder[0]][Number(firstKickoffHolder.slice(1))] = [34, 52.5];
D.kfs.push(firstKickoff);
time = firstKickoff.t;

const addOpeningPasses = (side, half, sw) => {
  const carriers = [`${side}6`, `${side}7`, `${side}8`];
  carriers.forEach((carrier, passIndex) => {
    const framePositions = positions(sw);
    const team = carrier[0];
    const playerIndex = Number(carrier.slice(1));
    const point = framePositions[team][playerIndex];
    const frame = {
      id: id++,
      t: +(time + 0.55).toFixed(2),
      minute: half === 1 ? 0 : 45,
      score: [...score],
      stats: structuredClone(stats),
      ph: half === 1 ? '1H' : 'H2',
      half,
      field: 'full',
      sw,
      ...framePositions,
      ball: [...point],
      hold: carrier,
      actor: carrier,
      initial: true,
      comment: { type: 'pass', text: `Opening pass ${passIndex + 1} · ${teams[team].players[playerIndex].name}` },
      hidden: [],
      visiblePlayers: [...allPlayers],
      generated: { source: 'scenario-opening' }
    };
    D.kfs.push(frame);
    time = frame.t;
  });
};

addOpeningPasses('A', 1, false);

const reset = (minute, half, sw, text, lineupStart = false, kickoffSide = null) => {
  const framePositions = lineupStart ? lineupPositions(half) : positions(sw);
  const frame = {
    id: id++,
    t: +(time + 0.6).toFixed(2),
    minute,
    score: [...score],
    stats: structuredClone(stats),
    ph: half === 1 ? '1H' : 'H2',
    half,
    field: 'full',
    sw,
    ...framePositions,
    ball: [34, 52.5],
    hold: null,
    reset: true,
    ...(lineupStart ? { lineupStart: true, instant: true } : {}),
    comment: { type: 'info', text },
    hidden: [],
    visiblePlayers: [...allPlayers],
    generated: { source: 'scenario' }
  };
  D.kfs.push(frame);
  time = frame.t;
  if (lineupStart) {
    const holder = kickoffPlayerId(D, kickoffSide || (half === 1 ? 'A' : 'B'));
    const kickoff = {
      ...structuredClone(frame),
      id: id++,
      t: +(time + 0.05).toFixed(2),
      lineupStart: false,
      kickoff: true,
      hold: holder,
      actor: holder,
      ball: undefined,
      comment: { type: 'info', text: `${half === 1 ? 'First' : 'Second'}-half kick-off · ${teams[kickoffSide || (half === 1 ? 'A' : 'B')].name} start` },
      zoneExempt: { [holder]: 'kickoff lineup' }
    };
    kickoff[holder[0]][Number(holder.slice(1))] = [34, 52.5];
    D.kfs.push(kickoff);
    time = kickoff.t;
  } else if (kickoffSide) {
    const holder = kickoffPlayerId(D, kickoffSide);
    frame.kickoff = true;
    frame.kickoffRestart = true;
    frame.hold = holder;
    frame.actor = holder;
    delete frame.ball;
    frame.zoneExempt = { [holder]: 'kickoff lineup' };
    frame[kickoffSide][Number(holder.slice(1))] = [34, 52.5];
    frame.comment = { type: 'info', text: `Kick-off · ${teams[kickoffSide].name} restart` };
  }
  return frame;
};

const goals = [
  { side: 'A', minute: 18, half: 1, sw: false, scorer: 9, text: 'Northbridge open the scoring' },
  { side: 'B', minute: 41, half: 1, sw: false, scorer: 9, text: 'Riverside equalise before half-time' },
  { side: 'A', minute: 62, half: 2, sw: true, scorer: 9, text: 'Northbridge retake the lead' },
  { side: 'B', minute: 84, half: 2, sw: true, scorer: 9, text: 'Riverside equalise for 2-2' }
];

goals.forEach((event, eventIndex) => {
  const group = `scoreline-2-2-goal-${eventIndex + 1}`;
  const framePositions = positions(event.sw);
  const eventId = eventIndex + 1;
  const built = buildPreset('buildUp', {
    side: event.side,
    sw: event.sw,
    field: fieldForAttacker(event.side, event.sw),
    minute: event.minute,
    startT: time,
    nextId: id,
    group,
    teams,
    positions: framePositions,
    score: [...score],
    stats: structuredClone(stats)
  }, {
    attackers: 5,
    defenders: 4,
    passes: 4,
    sequence: [`${event.side}7`, `${event.side}8`, `${event.side}10`],
    scorer: `${event.side}${event.scorer}`,
    outcome: 'goal',
    shotTarget: eventIndex % 2 ? 'left-low' : 'right-low'
  });
  assert.ok(built.length > 0, `goal ${eventIndex + 1} has generated keyframes`);
  assert.deepEqual(built.warnings, [], `goal ${eventIndex + 1} has no preset warnings`);

  built.forEach((frame) => {
    frame.ph = event.half === 1 ? '1H' : 'H2';
    frame.half = event.half;
    frame.preset = { ...frame.preset, tactical: true, side: event.side };
    frame.generated = { source: 'preset' };
    frame.comment.text = `${event.text} · ${frame.comment.text}`;
    if (frame.goalFor) {
      assert.equal(frame.preset.participants?.[frame.actor], true,
        'the scorer remains an active preset participant');
      assert.ok(!frame.hidden?.includes(frame.actor), 'the scorer is visible in the goal preset');
      frame.evId = eventId;
      D.events.push({
        id: eventId,
        i: event.scorer,
        side: event.side,
        minute: event.minute,
        type: 'goal',
        text: event.text,
        score: [...frame.score]
      });
    }
    D.kfs.push(frame);
  });

  id += built.length;
  time = built.at(-1).t;
  score[event.side === 'A' ? 0 : 1] += 1;
  reset(event.minute, event.half, event.sw,
    'Kick-off · conceding team restarts', false, event.side === 'A' ? 'B' : 'A');

  if (eventIndex === 1) {
    const halfTime = reset(45, 1, false, 'Half-time · score 1-1');
    halfTime.ph = 'HT';
    halfTime.half = 1;
    const secondHalf = reset(45, 2, true, 'Second-half starting lineup · sides switched', true);
    secondHalf.ph = 'H2';
    addOpeningPasses('B', 2, true);
  }
});

const fullTimePositions = positions(true);
D.kfs.push({
  id: id++,
  t: +(time + 0.6).toFixed(2),
  minute: 90,
  score: [...score],
  stats: structuredClone(stats),
  ph: 'FT',
  half: 2,
  field: 'full',
  sw: true,
  ...fullTimePositions,
  ball: [34, 52.5],
  hold: null,
  comment: { type: 'info', text: 'Full time · Northbridge 2-2 Riverside' },
  hidden: [],
  visiblePlayers: [...allPlayers],
  generated: { source: 'scenario' }
});

ensureIdleKeyframes(D);
applyMovementEngine(D, { validate: false });
assert.deepEqual(score, [2, 2], 'scenario finishes 2-2');
assert.equal(D.events.filter((event) => event.side === 'A').length, 2);
assert.equal(D.events.filter((event) => event.side === 'B').length, 2);
assert.deepEqual(D.kfs.find((frame) => frame.ph === 'HT')?.score, [1, 1], 'half-time score is 1-1');
for (const half of [1, 2]) {
  const lineup = D.kfs.find((frame) => frame.lineupStart && frame.half === half);
  assert.ok(lineup, `half ${half} has a first-lineup keyframe`);
  assert.equal(lineup.field, 'full');
  assert.equal(lineup.hold, null);
  assert.equal(lineup.visiblePlayers.length, 22, `half ${half} lineup includes all 22 players`);
  assert.deepEqual(lineup.hidden, [], `half ${half} lineup hides no players`);
  for (const teamName of ['A', 'B']) {
    teams[teamName].players.forEach((player, index) => {
      const slot = slots.find((candidate) =>
        candidate.row === player.row && candidate.col === player.col && candidate.role === player.role
      );
      assert.ok(slot, `${teamName}${index} has a formation slot`);
      const point = lineup[teamName][index];
      const ownsTopHalf = (teamName === 'A') !== (half === 2);
      assert.ok(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5,
        `${teamName}${index} starts half ${half} in its own half`);
      const depth = ownsTopHalf ? point[1] : 105 - point[1];
      assert.ok(depth < 52.5, `${teamName}${index} retains a formation depth before kickoff`);
    });
  }
  const openings = D.kfs.filter((frame) => frame.initial && frame.half === half);
  assert.equal(openings.length, 3, `half ${half} has three opening passes`);
  assert.ok(openings.every((frame) => frame.field === 'full'));
}
assert.equal(D.kfs.filter((frame) => frame.generated?.source === 'idle-event').length, 4,
  'an idle keyframe follows each of the four goal presets');
for (const [index, event] of goals.entries()) {
  const goalFrame = D.kfs.find((frame) => frame.evId === index + 1 && frame.goalFor);
  assert.ok(goalFrame, `goal ${index + 1} has a final score frame`);
  assert.equal(goalFrame.field, fieldForAttacker(event.side, event.sw),
    `goal ${index + 1} uses the defending-goal camera`);
  assert.equal(goalFrame.preset.tactical, true, `goal ${index + 1} runs tactical behavior`);
  assert.ok(Object.keys(goalFrame.preset.participants || {}).length <= 10,
    `goal ${index + 1} limits the actors in camera`);
  assert.ok(goalFrame.preset.participants[goalFrame.actor],
    `goal ${index + 1} scorer is an active participant`);
  const restart = D.kfs.find((frame) => frame.kickoffRestart &&
    frame.t > goalFrame.t && frame.t < (D.kfs.find((next) => next.goalFor && next.t > goalFrame.t)?.t ?? Infinity));
  assert.ok(restart, `goal ${index + 1} is followed by a kickoff restart`);
  assert.equal(restart.hold[0], event.side === 'A' ? 'B' : 'A',
    `goal ${index + 1} gives kickoff to the conceding side`);
  assert.deepEqual(restart[restart.hold[0]][Number(restart.hold.slice(1))], [34, 52.5],
    `goal ${index + 1} restart holder stands at center`);
}
assert.ok(D.kfs.at(-1).t <= 60, 'scenario fits the 60-second replay limit');
const violations = validateFrames(D);
assert.deepEqual(violations, [], `all scenario keyframes stay inside their role zones: ${JSON.stringify(violations.slice(0, 3).map((violation) => ({
  ...violation,
  point: D.kfs.find((frame) => frame.id === violation.kf)?.[violation.id[0]]?.[+violation.id.slice(1)],
  zone: zoneFor(teams[violation.id[0]].players[+violation.id.slice(1)], violation.id[0], formation,
    !!D.kfs.find((frame) => frame.id === violation.kf)?.sw)
})))}`);
const tacticalErrors = validateChunk(D, D.kfs).filter((error) =>
  ['goal-preset-camera', 'goal-preset-visibility', 'goal-preset-participants', 'speed'].includes(error.code)
);
if (tacticalErrors.length) {
  console.error(JSON.stringify(tacticalErrors.map((error) => ({
    ...error,
    point: error.id && D.kfs.find((frame) => frame.id === error.frameId)?.[error.id[0]]?.[+error.id.slice(1)],
    field: D.kfs.find((frame) => frame.id === error.frameId)?.field,
    sw: D.kfs.find((frame) => frame.id === error.frameId)?.sw,
    side: D.kfs.find((frame) => frame.id === error.frameId)?.preset?.side
  })), null, 2));
}
const audit = auditProject(D, { hz: 10 });
assert.deepEqual(audit.rules.filter((rule) => !rule.pass).map((rule) => rule.id), [],
  `final baked replay passes simulation audit: ${JSON.stringify(audit.rules.filter((rule) => !rule.pass).map((rule) => ({
    id: rule.id, summary: rule.summary, offenders: rule.offenders.slice(0, 3)
  })))}`);

const output = join(process.cwd(), 'fixtures', 'scoreline-2-2.json');
await mkdir(join(process.cwd(), 'fixtures'), { recursive: true });
await writeFile(output, `${JSON.stringify(D, null, 2)}\n`);
console.log(`Created ${output}: Northbridge 2-2 Riverside (1-1 at half-time), ${D.kfs.length} keyframes.`);
