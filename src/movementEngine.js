import { isInZone, pointTeamFrame, pointWorld, projectIntoZone, roleClass, validateFrames, zoneFor } from './roleZones.js';
import matchRules, {
  roleAcceleration,
  roleIdlePeriodSeconds,
  roleIdleRadius,
  roleLeash,
  roleReactionDelay,
  roleReactionExitRadius,
  roleReactionRadius,
  roleSpeed
} from './rules/matchRules.js';
import { protectedTurnover, resolveTurnover } from './engine/turnover.js';

export function limitSpeed(current, target, speed, dt = matchRules.tickSeconds) {
  const dx = target[0] - current[0], dy = target[1] - current[1];
  const distance = Math.hypot(dx, dy);
  const maximum = Math.max(0, speed * dt);
  if (distance <= maximum) return [...target];
  return [current[0] + dx / distance * maximum, current[1] + dy / distance * maximum];
}

function moveWithAcceleration(state, target, speed, acceleration, duration) {
  if (duration <= 0) return [...state.pos];
  let position = [...state.pos];
  let velocity = [...state.vel];
  let remaining = duration;
  while (remaining > 1e-8) {
    const step = Math.min(remaining, matchRules.tickSeconds);
    const dx = target[0] - position[0], dy = target[1] - position[1];
    const distance = Math.hypot(dx, dy);
    if (distance <= 1e-6) {
      position = [...target];
      velocity = [0, 0];
      break;
    }
    const desiredSpeed = Math.min(speed, Math.sqrt(2 * acceleration * distance));
    const desiredVelocity = [dx / distance * desiredSpeed, dy / distance * desiredSpeed];
    const deltaX = desiredVelocity[0] - velocity[0], deltaY = desiredVelocity[1] - velocity[1];
    const deltaLength = Math.hypot(deltaX, deltaY);
    const maxDelta = acceleration * step;
    const scale = deltaLength > maxDelta && deltaLength > 0 ? maxDelta / deltaLength : 1;
    const nextVelocity = [
      velocity[0] + deltaX * scale,
      velocity[1] + deltaY * scale
    ];
    const next = [
      position[0] + (velocity[0] + nextVelocity[0]) * step / 2,
      position[1] + (velocity[1] + nextVelocity[1]) * step / 2
    ];
    if ((target[0] - next[0]) * dx + (target[1] - next[1]) * dy <= 0) {
      position = [...target];
      velocity = [0, 0];
      break;
    }
    position = next;
    velocity = nextVelocity;
    remaining -= step;
  }
  state.vel = velocity;
  return position;
}

function targetWithinLeash(zone, pointTeam, role) {
  const projected = projectIntoZone(zone, pointTeam);
  const dx = projected[0] - zone.anchor.u, dy = projected[1] - zone.anchor.d;
  const distance = Math.hypot(dx, dy);
  const leash = roleLeash(role);
  if (distance <= leash || distance === 0) return projected;
  return projectIntoZone(zone, [
    zone.anchor.u + dx / distance * leash,
    zone.anchor.d + dy / distance * leash
  ]);
}

function idleTarget(zone, role, id, time, seed) {
  const phaseSeed = [...id].reduce((value, char) => value * 31 + char.charCodeAt(0), seed >>> 0);
  const phase = ((phaseSeed >>> 0) % 6283) / 1000;
  const angle = phase + 2 * Math.PI * time / roleIdlePeriodSeconds(role);
  const radius = roleIdleRadius(role);
  return [
    zone.anchor.u + Math.cos(angle) * radius,
    zone.anchor.d + Math.sin(angle) * radius
  ];
}

function goalkeeperTarget(zone, ballPoint) {
  const ballDepth = Math.max(0.5, ballPoint[1]);
  const depth = Math.max(zone.d[0], Math.min(zone.d[1], ballDepth * matchRules.goalkeeper.lineRatio));
  const ratio = Math.min(1, depth / ballDepth);
  return projectIntoZone(zone, [
    34 + (ballPoint[0] - 34) * ratio,
    depth
  ]);
}

function enforceKickoffLineup(D, frame, states) {
  ['A', 'B'].forEach((team) => {
    const players = D.teams[team]?.players || [];
    const ownsTopHalf = (team === 'A') !== !!frame.sw;
    const minY = ownsTopHalf ? 4 : 53;
    const maxY = ownsTopHalf ? 52 : 101;
    const points = frame[team] || [];
    const holderIndex = frame.hold?.[0] === team
      ? Number(frame.hold.slice(1)) : -1;
    const occupied = [];

    if (holderIndex >= 0 && points[holderIndex]) {
      points[holderIndex] = [34, 52.5];
      occupied.push(points[holderIndex]);
    }

    players.forEach((_, index) => {
      if (index === holderIndex) return;
      const point = points[index];
      if (!Array.isArray(point) || point[0] < 0 || point[0] > 68 ||
          Math.abs(point[0] - 65.5) < 1e-6 || point[1] < 0) return;
      const original = [point[0], Math.max(minY, Math.min(maxY, point[1]))];
      const isAvailable = (candidate) =>
        candidate[0] >= 0 && candidate[0] <= 68 &&
        candidate[1] >= minY && candidate[1] <= maxY &&
        occupied.every((other) => Math.hypot(
          candidate[0] - other[0], candidate[1] - other[1]
        ) >= 3.05);
      let corrected = original;
      if (!isAvailable(corrected)) {
        for (let step = 1; step <= 20 && !isAvailable(corrected); step++) {
          const offset = step * 3.1;
          const candidates = [
            [original[0] - offset, original[1]],
            [original[0] + offset, original[1]],
            [original[0], original[1] - offset],
            [original[0], original[1] + offset]
          ];
          corrected = candidates.find(isAvailable) || corrected;
        }
      }
      points[index] = [...corrected];
      occupied.push(points[index]);
      const id = `${team}${index}`;
      frame.zoneExempt = frame.zoneExempt || {};
      frame.zoneExempt[id] = frame.zoneExempt[id] || 'kickoff lineup';
      if (states[id]) {
        states[id].pos = [...points[index]];
        states[id].vel = [0, 0];
      }
    });

    D.kfs.forEach((kf) => {
      if (!kf.field || kf.field === 'full') return;
      [...new Set([kf.actor, kf.hold].filter(Boolean))].forEach((id) => {
        if (!/^([AB])(\d+)$/.test(id)) return;
        const team = id[0], index = Number(id.slice(1));
        if (Array.isArray(kf[team]?.[index])) {
          kf[team][index] = clampToCamera(kf[team][index], kf.field);
        }
      });
    });

    D.kfs.forEach((kf, index) => {
      const next = D.kfs[index + 1];
      if (!next || !next.field || next.field === 'full' || kf.field === next.field) return;
      [...new Set([kf.actor, kf.hold, next.actor, next.hold].filter(Boolean))].forEach((id) => {
        if (!/^([AB])(\d+)$/.test(id)) return;
        const team = id[0], playerIndex = Number(id.slice(1));
        if (Array.isArray(kf[team]?.[playerIndex])) {
          kf[team][playerIndex] = clampToCamera(kf[team][playerIndex], next.field);
        }
      });
    });

    if (holderIndex >= 0) {
      const id = `${team}${holderIndex}`;
      frame.zoneExempt = frame.zoneExempt || {};
      frame.zoneExempt[id] = frame.zoneExempt[id] || 'kickoff lineup';
      if (states[id]) {
        states[id].pos = [34, 52.5];
        states[id].vel = [0, 0];
      }
    }
  });
}

function clampToCamera(point, field) {
  if (!Array.isArray(point) || field === 'full') return point;
  const [minY, maxY] = field === 'away' ? [52.5, 105] : [0, 52.5];
  return [point[0], Math.max(minY, Math.min(maxY, point[1]))];
}

function segmentDistance(point, start, end) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const ratio = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
  return Math.hypot(point[0] - start[0] - ratio * dx, point[1] - start[1] - ratio * dy);
}

function choosePassTarget(D, kf, carrierId, frameIndex, keyframeIndex) {
  const team = carrierId[0];
  const opposition = team === 'A' ? 'B' : 'A';
  const carrierIndex = Number(carrierId.slice(1));
  const carrier = kf[team]?.[carrierIndex];
  if (!carrier) return null;
  const pressured = (D.teams[opposition]?.players || []).some((player, index) => {
    if (exemptPlayer(D, kf, opposition, index, frameIndex, keyframeIndex)) return false;
    const point = kf[opposition]?.[index];
    return Array.isArray(point) &&
      Math.hypot(point[0] - carrier[0], point[1] - carrier[1]) <= matchRules.attacking.pressureDistance;
  });
  if (!pressured) return null;
  const carrierDepth = pointTeamFrame(team, carrier, !!kf.sw)[1];
  const offside = offsideLimit(D, kf, team, frameIndex, keyframeIndex);
  const opponents = (D.teams[opposition]?.players || []).map((player, index) => ({
    player, point: kf[opposition]?.[index],
    excluded: !!exemptPlayer(D, kf, opposition, index, frameIndex, keyframeIndex)
  })).filter((entry) => Array.isArray(entry.point) && !entry.excluded);
  const candidates = (D.teams[team]?.players || []).map((player, index) => {
    const id = `${team}${index}`;
    const point = kf[team]?.[index];
    if (id === carrierId || roleClass(player, null, D.teams[team].formation) === 'GK' ||
        exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex) || !Array.isArray(point)) return null;
    const depth = pointTeamFrame(team, point, !!kf.sw)[1];
    if (depth > offside) return null;
    const distance = Math.hypot(point[0] - carrier[0], point[1] - carrier[1]);
    const forwardProgress = depth - carrierDepth;
    const openSpace = Math.min(matchRules.attacking.openSpaceCap, ...opponents.map(({ point: opponent }) =>
      Math.hypot(point[0] - opponent[0], point[1] - opponent[1])));
    const laneClearance = Math.min(matchRules.attacking.laneClearanceCap, ...opponents.map(({ point: opponent }) =>
      segmentDistance(opponent, carrier, point)));
    const score = matchRules.attacking.passChoice === 'closest'
      ? -distance
      : forwardProgress * matchRules.attacking.passWeights.forwardProgress +
        openSpace * matchRules.attacking.passWeights.openSpace +
        laneClearance * matchRules.attacking.passWeights.laneClearance;
    return { id, point, score, distance };
  }).filter(Boolean);
  candidates.sort((left, right) => right.score - left.score || left.distance - right.distance);
  return candidates[0] || null;
}

function applyPressurePass(D, kf, frameIndex, keyframeIndex) {
  const carrierId = kf.hold;
  if (!carrierId || frameIndex === 0 || kf.actor === carrierId ||
      kf.apiFact || kf.manual?.modified ||
      kf.manual?.keyframeLocked || kf.manual?.momentLocked ||
      kf.manual?.players?.includes(carrierId) ||
      kf.goalFor) {
    return;
  }
  const target = choosePassTarget(D, kf, carrierId, frameIndex, keyframeIndex);
  if (!target) return;
  kf.actor = carrierId;
  kf.hold = target.id;
  delete kf.ball;
  kf.comment = { type: 'pass', text: 'The carrier passes to an open teammate under pressure' };
  kf.generated = { ...kf.generated, source: 'engine', automaticPass: true };
}

function ballTeamPoint(D, kf, team) {
  const holder = kf?.hold;
  const ball = kf?.ball || (holder
    ? kf[holder[0]]?.[Number(holder.slice(1))]
    : null);
  if (!Array.isArray(ball)) return [34, 52.5];
  return pointTeamFrame(team, ball, !!kf.sw);
}

function exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex) {
  const id = `${team}${index}`;
  if (kf.manual?.keyframeLocked || kf.manual?.momentLocked) return 'locked';
  if (kf.manual?.players?.includes(id)) return 'manual';
  if (kf.hidden?.includes(id)) return 'hidden';
  const player = D.teams?.[team]?.players?.[index];
  if (player?.join === 'never') return 'bench';
  const joinIndex = player?.join != null ? keyframeIndex.get(player.join) : null;
  const leaveIndex = player?.leave != null ? keyframeIndex.get(player.leave) : null;
  if (joinIndex != null && frameIndex < joinIndex) return 'bench';
  if (leaveIndex != null && frameIndex >= leaveIndex) return 'bench';
  const point = kf[team]?.[index];
  if (Array.isArray(point) && point[1] === -6) return 'bench';
  if (Array.isArray(point) && Math.abs(point[0] - 65.5) < 1e-6) return 'bench';
  if (Array.isArray(point) && (point[1] < 0 || point[1] > 105 || point[0] < 0 || point[0] > 68)) return 'off-pitch';
  if (kf.preset?.participants?.[id] && !kf.preset.tactical) return 'preset scripted';
  if (kf.zoneExempt?.[id]) return kf.zoneExempt[id];
  return null;
}

function makeInitialStates(D) {
  const states = {};
  ['A', 'B'].forEach((team) => {
    (D.teams?.[team]?.players || []).forEach((player, index) => {
      const id = `${team}${index}`;
      states[id] = {
        pos: D.kfs?.[0]?.[team]?.[index] ? [...D.kfs[0][team][index]] : [34, 52.5],
        vel: [0, 0], mode: 'recovery', modeSince: 0, target: null,
        cooldownUntil: 0, assignedTo: null, followStarted: null
      };
    });
  });
  return states;
}

function candidateFollowers(D, kf, carrierId, states, frameIndex, keyframeIndex) {
  const carrierTeam = carrierId?.[0];
  if (!carrierTeam) return [];
  const defence = carrierTeam === 'A' ? 'B' : 'A';
  const carrierPoint = kf[carrierTeam]?.[+carrierId.slice(1)];
  if (!carrierPoint) return [];
  const carrierTF = pointTeamFrame(defence, carrierPoint, !!kf.sw);
  const eligible = [];
  (D.teams[defence]?.players || []).forEach((player, index) => {
    const state = states[`${defence}${index}`];
    if (roleClass(player, null, D.teams[defence].formation) === 'GK' ||
        exemptPlayer(D, kf, defence, index, frameIndex, keyframeIndex)) return;
    const zone = zoneFor(player, defence, D.teams[defence].formation, !!kf.sw, carrierTF);
    const role = roleClass(player, zone.slot.rowSize, D.teams[defence].formation);
    const point = kf[defence]?.[index];
    if (!point) return;
    const distance = Math.hypot(point[0] - carrierPoint[0], point[1] - carrierPoint[1]);
    const continuing = state.assignedTo === carrierId;
    const radius = continuing ? roleReactionExitRadius(role) : roleReactionRadius(role);
    if (distance > radius) {
      if (continuing) {
        state.assignedTo = null;
        state.followStarted = null;
        state.mode = 'recovery';
      }
      return;
    }
    if (!continuing) {
      state.assignedTo = carrierId;
      state.followStarted = kf.t;
      state.mode = 'reaction';
    }
    if (kf.t - state.followStarted < roleReactionDelay(role)) return;
    const relevant = isInZone(zone, carrierTF) ||
      (zone.u[0] - roleLeash(role) <= carrierTF[0] && carrierTF[0] <= zone.u[1] + roleLeash(role) &&
       zone.d[0] - roleLeash(role) <= carrierTF[1] && carrierTF[1] <= zone.d[1] + roleLeash(role));
    if (relevant) eligible.push({ index, zone, distance, role });
  });
  eligible.sort((a, b) => a.distance - b.distance);
  const { pressers, coverers } = matchRules.defending;
  return eligible.slice(0, pressers + coverers).map((entry, index) => ({
    ...entry,
    duty: index < pressers ? 'press' : 'cover'
  }));
}

function candidateBallChasers(D, kf, team, states, frameIndex, keyframeIndex) {
  const ball = kf.ball;
  if (!Array.isArray(ball)) return [];
  const eligible = [];
  (D.teams[team]?.players || []).forEach((player, index) => {
    const state = states[`${team}${index}`];
    if (roleClass(player, null, D.teams[team].formation) === 'GK' ||
        exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex)) return;
    const role = roleClass(player, null, D.teams[team].formation);
    const point = kf[team]?.[index];
    if (!Array.isArray(point)) return;
    const distance = Math.hypot(point[0] - ball[0], point[1] - ball[1]);
    const continuing = state.assignedTo === 'ball';
    const radius = continuing ? roleReactionExitRadius(role) : roleReactionRadius(role);
    if (distance > radius) {
      if (continuing) {
        state.assignedTo = null;
        state.followStarted = null;
        state.mode = 'recovery';
      }
      return;
    }
    if (!continuing) {
      state.assignedTo = 'ball';
      state.followStarted = kf.t;
      state.mode = 'reaction';
    }
    if (kf.t - state.followStarted < roleReactionDelay(role)) return;
    eligible.push({ index, distance });
  });
  eligible.sort((left, right) => left.distance - right.distance);
  const { pressers, coverers } = matchRules.defending;
  return eligible.slice(0, pressers + coverers).map((entry, index) => ({
    ...entry,
    duty: index < pressers ? 'press' : 'cover'
  }));
}

function offsideLimit(D, kf, team, frameIndex, keyframeIndex) {
  if (!matchRules.offside.enabled) return Infinity;
  const ballDepth = ballTeamPoint(D, kf, team)[1];
  if (ballDepth <= 52.5) return Infinity;
  const defence = team === 'A' ? 'B' : 'A';
  const depths = (D.teams[defence]?.players || [])
    .map((player, index) => {
      if (exemptPlayer(D, kf, defence, index, frameIndex, keyframeIndex)) return null;
      const point = kf[defence]?.[index];
      return point ? pointTeamFrame(team, point, !!kf.sw)[1] : null;
    })
    .filter(Number.isFinite)
    .sort((left, right) => right - left);
  const secondLastDefender = depths[1] ?? depths[0] ?? 105;
  return Math.max(52.5, Math.min(secondLastDefender, ballDepth) - matchRules.offside.depthTolerance);
}

export function stepPlayer(D, kf, team, index, state, targetWorld, dt = matchRules.tickSeconds) {
  const id = `${team}${index}`;
  const player = D.teams[team]?.players?.[index];
  if (!player) return [...state.pos];
  const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw,
    kf.generated?.source === 'idle-event' ? undefined : ballTeamPoint(D, kf, team));
  const role = roleClass(player, zone.slot.rowSize, D.teams[team].formation);
  const desiredTF = pointTeamFrame(team, targetWorld, !!kf.sw);
  const projectedTF = targetWithinLeash(zone, desiredTF, role);
  const target = pointWorld(team, projectedTF, !!kf.sw);
  return moveWithAcceleration(state, target, roleSpeed(role), roleAcceleration(role), dt);
}

function separateOverlappingPlayers(D, kf, states, duration, frameIndex, keyframeIndex) {
  const minimum = matchRules.spacing.minDistance;
  if (minimum <= 0 || duration <= 0) return;
  const players = ['A', 'B'].flatMap((team) =>
    (D.teams[team]?.players || []).map((player, index) => ({
      team, index, player, id: `${team}${index}`, point: kf[team]?.[index],
      fixed: !!exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex) ||
        !!kf.preset?.tactical && !!kf.preset.participants?.[`${team}${index}`]
    })).filter((entry) => Array.isArray(entry.point) && !entry.fixed)
  );
  const moveApart = (entry, direction, amount) => {
    const zone = zoneFor(entry.player, entry.team, D.teams[entry.team].formation,
      !!kf.sw, ballTeamPoint(D, kf, entry.team));
    const role = roleClass(entry.player, zone.slot.rowSize, D.teams[entry.team].formation);
    const desired = [
      entry.point[0] + direction[0] * amount,
      entry.point[1] + direction[1] * amount
    ];
    const desiredTeam = targetWithinLeash(zone, pointTeamFrame(entry.team, desired, !!kf.sw), role);
    const worldTarget = pointWorld(entry.team, desiredTeam, !!kf.sw);
    const state = states[entry.id];
    state.pos = moveWithAcceleration(
      state, worldTarget, roleSpeed(role), roleAcceleration(role), duration
    );
    entry.point = state.pos;
    kf[entry.team][entry.index] = [...state.pos];
  };
  for (let iteration = 0; iteration < 3; iteration++) {
    for (let left = 0; left < players.length; left++) {
      for (let right = left + 1; right < players.length; right++) {
        const a = players[left], b = players[right];
        const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1];
        const distance = Math.hypot(dx, dy);
        if (distance >= minimum) continue;
        const angle = distance > 1e-6
          ? null
          : ((left * 31 + right * 17) % 628) / 100;
        const direction = distance > 1e-6
          ? [dx / distance, dy / distance]
          : [Math.cos(angle), Math.sin(angle)];
        const adjustment = (minimum - distance + 1e-3) / 2;
        moveApart(a, [-direction[0], -direction[1]], adjustment);
        moveApart(b, direction, adjustment);
      }
    }
  }
}

function constrainFrameMovement(D, kf, states, startingState, duration, frameIndex, keyframeIndex) {
  if (duration <= 0 || kf.reset || kf.instant || kf.ph === 'HT') return;
  const limitVector = (vector, maximum) => {
    const length = Math.hypot(vector[0], vector[1]);
    return length > maximum && length > 0
      ? [vector[0] / length * maximum, vector[1] / length * maximum]
      : vector;
  };
  ['A', 'B'].forEach((team) => {
    (D.teams[team]?.players || []).forEach((player, index) => {
      const id = `${team}${index}`;
      const exemption = exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex);
      const tacticalParticipant = !!kf.preset?.tactical && !!kf.preset.participants?.[id];
      if (exemption === 'manual' || exemption === 'locked' || exemption === 'hidden') return;
      if (exemption && exemption !== 'scripted action' &&
          !(tacticalParticipant && exemption === 'goal-involvement')) return;
      if ((kf.actor === id && !tacticalParticipant) ||
          kf.subs?.some((sub) => sub.i === id) ||
          kf.htSubs?.some((sub) => sub.i === id)) return;
      const state = states[id];
      const before = startingState[id];
      if (!state || !before) return;
      const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw,
        ballTeamPoint(D, kf, team));
      const role = roleClass(player, zone.slot.rowSize, D.teams[team].formation);
      const displacement = [state.pos[0] - before.pos[0], state.pos[1] - before.pos[1]];
      const accelerationDistance = Math.hypot(...before.vel) * duration +
        roleAcceleration(role) * duration * duration / 2;
      const maximumDistance = Math.min(roleSpeed(role) * duration, accelerationDistance);
      const boundedDisplacement = limitVector(displacement, maximumDistance);
      state.pos = [before.pos[0] + boundedDisplacement[0], before.pos[1] + boundedDisplacement[1]];
      let reachedTarget = false;
      if (Array.isArray(state.target)) {
        const targetDisplacement = [
          state.target[0] - before.pos[0],
          state.target[1] - before.pos[1]
        ];
        if (Math.hypot(...targetDisplacement) <= maximumDistance + 1e-6) {
          state.pos = [...state.target];
          reachedTarget = true;
        }
      }
      const velocityChange = [
        state.vel[0] - before.vel[0],
        state.vel[1] - before.vel[1]
      ];
      const boundedChange = limitVector(velocityChange, roleAcceleration(role) * duration);
      state.vel = reachedTarget ? [0, 0] : limitVector([
        before.vel[0] + boundedChange[0],
        before.vel[1] + boundedChange[1]
      ], roleSpeed(role));
      const currentTeamPoint = pointTeamFrame(team, state.pos, !!kf.sw);
      const zoneTarget = projectIntoZone(zone, currentTeamPoint);
      const zoneDistance = Math.hypot(
        zoneTarget[0] - currentTeamPoint[0],
        zoneTarget[1] - currentTeamPoint[1]
      );
      if (zoneDistance > 1e-6 &&
          !(kf.preset?.tactical && kf.preset.participants?.[id])) {
        const zoneWorld = pointWorld(team, zoneTarget, !!kf.sw);
        const correction = [
          zoneWorld[0] - before.pos[0],
          zoneWorld[1] - before.pos[1]
        ];
        const boundedCorrection = limitVector(correction, maximumDistance);
        state.pos = [
          before.pos[0] + boundedCorrection[0],
          before.pos[1] + boundedCorrection[1]
        ];
        if (Math.hypot(...correction) <= maximumDistance + 1e-6) state.vel = [0, 0];
        kf.zoneExempt[id] = 'role-zone transition';
      } else if (kf.zoneExempt[id] === 'role-zone transition') {
        delete kf.zoneExempt[id];
      }
      kf[team][index] = [...state.pos];
    });
  });
}

export function applyMovementEngine(D, options = {}) {
  if (!D || !Array.isArray(D.kfs)) return D;
  const dt = options.dt ?? matchRules.tickSeconds;
  const seed = options.seed ?? matchRules.seed;
  const states = makeInitialStates(D);
  const first = D.kfs[0];
  if (!first) return D;
  const keyframeIndex = new Map(D.kfs.map((kf, index) => [kf.id, index]));
  let previousHold = null;

  ['A', 'B'].forEach((team) => {
    (D.teams[team]?.players || []).forEach((player, index) => {
      if (first[team]?.[index]) states[`${team}${index}`].pos = [...first[team][index]];
    });
  });

  D.kfs.forEach((kf, frameIndex) => {
    if (kf.preset?.tactical && kf.instant) {
      Object.keys(kf.preset.participants || {}).forEach((id) => {
        const index = Number(id.slice(1));
        const point = kf[id[0]]?.[index];
        if (point) kf[id[0]][index] = clampToCamera(point, kf.field);
      });
    }
    if (!kf.idle && kf.momentType !== 'quiet' && !kf.preset &&
        !kf.lineupStart && !kf.kickoffRestart && !kf.openingSequence) {
      applyPressurePass(D, kf, frameIndex, keyframeIndex);
    }
    let hold = kf.hold || null;
    if (hold && !protectedTurnover(kf) && kf.t >= (kf._turnoverCooldownUntil || 0)) {
      const attackTeam = hold[0];
      const defenceTeam = attackTeam === 'A' ? 'B' : 'A';
      const carrierPoint = kf[attackTeam]?.[+hold.slice(1)];
      const challenger = (D.teams[defenceTeam]?.players || [])
        .map((player, index) => ({ id: `${defenceTeam}${index}`, point: kf[defenceTeam]?.[index], player }))
        .filter(({ id, point }) => point && !exemptPlayer(D, kf, defenceTeam, +id.slice(1), frameIndex, keyframeIndex))
        .map((entry) => ({ ...entry, distance: carrierPoint
          ? Math.hypot(entry.point[0] - carrierPoint[0], entry.point[1] - carrierPoint[1])
          : Infinity }))
        .filter((entry) => entry.distance <= matchRules.turnover.reachRadius)
        .sort((left, right) => left.distance - right.distance)[0];
      if (challenger) {
        const result = resolveTurnover(D, kf, frameIndex, kf.t, challenger.id);
        if (result.kind === 'success') {
          kf.hold = challenger.id;
          kf.actor = challenger.id;
          kf.engineTurnover = { kind: 'success', defenderId: challenger.id };
          hold = challenger.id;
          delete kf.ball;
        } else if (result.kind === 'near-miss') {
          kf.engineTurnover = { kind: 'near-miss', defenderId: challenger.id };
        }
      }
    }
    if (options.trace) kf.engineTargets = {};
    if (hold !== previousHold) {
      Object.values(states).forEach((state) => {
        state.assignedTo = null;
        state.followStarted = null;
        if (['reaction', 'press', 'cover', 'follow'].includes(state.mode)) state.mode = 'recovery';
      });
    }
    const elapsed = frameIndex === 0 ? 0 : kf.t - D.kfs[frameIndex - 1].t;
    const duration = frameIndex === 0
      ? 0
      : Number.isFinite(elapsed) ? Math.max(0, elapsed) : dt;
    const startingState = Object.fromEntries(Object.entries(states).map(([id, state]) => [
      id, { pos: [...state.pos], vel: [...state.vel] }
    ]));
    const followers = hold ? candidateFollowers(D, kf, hold, states, frameIndex, keyframeIndex) : [];
    const ballFollowers = hold ? { A: [], B: [] } : {
      A: candidateBallChasers(D, kf, 'A', states, frameIndex, keyframeIndex),
      B: candidateBallChasers(D, kf, 'B', states, frameIndex, keyframeIndex)
    };
    const defence = hold?.[0] === 'A' ? 'B' : hold?.[0] === 'B' ? 'A' : null;
    const supportIds = new Set();
    if (hold) {
      const attack = hold[0];
      const carrier = kf[attack]?.[+hold.slice(1)];
      const support = Array.isArray(carrier) ? (D.teams[attack]?.players || [])
        .map((player, index) => ({ player, index, point: kf[attack]?.[index] }))
        .filter(({ player, index, point }) =>
          index !== +hold.slice(1) &&
          roleClass(player, null, D.teams[attack].formation) !== 'GK' &&
          !exemptPlayer(D, kf, attack, index, frameIndex, keyframeIndex) &&
          Array.isArray(point)
        )
        .sort((a, b) =>
          Math.hypot(a.point[0] - carrier[0], a.point[1] - carrier[1]) -
          Math.hypot(b.point[0] - carrier[0], b.point[1] - carrier[1])
        )
        .slice(0, matchRules.attacking.supportRunners) : [];
      support.forEach(({ index }) => supportIds.add(`${attack}${index}`));
    }
    const supportOffsideLimit = hold ? offsideLimit(D, kf, hold[0], frameIndex, keyframeIndex) : Infinity;
    const defendingBallDepth = defence ? ballTeamPoint(D, kf, defence)[1] : 52.5;
    const defensiveLineShift = Math.max(
      -matchRules.defending.lineGap,
      Math.min(matchRules.defending.lineGap,
        (defendingBallDepth - 52.5) * matchRules.defending.compactness)
    );
    kf.zoneExempt = kf.zoneExempt || {};

    ['A', 'B'].forEach((team) => {
      (D.teams[team]?.players || []).forEach((player, index) => {
        const id = `${team}${index}`;
        const state = states[id];
        const point = kf[team]?.[index];
        if (kf.ph === 'HT') {
          kf.zoneExempt = kf.zoneExempt || {};
          kf.zoneExempt[id] = 'half-time gather';
          if (point) state.pos = [...point];
          state.vel = [0, 0];
          if (options.trace && point) {
            kf.engineTargets[id] = { rule: 'fixed', reason: 'half-time gather', target: [...point] };
          }
          return;
        }
        const exemption = exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex);
        if (exemption) {
          if (exemption !== 'hidden') kf.zoneExempt[id] = exemption;
          if (point) state.pos = [...point];
          state.vel = [0, 0];
          if (options.trace && point) {
            kf.engineTargets[id] = { rule: 'fixed', reason: exemption, target: [...point] };
          }
          return;
        }
        if (!point) return;
        const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw,
          ballTeamPoint(D, kf, team));
        const role = roleClass(player, zone.slot.rowSize, D.teams[team].formation);
        state.mode = role === 'GK' ? 'goalkeeper' : 'idle';
        let desired = role === 'GK'
          ? goalkeeperTarget(zone, ballTeamPoint(D, kf, team))
          : [zone.anchor.u, zone.anchor.d];
        if (defence === team && ['CB', 'FB', 'WB', 'DM', 'CM', 'WM'].includes(role)) {
          const lineOffset = ['CB', 'FB', 'WB'].includes(role)
            ? -matchRules.defending.lineGap / 2
            : matchRules.defending.lineGap / 2;
          desired[1] += defensiveLineShift + lineOffset;
        }
        let targetWorld = pointWorld(team, desired, !!kf.sw);

        if (kf.actor === id) {
          state.mode = 'scripted';
          kf.zoneExempt[id] = 'scripted action';
          targetWorld = point;
        } else if (Array.isArray(kf.movements?.[id]?.end)) {
          state.mode = 'scripted';
          kf.zoneExempt[id] = kf.zoneExempt[id] || 'scripted action';
          targetWorld = kf.movements[id].end;
        } else if (hold === id) {
          state.mode = 'carry';
          state.assignedTo = null;
          state.modeSince = kf.t;
          const carriedTF = pointTeamFrame(team, state.pos, !!kf.sw);
          carriedTF[1] += matchRules.attacking.dribbleSpeed * duration;
          const boundedCarry = projectIntoZone(zone, carriedTF);
          targetWorld = pointWorld(team, boundedCarry, !!kf.sw);
        } else if (defence === team && followers.some((follower) => follower.index === index)) {
          const follower = followers.find((entry) => entry.index === index);
          state.mode = follower.duty === 'press' ? 'press' : 'cover';
          const carrierWorld = kf[hold[0]]?.[+hold.slice(1)];
          if (carrierWorld && follower.duty === 'press') targetWorld = carrierWorld;
          else if (carrierWorld) {
            const carrierTF = pointTeamFrame(team, carrierWorld, !!kf.sw);
            const lane = index % 2 ? 1 : -1;
            targetWorld = pointWorld(team, [
              carrierTF[0] + lane * matchRules.defending.coverOffset,
              carrierTF[1] - Math.min(matchRules.defending.coverDepth, matchRules.defending.lineGap / 3)
            ], !!kf.sw);
          }
        } else if (ballFollowers[team].some((follower) => follower.index === index)) {
          const follower = ballFollowers[team].find((entry) => entry.index === index);
          state.mode = follower.duty === 'press' ? 'press' : 'cover';
          if (follower.duty === 'press') targetWorld = kf.ball;
          else {
            const ballTF = pointTeamFrame(team, kf.ball, !!kf.sw);
            const lane = index % 2 ? 1 : -1;
            targetWorld = pointWorld(team, [
              ballTF[0] + lane * matchRules.defending.coverOffset,
              ballTF[1] - Math.min(matchRules.defending.coverDepth, matchRules.defending.lineGap / 3)
            ], !!kf.sw);
          }
        } else if (supportIds.has(id)) {
          state.mode = 'support';
          const targetDepth = Math.min(
            supportOffsideLimit,
            zone.anchor.d + Math.min(
              matchRules.attacking.supportDepth,
              Math.max(0, zone.d[1] - zone.anchor.d) * matchRules.attacking.supportDepthRatio
            )
          );
          const targetU = zone.anchor.u +
            (index % 2 ? 1 : -1) * matchRules.attacking.supportLaneOffset;
          targetWorld = pointWorld(team, [targetU, targetDepth], !!kf.sw);
        } else if (role !== 'GK') {
          targetWorld = pointWorld(team, idleTarget(zone, role, id, kf.t, seed), !!kf.sw);
        }

        if (kf.preset?.tactical && kf.preset.participants?.[id]) {
          targetWorld = clampToCamera(targetWorld, kf.field);
        }
        const scriptedAction = kf.actor === id;
        const tacticalParticipant = !!kf.preset?.tactical && !!kf.preset.participants?.[id];
        const desiredTF = pointTeamFrame(team, targetWorld, !!kf.sw);
        const projectedTF = scriptedAction || tacticalParticipant
          ? desiredTF : targetWithinLeash(zone, desiredTF, role);
        const projectedWorld = scriptedAction || tacticalParticipant
          ? targetWorld : pointWorld(team, projectedTF, !!kf.sw);
        state.target = [...projectedWorld];
        const incomingSub = kf.subs?.some((sub) => sub.i === id) || kf.htSubs?.some((sub) => sub.i === id);
        if (incomingSub) {
          state.mode = 'joining';
          state.pos = pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, !!kf.sw)), !!kf.sw);
          state.vel = [0, 0];
          kf[team][index] = [...state.pos];
        } else if (frameIndex === 0 || kf.ph === 'H2' || kf.reset || kf.instant) {
          const startTF = projectIntoZone(zone, pointTeamFrame(team, point, !!kf.sw));
          state.pos = pointWorld(team, startTF, !!kf.sw);
          if (tacticalParticipant) state.pos = clampToCamera(state.pos, kf.field);
          state.vel = [0, 0];
          kf[team][index] = [...state.pos];
        } else {
          state.pos = moveWithAcceleration(
            state, projectedWorld, roleSpeed(role), roleAcceleration(role), duration
          );
          kf[team][index] = [...state.pos];
        }
        if (options.trace) {
          const reasons = {
            scripted: 'executing the scripted action',
            carry: 'carrying the ball toward goal',
            press: hold ? `pressing ${hold}` : 'closing down the loose ball',
            cover: hold ? `covering behind ${hold}` : 'covering near the loose ball',
            support: `supporting ${hold}`,
            goalkeeper: 'tracking the ball-to-goal line',
            idle: `holding shape in the ${role} zone`
          };
          kf.engineTargets[id] = {
            rule: state.mode,
            reason: reasons[state.mode] || `recovering to the ${role} home position`,
            target: [...projectedWorld]
          };
        }
      });
    });
    separateOverlappingPlayers(D, kf, states, duration, frameIndex, keyframeIndex);
    constrainFrameMovement(D, kf, states, startingState, duration, frameIndex, keyframeIndex);
    if (!kf.preset?.tactical &&
        (kf.lineupStart || kf.kickoffRestart || kf.kickoff || kf.ph === 'H2')) {
      enforceKickoffLineup(D, kf, states);
    }
    previousHold = hold;
  });
  D.generatedSource = D.generatedSource || 'engine';
  D.kfs.forEach((kf) => {
    kf.generated = kf.generated || {};
    if (!kf.generated.source) kf.generated.source = 'engine';
  });
  if (options.validate !== false) {
    const violations = validateFrames(D);
    D.meta = D.meta || {};
    D.meta.lineupWarnings = D.meta.lineupWarnings || { A: [], B: [] };
    D.meta.lineupWarnings.engineMovement = violations.map((violation) =>
      `${violation.id} in ${violation.role} zone at keyframe ${violation.kf}: ${violation.excursionMetres.toFixed(2)} m`
    );
  }
  return D;
}

export function simulateFrames(D, dt = matchRules.tickSeconds, seed = matchRules.seed) {
  return applyMovementEngine(D, { dt, seed });
}

export { validateFrames };
