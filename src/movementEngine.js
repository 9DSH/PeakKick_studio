import { attackDir, depthOf, mirrorPoint, yAtDepth } from './orientation.js';
import { defenderFollow, supportRun } from './behaviorConfig.js';
import { isInZone, pointTeamFrame, pointWorld, projectIntoZone, validateFrames, zoneFor } from './roleZones.js';
import matchRules, { roleLeash, roleReactionRadius, roleSpeed } from './rules/matchRules.js';

export const LIMITS = Object.freeze({ dt: 0.1, maxSpeed: 8, GKSpeed: 5 });

function seededRandom(seed) {
  let value = (seed >>> 0) || 0x6d2b79f5;
  return () => {
    value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
    return ((value >>> 0) & 0xffffffff) / 0xffffffff;
  };
}

export function limitSpeed(current, target, speed, dt = 0.1) {
  const dx = target[0] - current[0], dy = target[1] - current[1];
  const distance = Math.hypot(dx, dy);
  const maximum = Math.max(0, speed * dt);
  if (distance <= maximum) return [...target];
  return [current[0] + dx / distance * maximum, current[1] + dy / distance * maximum];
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
  if (kf.zoneExempt?.[id]) return kf.zoneExempt[id];
  return null;
}

export function makeInitialStates(D) {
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
    if (player.role === 'GK' || exemptPlayer(D, kf, defence, index, frameIndex, keyframeIndex)) return;
    const role = String(player.role || player.autoRole || 'CM').toUpperCase();
    if (!defenderFollow.eligibleRoles.includes(role) && role !== 'DEF' && role !== 'MID') return;
    const zone = zoneFor(player, defence, D.teams[defence].formation, !!kf.sw, carrierTF);
    const point = kf[defence]?.[index];
    if (!point) return;
    const distance = Math.hypot(point[0] - carrierPoint[0], point[1] - carrierPoint[1]);
    const relevant = isInZone(zone, carrierTF) ||
      (zone.u[0] - 8 <= carrierTF[0] && carrierTF[0] <= zone.u[1] + 8 &&
       zone.d[0] - 8 <= carrierTF[1] && carrierTF[1] <= zone.d[1] + 8);
    if (relevant && distance <= defenderFollow.triggerDistance + 4) eligible.push({ index, zone, distance });
  });
  eligible.sort((a, b) => a.distance - b.distance);
  return eligible.slice(0, defenderFollow.maxFollowersPerCarrier).map((entry) => entry.index);
}

export function stepPlayer(D, kf, team, index, state, targetWorld, dt = 0.1) {
  const id = `${team}${index}`;
  const player = D.teams[team]?.players?.[index];
  if (!player) return [...state.pos];
  const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw,
    kf.generated?.source === 'idle-event' ? undefined : ballTeamPoint(D, kf, team));
  const desiredTF = pointTeamFrame(team, targetWorld, !!kf.sw);
  const projectedTF = projectIntoZone(zone, desiredTF);
  const target = pointWorld(team, projectedTF, !!kf.sw);
  const role = String(player.role || '').toUpperCase();
  const speed = roleSpeed(role);
  return limitSpeed(state.pos, target, speed, dt);
}

export function applyMovementEngine(D, options = {}) {
  if (!D || !Array.isArray(D.kfs)) return D;
  const dt = options.dt ?? LIMITS.dt;
  const seed = options.seed ?? 0;
  const rng = seededRandom(seed);
  const states = makeInitialStates(D);
  const first = D.kfs[0];
  if (!first) return D;
  const keyframeIndex = new Map(D.kfs.map((kf, index) => [kf.id, index]));

  ['A', 'B'].forEach((team) => {
    (D.teams[team]?.players || []).forEach((player, index) => {
      if (first[team]?.[index]) states[`${team}${index}`].pos = [...first[team][index]];
    });
  });

  D.kfs.forEach((kf, frameIndex) => {
    const hold = kf.hold || null;
    const duration = frameIndex === 0
      ? 0
      : Math.max(0, kf.t - D.kfs[frameIndex - 1].t);
    const followers = hold ? candidateFollowers(D, kf, hold, states, frameIndex, keyframeIndex) : [];
    const defence = hold?.[0] === 'A' ? 'B' : hold?.[0] === 'B' ? 'A' : null;
    const supportIds = new Set();
    if (hold && kf.comment?.type === 'pass') {
      const attack = hold[0];
      const carrier = kf[attack]?.[+hold.slice(1)];
      const support = Array.isArray(carrier) ? (D.teams[attack]?.players || [])
        .map((player, index) => ({ player, index, point: kf[attack]?.[index] }))
        .filter(({ player, index, point }) =>
          index !== +hold.slice(1) &&
          String(player.role || '').toUpperCase() !== 'GK' &&
          !exemptPlayer(D, kf, attack, index, frameIndex, keyframeIndex) &&
          Array.isArray(point)
        )
        .sort((a, b) =>
          Math.hypot(a.point[0] - carrier[0], a.point[1] - carrier[1]) -
          Math.hypot(b.point[0] - carrier[0], b.point[1] - carrier[1])
        )
        .slice(0, supportRun.maxRunners) : [];
      support.forEach(({ index }) => supportIds.add(`${attack}${index}`));
    }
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
          return;
        }
        const exemption = exemptPlayer(D, kf, team, index, frameIndex, keyframeIndex);
        if (exemption) {
          if (exemption !== 'hidden') kf.zoneExempt[id] = exemption;
          if (point) state.pos = [...point];
          return;
        }
        if (!point) return;
        const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw,
          ballTeamPoint(D, kf, team));
        let desired = [zone.anchor.u, zone.anchor.d];
        let targetWorld = pointWorld(team, desired, !!kf.sw);

        if (hold === id) {
          state.mode = 'carry';
          state.assignedTo = null;
          state.modeSince = kf.t;
          const carriedTF = pointTeamFrame(team, point, !!kf.sw);
          carriedTF[1] += matchRules.attacking.dribbleSpeed * duration;
          const boundedCarry = projectIntoZone(zone, carriedTF);
          targetWorld = pointWorld(team, boundedCarry, !!kf.sw);
        } else if (defence === team && followers.includes(index)) {
          if (state.assignedTo !== hold) {
            state.assignedTo = hold;
            state.followStarted = kf.t;
            state.mode = 'follow';
          }
          const carrierWorld = kf[hold[0]]?.[+hold.slice(1)];
          if (carrierWorld) targetWorld = carrierWorld;
        } else if (supportRun.onlyZoneTarget && supportIds.has(id)) {
          const targetDepth = zone.anchor.d + Math.min(8, Math.max(0, zone.d[1] - zone.anchor.d) * 0.35);
          const targetU = zone.anchor.u + (rng() - 0.5) * 4;
          targetWorld = pointWorld(team, [targetU, targetDepth], !!kf.sw);
        }

        const desiredTF = pointTeamFrame(team, targetWorld, !!kf.sw);
        const projectedTF = projectIntoZone(zone, desiredTF);
        const projectedWorld = pointWorld(team, projectedTF, !!kf.sw);
        const speed = roleSpeed(player.role || player.autoRole);
        const incomingSub = kf.subs?.some((sub) => sub.i === id) || kf.htSubs?.some((sub) => sub.i === id);
        if (incomingSub) {
          state.pos = pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, !!kf.sw)), !!kf.sw);
          kf[team][index] = [...state.pos];
        } else if (frameIndex === 0 || kf.ph === 'H2' || kf.reset || kf.instant) {
          const startTF = projectIntoZone(zone, pointTeamFrame(team, point, !!kf.sw));
          state.pos = pointWorld(team, startTF, !!kf.sw);
          kf[team][index] = [...state.pos];
        } else {
          state.pos = limitSpeed(state.pos, projectedWorld, speed, duration);
          kf[team][index] = [...state.pos];
        }
      });
    });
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

export function simulateFrames(D, dt = 0.1, seed = 0) {
  return applyMovementEngine(D, { dt, seed });
}

export { validateFrames };
