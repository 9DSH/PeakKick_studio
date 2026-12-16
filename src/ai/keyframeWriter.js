import { attackDir, fieldForAttacker, goalBallPoint } from '../orientation.js';
import { deterministicLineupStart } from './lineups.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from '../roleZones.js';
import { eventHalf, isHalfTimeSubstitution, parseMatchMinute } from '../timelineEngine.js';
import { benchFor } from '../simulation.js';
import { buildPreset } from '../presets.js';
import matchRules, { roleSpeed } from '../rules/matchRules.js';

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
  const side = event.team || event.k || 'A';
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
      movements[swap.o] = { start: [...outgoing], end: [65.5, 52.5], duration: 1.8, type: 'benchExit' };
      movements[swap.i] = { start: [65.5, 52.5], end: [...entryPoint], duration: 1.8, type: 'benchEntry' };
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
    hold: null, actor, score: [...score], evId: event.id, ev: event.kind, apiFact: true,
    momentId: moment.key, momentType: moment.momentType,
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
  return buildPreset('penalty', {
    side, sw: moment.half === 2, field: 'full',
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
    movements[id] = { start: [...start], end: [...target], duration: 1.8, type: 'run' };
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

export function writeDirectorKeyframes(D, moments, scripts) {
  const firstLineup = deterministicLineupStart(D, 1, 1);
  const positions = clonePoints(firstLineup);
  positions.ball = [34, 52.5];
  const activePlayers = new Set(['A', 'B'].flatMap((team) =>
    D.teams[team].players.flatMap((player, index) =>
      !player.bench && player.join !== 'never' ? [`${team}${index}`] : []
    )
  ));
  const events = (D.events || []).filter((event) =>
    ['goal', 'card', 'sub'].includes(event.kind) && D.evOn?.[event.kind] !== false
  );
  const secondHalfStart = moments.find((moment) =>
    moment.half === 2 && moment.momentType === 'opening'
  )?.time ?? 45 * matchRules.timeline.secondsPerMatchMinute +
    matchRules.timeline.halfTimeBreakSeconds;
  const halfTimeTime = secondHalfStart - matchRules.timeline.halfTimeBreakSeconds;
  let cursor = 0;
  let frameId = 1;
  let score = [...(D.kfs?.[0]?.score || [0, 0])];
  firstLineup.momentId = 'lineup-1';
  firstLineup.momentType = 'opening';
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
        id: frameId++, t: +Math.max(halfTimeTime, cursor + 0.5).toFixed(2),
        minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
        A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
        ball: [34, 52.5], hold: null, score: [...score],
        momentId: 'halftime', momentType: 'halftime',
        comment: { type: 'info', text: 'Half time' }
      };
      secondLineup = deterministicLineupStart(D, 2, frameId++);
      secondLineup.t = +Math.max(secondHalfStart, halfTime.t +
        matchRules.timeline.halfTimeBreakSeconds).toFixed(2);
      secondLineup.id = frameId++;
      applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
      secondLineup.momentId = 'lineup-2';
      secondLineup.momentType = 'opening';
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
    if (moment.event?.kind === 'goal' && moment.event.penalty) {
      const template = buildPenaltyTemplate(
        D, moment, Math.max(cursor + 0.08, baseTime - 1), frameId, score, positions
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
            minute: parseMatchMinute(moment.minute).elapsed,
            half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
            momentId: moment.key, momentType: 'penalty',
            zoneExempt: Object.fromEntries(['A', 'B'].flatMap((team) =>
              D.teams[team].players.map((_, playerIndex) =>
                [`${team}${playerIndex}`, 'scripted action']
              )
            )),
            generated: { source: 'director', preset: 'penalty' }
          };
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
        continue;
      }
    }
    const firstAction = script.actions[0];
    if (firstAction?.from && frames.at(-1)?.hold !== firstAction.from) {
      const [team, index] = [firstAction.from[0], Number(firstAction.from.slice(1))];
      const point = positions[team]?.[index];
      if (point) {
        positions.ball = [...point];
        const possessionTime = Math.max(cursor + 0.04, actionTime - 0.04);
        frames.push({
          id: frameId++, t: +possessionTime.toFixed(2),
          minute: parseMatchMinute(moment.minute).elapsed,
          half, sw: half === 2, sl: half === 1 ? '1H' : '2H', field: 'full',
          momentId: moment.key, momentType: moment.momentType,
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
    if (moment.event) {
      const event = moment.event;
      const eventTime = Math.max(baseTime, cursor + 0.2);
      const fact = eventFrame(D, event, positions, activePlayers, eventTime, frameId++, score, moment);
      frames.push(fact);
      cursor = eventTime;
      if (event.kind === 'card' && event.red && event.player) {
        const [team, ...digits] = event.player;
        const playerIndex = Number(digits.join(''));
        const start = positions[team]?.[playerIndex];
        if (start) {
          const end = benchFor(team, half === 2);
          positions[team][playerIndex] = [...end];
          activePlayers.delete(event.player);
          const reshaped = reshapeAfterRedCard(D, positions, activePlayers, team, half === 2);
          const exitFrame = {
            id: frameId++,
            t: +(cursor + 1.8).toFixed(2),
            minute: parseMatchMinute(moment.minute).elapsed,
            half, sw: half === 2, sl: half === 1 ? '1H' : '2H',
            field: 'full',
            A: positions.A.map((point) => [...point]),
            B: positions.B.map((point) => [...point]),
            ball: [...positions.ball], hold: null, actor: event.player,
            momentId: moment.key, momentType: moment.momentType,
            redExitPlayer: event.player,
            movements: {
              ...reshaped.movements,
              [event.player]: {
                start: [...start], end: [...end], duration: 1.8, type: 'benchExit'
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
      const t = Math.max(baseTime, cursor + 0.2);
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
      id: frameId++, t: +Math.max(halfTimeTime, cursor + 0.5).toFixed(2),
      minute: 45, half: 1, sw: false, sl: 'HT', ph: 'HT', field: 'full', instant: true,
      A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
      ball: [34, 52.5], hold: null, score: [...score],
      momentId: 'halftime', momentType: 'halftime',
      comment: { type: 'info', text: 'Half time' }
    };
    secondLineup = deterministicLineupStart(D, 2, frameId++);
    applyHalfTimeSubstitutions(D, secondLineup, events, activePlayers);
    secondLineup.t = +Math.max(secondHalfStart, halfTime.t +
      matchRules.timeline.halfTimeBreakSeconds).toFixed(2);
    secondLineup.id = frameId++;
    secondLineup.momentId = 'lineup-2';
    secondLineup.momentType = 'opening';
    positions.A = secondLineup.A.map((point) => [...point]);
    positions.B = secondLineup.B.map((point) => [...point]);
    frames.push(halfTime, secondLineup);
    cursor = secondLineup.t;
  }

  const lastSecondMinute = Math.max(90, ...events.filter((event) =>
    eventHalf(event) === 2
  ).map((event) => parseMatchMinute(event.m).elapsed));
  const fullTimeTime = secondHalfStart +
    (lastSecondMinute - 45) * matchRules.timeline.secondsPerMatchMinute;
  const endTime = Math.max(
    fullTimeTime,
    cursor + 1
  );
  frames.push({
    id: frameId++, t: +endTime.toFixed(2), minute: lastSecondMinute, half: 2, sw: true,
    sl: 'FT', ph: 'FT', field: 'full',
    momentId: 'fulltime', momentType: 'fulltime',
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
          momentId: previous.momentId === current.momentId
            ? previous.momentId
            : `gap-${previous.momentId || previous.id}-${current.momentId || current.id}`,
          momentType: 'quiet',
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
    if (frame.redExitPlayer) {
      const [team, ...digits] = frame.redExitPlayer;
      const player = D.teams[team]?.players[Number(digits.join(''))];
      if (player) player.leave = frame.id;
      delete frame.redExitPlayer;
    }
    if (frame.hold) delete frame.ball;
  });
  return withQuietFrames;
}
