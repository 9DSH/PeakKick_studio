import { attackDir, fieldForAttacker, goalBallPoint, opponentGoalY } from '../orientation.js';
import { deterministicLineupStart, kickoffFrameFromLineup } from './lineups.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from '../roleZones.js';
import { eventHalf, isHalfTimeSubstitution, parseMatchMinute } from '../timelineEngine.js';
import { benchFor } from '../simulation.js';
import { buildPreset } from '../presets.js';
import matchRules, { roleSpeed } from '../rules/matchRules.js';
import { classifyGoal, presetForGoal } from '../engine/goalTypes.js';
import { attachApiFact } from '../engine/apiFacts.js';

const clonePoints = (frame) => ({
  A: frame.A.map((point) => [...point]),
  B: frame.B.map((point) => [...point])
});
const GOAL_PRESET_LIMITS = Object.freeze({ attackers: 5, defenders: 4 });

function limitedGoalSequence(event, narration) {
  const scorer = String(event.player || event.scorer || '');
  const candidates = [
    event.assister,
    ...(narration?.params?.sequence || [])
  ].filter((player) => player != null && String(player) !== scorer);
  return [...new Set(candidates)].slice(0, GOAL_PRESET_LIMITS.attackers - 1);
}

function laneCoordinate(lane, current) {
  if (lane === 'left') return Math.min(20, current - 5);
  if (lane === 'right') return Math.max(48, current + 5);
  return 34;
}

function movePlayerToward(D, positions, activePlayers, id, lane, distance, sw) {
  if (!/^[AB]\d+$/.test(id || '')) return;
  const team = id[0], index = Number(id.slice(1));
  if (!activePlayers.has(id)) return;
  const player = D.teams[team]?.players[index];
  const point = positions[team]?.[index];
  if (!player || !point || point[1] < 0) return;
  const zone = zoneFor(player, team, D.teams[team].formation, sw);
  const teamPoint = pointTeamFrame(team, point, sw);
  const laneTarget = laneCoordinate(lane, teamPoint[0]);
  const target = projectIntoZone(zone, [
    teamPoint[0] + Math.max(-distance, Math.min(distance, laneTarget - teamPoint[0])),
    teamPoint[1] + distance
  ]);
  const delta = [target[0] - teamPoint[0], target[1] - teamPoint[1]];
  const length = Math.hypot(...delta);
  const scale = length > distance ? distance / length : 1;
  positions[team][index] = pointWorld(team, [
    teamPoint[0] + delta[0] * scale,
    teamPoint[1] + delta[1] * scale
  ], sw);
}

function rolePositions(D, positions, activePlayers, side, targetId, sw) {
  const target = targetId && /^[AB]\d+$/.test(targetId)
    ? positions[targetId[0]]?.[Number(targetId.slice(1))]
    : null;
  if (!target) return;
  const targetTeamPoint = pointTeamFrame(side, target, sw);
  for (const team of ['A', 'B']) {
    for (let index = 0; index < (D.teams[team]?.players || []).length; index++) {
      const player = D.teams[team].players[index];
      if (!activePlayers.has(`${team}${index}`)) continue;
      if (String(player.role || '').toUpperCase() === 'GK') continue;
      const current = positions[team][index];
      if (!current || current[1] < 0) continue;
      const own = pointTeamFrame(team, current, sw);
      const ballPoint = pointTeamFrame(team, target, sw);
      const zone = zoneFor(player, team, D.teams[team].formation, sw, ballPoint);
      const towardBall = 0.015;
      const desired = projectIntoZone(zone, [
        own[0] + (ballPoint[0] - own[0]) * towardBall,
        own[1] + (ballPoint[1] - own[1]) * towardBall
      ]);
      const delta = [desired[0] - own[0], desired[1] - own[1]];
      const length = Math.hypot(...delta);
      const maxStep = roleSpeed(player.role) * 0.35;
      const scale = length > maxStep ? maxStep / length : 1;
      positions[team][index] = pointWorld(team, [
        own[0] + delta[0] * scale,
        own[1] + delta[1] * scale
      ], sw);
    }
  }
}

function eventFrame(D, event, positions, activePlayers, time, id, score, moment) {
  let side = event.team || event.k || 'A';
  const half = eventHalf(event);
  const sw = half === 2;
  const actor = event.player || event.scorer || null;
  const isScoredGoal = event.kind === 'goal' && event.outcome === 'goal';
  const eventField = isScoredGoal ? fieldForAttacker(side, sw) : 'full';
  const movements = {};
  if (event.kind === 'goal' && event.outcome === 'goal' && Array.isArray(event.score)) {
    score.splice(0, 2, ...event.score);
  }
  if (event.kind === 'sub') {
    (event.swaps || []).forEach((swap) => {
      const team = swap.k;
      const outgoingIndex = Number(String(swap.o || '').slice(1));
      const incomingIndex = Number(String(swap.i || '').slice(1));
      const outgoing = positions[team]?.[outgoingIndex];
      const incoming = D.teams[team]?.players[incomingIndex];
      if (!outgoing || !incoming) return;
      const zone = zoneFor(incoming, team, D.teams[team].formation, sw);
      const entryPoint = pointWorld(team, projectIntoZone(
        zone, pointTeamFrame(team, outgoing, sw)
      ), sw);
      positions[team][incomingIndex] = entryPoint;
      positions[team][outgoingIndex] = [65.5, 52.5];
      const players = D.teams[team].players;
      players[outgoingIndex].leave = id;
      players[incomingIndex].join = id;
      players[incomingIndex].bench = false;
      movements[swap.o] = { start: [...outgoing], end: [65.5, 52.5], duration: Math.min(1, matchRules.timeline.maxKeyframeGapSeconds), type: 'benchExit' };
      movements[swap.i] = { start: [65.5, 52.5], end: [...entryPoint], duration: Math.min(1, matchRules.timeline.maxKeyframeGapSeconds), type: 'benchEntry' };
      activePlayers.delete(swap.o);
      activePlayers.add(swap.i);
    });
  }
  const frame = {
    id, t: time, minute: parseMatchMinute(event.m).elapsed, half, sw,
    sl: half === 1 ? '1H' : '2H',
    field: eventField,
    A: positions.A.map((point) => [...point]),
    B: positions.B.map((point) => [...point]),
    ball: isScoredGoal ? goalBallPoint(side, sw) : [...positions.ball],
    hold: event.kind === 'sub'
      ? (() => {
          const team = event.swaps?.[0]?.k || actor?.[0] || 'A';
          const candidates = (D.teams[team]?.players || [])
            .map((_, index) => `${team}${index}`)
            .filter((id) => activePlayers.has(id) && id !== event.swaps?.[0]?.o);
          return candidates[0] || null;
        })()
      : event.kind === 'card'
        ? (() => {
            const team = actor?.[0] || event.team || 'A';
            const candidates = (D.teams[team]?.players || [])
              .map((_, index) => `${team}${index}`)
              .filter((id) => activePlayers.has(id) && id !== actor);
            return candidates[0] || null;
          })()
      : null,
    actor, score: [...score], evId: event.id, ev: event.kind, apiFact: true,
    momentId: moment.key, momentType: moment.momentType,
    attackingSide: isScoredGoal ? side : undefined,
    ...(isScoredGoal ? { shot: true } : {}),
    comment: {
      type: event.kind === 'goal' ? isScoredGoal ? 'goal' : 'shot'
        : event.kind === 'card' ? event.red ? 'red' : 'yellow'
          : event.kind,
      text: event.text || `${event.kind} at ${event.m}'`
    },
    ...(event.kind === 'goal' ? { outcome: event.outcome || 'missed' } : {}),
    ...(isScoredGoal ? {
      goalFor: side,
      og: !!event.ownGoal,
      pen: !!event.penalty,
      scorer: actor,
      assister: event.assister || null,
      ownGoal: !!event.ownGoal,
      outcome: event.outcome,
      zoneExempt: actor ? { [actor]: 'goal-involvement' } : {}
    } : {}),
    ...(event.kind === 'sub' ? { subs: event.swaps || [], movements } : {})
  };
  return frame;
}

function buildPenaltyTemplate(D, moment, startT, nextId, score, positions) {
  const event = moment.event;
  const requestedSide = event.team || event.k || moment.side;
  const side = requestedSide === 'B' ? 'B' : 'A';
  const defending = side === 'A' ? 'B' : 'A';
  const keeperIndex = D.teams[defending].players.findIndex((player) =>
    String(player.role || player.autoRole || '').toUpperCase() === 'GK'
  );
  const taker = event.player || event.scorer || '';
  const keeper = keeperIndex >= 0 ? `${defending}${keeperIndex}` : '';
  const outcome = ['goal', 'saved', 'post', 'wide', 'over'].includes(event.outcome)
    ? event.outcome : 'missed';
  const field = fieldForAttacker(side, moment.half === 2);
  return buildPreset('penalty', {
    side, sw: moment.half === 2, field,
    minute: parseMatchMinute(event.m).elapsed,
    startT, nextId, score, teams: D.teams,
    positions: { A: positions.A, B: positions.B },
    group: `director-${moment.key}`, presetId: 'penalty'
  }, { taker, keeper, side: 'center', outcome });
}

function reshapeAfterRedCard(D, positions, activePlayers, team, sw) {
  const movements = {};
  const zoneExempt = {};
  D.teams[team].players.forEach((player, index) => {
    const id = `${team}${index}`;
    const start = positions[team][index];
    if (!activePlayers.has(id) || !start || start[1] < 0 ||
        String(player.role || player.autoRole || '').toUpperCase() === 'GK') return;
    const own = pointTeamFrame(team, start, sw);
    const zone = zoneFor(player, team, D.teams[team].formation, sw);
    const target = pointWorld(team, projectIntoZone(zone, [
      34 + (own[0] - 34) * 0.92,
      Math.max(zone.d[0], own[1] - 2.5)
    ]), sw);
    if (Math.hypot(target[0] - start[0], target[1] - start[1]) < 0.1) return;
    positions[team][index] = target;
    movements[id] = { start: [...start], end: [...target], duration: Math.min(1, matchRules.timeline.maxKeyframeGapSeconds), type: 'run' };
    zoneExempt[id] = 'scripted action';
  });
  return { movements, zoneExempt };
}

function applyHalfTimeSubstitutions(D, frame, events, activePlayers) {
  const substitutions = events.filter((event) => event.kind === 'sub' &&
    isHalfTimeSubstitution(event));
  const applied = [];
  substitutions.forEach((event) => (event.swaps || []).forEach((swap) => {
    const team = swap.k;
    const outgoingIndex = Number(String(swap.o || '').slice(1));
    const incomingIndex = Number(String(swap.i || '').slice(1));
    const outgoingPoint = frame[team]?.[outgoingIndex];
    if (!outgoingPoint || !frame[team]?.[incomingIndex]) return;
    frame[team][incomingIndex] = [...outgoingPoint];
    frame[team][outgoingIndex] = [65.5, 52.5];
    const players = D.teams[team]?.players || [];
    if (players[outgoingIndex]) {
      players[outgoingIndex].leave = frame.id;
    }
    if (players[incomingIndex]) {
      players[incomingIndex].join = frame.id;
      players[incomingIndex].bench = false;
    }
    activePlayers.delete(swap.o);
    activePlayers.add(swap.i);
    applied.push(structuredClone(swap));
  }));
  if (applied.length) {
    frame.htSubs = applied;
    frame.comment = { type: 'sub', text: 'Half-time substitutions' };
  }
  return applied;
}

function addGoalKickoffFrame(D, frames, positions, event, moment, time, id, score) {
  const scoredSide = event.team || event.k || moment.side || 'A';
  const actorTeam = /^[AB]\d+$/.test(event.player || event.scorer || '')
    ? (event.player || event.scorer)[0] : null;
  const kickoffSide = event.ownGoal
    ? (actorTeam || scoredSide)
    : (scoredSide === 'A' ? 'B' : 'A');
  const half = Number(moment.half) === 2 ? 2 : 1;
  const minute = parseMatchMinute(event.m).elapsed;
  const lineup = deterministicLineupStart(D, half, id);
  const frame = kickoffFrameFromLineup(D, lineup, kickoffSide, id, +time.toFixed(2));
  frame.minute = minute;
  frame.score = [...score];
  frame.kickoffRestart = true;
  frame.momentId = `restart-${moment.key}`;
  frame.momentType = 'kickoff';
  frame.comment = { type: 'info', text: `Kick-off · ${D.teams[kickoffSide].name} restart` };
  positions.A = frame.A.map((point) => [...point]);
  positions.B = frame.B.map((point) => [...point]);
  positions.ball = [34, 52.5];
  frames.push(frame);
  return frame;
}

function addQuietPassFrames(D, frames, positions, activePlayers, side, half, cursor,
  frameId, moment, count) {
  const passCount = Math.max(matchRules.timeline.quietPassesMin,
    Math.min(matchRules.timeline.quietPassesMax, count));
  let holder = null;
  for (let index = 0; index < passCount; index++) {
    const candidates = (D.teams[side]?.players || [])
      .map((_, playerIndex) => `${side}${playerIndex}`)
      .filter((id) => activePlayers.has(id) &&
        positions[id[0]]?.[Number(id.slice(1))]?.[1] >= 0 &&
        !D.teams[id[0]]?.players?.[Number(id.slice(1))]?.bench);
    if (!candidates.length) break;
    const nextIndex = candidates[(index + 1) % candidates.length];
    const current = holder && candidates.includes(holder) ? holder : candidates[index % candidates.length];
    holder = nextIndex;
    const point = positions[holder[0]]?.[Number(holder.slice(1))];
    if (!point) continue;
    cursor = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
    positions.ball = [...point];
    frames.push({
      id: frameId++, t: cursor,
      minute: parseMatchMinute(moment.minute).elapsed,
      half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
      field: 'full',
      A: positions.A.map((value) => [...value]),
      B: positions.B.map((value) => [...value]),
      ball: [...point], hold: holder, actor: current,
      pass: true, shot: false,
      momentId: moment.key, momentType: 'quiet',
      comment: { type: 'pass', text: `Quiet play · ${current} to ${holder}` },
      generated: { source: 'quiet-moment' },
      idle: false
    });
  }
  return { cursor, frameId, holder };
}
function addCelebrationFrames(D, frames, positions, activePlayers, event, moment, half, cursor, frameId, score) {
  const cfg = matchRules.celebration;
  const goalFrame = frames.at(-1);
  if (!goalFrame || !cfg || cfg.teammates <= 0) return { cursor, frameId };
  const side = goalFrame.goalFor || event.team || event.k || 'A';
  const sw = half === 2;
  const dir = attackDir(side, sw);
  const goalY = opponentGoalY(side, sw);
  const players = D.teams[side]?.players || [];
  const roleOf = (index) => String(players[index]?.role || players[index]?.autoRole || '').toUpperCase();

  // The scorer leads the group. For an own goal there is no scorer on the celebrating side.
  const scorerId = !event.ownGoal ? (event.scorer || event.player || null) : null;
  const scorerOk = !!scorerId && scorerId[0] === side && activePlayers.has(scorerId) &&
    Array.isArray(positions[side]?.[Number(scorerId.slice(1))]);
  const scorerPoint = scorerOk ? positions[side][Number(scorerId.slice(1))] : null;

  // One corner of the DEFENDER's half, on the scorer's side of the pitch.
  const cornerX = (scorerPoint ? scorerPoint[0] : 34) < 34 ? cfg.cornerInset : 68 - cfg.cornerInset;
  const corner = [cornerX, goalY - dir * cfg.cornerInset];
  const inwardX = cornerX < 34 ? 1 : -1;

  const mates = players
    .map((_, index) => ({ id: `${side}${index}`, index, role: roleOf(index), point: positions[side]?.[index] }))
    .filter((entry) => activePlayers.has(entry.id) && entry.id !== scorerId && entry.role !== 'GK' &&
      Array.isArray(entry.point) && entry.point[1] >= 0 && entry.point[1] <= 105)
    .sort((a, b) => Math.hypot(a.point[0] - corner[0], a.point[1] - corner[1]) -
      Math.hypot(b.point[0] - corner[0], b.point[1] - corner[1]))
    .slice(0, cfg.teammates + (scorerOk ? 0 : 1));

  const group = [
    ...(scorerOk ? [{ id: scorerId, index: Number(scorerId.slice(1)), role: roleOf(Number(scorerId.slice(1))), point: scorerPoint }] : []),
    ...mates
  ];
  if (group.length < 2) return { cursor, frameId };

  // Scorer on the corner point, teammates on a quarter-circle around him.
  const target = new Map();
  if (scorerOk) target.set(scorerId, [...corner]);
  mates.forEach((mate, j) => {
    const angle = mates.length > 1 ? j * (Math.PI / 2) / (mates.length - 1) : Math.PI / 4;
    target.set(mate.id, [
      corner[0] + inwardX * Math.cos(angle) * cfg.ringRadius,
      corner[1] - dir * Math.sin(angle) * cfg.ringRadius
    ]);
  });

  const origin = new Map(group.map((entry) => [entry.id, [...entry.point]]));
  const steps = cfg.moveFrames;
  const zoneExempt = Object.fromEntries(group.map((entry) => [entry.id, 'celebration']));
  const ball = Array.isArray(goalFrame.ball) ? [...goalFrame.ball] : goalBallPoint(side, sw);

  for (let step = 1; step <= steps + cfg.holdFrames; step++) {
    const amount = Math.min(1, step / steps);
    const pos = { A: positions.A.map((p) => [...p]), B: positions.B.map((p) => [...p]) };
    group.forEach((entry) => {
      const from = origin.get(entry.id), to = target.get(entry.id);
      pos[side][entry.index] = [from[0] + (to[0] - from[0]) * amount, from[1] + (to[1] - from[1]) * amount];
    });
    cursor = +(cursor + cfg.stepSeconds).toFixed(2);
    frames.push({
      id: frameId++, t: cursor,
      minute: goalFrame.minute, half, sw, sl: half === 1 ? '1H' : '2H',
      field: goalFrame.field,               // stay on the defender camera
      A: pos.A, B: pos.B, ball, hold: null,
      actor: scorerOk ? scorerId : null,
      score: [...score],
      momentId: moment.key, momentType: 'reaction',
      celebration: true, zoneExempt: { ...zoneExempt },
      comment: { type: 'info', text: 'Celebration in the corner' },
      generated: { source: 'director' }
    });
    positions.A = pos.A.map((p) => [...p]);
    positions.B = pos.B.map((p) => [...p]);
  }
  positions.ball = [...ball];
  return { cursor, frameId };
}


export function writeDirectorKeyframes(D, moments, scripts) {
  const firstLineup = deterministicLineupStart(D, 1, 1);
  let frameId = 2;
  const firstKickoff = kickoffFrameFromLineup(D, firstLineup, 'A', frameId++, 0.05);
  firstKickoff.initial = true;
  const positions = clonePoints(firstKickoff);
  positions.ball = firstKickoff.hold
    ? [...positions[firstKickoff.hold[0]][Number(firstKickoff.hold.slice(1))]]
    : [34, 52.5];
  const activePlayers = new Set(['A', 'B'].flatMap((team) =>
    D.teams[team].players.flatMap((player, index) =>
      !player.bench && player.join !== 'never' ? [`${team}${index}`] : []
    )
  ));
  const events = (D.events || []).filter((event) =>
    ['goal', 'card', 'sub'].includes(event.kind) && D.evOn?.[event.kind] !== false
  );
  let cursor = firstKickoff.t;
  let score = [...(D.kfs?.[0]?.score || [0, 0])];
  firstLineup.momentId = 'lineup-1';
  firstLineup.momentType = 'opening';
  const frames = [firstLineup, firstKickoff];
  let secondLineup = null;
  let halfTime = null;

  const ordered = moments.map((moment, index) => ({ moment, script: scripts[index] }))
    .sort((left, right) =>
      (Number(left.moment.half) === 2 ? 2 : 1) - (Number(right.moment.half) === 2 ? 2 : 1) ||
      parseMatchMinute(left.moment.minute).elapsed - parseMatchMinute(right.moment.minute).elapsed ||
      ((left.moment.apiOrder ?? 999) - (right.moment.apiOrder ?? 999))
    );
  for (const { moment, script } of ordered) {
    if (!script) continue;
    const half = Number(moment.half) === 2 ? 2 : 1;
    if (half === 2 && !secondLineup) {
      halfTime = {
        id: frameId++, t: +(cursor + matchRules.timeline.halfTimeBreakSeconds).toFixed(2),
        minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
        A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
        ball: [34, 52.5], hold: null, score: [...score],
        momentId: 'halftime', momentType: 'halftime',
        comment: { type: 'info', text: 'Half time' }
      };
      secondLineup = deterministicLineupStart(D, 2, frameId++);
      secondLineup.t = +(halfTime.t + matchRules.timeline.halfTimeBreakSeconds).toFixed(2);
      secondLineup.id = frameId++;
      applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
      secondLineup.momentId = 'lineup-2';
      secondLineup.momentType = 'opening';
      const secondKickoff = kickoffFrameFromLineup(
        D, secondLineup, 'B', frameId++, +((secondLineup.t || 0) + 0.05).toFixed(2)
      );
      secondKickoff.ph = 'H2';
      secondKickoff.minute = 45;
      positions.A = secondKickoff.A.map((point) => [...point]);
      positions.B = secondKickoff.B.map((point) => [...point]);
      positions.ball = secondKickoff.hold
        ? [...positions[secondKickoff.hold[0]][Number(secondKickoff.hold.slice(1))]]
        : [34, 52.5];
      frames.push(halfTime, secondLineup, secondKickoff);
      cursor = secondKickoff.t;
    }
    let renderedActions = script.actions;
    if (moment.momentType === 'opening') {
      const required = Math.max(1, Number(D.meta?.initialPassCount) || 3);
      const passActions = script.actions.filter((action) =>
        action.type === 'pass' || action.type === 'cross'
      );
      if (passActions.length !== required) {
        throw new Error(`Opening moment "${moment.key}" has ${passActions.length} passes; exactly ${required} are required.`);
      }
      renderedActions = passActions;
    }
    const actionCount = renderedActions.length;
    let actionTime = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
    if (moment.momentType === 'opening') actionTime = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
    if (moment.event?.kind === 'goal' && moment.event.penalty) {
      const penaltySide = moment.event.team || moment.event.k || moment.side || 'A';
      const penaltyAwardedSide = penaltySide === 'B' ? 'B' : 'A';
      const template = buildPenaltyTemplate(
        D, moment, +(cursor + 0.08).toFixed(2), frameId, score, positions
      );
      if (template.length) {
        template.forEach((source, index) => {
          const id = frameId++;
          const isFinal = index === template.length - 1;
          positions.A = source.A.map((point) => [...point]);
          positions.B = source.B.map((point) => [...point]);
          positions.ball = [...source.ball];
          const templateFrame = {
            ...source, id,
            ...(index === 0 ? { instant: true } : {}),
            minute: parseMatchMinute(moment.minute).elapsed,
            half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
            field: fieldForAttacker(penaltyAwardedSide, half === 2),
            attackingSide: penaltyAwardedSide,
            momentId: moment.key, momentType: 'penalty',
            generated: { source: 'director', preset: 'penalty' }
          };
          if (templateFrame.preset) {
            templateFrame.preset = {
              ...templateFrame.preset,
              tactical: true,
              side: penaltyAwardedSide
            };
          }
          if (isFinal) {
            const fact = eventFrame(
              D, moment.event, positions, activePlayers, source.t, id, score, moment
            );
            frames.push({
              ...templateFrame, ...fact,
              id, t: source.t, minute: templateFrame.minute,
              half, sw: half === 2, sl: templateFrame.sl,
              field: templateFrame.field,
              momentId: moment.key, momentType: 'penalty',
              preset: templateFrame.preset, hidden: templateFrame.hidden,
              movements: templateFrame.movements,
              zoneExempt: { ...templateFrame.zoneExempt, ...fact.zoneExempt },
              generated: templateFrame.generated
            });
          } else {
            frames.push(templateFrame);
          }
        });
        const finalFrame = template.at(-1);
        positions.A = finalFrame.A.map((point) => [...point]);
        positions.B = finalFrame.B.map((point) => [...point]);
        positions.ball = [...finalFrame.ball];
        cursor = finalFrame.t;
        if (moment.event.outcome === 'goal') {
          const celebration = addCelebrationFrames(D, frames, positions, activePlayers,
            moment.event, moment, half, cursor, frameId, score);
          cursor = celebration.cursor;
          frameId = celebration.frameId;
          const restart = addGoalKickoffFrame(
            D, frames, positions, moment.event, moment,
            +(cursor + Math.min(1, matchRules.timeline.quietPassGapSeconds)).toFixed(2), frameId++, score
          );
          cursor = restart.t;
        }
        continue;
      }
    }
    if (moment.event?.kind === 'goal' && moment.event.outcome === 'goal' &&
        !moment.event.penalty) {
      const event = moment.event;
      const awardedSide = event.team || event.k || 'A';
      const presetId = presetForGoal(event, moment.narration, script.preset);
      const type = classifyGoal(event, moment.narration);
      const scorer = event.player || event.scorer || null;
      const assister = event.assister || null;
      let template = [];
      const presetAttempts = [presetId];
      const choices = matchRules.goals.presetByType[type];
      if (Array.isArray(choices)) {
        choices.forEach((choice) => {
          if (!presetAttempts.includes(choice)) presetAttempts.push(choice);
        });
      }
      if (!presetAttempts.includes('buildUp')) presetAttempts.push('buildUp');
      const buildGoalTemplate = (attemptPresetId) => buildPreset(attemptPresetId, {
        side: awardedSide,
        sw: half === 2,
        field: fieldForAttacker(awardedSide, half === 2),
        minute: parseMatchMinute(event.m).elapsed,
        startT: +(cursor + 0.08).toFixed(2),
        nextId: frameId,
        score,
        teams: D.teams,
        positions: { A: positions.A, B: positions.B },
        group: `director-${moment.key}`,
        presetId: attemptPresetId
      }, attemptPresetId === 'buildUp' ? {
        scorer, assister,
        sequence: limitedGoalSequence(event, moment.narration),
        passes: Math.max(3, matchRules.goals.minPassesBeforeShot[type] || 3),
        attackers: Math.max(matchRules.goals.attackers[0], Math.min(
          matchRules.goals.attackers[1], script.attackers || 4
        )),
        defenders: Math.max(matchRules.goals.defenders[0], Math.min(
          matchRules.goals.defenders[1], script.defenders || 3
        )),
        outcome: 'goal', disallowReason: ''
      } : attemptPresetId === 'counter' ? {
        outcome: 'goal', finisher: scorer, assister,
        sequence: limitedGoalSequence(event, moment.narration),
        attackers: Math.max(matchRules.goals.attackers[0], Math.min(
          matchRules.goals.attackers[1], script.attackers || 3
        )),
        defenders: Math.max(matchRules.goals.defenders[0], Math.min(
          matchRules.goals.defenders[1], script.defenders || 3
        ))
      } : attemptPresetId === 'corner' ? {
        outcome: 'goal', taker: assister || '', target: scorer || '',
        attackersInBox: 3, defendersInBox: 3, edgeOfBox: 0
      } : attemptPresetId === 'freeKick' ? {
        outcome: 'goal', taker: scorer || '', attackersInBox: 4,
        defendersInBox: 3, wallSize: 3
      } : attemptPresetId === 'penalty' ? {
        taker: scorer, keeper: '', side: 'center', outcome: 'goal'
      } : {
        outcome: 'goal', shooter: scorer, finisher: scorer, taker: scorer, assister
      });
      for (const attemptPresetId of presetAttempts) {
        try {
          template = buildGoalTemplate(attemptPresetId);
        } catch {
          template = [];
        }
        if (template.length) break;
      }
      if (template.length) {
        let camera = fieldForAttacker(awardedSide, half === 2);
        const visibleY = camera === 'away' ? [52.5, 105] : [0, 52.5];
        const finalSource = template.at(-1) || {};
        const cameraVisible = [...new Set([finalSource.actor, finalSource.hold, scorer].filter(Boolean))]
          .every((id) => {
            const point = finalSource[id[0]]?.[Number(id.slice(1))];
            return !point || (point[1] >= visibleY[0] && point[1] <= visibleY[1]);
          });
        if (!cameraVisible) {
          const outside = template.flatMap((source, index) =>
            Object.keys(source.preset?.participants || {}).flatMap((id) => {
              const point = source[id[0]]?.[Number(id.slice(1))];
              return point && (point[1] < visibleY[0] || point[1] > visibleY[1])
                ? [`stage ${index + 1}: ${id} at ${point.join(',')}`]
                : [];
            })
          );
          camera = 'full';
          template.forWarnings = (template.forWarnings || []).concat(outside);
        }
        template.forEach((source, index) => {
          const id = frameId++;
          positions.A = source.A.map((point) => [...point]);
          positions.B = source.B.map((point) => [...point]);
          positions.ball = [...source.ball];
          const isFinal = index === template.length - 1;
          const cleanSource = {
            ...source,
            id,
            t: source.t,
            minute: parseMatchMinute(event.m).elapsed,
            half,
            sw: half === 2,
            sl: half === 1 ? '1H' : '2H',
            field: camera,
            attackingSide: awardedSide,
            momentId: moment.key,
            momentType: 'event',
            preset: source.preset
              ? { ...source.preset, tactical: true, side: awardedSide, momentKey: moment.key }
              : source.preset,
            generated: { source: 'director', preset: presetId }
          };
          delete cleanSource.goalFor;
          delete cleanSource.og;
          delete cleanSource.pen;
          delete cleanSource.ev;
          delete cleanSource.evId;
          delete cleanSource.apiFact;
          delete cleanSource.outcome;
          delete cleanSource.scorer;
          delete cleanSource.assister;
          delete cleanSource.xg;
          if (!isFinal) {
            frames.push({
              ...cleanSource,
              ...(index === 0 ? { instant: true } : {}),
              ...(camera === 'full' ? { cameraFallback: true,
                cameraFallbackReason: 'Goal preset participants could not stay in the defender camera.' } : {})
            });
          } else {
            const fact = eventFrame(D, event, positions, activePlayers, source.t, id, score, moment);
            const attachedFact = attachApiFact({
              ...cleanSource,
              ...fact,
              id,
              t: source.t,
              pass: source.pass || source.comment?.type === 'pass',
              shot: source.shot || source.comment?.type === 'shot' ||
                source.comment?.type === 'goal' || !!source.goalFor,
            }, event, moment.key);
            frames.push({
              ...attachedFact,
            ...(index === 0 ? { instant: true } : {}),
            t: source.t,
            field: camera,
            ...(camera === 'full' ? { cameraFallback: true,
              cameraFallbackReason: 'Goal preset participants could not stay in the defender camera.' } : {}),
            attackingSide: awardedSide,
            momentType: 'event',
            });
          }
          if (isFinal) {
            const finalTemplate = template.at(-1);
            cursor = Math.max(cursor, source.t);
          }
        });
        if (event.outcome === 'goal') {
          const celebration = addCelebrationFrames(D, frames, positions, activePlayers,
            event, moment, half, cursor, frameId, score);
          cursor = celebration.cursor;
          frameId = celebration.frameId;
          const restart = addGoalKickoffFrame(
            D, frames, positions, event, moment,
            +(cursor + Math.min(1, matchRules.timeline.quietPassGapSeconds)).toFixed(2), frameId++, score
          );
          cursor = restart.t;
          const scoredSide = event.team || event.k || moment.side || 'A';
          const quiet = addQuietPassFrames(D, frames, positions, activePlayers,
            scoredSide, half, cursor, frameId, moment,
            matchRules.timeline.quietPassesMin);
          cursor = quiet.cursor;
          frameId = quiet.frameId;
        }
        continue;
      }
    }
    for (let actionIndex = 0; actionIndex < renderedActions.length; actionIndex++) {
      const action = renderedActions[actionIndex];
      const start = [...positions.ball];
      if (action.type === 'pass' || action.type === 'cross') {
        movePlayerToward(D, positions, activePlayers, action.to, action.lane, 1.5, half === 2);
        rolePositions(D, positions, activePlayers, script.side, action.to, half === 2);
        const receiverPoint = positions[action.to[0]]?.[Number(action.to.slice(1))];
        if (receiverPoint) positions.ball = [...receiverPoint];
      } else if (action.type === 'run') {
        movePlayerToward(D, positions, activePlayers, action.from, action.lane, 1.5, half === 2);
        rolePositions(D, positions, activePlayers, script.side, action.from, half === 2);
        const runner = positions[action.from[0]]?.[Number(action.from.slice(1))];
        if (runner) positions.ball = [...runner];
      } else if (action.type === 'shot') {
        movePlayerToward(D, positions, activePlayers, action.from, action.lane, 1, half === 2);
        const shooter = positions[action.from[0]]?.[Number(action.from.slice(1))];
        if (shooter && moment.event?.kind === 'goal' && moment.event.outcome === 'goal') {
          positions.ball = goalBallPoint(script.side, half === 2, shooter[0]);
        } else if (shooter) {
          const attackingGoal = goalBallPoint(script.side, half === 2, shooter[0]);
          const direction = attackDir(script.side, half === 2);
          positions.ball = [attackingGoal[0], attackingGoal[1] - direction * 3];
        } else positions.ball = start;
      } else if (action.type === 'take' || action.type === 'tackle' || action.type === 'save') {
        const recipient = action.type === 'take' && /^[AB]\d+$/.test(action.to)
          ? action.to : action.from;
        const point = positions[recipient[0]]?.[Number(recipient.slice(1))];
        if (point) positions.ball = [...point];
      }

      const openingPass = moment.momentType === 'opening';
      const openingCount = openingPass ? renderedActions.filter((item) =>
        item.type === 'pass' || item.type === 'cross'
      ).length : 0;
      let t;
      if (openingPass) {
        const passIndex = renderedActions.slice(0, actionIndex).filter((item) =>
          item.type === 'pass' || item.type === 'cross'
        ).length;
        t = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
      } else {
        t = +(Math.max(actionTime, cursor + matchRules.timeline.quietPassGapSeconds)).toFixed(2);
      }
      const holder = action.type === 'pass' || action.type === 'cross' ? action.to
        : ['run', 'take', 'tackle', 'save'].includes(action.type)
          ? action.type === 'take' && /^[AB]\d+$/.test(action.to) ? action.to : action.from
          : null;
      const frame = {
        id: frameId++, t: +t.toFixed(2),
        minute: parseMatchMinute(moment.minute).elapsed, half, sw: half === 2,
        sl: half === 1 ? '1H' : '2H',
        field: 'full',
        A: positions.A.map((point) => [...point]),
        B: positions.B.map((point) => [...point]),
        hold: holder, actor: action.from,
        ...(!holder ? { ball: [...positions.ball] } : {}),
        ballMovement: { start, end: [...positions.ball], type: action.type },
        momentId: moment.key, momentType: moment.momentType,
        pass: action.type === 'pass' || action.type === 'cross',
        shot: action.type === 'shot',
        comment: {
          type: action.type === 'pass' || action.type === 'cross' ? 'pass'
            : action.type === 'shot' ? 'shot'
              : action.type === 'run' ? 'run' : 'info',
          text: `${action.type} · ${action.from}${/^[AB]\d+$/.test(action.to) ? ` to ${action.to}` : ''}`
        },
        generated: { source: 'director' }
      };
      frames.push(frame);
      cursor = t;
      actionTime = t + (action.tempo === 'fast' ? 0.35 : 0.45);
    }
    if (moment.momentType === 'opening' &&
        Number(D.meta?.idleSequenceSeconds ?? 3) > 0) {
      const quiet = addQuietPassFrames(D, frames, positions, activePlayers,
        moment.side || 'A', half, cursor, frameId, moment,
        matchRules.timeline.quietPassesMin);
      cursor = quiet.cursor;
      frameId = quiet.frameId;
    }
    if (moment.event) {
      const event = moment.event;
      const eventTime = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
      const fact = eventFrame(D, event, positions, activePlayers, eventTime, frameId++, score, moment);
      frames.push(fact);
      cursor = eventTime;
      if (Number(D.meta?.idleSequenceSeconds ?? 3) > 0) {
        const eventSide = String(event.team || event.k || moment.side || 'A').toLowerCase();
        const quiet = addQuietPassFrames(D, frames, positions, activePlayers,
          eventSide === 'b' || eventSide === 'away' ? 'B' : 'A', half, cursor,
          frameId, moment, matchRules.timeline.quietPassesMin);
        cursor = quiet.cursor;
        frameId = quiet.frameId;
      }
      if (event.kind === 'card' && event.red && event.player) {
        const [team, ...digits] = event.player;
        const playerIndex = Number(digits.join(''));
        const start = positions[team]?.[playerIndex];
        if (start) {
          const end = benchFor(team, half === 2);
          positions[team][playerIndex] = [...end];
          activePlayers.delete(event.player);
          const reshaped = reshapeAfterRedCard(D, positions, activePlayers, team, half === 2);
          reshaped.zoneExempt[event.player] = 'red-card exit';
          const exitFrame = {
            id: frameId++,
            t: +(cursor + Math.min(1, matchRules.timeline.maxKeyframeGapSeconds)).toFixed(2),
            minute: parseMatchMinute(moment.minute).elapsed,
            half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
            field: 'full',
            A: positions.A.map((point) => [...point]),
            B: positions.B.map((point) => [...point]),
            ball: [...positions.ball],
            hold: (() => {
              const candidates = (D.teams[team]?.players || [])
                .map((_, index) => `${team}${index}`)
                .filter((id) => activePlayers.has(id) && id !== event.player);
              return candidates[0] || null;
            })(),
            actor: event.player,
            momentId: moment.key, momentType: moment.momentType,
            redExitPlayer: event.player,
            movements: {
              ...reshaped.movements,
              [event.player]: {
                start: [...start], end: [...end], duration: Math.min(1, matchRules.timeline.maxKeyframeGapSeconds), type: 'benchExit'
              }
            },
            zoneExempt: reshaped.zoneExempt,
            comment: { type: 'info', text: `${event.player} leaves; the team reshapes defensively` },
            generated: { source: 'director' }
          };
          exitFrame.redExitPlayer = event.player;
          frames.push(exitFrame);
          cursor = exitFrame.t;
        }
      }
    } else if (moment.narration) {
      const t = +(cursor + matchRules.timeline.quietPassGapSeconds).toFixed(2);
      frames.push({
        id: frameId++, t: +t.toFixed(2),
        minute: parseMatchMinute(moment.minute).elapsed, half, sw: half === 2,
        sl: half === 1 ? '1H' : '2H', field: 'full',
        A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
        ball: [...positions.ball], hold: null, actor: null, narrated: true,
        momentId: moment.key, momentType: moment.momentType,
        narrationId: moment.narration.id ?? null,
        comment: { type: 'info', text: moment.narration.text || 'Narrated moment' },
        generated: { source: 'director' }
      });
      cursor = t;
    }
  }

  if (!secondLineup) {
    halfTime = {
      id: frameId++, t: +(cursor + matchRules.timeline.halfTimeBreakSeconds).toFixed(2),
      minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
      A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
      ball: [34, 52.5], hold: null, score: [...score],
      momentId: 'halftime', momentType: 'halftime',
      comment: { type: 'info', text: 'Half time' }
    };
    secondLineup = deterministicLineupStart(D, 2, frameId++);
    applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
    secondLineup.t = +(halfTime.t + matchRules.timeline.halfTimeBreakSeconds).toFixed(2);
    secondLineup.id = frameId++;
    secondLineup.momentId = 'lineup-2';
    secondLineup.momentType = 'opening';
    const secondKickoff = kickoffFrameFromLineup(
      D, secondLineup, 'B', frameId++, +((secondLineup.t || 0) + 0.05).toFixed(2)
    );
    secondKickoff.ph = 'H2';
    secondKickoff.minute = 45;
    positions.A = secondKickoff.A.map((point) => [...point]);
    positions.B = secondKickoff.B.map((point) => [...point]);
    positions.ball = secondKickoff.hold
      ? [...positions[secondKickoff.hold[0]][Number(secondKickoff.hold.slice(1))]]
      : [34, 52.5];
    frames.push(halfTime, secondLineup, secondKickoff);
    cursor = secondKickoff.t;
  }

  const lastSecondMinute = Math.max(90, ...events.filter((event) =>
    eventHalf(event) === 2
  ).map((event) => parseMatchMinute(event.m).elapsed));
  const endTime = +(cursor + 1).toFixed(2);
  frames.push({
    id: frameId++, t: +endTime.toFixed(2), minute: lastSecondMinute, half: 2, sw: true,
    sl: 'FT', ph: 'FT', field: 'full',
    momentId: 'fulltime', momentType: 'fulltime',
    A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
    ball: [...positions.ball], hold: null, score: [...score],
    comment: { type: 'info', text: `Full time: ${D.teams.A.name} ${score[0]}-${score[1]} ${D.teams.B.name}` }
  });

  let withQuietFrames = frames.sort((a, b) => a.t - b.t || a.id - b.id);
  for (let index = 1; index < withQuietFrames.length;) {
    const previous = withQuietFrames[index - 1];
    const frame = withQuietFrames[index];
    const gap = frame.t - previous.t;
    const exception = frame.ph === 'HT' || frame.ph === 'FT' ||
      previous.ph === 'HT' || previous.ph === 'FT';
    if (!exception && gap > matchRules.timeline.maxKeyframeGapSeconds + 1e-6 &&
        previous.half === frame.half) {
      const bridgeTime = +(previous.t + matchRules.timeline.maxKeyframeGapSeconds).toFixed(2);
      if (bridgeTime < frame.t - 1e-6) {
        const progress = (bridgeTime - previous.t) / Math.max(1e-6, frame.t - previous.t);
        const bridge = structuredClone(previous);
        bridge.id = 100000 + index;
        bridge.t = bridgeTime;
        bridge.minute = +(Number(previous.minute || 0) +
          (Number(frame.minute || previous.minute || 0) -
           Number(previous.minute || 0)) * progress).toFixed(2);
        bridge.half = previous.half;
        bridge.sw = previous.half === 2;
        bridge.sl = previous.half === 1 ? '1H' : '2H';
        bridge.momentId = frame.momentId || previous.momentId;
        bridge.momentType = 'quiet';
        bridge.comment = { type: 'pass', text: 'Quiet-play bridge pass' };
        bridge.pass = true;
        bridge.idle = false;
        bridge.generated = { source: 'quiet-moment' };
        ['A', 'B'].forEach((team) => {
          bridge[team] = (previous[team] || []).map((point, playerIndex) => {
            const end = frame[team]?.[playerIndex] || point;
            return [
              +(point[0] + (end[0] - point[0]) * progress).toFixed(3),
              +(point[1] + (end[1] - point[1]) * progress).toFixed(3)
            ];
          });
        });
        const from = previous.ball || (previous.hold ? previous[previous.hold[0]]?.[Number(previous.hold.slice(1))] : null);
        const to = frame.ball || (frame.hold ? frame[frame.hold[0]]?.[Number(frame.hold.slice(1))] : null);
        if (Array.isArray(from) && Array.isArray(to)) {
          bridge.ball = [
            +(from[0] + (to[0] - from[0]) * progress).toFixed(3),
            +(from[1] + (to[1] - from[1]) * progress).toFixed(3)
          ];
        }
        withQuietFrames.splice(index, 0, bridge);
        continue;
      }
    }
    index++;
  }
  withQuietFrames.forEach((frame, index) => {
    frame.id = index + 1;
    if (frame.ph === 'HT') {
      frame.half = 1;
      frame.sw = false;
      frame.sl = 'HT';
    } else if (frame.ph === 'H2') {
      frame.half = 2;
      frame.sw = true;
      frame.sl = '2H';
    } else if (frame.ph === 'FT') {
      frame.half = 2;
      frame.sw = true;
      frame.sl = 'FT';
    } else if (frame.half == null) {
      frame.half = frame.sw ? 2 : 1;
      frame.sl = frame.sw ? '2H' : '1H';
    } else {
      frame.sw = Number(frame.half) === 2;
      frame.sl = Number(frame.half) === 1 ? '1H' : '2H';
    }
    if (frame.redExitPlayer) {
      const [team, ...digits] = frame.redExitPlayer;
      const player = D.teams[team]?.players[Number(digits.join(''))];
      if (player) player.leave = frame.id;
    }
    if (frame.hold) delete frame.ball;
  });
  return withQuietFrames;
}
