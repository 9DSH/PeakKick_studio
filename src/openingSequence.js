import { formationSlots, positionForFormationSlot } from './simulation.js';
import matchRules from './rules/matchRules.js';

const isPitchPoint = (point) =>
  Array.isArray(point) && point.length === 2 &&
  point.every(Number.isFinite) &&
  point[0] >= 0 && point[0] <= 68 && point[1] >= 0 && point[1] <= 105;

function playerActiveAt(project, team, index, frameIndex) {
  const player = project.teams?.[team]?.players?.[index];
  if (!player || player.join === 'never') return false;
  const joinIndex = player.join == null
    ? null
    : project.kfs.findIndex((frame) => frame.id === player.join);
  const leaveIndex = player.leave == null
    ? -1
    : project.kfs.findIndex((frame) => frame.id === player.leave);
  return (!player.bench || joinIndex >= 0 && frameIndex >= joinIndex) &&
    (joinIndex < 0 || frameIndex >= joinIndex) &&
    (leaveIndex < 0 || frameIndex < leaveIndex);
}

function deterministicBlend(anchor, playerId, sequenceId) {
  const seedText = `${anchor.id}:${sequenceId}:${playerId}`;
  let hash = 2166136261;
  for (let index = 0; index < seedText.length; index++) {
    hash ^= seedText.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return {
    weight: 0.35 + ((hash >>> 0) % 550) / 1000,
    lateral: (((hash >>> 9) % 900) / 100) - 4.5,
    depth: (((hash >>> 18) % 700) / 100) - 3.5
  };
}

function ownHalfPoint(point, team, sw) {
  const defendingTop = (team === 'A') !== !!sw;
  return [
    Math.max(0, Math.min(68, point[0])),
    defendingTop
      ? Math.max(4, Math.min(52, point[1]))
      : Math.max(53, Math.min(101, point[1]))
  ];
}

function roleTarget(project, team, index, sw) {
  const player = project.teams[team].players[index];
  const slots = formationSlots(project.teams[team].formation);
  const slot = slots.find((entry) =>
    entry.row === Number(player.row) && entry.col === Number(player.col)
  ) || slots[index];
  return slot ? positionForFormationSlot(slot, team, sw) : null;
}

export function buildManualOpeningSequence(project, options = {}) {
  const anchorIndex = Number(options.anchorIndex);
  const anchor = project?.kfs?.[anchorIndex];
  if (!anchor) throw new Error('Select a valid keyframe before inserting an opening sequence.');
  const team = options.side === 'B' ? 'B' : 'A';
  const players = project.teams?.[team]?.players || [];
  const candidates = players.map((player, index) => ({
    player,
    index,
    id: `${team}${index}`,
    point: anchor[team]?.[index]
  })).filter(({ player, index, point }) =>
    playerActiveAt(project, team, index, anchorIndex) &&
    !/^(GK|G)$/i.test(String(player.role || player.autoRole || '')) &&
    isPitchPoint(point)
  );
  if (candidates.length < 2) {
    throw new Error(`At least two active outfield players are required for ${project.teams[team].name}.`);
  }

  const requestedStarter = String(options.starterId || '');
  const starter = candidates.find(({ id }) => id === requestedStarter);
  if (!starter) throw new Error('Choose an active starting passer from the selected team.');
  const participantCount = Math.max(2, Math.min(
    candidates.length,
    Math.round(Number(options.participantCount) || 2)
  ));
  const participants = [
    starter,
    ...candidates.filter(({ id }) => id !== starter.id)
  ].slice(0, participantCount);
  const passCount = Math.max(1, Math.min(12, Math.round(Number(options.passCount) || 3)));
  const positionStyle = ['keep-current', 'role-blend', 'half-opening'].includes(options.positionStyle)
    ? options.positionStyle : 'keep-current';
  const positions = {
    A: (anchor.A || []).map((point) => [...point]),
    B: (anchor.B || []).map((point) => [...point])
  };
  let setupDuration = 0;
  if (positionStyle !== 'keep-current') {
    participants.forEach(({ player, index, id, point }) => {
      const target = roleTarget(project, team, index, !!anchor.sw);
      if (!target) return;
      const blend = positionStyle === 'half-opening'
        ? { weight: 1, lateral: 0, depth: 0 }
        : deterministicBlend(anchor, id, options.firstId);
      const destination = ownHalfPoint([
        point[0] + (target[0] - point[0]) * blend.weight + blend.lateral,
        point[1] + (target[1] - point[1]) * blend.weight + blend.depth
      ], team, !!anchor.sw);
      positions[team][index] = destination;
      const distance = Math.hypot(destination[0] - point[0], destination[1] - point[1]);
      const speed = String(player.role || '').toUpperCase() === 'GK'
        ? matchRules.speed.goalkeeper : matchRules.speed.outfield;
      setupDuration = Math.max(setupDuration, distance / speed);
    });
  }
  if (anchor.lineupStart || anchor.kickoffRestart || anchor.kickoff) {
    positions[team][starter.index] = [34, 52.5];
    setupDuration = Math.max(setupDuration,
      Math.hypot(starter.point[0] - 34, starter.point[1] - 52.5) /
        matchRules.speed.outfield);
  }
  const setupPoint = positions[team][starter.index];
  const anchorHolder = /^[AB]\d+$/.test(anchor.hold || '') ? anchor.hold : null;
  const sourceBallPoint = anchorHolder
    ? anchor[anchorHolder[0]]?.[Number(anchorHolder.slice(1))]
    : Array.isArray(anchor.ball) ? anchor.ball : setupPoint;
  const setupBallDistance = isPitchPoint(sourceBallPoint)
    ? Math.hypot(setupPoint[0] - sourceBallPoint[0], setupPoint[1] - sourceBallPoint[1])
    : 0;
  setupDuration = Math.max(0.25, setupDuration + (setupDuration > 0 ? 0.25 : 0),
    setupBallDistance / matchRules.ball.passSpeed + 0.15);

  const momentId = `manual-opening-${options.firstId}`;
  const score = Array.isArray(anchor.score) ? [...anchor.score] : [0, 0];
  const half = Number(anchor.half) === 2 || anchor.sw ? 2 : 1;
  const frameBase = {
    minute: Number(anchor.minute) || 0,
    half,
    sw: !!anchor.sw,
    sl: half === 1 ? '1H' : '2H',
    field: 'full',
    score,
    momentId,
    momentType: 'opening',
    openingSequence: {
      side: team,
      participants: participants.map(({ id }) => id),
      passCount,
      positionStyle
    },
    generated: { source: 'manual-opening' },
    manual: { modified: false, source: 'manual-opening' }
  };
  let time = Number(anchor.t) || 0;
  const frames = [];

  time += setupDuration;
  frames.push({
    ...structuredClone(frameBase),
    id: options.firstId,
    t: +time.toFixed(3),
    A: positions.A.map((point) => [...point]),
    B: positions.B.map((point) => [...point]),
    actor: starter.id,
    hold: starter.id,
    instant: false,
    movements: Object.fromEntries(participants.map(({ id, index, point }) => [
      id, {
        start: [...point],
        end: [...positions[team][index]],
        duration: +setupDuration.toFixed(3),
        type: 'run'
      }
    ])),
    ballMovement: {
      start: [...(isPitchPoint(sourceBallPoint) ? sourceBallPoint : setupPoint)],
      end: [...setupPoint],
      type: 'carry'
    },
    comment: { type: 'info', text: 'Opening possession set' }
  });

  let holder = starter;
  for (let passIndex = 0; passIndex < passCount; passIndex++) {
    const receiver = participants[(participants.indexOf(holder) + 1) % participants.length];
    const from = positions[team][holder.index];
    const to = positions[team][receiver.index];
    const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const duration = Math.max(0.35, distance / matchRules.ball.passSpeed + 0.15);
    time += duration;
    frames.push({
      ...structuredClone(frameBase),
      id: options.firstId + frames.length,
      t: +time.toFixed(3),
      A: positions.A.map((point) => [...point]),
      B: positions.B.map((point) => [...point]),
      actor: holder.id,
      hold: receiver.id,
      pass: true,
      ballMovement: {
        start: [...from],
        end: [...to],
        type: 'pass'
      },
      comment: { type: 'pass', text: `Manual opening pass ${passIndex + 1} of ${passCount}` }
    });
    holder = receiver;
  }

  frames.forEach((frame, index) => {
    frame.id = options.firstId + index;
    if (frame.hold) delete frame.ball;
  });
  return { frames, duration: time - (Number(anchor.t) || 0), participants: participants.map(({ id }) => id) };
}
