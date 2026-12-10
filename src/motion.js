import { attackerForField, depthOf } from './orientation.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from './roleZones.js';
import { compact, cover, defenderFollow, maxSpeed, offsideLine, reactionDelayByRole, recovery, setPiece, supportRun } from './behaviorConfig.js';

export const MAX_PLAYER_SPEED = 8;

export const DEFAULT_MOTION_SETTINGS = Object.freeze({
  defenderFollowSeconds: 2.5,
  attackerCarrySeconds: 3.2,
  attackerReactionSeconds: 1,
  defenderAttractRadius: 10,
  attackerThreatRadius: 7,
  passMaxDistance: 32,
  maxSpeed: 8,
  idleWanderRadius: 2,
  roamRadius: Object.freeze({ GK: 3, DEF: 6, MID: 7, FWD: 7 }),
  spinEnabled: true,
  spinProbability: 0.35,
  spinMinDuration: 0.8,
  spinMaxDuration: 1.8,
  spinVfxIntensity: 1,
  spinSound: true
});

export function normalizeMotionSettings(meta = {}) {
  const source = meta?.motion || {};
  const clamp = (value, min, max, fallback) => Number.isFinite(+value) ? Math.max(min, Math.min(max, +value)) : fallback;
  return {
    defenderFollowSeconds: clamp(source.defenderFollowSeconds, 0.1, 10, DEFAULT_MOTION_SETTINGS.defenderFollowSeconds),
    attackerCarrySeconds: clamp(source.attackerCarrySeconds, 0.1, 10, DEFAULT_MOTION_SETTINGS.attackerCarrySeconds),
    attackerReactionSeconds: clamp(source.attackerReactionSeconds, 0, 5, DEFAULT_MOTION_SETTINGS.attackerReactionSeconds),
    defenderAttractRadius: clamp(source.defenderAttractRadius, 1, 30, DEFAULT_MOTION_SETTINGS.defenderAttractRadius),
    attackerThreatRadius: clamp(source.attackerThreatRadius, 1, 30, DEFAULT_MOTION_SETTINGS.attackerThreatRadius),
    passMaxDistance: clamp(source.passMaxDistance, 5, 68, DEFAULT_MOTION_SETTINGS.passMaxDistance),
    maxSpeed: clamp(source.maxSpeed, 1, MAX_PLAYER_SPEED, DEFAULT_MOTION_SETTINGS.maxSpeed),
    idleWanderRadius: clamp(source.idleWanderRadius, 0, 10, DEFAULT_MOTION_SETTINGS.idleWanderRadius),
    roamRadius: {
      GK: clamp(source.roamRadius?.GK, 0, 15, DEFAULT_MOTION_SETTINGS.roamRadius.GK),
      DEF: clamp(source.roamRadius?.DEF, 0, 20, DEFAULT_MOTION_SETTINGS.roamRadius.DEF),
      MID: clamp(source.roamRadius?.MID, 0, 25, DEFAULT_MOTION_SETTINGS.roamRadius.MID),
      FWD: clamp(source.roamRadius?.FWD, 0, 25, DEFAULT_MOTION_SETTINGS.roamRadius.FWD)
    },
    spinEnabled: source.spinEnabled !== false,
    spinProbability: clamp(source.spinProbability, 0, 1, DEFAULT_MOTION_SETTINGS.spinProbability),
    spinMinDuration: clamp(source.spinMinDuration, 0.2, 5, DEFAULT_MOTION_SETTINGS.spinMinDuration),
    spinMaxDuration: clamp(source.spinMaxDuration, 0.2, 8, DEFAULT_MOTION_SETTINGS.spinMaxDuration),
    spinVfxIntensity: clamp(source.spinVfxIntensity, 0, 2, DEFAULT_MOTION_SETTINGS.spinVfxIntensity),
    spinSound: source.spinSound !== false
  };
}

export function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(matchId, keyframeId) {
  const text = `${matchId || 'match'}:${keyframeId || 0}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const cache = new WeakMap();
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function stableHash(value) {
  let hash = 0;
  const text = JSON.stringify(value);
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

function roleOf(D, id) {
  return String(D.teams?.[id[0]]?.players?.[+id.slice(1)]?.role || 'MID').toUpperCase();
}

function isPinned(D, a, b, id) {
  const team = id[0], index = +id.slice(1);
  if (a.manual?.players?.includes(id) || b.manual?.players?.includes(id)) return true;
  if (a.generated?.formationPinnedPlayers?.includes(id) ||
      b.generated?.formationPinnedPlayers?.includes(id)) return true;
  if (a.actor === id || b.actor === id) return true;
  if (a.hold === id || b.hold === id) return true;
  if (a.preset || b.preset) {
    const start = a.preset?.participants?.[id] != null || a.preset && !a.hidden?.includes(id);
    const end = b.preset?.participants?.[id] != null || b.preset && !b.hidden?.includes(id);
    if (start || end) return true;
  }
  if (a.subs?.some((sub) => sub.o === id || sub.i === id) ||
      b.subs?.some((sub) => sub.o === id || sub.i === id) ||
      a.htSubs?.some((sub) => sub.o === id || sub.i === id) ||
      b.htSubs?.some((sub) => sub.o === id || sub.i === id)) return true;
  for (const frame of [a, b]) {
    const type = String(frame.comment?.type || '').toLowerCase();
    if (frame.field !== 'full' && ['pass', 'shot', 'goal'].includes(type) &&
        team === attackerForField(frame.field, !!frame.sw) &&
        roleOf(D, id) !== 'GK' &&
        frame[team]?.[index] &&
        depthOf(team, frame[team][index], !!frame.sw) >= 54) return true;
  }
  return false;
}

function bakeSegmentCore(D, startIndex, endIndex) {
  const kfs = D.kfs || [];
  const a = kfs[startIndex], b = kfs[endIndex];
  if (!a || !b) return null;
  let projectCache = cache.get(D);
  if (!projectCache) {
    projectCache = { segments: new Map(), tracks: new Map() };
    cache.set(D, projectCache);
  }
  const segmentKey = `${startIndex}:${endIndex}`;
  const settings = normalizeMotionSettings(D.meta);
  const seed = seedFrom(D.match?.id || D.id || 'match', a.id ?? startIndex);
  const previousSegmentKey = `${startIndex - 1}:${startIndex}`;
  const previousTrackKey = projectCache.segments.get(previousSegmentKey);
  const previousTrack = startIndex > 0 ? projectCache.tracks.get(previousTrackKey) : null;
  const key = stableHash({
    segment: [startIndex, endIndex],
    start: a,
    end: b,
    specials: [a.specials, b.specials],
    players: ['A', 'B'].map((team) => D.teams?.[team]?.players?.map((player) => [player.role, player.grid])),
    previousPositions: previousTrack
      ? Object.entries(previousTrack.players).map(([id, track]) => [id, track.samples.at(-1)])
      : null,
    settings,
    seed
  });
  const cacheKey = `${segmentKey}:${key}`;
  if (projectCache.segments.get(segmentKey) === cacheKey && projectCache.tracks.has(cacheKey)) {
    return projectCache.tracks.get(cacheKey);
  }

  const dt = 1 / 30;
  const duration = Math.max(dt, b.t - a.t);
  const regularCount = Math.floor(duration / dt + 1e-9) + 1;
  const regularEnd = (regularCount - 1) * dt;
  const hasTailSample = duration - regularEnd > 1e-9;
  const count = regularCount + (hasTailSample ? 1 : 0);
  const sampleTimes = Array.from({ length: count }, (_, index) =>
    index < regularCount ? index * dt : duration
  );
  const sampleIndexAt = (time) => {
    let index = 0;
    while (index < count - 2 && sampleTimes[index + 1] <= time) index++;
    return index;
  };
  const players = {};
  const ids = ['A', 'B'].flatMap((team) => (D.teams[team]?.players || []).map((_, i) => `${team}${i}`));
  const rng = mulberry32(seed);
  const specialEvents = [];
  const initialHolder = a.hold || null;
  const receiver = b.hold || null;
  const carrierId = initialHolder || receiver;
  const carrierTeam = carrierId?.[0] || null;
  const setPieceFrame = ['corner', 'freekick', 'free-kick'].includes(String(a.comment?.type || b.comment?.type || '').toLowerCase());
  const followerLimit = setPieceFrame ? setPiece.maxDefenders : defenderFollow.maxFollowersPerCarrier;
  const carrierStart = carrierId ? a[carrierId[0]]?.[+carrierId.slice(1)] : null;
  const carrierEnd = carrierId ? b[carrierId[0]]?.[+carrierId.slice(1)] : null;
  const followerIds = carrierTeam && carrierStart
    ? ids.filter((id) => {
      if (id[0] === carrierTeam || roleOf(D, id) === 'GK' ||
          a.manual?.players?.includes(id) || b.manual?.players?.includes(id)) return false;
      const role = roleOf(D, id);
      return defenderFollow.eligibleRoles.includes(role) || role === 'DEF' || role === 'MID';
    }).map((id) => {
      const point = a[id[0]]?.[+id.slice(1)] || b[id[0]]?.[+id.slice(1)];
      return { id, distance: point ? dist(point, carrierStart) : Infinity };
    }).filter(({ distance }) => distance <= Math.max(defenderFollow.triggerDistance, settings.defenderAttractRadius))
      .sort((left, right) => left.distance - right.distance)
      .slice(0, followerLimit)
      .map(({ id }) => id)
    : [];
  const supportIds = carrierTeam && String(b.comment?.type || a.comment?.type || '').toLowerCase() === 'pass'
    ? ids.filter((id) => id[0] === carrierTeam && id !== carrierId && roleOf(D, id) !== 'GK' &&
      !a.manual?.players?.includes(id) && !b.manual?.players?.includes(id))
      .sort((left, right) => dist(a[left[0]]?.[+left.slice(1)] || [34, 52.5], carrierEnd || carrierStart) -
        dist(a[right[0]]?.[+right.slice(1)] || [34, 52.5], carrierEnd || carrierStart))
      .slice(0, supportRun.maxRunners)
    : [];
  let holder = initialHolder;
  let ball = [...(a.ball || [34, 52.5])];
  ids.forEach((id) => {
    const team = id[0], playerIndex = +id.slice(1);
    const player = D.teams?.[team]?.players?.[playerIndex];
    const manual = a.manual?.players?.includes(id) || b.manual?.players?.includes(id);
    const instantStart = !!(a.reset || a.instant);
    const instantEnd = !!(b.reset || b.instant);
    const allowOutsideZone = manual || [a, b].some((frame) =>
      frame.generated?.formationPinnedPlayers?.includes(id) ||
      frame.zoneExempt?.[id] === 'kickoff' ||
      frame.preset && (frame.preset.participants?.[id] != null || !frame.hidden?.includes(id)) ||
      frame.goalFor && (frame.actor === id || frame.hold === id)
    );
    const projectForFrame = (point, frame) => {
      if (!point || allowOutsideZone || !player) return [...(point || [34, 52.5])];
      const zone = zoneFor(player, team, D.teams[team].formation, !!frame.sw);
      return pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, !!frame.sw)), !!frame.sw);
    };
    const scriptedStart = projectForFrame(a[team]?.[playerIndex], a);
    const scriptedEnd = projectForFrame(b[team]?.[playerIndex], b);
    const pinned = isPinned(D, a, b, id);
    const previousPosition = previousTrack?.players[id]?.samples.at(-1);
    const start = previousPosition ? [...previousPosition] : scriptedStart;
    const samples = [];
    let position = [...start];
    const role = roleOf(D, id);
    const roleHome = projectForFrame(roleAnchor(D, id, a, b, scriptedStart), a);
    const home = pointTeamFrame(team, roleHome, !!a.sw);
    const hasScriptedTravel = dist(scriptedStart, scriptedEnd) > 0.25;
    const idleRng = mulberry32(seedFrom(D.match?.id || D.id, id));
    const idlePhase = idleRng() * Math.PI * 2;
    const followRank = followerIds.indexOf(id);
    for (let n = 0; n < count; n++) {
      const t = sampleTimes[n];
      const stepDt = n > 0 ? sampleTimes[n] - sampleTimes[n - 1] : dt;
      const useEndOrientation = a.sw !== b.sw && n === count - 1;
      const sampleFrame = useEndOrientation ? b : a;
      if (n === 0 && previousPosition) {
        position = instantStart ? [...scriptedStart] : [...previousPosition];
        samples.push([...position]);
        continue;
      }
      if (instantEnd && n === count - 1) {
        position = [...scriptedEnd];
        samples.push([...position]);
        continue;
      }
      const u = clamp(t / duration, 0, 1);
      const ballAtTick = [
        (a.ball || [34, 52.5])[0] + ((b.ball || a.ball || [34, 52.5])[0] - (a.ball || [34, 52.5])[0]) * u,
        (a.ball || [34, 52.5])[1] + ((b.ball || a.ball || [34, 52.5])[1] - (a.ball || [34, 52.5])[1]) * u
      ];
      const zone = zoneFor(player, team, D.teams[team].formation, !!sampleFrame.sw,
        pointTeamFrame(team, ballAtTick, !!sampleFrame.sw));
      const baseStart = zoneFor(player, team, D.teams[team].formation, !!a.sw,
        pointTeamFrame(team, a.ball || [34, 52.5], !!a.sw)).anchor;
      const baseEnd = zoneFor(player, team, D.teams[team].formation, !!b.sw,
        pointTeamFrame(team, b.ball || [34, 52.5], !!b.sw)).anchor;
      const baseAnchor = [
        baseStart.u + (baseEnd.u - baseStart.u) * u,
        baseStart.d + (baseEnd.d - baseStart.d) * u
      ];
      const scripted = hasScriptedTravel || pinned
        ? (() => {
          const startTeam = pointTeamFrame(team, scriptedStart, !!sampleFrame.sw);
          const endTeam = pointTeamFrame(team, scriptedEnd, !!sampleFrame.sw);
          return [
            startTeam[0] + (endTeam[0] - startTeam[0]) * u,
            startTeam[1] + (endTeam[1] - startTeam[1]) * u
          ];
        })()
        : home;
      let desiredTeam = [
        scripted[0] + zone.anchor.u - baseAnchor[0],
        scripted[1] + zone.anchor.d - baseAnchor[1]
      ];
      const carrierPoint = carrierStart && carrierEnd
        ? [
          carrierStart[0] + (carrierEnd[0] - carrierStart[0]) * u,
          carrierStart[1] + (carrierEnd[1] - carrierStart[1]) * u
        ]
        : carrierStart || ballAtTick;
      const carrierTF = pointTeamFrame(team, carrierPoint, !!sampleFrame.sw);
      if (carrierTeam && carrierTeam !== team && followRank >= 0) {
        const delay = Math.max(defenderFollow.reactionDelay, reactionDelayByRole[role] ?? 0);
        const followTime = Math.min(defenderFollow.followDuration, settings.defenderFollowSeconds);
        if (t >= delay && t <= followTime && dist(position, carrierPoint) > defenderFollow.releaseDistance) {
          if (followRank === 0) {
            const fraction = defenderFollow.followFraction;
            desiredTeam = [
              desiredTeam[0] + (carrierTF[0] - desiredTeam[0]) * fraction,
              desiredTeam[1] + (carrierTF[1] - desiredTeam[1]) * fraction
            ];
          } else if (followRank === 1 && defenderFollow.handoff && t >= cover.delay) {
            const receiverPoint = receiver ? b[receiver[0]]?.[+receiver.slice(1)] : ballAtTick;
            const receiverTF = pointTeamFrame(team, receiverPoint || carrierPoint, !!sampleFrame.sw);
            desiredTeam = [
              carrierTF[0] + (receiverTF[0] - carrierTF[0]) * cover.lanePosition,
              carrierTF[1] + (receiverTF[1] - carrierTF[1]) * cover.lanePosition
            ];
          }
        } else if (t > followTime && t < followTime + defenderFollow.cooldown) {
          desiredTeam = [zone.anchor.u, zone.anchor.d];
        }
      } else if (carrierTeam && carrierTeam !== team && !hasScriptedTravel) {
        desiredTeam[0] = 34 + (desiredTeam[0] - 34) * (1 - compact.widthCompression) +
          (carrierTF[0] - 34) * compact.lineShiftFactor;
        const halfSpacing = (compact.lineSpacing[0] + compact.lineSpacing[1]) / 2;
        desiredTeam[1] = zone.anchor.d + clamp(desiredTeam[1] - zone.anchor.d, -halfSpacing, halfSpacing);
      }
      if (supportIds.includes(id) && supportRun.leadTime > 0 && supportRun.onlyZoneTarget) {
        desiredTeam[1] += Math.min(supportRun.leadTime * 2, Math.max(0, zone.d[1] - desiredTeam[1]));
      }
      const nearbyThreat = carrierTeam === team && role !== 'GK' && ids.some((opponentId) =>
        opponentId[0] !== team && roleOf(D, opponentId) !== 'GK' &&
        dist(carrierPoint, a[opponentId[0]]?.[+opponentId.slice(1)] || b[opponentId[0]]?.[+opponentId.slice(1)] || [0, 0]) <= settings.attackerThreatRadius
      );
      if (id === carrierId && nearbyThreat && t >= settings.attackerReactionSeconds &&
          t <= settings.attackerReactionSeconds + settings.attackerCarrySeconds) {
        const carryProgress = (t - settings.attackerReactionSeconds) / settings.attackerCarrySeconds;
        desiredTeam[1] += Math.min(settings.passMaxDistance * 0.2, 6) * carryProgress;
      }
      if (offsideLine.enabled && carrierTeam === team && role !== 'GK') {
        const defenderDepths = D.teams[team === 'A' ? 'B' : 'A']?.players
          ?.map((candidate, candidateIndex) => String(candidate.role || '').toUpperCase() === 'GK'
            ? null
            : pointTeamFrame(team, D.kfs[startIndex]?.[team === 'A' ? 'B' : 'A']?.[candidateIndex] || [34, 52.5], !!sampleFrame.sw)[1])
          .filter(Number.isFinite) || [];
        if (defenderDepths.length) desiredTeam[1] = Math.min(desiredTeam[1], Math.max(...defenderDepths) - offsideLine.depthTolerance);
      }
      if (setPieceFrame && carrierTeam === team && !setPiece.allowExtendedZone) {
        desiredTeam[1] = Math.min(desiredTeam[1], setPiece.cornerDepth);
      }
      if (!hasScriptedTravel && !pinned) {
        const wander = Math.min(settings.roamRadius[role] ?? settings.idleWanderRadius, settings.idleWanderRadius) * 0.1;
        const absoluteTime = Math.min(a.t + t, b.t);
        desiredTeam[0] += Math.sin(idlePhase + absoluteTime * 0.55) * wander;
        desiredTeam[1] += Math.cos(idlePhase + absoluteTime * 0.43) * wander;
      }
      let target = manual
        ? [
          scriptedStart[0] + (scriptedEnd[0] - scriptedStart[0]) * u,
          scriptedStart[1] + (scriptedEnd[1] - scriptedStart[1]) * u
        ]
        : allowOutsideZone
          ? pointWorld(team, desiredTeam, !!sampleFrame.sw)
          : pointWorld(team, projectIntoZone(zone, desiredTeam), !!sampleFrame.sw);
      if (!hasScriptedTravel && !allowOutsideZone) {
        const radius = Math.min(settings.roamRadius[role] ?? 7, 7);
        const offsetX = target[0] - roleHome[0], offsetY = target[1] - roleHome[1];
        const offset = Math.hypot(offsetX, offsetY);
        if (offset > radius && offset > 0) {
          target = [
            roleHome[0] + offsetX * radius / offset,
            roleHome[1] + offsetY * radius / offset
          ];
        }
      }
      const returning = !hasScriptedTravel && !pinned && !allowOutsideZone;
      if (returning) {
        const recoveryBlend = 1 - Math.exp(-stepDt / recovery.returnTimeConstant);
        target = [
          position[0] + (target[0] - position[0]) * recoveryBlend,
          position[1] + (target[1] - position[1]) * recoveryBlend
        ];
      }
      const speed = role === 'GK' ? maxSpeed.GK : Math.min(maxSpeed.outfield, settings.maxSpeed);
      const maxStep = speed * (returning ? recovery.returnSpeedFraction : 1) * stepDt;
      const dx = target[0] - position[0], dy = target[1] - position[1];
      const step = Math.hypot(dx, dy);
      const bounded = step > maxStep && step > 0
        ? [position[0] + dx / step * maxStep, position[1] + dy / step * maxStep]
        : target;
      position = manual
        ? n === count - 1 ? scriptedEnd : bounded
        : allowOutsideZone
          ? bounded
        : pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, bounded, !!sampleFrame.sw)), !!sampleFrame.sw);
      samples.push([...position]);
    }
    players[id] = { samples };
  });

  const ballSamples = [];
  const possessionChanges = initialHolder !== receiver;
  const flightStart = possessionChanges ? Math.max(0, Math.floor(count * 0.35)) : -1;
  const flightEnd = possessionChanges ? count - 1 : -1;
  const holderSamples = [];
  const from = initialHolder ? (a[initialHolder[0]]?.[+initialHolder.slice(1)] || ball) : ball;
  const to = receiver ? (b[receiver[0]]?.[+receiver.slice(1)] || from) : (b.ball || from);
  const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy) || 1;
  const flightStartPoint = initialHolder
    ? [from[0] + dx / length * 0.8, from[1] + dy / length * 0.8]
    : [...from];
  const flightEndPoint = receiver
    ? [to[0] - dx / length * 0.8, to[1] - dy / length * 0.8]
    : [...to];
  const forced = a.specials?.[initialHolder] || b.specials?.[initialHolder];
  const forcedType = forced?.type;
  const hasNearbyDefenderAt = (time) => {
    if (!initialHolder) return false;
    const sample = Math.min(count - 1, sampleIndexAt(time));
    const carrier = players[initialHolder]?.samples[sample];
    return !!carrier && ids.some((id) =>
      id[0] !== initialHolder[0] &&
      roleOf(D, id).startsWith('DEF') &&
      players[id]?.samples[sample] &&
      dist(carrier, players[id].samples[sample]) <= settings.attackerThreatRadius
    );
  };
  const spinStart = clamp(+forced?.start || 0, 0, duration);
  const spinDuration = clamp(+forced?.duration || 1.2, 0.2, duration);
  if (initialHolder && forcedType === 'spin' && hasNearbyDefenderAt(spinStart)) {
    specialEvents.push({
      type: 'spin',
      playerId: initialHolder,
      t: a.t + spinStart,
      duration: spinDuration,
      revolutions: Math.max(1, +forced.revolutions || 2),
      dir: forced.dir || 'forward',
      vfx: forced.vfx !== false,
      vfxIntensity: settings.spinVfxIntensity,
      sound: forced.sound !== false
    });
  } else if (initialHolder &&
      (forcedType === 'auto' || settings.spinEnabled && rng() < settings.spinProbability)) {
    const autoDuration = settings.spinMinDuration + rng() * Math.max(0, settings.spinMaxDuration - settings.spinMinDuration);
    const start = Math.min(duration - autoDuration, duration * 0.15);
    if (hasNearbyDefenderAt(Math.max(0, start))) {
      specialEvents.push({
        type: 'spin',
        playerId: initialHolder,
        t: a.t + Math.max(0, start),
        duration: Math.min(duration, autoDuration),
        revolutions: Math.max(1, +forced?.revolutions || 2),
        dir: 'forward',
        vfx: true,
        vfxIntensity: settings.spinVfxIntensity,
        sound: settings.spinSound
      });
    }
  }

  for (let n = 0; n < count; n++) {
    if (possessionChanges && n >= flightStart) {
      const u = (n - flightStart) / Math.max(1, flightEnd - flightStart);
      ball = [
        flightStartPoint[0] + (flightEndPoint[0] - flightStartPoint[0]) * u,
        flightStartPoint[1] + (flightEndPoint[1] - flightStartPoint[1]) * u
      ];
      holder = n >= flightEnd ? receiver : null;
    } else if (initialHolder) {
      ball = [...(players[initialHolder]?.samples[n] || from)];
      holder = initialHolder;
    } else {
      const u = n / Math.max(1, count - 1);
      ball = [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u];
      holder = receiver && n >= count - 1 ? receiver : null;
    }
    ballSamples.push([...ball]);
    holderSamples.push(holder);
  }

  const result = { start: a.t, end: b.t, duration, sampleTimes, players, ball: ballSamples, holder: receiver, holderSamples, possession: [], specialEvents };
  const staleCacheKey = projectCache.segments.get(segmentKey);
  if (staleCacheKey && staleCacheKey !== cacheKey) projectCache.tracks.delete(staleCacheKey);
  projectCache.segments.set(segmentKey, cacheKey);
  projectCache.tracks.set(cacheKey, result);
  return result;
}

export function bakeSegment(D, startIndex, endIndex) {
  for (let index = 0; index < startIndex; index++) bakeSegmentCore(D, index, index + 1);
  return bakeSegmentCore(D, startIndex, endIndex);
}

function cachedSegment(D, startIndex, endIndex) {
  const projectCache = cache.get(D);
  const key = projectCache?.segments.get(`${startIndex}:${endIndex}`);
  return key ? projectCache.tracks.get(key) || null : null;
}

function roleAnchor(D, id, a, b, fallback) {
  const team = id[0], index = +id.slice(1);
  const candidates = (D.kfs || []).filter((frame) =>
    frame.sw === a.sw && !frame.preset && !frame.reset && !frame.subs?.length &&
    !frame.htSubs?.length && frame.isolation !== 'substitution' &&
    Array.isArray(frame[team]?.[index]) && frame[team][index][1] >= 0 &&
    !frame.manual?.players?.includes(id)
  );
  const point = candidates[0]?.[team]?.[index];
  return point ? [...point] : [...fallback];
}

export function bakeAllTracks(D) {
  const tracks = [];
  for (let i = 0; i < (D.kfs?.length || 0) - 1; i++) tracks.push(bakeSegment(D, i, i + 1));
  return tracks;
}

export function getBakedPosition(D, id, t) {
  return getBakedState(D, id, t)?.position || null;
}

export function getBakedState(D, id, t) {
  const kfs = D.kfs || [];
  if (!kfs.length || t < kfs[0].t || kfs.length < 2) return null;
  let index = 0;
  while (index < kfs.length - 2 && t >= kfs[index + 1].t) index++;
  if (t >= kfs.at(-1).t) index = kfs.length - 2;
  const track = cachedSegment(D, index, index + 1) || bakeSegment(D, index, index + 1);
  if (!track) return null;
  const elapsed = Math.max(0, Math.min(track.duration, t - track.start));
  let n = 0;
  while (n < track.sampleTimes.length - 2 && track.sampleTimes[n + 1] <= elapsed) n++;
  const nextTime = track.sampleTimes[Math.min(n + 1, track.sampleTimes.length - 1)];
  const sampleFraction = (elapsed - track.sampleTimes[n]) / Math.max(1e-9, nextTime - track.sampleTimes[n]);
  const samples = id === 'ball' ? track.ball : track.players[id]?.samples;
  const current = samples?.[n];
  const next = samples?.[Math.min(n + 1, samples.length - 1)] || current;
  const position = current && next
    ? [current[0] + (next[0] - current[0]) * sampleFraction, current[1] + (next[1] - current[1]) * sampleFraction]
    : null;
  return {
    position,
    holder: track.holderSamples[sampleFraction >= 0.5 ? Math.min(n + 1, track.holderSamples.length - 1) : n] || null,
    track,
    sampleIndex: n,
    frame: kfs[index]
  };
}

export function getBakedSpecialAt(D, t, playerId = null) {
  const kfs = D.kfs || [];
  let index = 0;
  while (index < kfs.length - 1 && t >= kfs[index + 1].t) index++;
  const track = index < kfs.length - 1
    ? cachedSegment(D, index, index + 1) || bakeSegment(D, index, index + 1)
    : null;
  return track?.specialEvents.find((event) =>
    (!playerId || event.playerId === playerId) &&
    t >= event.t && t <= event.t + event.duration
  ) || null;
}

export function specialMovesInRange(D, start, end) {
  const output = [];
  bakeAllTracks(D).forEach((track) => {
    track.specialEvents.forEach((event) => {
      if (event.t >= start && event.t <= end) output.push(event);
    });
  });
  return output;
}
