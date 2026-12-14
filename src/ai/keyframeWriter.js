import { attackDir, fieldForAttacker, goalBallPoint } from '../orientation.js';
import { deterministicLineupStart } from './lineups.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from '../roleZones.js';

const clonePoints = (frame) => ({
  A: frame.A.map((point) => [...point]),
  B: frame.B.map((point) => [...point])
});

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
  positions[team][index] = pointWorld(team, target, sw);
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
      positions[team][index] = pointWorld(team, desired, sw);
    }
  }
}

function eventFrame(D, event, positions, activePlayers, time, id, score) {
  const side = event.team || event.k || 'A';
  const half = Number(event.h ?? event.half) === 2 ? 2 : 1;
  const sw = half === 2;
  const actor = event.player || event.scorer || null;
  const isScoredGoal = event.kind === 'goal' && event.outcome === 'goal';
  const eventField = isScoredGoal ? fieldForAttacker(side, sw) : 'full';
  const actorPoint = actor ? positions[actor[0]]?.[Number(actor.slice(1))] : null;
  const actorVisible = eventField === 'home'
    ? actorPoint?.[1] <= 52.5
    : actorPoint?.[1] >= 52.5;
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
      movements[swap.o] = { start: [...outgoing], end: [65.5, 52.5], duration: 1.8, type: 'benchExit' };
      movements[swap.i] = { start: [65.5, 52.5], end: [...entryPoint], duration: 1.8, type: 'benchEntry' };
      activePlayers.delete(swap.o);
      activePlayers.add(swap.i);
    });
  }
  const frame = {
    id, t: time, minute: Number(event.m) || 0, half, sw,
    sl: half === 1 ? '1H' : '2H',
    field: isScoredGoal && actorPoint && !actorVisible ? 'full' : eventField,
    A: positions.A.map((point) => [...point]),
    B: positions.B.map((point) => [...point]),
    ball: isScoredGoal ? goalBallPoint(side, sw) : [...positions.ball],
    hold: null, actor, score: [...score], evId: event.id, ev: event.kind, apiFact: true,
    comment: {
      type: event.kind === 'goal' ? isScoredGoal ? 'goal' : 'shot'
        : event.kind === 'card' ? event.red ? 'red' : 'yellow'
          : event.kind,
      text: event.text || `${event.kind} at ${event.m}'`
    },
    ...(event.kind === 'goal' ? { outcome: event.outcome || 'missed' } : {}),
    ...(isScoredGoal ? {
      goalFor: side,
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

function applyHalfTimeSubstitutions(D, frame, events, activePlayers) {
  const substitutions = events.filter((event) => event.kind === 'sub' &&
    (Number(event.h ?? event.half) === 1 ||
      Number(event.h ?? event.half) === 2 && Number(event.m) <= 45));
  substitutions.forEach((event) => (event.swaps || []).forEach((swap) => {
    const team = swap.k;
    const outgoingIndex = Number(String(swap.o || '').slice(1));
    const incomingIndex = Number(String(swap.i || '').slice(1));
    const outgoingPoint = frame[team]?.[outgoingIndex];
    if (!outgoingPoint || !frame[team]?.[incomingIndex]) return;
    frame[team][incomingIndex] = [...outgoingPoint];
    frame[team][outgoingIndex] = [65.5, 52.5];
    activePlayers.delete(swap.o);
    activePlayers.add(swap.i);
  }));
}

export function writeDirectorKeyframes(D, moments, scripts) {
  const firstLineup = deterministicLineupStart(D, 1, 1);
  const positions = clonePoints(firstLineup);
  positions.ball = [34, 52.5];
  const activePlayers = new Set(['A', 'B'].flatMap((team) =>
    D.teams[team].players.flatMap((player, index) =>
      !player.bench && player.join !== 'never' ? [`${team}${index}`] : []
    )
  ));
  const events = (D.events || []).filter((event) => ['goal', 'card', 'sub'].includes(event.kind));
  const secondHalfStart = 32;
  let cursor = 0;
  let frameId = 1;
  let score = [...(D.kfs?.[0]?.score || [0, 0])];
  const frames = [firstLineup];
  let secondLineup = null;
  let halfTime = null;

  const ordered = moments.map((moment, index) => ({ moment, script: scripts[index] }))
    .sort((left, right) => left.moment.time - right.moment.time);

  for (const { moment, script } of ordered) {
    if (!script) continue;
    const half = Number(moment.half) === 2 ? 2 : 1;
    if (half === 2 && !secondLineup) {
      halfTime = {
        id: frameId++, t: +Math.max(31, cursor + 0.5).toFixed(2),
        minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
        A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
        ball: [34, 52.5], hold: null, score: [...score],
        comment: { type: 'info', text: 'Half time' }
      };
      secondLineup = deterministicLineupStart(D, 2, frameId++);
      applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
      secondLineup.t = +Math.max(secondHalfStart, halfTime.t + 0.5).toFixed(2);
      secondLineup.id = frameId++;
      positions.A = secondLineup.A.map((point) => [...point]);
      positions.B = secondLineup.B.map((point) => [...point]);
      positions.ball = [34, 52.5];
      frames.push(halfTime, secondLineup);
      cursor = secondLineup.t;
    }
    const baseTime = Number(moment.time) || 0;
    const actionCount = script.actions.length;
    let actionTime = Math.max(cursor + 0.08, baseTime - actionCount * 0.6);
    if (moment.momentType === 'opening') actionTime = Math.max(cursor + 0.08, baseTime);
    const firstAction = script.actions[0];
    if (firstAction?.from && frames.at(-1)?.hold !== firstAction.from) {
      const [team, index] = [firstAction.from[0], Number(firstAction.from.slice(1))];
      const point = positions[team]?.[index];
      if (point) {
        positions.ball = [...point];
        const possessionTime = Math.max(cursor + 0.04, actionTime - 0.04);
        frames.push({
          id: frameId++, t: +possessionTime.toFixed(2), minute: moment.minute,
          half, sw: half === 2, sl: half === 1 ? '1H' : '2H', field: 'full',
          A: positions.A.map((position) => [...position]),
          B: positions.B.map((position) => [...position]),
          hold: firstAction.from, actor: firstAction.from,
          comment: { type: 'info', text: 'Possession set for the next sequence' },
          generated: { source: 'director' }
        });
        cursor = possessionTime;
        actionTime = Math.max(actionTime, cursor + 0.04);
      }
    }
    for (let actionIndex = 0; actionIndex < script.actions.length; actionIndex++) {
      const action = script.actions[actionIndex];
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

      const t = Math.max(actionTime, cursor + 0.6);
      const holder = action.type === 'pass' || action.type === 'cross' ? action.to
        : ['run', 'take', 'tackle', 'save'].includes(action.type)
          ? action.type === 'take' && /^[AB]\d+$/.test(action.to) ? action.to : action.from
          : null;
      const frame = {
        id: frameId++, t: +t.toFixed(2), minute: moment.minute, half, sw: half === 2,
        sl: half === 1 ? '1H' : '2H',
        field: 'full',
        A: positions.A.map((point) => [...point]),
        B: positions.B.map((point) => [...point]),
        hold: holder, actor: action.from,
        ...(!holder ? { ball: [...positions.ball] } : {}),
        ballMovement: { start, end: [...positions.ball], type: action.type },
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
    if (moment.event) {
      const event = moment.event;
      const eventTime = Math.max(baseTime, cursor + 0.2);
      const fact = eventFrame(D, event, positions, activePlayers, eventTime, frameId++, score);
      frames.push(fact);
      cursor = eventTime;
    } else if (moment.narration) {
      const t = Math.max(baseTime, cursor + 0.2);
      frames.push({
        id: frameId++, t: +t.toFixed(2), minute: moment.minute, half, sw: half === 2,
        sl: half === 1 ? '1H' : '2H', field: 'full',
        A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
        ball: [...positions.ball], hold: null, actor: null, narrated: true,
        narrationId: moment.narration.id ?? null,
        comment: { type: 'info', text: moment.narration.text || 'Narrated moment' },
        generated: { source: 'director' }
      });
      cursor = t;
    }
  }

  if (!secondLineup) {
    halfTime = {
      id: frameId++, t: +Math.max(31, cursor + 0.5).toFixed(2),
      minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
      A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
      ball: [34, 52.5], hold: null, score: [...score],
      comment: { type: 'info', text: 'Half time' }
    };
    secondLineup = deterministicLineupStart(D, 2, frameId++);
    applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
    secondLineup.t = +Math.max(secondHalfStart, halfTime.t + 0.5).toFixed(2);
    secondLineup.id = frameId++;
    positions.A = secondLineup.A.map((point) => [...point]);
    positions.B = secondLineup.B.map((point) => [...point]);
    frames.push(halfTime, secondLineup);
    cursor = secondLineup.t;
  }

  const lastSecondMinute = Math.max(90, ...events.filter((event) =>
    Number(event.h ?? event.half) === 2
  ).map((event) => Number(event.m) || 0));
  const endTime = Math.max(
    secondLineup.t + 1,
    secondHalfStart + 26,
    cursor + 1
  );
  frames.push({
    id: frameId++, t: +endTime.toFixed(2), minute: lastSecondMinute, half: 2, sw: true,
    sl: 'FT', ph: 'FT', field: 'full',
    A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
    ball: [...positions.ball], hold: null, score: [...score],
    comment: { type: 'info', text: `Full time: ${D.teams.A.name} ${score[0]}-${score[1]} ${D.teams.B.name}` }
  });

  const orderedFrames = frames.sort((a, b) => a.t - b.t || a.id - b.id);
  const withQuietFrames = [];
  for (let index = 0; index < orderedFrames.length; index++) {
    const current = orderedFrames[index];
    if (index) {
      const previous = orderedFrames[index - 1];
      for (let t = Math.ceil(previous.t + 1); t < current.t - 0.4; t += 1) {
        const quiet = structuredClone(previous);
        [
          'evId', 'ev', 'apiFact', 'goalFor', 'scorer', 'assister', 'ownGoal',
          'outcome', 'zoneExempt', 'subs', 'narrationId', 'narrated'
        ].forEach((key) => delete quiet[key]);
        withQuietFrames.push({
          ...quiet,
          id: frameId++, t, minute: previous.minute, actor: null,
          hold: previous.hold || null,
          idle: true,
          comment: { type: 'info', text: 'Quiet phase' },
          generated: { source: 'quiet-phase' }
        });
      }
    }
    withQuietFrames.push(current);
  }
  withQuietFrames.sort((a, b) => a.t - b.t || a.id - b.id);
  withQuietFrames.forEach((frame, index) => {
    frame.id = index + 1;
    if (frame.hold) delete frame.ball;
  });
  return withQuietFrames;
}
