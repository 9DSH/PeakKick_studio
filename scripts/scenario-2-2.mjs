import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPreset } from '../src/presets.js';
import { formationSlots, positionForFormationSlot } from '../src/simulation.js';
import { validateFrames, zoneFor } from '../src/roleZones.js';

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
const D = {
  schemaVersion: 3,
  meta: {
    fit: 'stretch',
    showNames: true,
    showZoneDebug: true,
    showLineupDebug: true,
    fieldSemantics: 2,
    motion: { spinEnabled: false },
    simulationFrameVisibility: { goals: true, fittingIdle: true }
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
const kickoffPositions = positions(false);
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
  ball: [...kickoffPositions.A[6]],
  hold: 'A6',
  actor: 'A6',
  comment: { type: 'info', text: 'Kick-off · all role lines in formation' },
  hidden: [],
  visiblePlayers: [...allPlayers],
  generated: { source: 'scenario' }
});

const reset = (minute, half, sw, text) => {
  const framePositions = positions(sw);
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
    comment: { type: 'info', text },
    hidden: [],
    visiblePlayers: [...allPlayers],
    generated: { source: 'scenario' }
  };
  D.kfs.push(frame);
  time = frame.t;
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
    field: 'full',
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
    frame.field = 'full';
    frame.hidden = [];
    frame.visiblePlayers = [...allPlayers];
    frame.generated = { source: 'preset' };
    frame.comment.text = `${event.text} · ${frame.comment.text}`;
    if (frame.goalFor) {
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

  if (eventIndex === 1) {
    const halfTime = reset(45, 1, false, 'Half-time · score 1-1');
    halfTime.ph = 'HT';
    halfTime.half = 1;
    const secondHalf = reset(45, 2, true, 'Second-half kick-off · sides switched');
    secondHalf.ph = 'H2';
  } else if (eventIndex < goals.length - 1) {
    reset(event.minute, event.half, event.sw, 'Formation reset · all roles return to their slots');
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

assert.deepEqual(score, [2, 2], 'scenario finishes 2-2');
assert.equal(D.events.filter((event) => event.side === 'A').length, 2);
assert.equal(D.events.filter((event) => event.side === 'B').length, 2);
assert.deepEqual(D.kfs.find((frame) => frame.ph === 'HT')?.score, [1, 1], 'half-time score is 1-1');
assert.ok(D.kfs.at(-1).t < 60, 'scenario fits the replay time limit');
const violations = validateFrames(D);
assert.deepEqual(violations, [], `all scenario keyframes stay inside their role zones: ${JSON.stringify(violations.slice(0, 3).map((violation) => ({
  ...violation,
  point: D.kfs.find((frame) => frame.id === violation.kf)?.[violation.id[0]]?.[+violation.id.slice(1)],
  zone: zoneFor(teams[violation.id[0]].players[+violation.id.slice(1)], violation.id[0], formation,
    !!D.kfs.find((frame) => frame.id === violation.kf)?.sw)
})))}`);

const output = join(process.cwd(), 'fixtures', 'scoreline-2-2.json');
await mkdir(join(process.cwd(), 'fixtures'), { recursive: true });
await writeFile(output, `${JSON.stringify(D, null, 2)}\n`);
console.log(`Created ${output}: Northbridge 2-2 Riverside (1-1 at half-time), ${D.kfs.length} keyframes.`);
