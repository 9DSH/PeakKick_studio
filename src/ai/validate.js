import { fieldForAttacker } from '../orientation.js';
import { isInZone, pointTeamFrame, zoneFor } from '../roleZones.js';
import { EVENT_TYPES } from '../engine.js';
import matchRules, { roleSpeed } from '../rules/matchRules.js';
import { eventHalf, isHalfTimeSubstitution, parseMatchMinute } from '../timelineEngine.js';

const playerExists = (D, id) => /^[AB]\d+$/.test(id || '') &&
  !!D.teams[id[0]]?.players?.[Number(id.slice(1))];

export function validateChunk(D, frames, options = {}) {
  const errors = [];
  const push = (code, frame, message, details = {}) =>
    errors.push({ code, frameId: frame?.id ?? null, t: frame?.t ?? null, message, ...details });
  const prior = options.previousFrames || [];
  const combined = [...prior, ...(frames || [])].sort((a, b) => a.t - b.t);
  const maximumTime = D.meta?.replayLimit?.enabled
    ? Number(D.meta.replayLimit.seconds) : Number.POSITIVE_INFINITY;
  let passesSinceShot = 0;
  let halfSw = new Map();
  for (let index = 0; index < combined.length; index++) {
    const frame = combined[index];
    if (!Number.isFinite(frame.t) || frame.t < 0 || frame.t > maximumTime) {
      push('time', frame, `Frame time must be between 0 and ${maximumTime} seconds.`);
    }
    if (!Number.isFinite(frame.minute) || !['full', 'home', 'away'].includes(frame.field)) push('frame', frame, 'Invalid minute or camera field.');
    const half = frame.half || (frame.sw ? 2 : 1);
    if (halfSw.has(half) && halfSw.get(half) !== frame.sw) push('orientation', frame, 'sw must remain constant within a half.');
    halfSw.set(half, frame.sw);
    if (frame.actor && !playerExists(D, frame.actor)) push('player-id', frame, 'Unknown actor id.', { id: frame.actor });
    if (frame.hold && !playerExists(D, frame.hold)) push('player-id', frame, 'Unknown holder id.', { id: frame.hold });
    if (frame.hold && frame.ball) push('ball', frame, 'Frame must specify hold or ball, not both.');
    if (frame.comment?.type && !frame.preset &&
        !EVENT_TYPES.includes(frame.comment.type)) {
      push('event-type', frame, 'Unknown comment type.');
    }
    if (frame.goalFor && frame.actor !== (frame.scorer || frame.actor)) push('goal-scorer', frame, 'Goal actor must be the API scorer.');
    if (frame.attackingSide && frame.field !== 'full' &&
        frame.field !== fieldForAttacker(frame.attackingSide, frame.sw)) {
      push('field-rule', frame, 'Attacking event camera field does not match the attacker.');
    }
    if (frame.preset?.tactical) {
      const side = frame.preset.side || frame.attackingSide;
      const expectedField = side ? fieldForAttacker(side, frame.sw) : null;
      if (!expectedField || frame.field !== expectedField) {
        push('goal-preset-camera', frame,
          'A tactical goal preset must stay in the defending-goal camera.');
      }
      const participants = Object.keys(frame.preset.participants || {});
      if (participants.length > 10) {
        push('goal-preset-participants', frame,
          'A tactical goal preset may show at most ten acting players.');
      }
      const visibleY = frame.field === 'away' ? [52.5, 105] : [0, 52.5];
      participants.forEach((id) => {
        const point = frame[id[0]]?.[Number(id.slice(1))];
        if (point && (point[1] < visibleY[0] || point[1] > visibleY[1])) {
          push('goal-preset-visibility', frame,
            `${id} is outside the defending-goal camera.`, { id });
        }
      });
    }
    if (frame.comment?.type === 'pass' || frame.pass) passesSinceShot++;
    if (frame.comment?.type === 'shot' || frame.shot) {
      let goalPassCount = passesSinceShot;
      if (frame.goalFor && frame.preset?.group) {
        goalPassCount = combined.filter((candidate) =>
          candidate.preset?.group === frame.preset.group &&
          (candidate.pass || candidate.comment?.type === 'pass')
        ).length;
      }
      if (frame.goalFor &&
          frame.preset?.id !== 'penalty' &&
          frame.momentType !== 'penalty' &&
          goalPassCount < 3) {
        push('goal-passes', frame, 'Goal sequence needs at least three completed passes before the shot.');
      }
      passesSinceShot = 0;
    }
    ['A', 'B'].forEach((team) => {
      (D.teams[team]?.players || []).forEach((player, playerIndex) => {
        const id = `${team}${playerIndex}`;
        const point = frame[team]?.[playerIndex] || frame.mv?.[id];
        if (!point) return;
        if (frame.hidden?.includes(id)) return;
        const joinFrame = player.join != null && player.join !== 'never' && player.join !== ''
          ? Number(player.join) : null;
        const leaveFrame = player.leave != null && player.leave !== ''
          ? Number(player.leave) : null;
        let active = !player.bench && player.join !== 'never';
        if (Number.isFinite(joinFrame)) active = frame.id >= joinFrame;
        if (Number.isFinite(leaveFrame) && frame.id >= leaveFrame) active = false;
        if (!active) return;
        if (!Array.isArray(point) || point.length !== 2 || point.some((value) => !Number.isFinite(value)) ||
            point[0] < 0 || point[0] > 68 || point[1] < 0 || point[1] > 105) {
          push('coordinate', frame, `Invalid world coordinate for ${id}.`, { id });
          return;
        }
        if (frame.zoneExempt?.[id] === 'goal-involvement') {
          const goalEvent = (D.events || []).find((event) =>
            event.kind === 'goal' && Math.abs(Number(event.m) - Number(frame.minute)) <= 1
          );
          if (!goalEvent || ![goalEvent.player, goalEvent.scorer, goalEvent.assister].includes(id)) {
            push('zone-exemption', frame, `${id} is not an API-confirmed goal participant.`, { id });
          }
          if (!frame.preset?.tactical) return;
        }
        const presetParticipant = !!frame.preset?.participants?.[id];
        if (presetParticipant && !frame.preset?.tactical) return;
        if (frame.zoneExempt?.[id] === 'scripted action' && !frame.preset?.tactical) return;
        if (frame.zoneExempt?.[id] === 'red-card exit' || frame.redExitPlayer === id) return;
        if (['half-time gather', 'kickoff lineup', 'celebration'].includes(frame.zoneExempt?.[id])) return;
        if (!presetParticipant) {
          const zone = zoneFor(player, team, D.teams[team].formation, !!frame.sw);
          if (frame.zoneExempt?.[id] !== 'role-zone transition' &&
              !isInZone(zone, pointTeamFrame(team, point, !!frame.sw))) {
            push('zone', frame, `${id} is outside its role zone.`, { id });
          }
        }
        const previous = combined[index - 1];
        const previousPoint = previous?.[team]?.[playerIndex] || previous?.mv?.[id];
        const elapsed = frame.t - (previous?.t ?? frame.t);
        if (frame.celebration || previous?.celebration) return;
        if ((frame.preset?.participants?.[id] && !frame.preset?.tactical) ||
            (previous?.preset?.participants?.[id] && !previous.preset?.tactical)) return;
        if (previousPoint && elapsed > 0 && !frame.instant && !previous.instant &&
            frame.momentType !== 'opening' && previous.momentType !== 'opening' &&
            !frame.subs?.some((sub) => sub.i === id || sub.o === id)) {
          const speed = Math.hypot(point[0] - previousPoint[0], point[1] - previousPoint[1]) / elapsed;
          const limit = roleSpeed(player.role);
          if (speed > limit + 0.02) push('speed', frame, `${id} exceeds ${limit} m/s.`, { id, speed, limit });
        }
      });
    });
    if (frame.actor || frame.hold) {
      const camera = frame.field;
      if (camera !== 'full') {
        const id = frame.actor || frame.hold;
        const position = frame[id[0]]?.[Number(id.slice(1))] || frame.mv?.[id];
        const inCamera = camera === 'home' ? position?.[1] <= 52.5 : position?.[1] >= 52.5;
        if (position && !inCamera) push('visibility', frame, `${id} is outside the event camera.`);
      }
    }
  }
  if (options.project) {
    const expectedPasses = Math.max(3, Number(D.meta?.initialPassCount) || 3);
    for (const half of [1, 2]) {
    const opening = combined.find((frame) => frame.lineupStart && (frame.half || (frame.sw ? 2 : 1)) === half);
    if (!opening) {
      push('lineup-start', null, `Half ${half} is missing its deterministic lineupStart frame.`, { half });
      continue;
    }
    if (opening.field !== 'full') push('lineup-start', opening, 'lineupStart must use field="full".');
    ['A', 'B'].forEach((team) => (D.teams[team]?.players || []).forEach((player, index) => {
      const joinedAt = player.join != null && player.join !== 'never' ? Number(player.join) : null;
      const leftAt = player.leave != null ? Number(player.leave) : null;
      const joined = Number.isFinite(joinedAt)
        ? opening.id >= joinedAt : player.join !== 'never' && !player.bench;
      const left = Number.isFinite(leftAt) && opening.id >= leftAt;
      if (left || !joined) return;
      const point = opening[team]?.[index];
      const ownsTopHalf = (team === 'A') !== (half === 2);
      if (!point || (ownsTopHalf ? point[1] > 52.5 : point[1] < 52.5)) {
        push('lineup-half', opening, `${team}${index} is outside its own half.`, { id: `${team}${index}` });
      }
    }));
    if (/^[AB]\d+$/.test(opening.hold || '')) {
      const holderPoint = opening[opening.hold[0]]?.[Number(opening.hold.slice(1))];
      if (!holderPoint || Math.hypot(holderPoint[0] - 34, holderPoint[1] - 52.5) > 0.01) {
        push('kickoff-position', opening, 'The kickoff player is not at the center circle.', {
          id: opening.hold
        });
      }
    }
    const openingPasses = combined.filter((frame) =>
      (frame.half || (frame.sw ? 2 : 1)) === half &&
      frame.t > opening.t && frame.t <= opening.t + (Number(D.meta?.initialSequenceSeconds) || 3) &&
      (frame.pass || frame.comment?.type === 'pass')
    );
    if (openingPasses.length !== expectedPasses) {
      push('initial-passes', opening, `Half ${half} has ${openingPasses.length} initial passes; ${expectedPasses} are required.`, { half });
    }
    }
    const droppedEventIds = new Set((D.meta?.replayLimit?.dropped || [])
      .map((item) => item.eventId).filter(Boolean));
    for (const event of D.events || []) {
    if (['sub', 'card'].includes(event.kind) && D.evOn?.[event.kind] === false) continue;
    if (isHalfTimeSubstitution(event)) {
      const secondHalf = combined.find((item) => item.lineupStart &&
        (item.half || (item.sw ? 2 : 1)) === 2);
      const applied = new Set((secondHalf?.htSubs || []).map((swap) => `${swap.k}:${swap.o}:${swap.i}`));
      for (const swap of event.swaps || []) {
        if (!applied.has(`${swap.k}:${swap.o}:${swap.i}`)) {
          push('api-fact', secondHalf, `Half-time substitution ${event.id} was not applied.`, {
            eventId: event.id
          });
        }
      }
      continue;
    }
    const frame = combined.find((item) => item.evId === event.id);
    if (!frame) {
      if (droppedEventIds.has(event.id)) continue;
      push('api-fact', null, `API ${event.kind} ${event.id} is missing from the project.`, { eventId: event.id });
      continue;
    }
      const expectedHalf = eventHalf(event);
      if (parseMatchMinute(frame.minute).elapsed !== parseMatchMinute(event.m).elapsed ||
          frame.half !== expectedHalf ||
          frame.ev !== event.kind || (event.player && frame.actor !== event.player)) {
        push('api-fact', frame, `API event ${event.id} minute, half, type, or player changed.`, { eventId: event.id });
      }
      if (event.kind === 'card' && frame.comment?.type !== (event.red ? 'red' : 'yellow')) {
        push('api-fact', frame, `API card ${event.id} type changed.`, { eventId: event.id });
      }
      if (event.kind === 'sub' && JSON.stringify(frame.subs || []) !== JSON.stringify(event.swaps || [])) {
        push('api-fact', frame, `API substitution ${event.id} details changed.`, { eventId: event.id });
    }
    if (event.kind === 'goal' && event.outcome === 'goal' && !event.penalty) {
      if (frame.goalFor !== event.team || frame.actor !== (event.player || event.scorer) ||
          event.score && JSON.stringify(frame.score) !== JSON.stringify(event.score)) {
        push('api-fact', frame, `API goal ${event.id} scorer, side, or score changed.`, { eventId: event.id });
      }
      const momentFrames = combined.filter((item) =>
        item.momentId === frame.momentId ||
        item.preset?.momentKey === frame.preset?.momentKey ||
        item.preset?.group === frame.preset?.group ||
        item.preset?.group === `director-${frame.momentId}`
      );
      const before = momentFrames
        .sort((left, right) => left.t - right.t || left.id - right.id);
      const hasShot = before.some((item) =>
        item.shot === true || item.goalFor || item.comment?.type === 'shot' || item.comment?.type === 'goal'
      );
      const passesBeforeShot = before.filter((item) =>
        item.pass === true ||
        item.preset?.role === 'delivery' ||
        item.preset?.role === 'buildUp' ||
        (item.preset?.tactical && item.preset?.role &&
         !['setup', 'finish', 'goal'].includes(item.preset.role)) ||
        item.comment?.type === 'pass' ||
        item.generated?.preset === 'buildUp' && item.comment?.type !== 'goal'
      );
      if (!hasShot || passesBeforeShot.length < 3) {
        push('goal-sequence', frame, 'API goal needs at least three completed passes followed by a shot.', {
          eventId: event.id,
          passCount: passesBeforeShot.length,
          momentFrameCount: momentFrames.length
        });
      }
    }
    const eventIndex = combined.indexOf(frame);
    const nextEventIndex = combined.findIndex((item, index) => index > eventIndex && item.apiFact);
    const idle = combined.slice(eventIndex + 1, nextEventIndex < 0 ? undefined : nextEventIndex)
      .some((item) => item.idle === true);
    const nextBoundary = nextEventIndex < 0
      ? combined.find((item) => item.ph === 'FT') || combined.at(-1)
      : combined[nextEventIndex];
    }
  }
  return errors;
}

export function validateProject(D) {
  return validateChunk(D, D?.kfs || [], { project: true });
}
