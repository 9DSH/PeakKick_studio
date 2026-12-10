import { attackerForField, depthOf, yAtDepth } from './orientation.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from './roleZones.js';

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
    const start = a.preset?.participants?.[id] != null;
    const end = b.preset?.participants?.[id] != null;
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

export function bakeSegment(D, startIndex, endIndex) {
  const kfs = D.kfs || [];
  const a = kfs[startIndex], b = kfs[endIndex];
  if (!a || !b) return null;
  let projectCache = cache.get(D);
  if (!projectCache) {
    projectCache = { segments: new Map(), tracks: new Map() };
    cache.set(D, projectCache);
  }
  const segmentKey = `${startIndex}:${endIndex}`;
  const cachedHash = projectCache.segments.get(segmentKey);
  if (cachedHash && projectCache.tracks.has(cachedHash)) return projectCache.tracks.get(cachedHash);
  const settings = normalizeMotionSettings(D.meta);
  const seed = seedFrom(D.match?.id || D.id || 'match', a.id ?? startIndex);
  const key = stableHash({
    segment: [startIndex, endIndex],
    start: [a.A, a.B, a.ball, a.hold],
    end: [b.A, b.B, b.ball, b.hold],
    specials: [a.specials, b.specials],
    players: ['A', 'B'].map((team) => D.teams?.[team]?.players?.map((player) => [player.role, player.grid])),
    settings,
    seed
  });
  const cacheKey = `${segmentKey}:${key}`;
  if (projectCache.tracks.has(cacheKey)) return projectCache.tracks.get(cacheKey);

  const dt = 1 / 30;
  const duration = Math.max(dt, b.t - a.t);
  const count = Math.ceil(duration / dt) + 1;
  const players = {};
  const ids = ['A', 'B'].flatMap((team) => (D.teams[team]?.players || []).map((_, i) => `${team}${i}`));
  const rng = mulberry32(seed);
  const specialEvents = [];
  const initialHolder = a.hold || null;
  const receiver = b.hold || null;
  let holder = initialHolder;
  let ball = [...(a.ball || [34, 52.5])];
  const needsPreviousTrack = startIndex > 0 && ids.some((id) => !isPinned(D, a, b, id));
  const previousTrack = needsPreviousTrack
    ? bakeSegment(D, startIndex - 1, startIndex)
    : null;

  ids.forEach((id) => {
    const team = id[0], playerIndex = +id.slice(1);
    const player = D.teams?.[team]?.players?.[playerIndex];
    const manual = a.manual?.players?.includes(id) || b.manual?.players?.includes(id);
    const projectForFrame = (point, frame) => {
      if (!point || manual || !player) return [...(point || [34, 52.5])];
      const zone = zoneFor(player, team, D.teams[team].formation, !!frame.sw);
      return pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, !!frame.sw)), !!frame.sw);
    };
    const scriptedStart = projectForFrame(a[team]?.[playerIndex], a);
    const scriptedEnd = projectForFrame(b[team]?.[playerIndex], b);
    const pinned = isPinned(D, a, b, id);
    const previousPosition = !pinned ? previousTrack?.players[id]?.samples.at(-1) : null;
    const start = previousPosition ? projectForFrame(previousPosition, a) : scriptedStart;
    const samples = [];
    let position = [...start];
    const phaseRng = mulberry32(seedFrom(D.match?.id || D.id, id));
    const wanderPhase = phaseRng() * Math.PI * 2;
    const role = roleOf(D, id);
    const radius = settings.roamRadius[role] ?? settings.idleWanderRadius;
    const roleHome = projectForFrame(roleAnchor(D, id, a, b, scriptedStart), a);
    const cameraField = a.field !== 'full' ? a.field : b.field !== 'full' ? b.field : 'full';
    const cameraSw = a.field !== 'full' ? !!a.sw : !!b.sw;
    const cameraTeam = cameraField === 'full' ? null : attackerForField(cameraField, cameraSw);
    const anchor = projectForFrame(teamCameraAnchor(D, id, role, roleHome, cameraTeam, cameraSw), a);
    for (let n = 0; n < count; n++) {
      const t = n * dt;
      const absoluteTime = a.t + t;
      const useEndOrientation = a.sw !== b.sw && t >= duration / 2;
      const sampleFrame = useEndOrientation ? b : a;
      let next;
      if (pinned) {
        const end = scriptedEnd;
        const u = clamp(t / duration, 0, 1);
        next = [start[0] + (end[0] - start[0]) * u, start[1] + (end[1] - start[1]) * u];
      } else {
        const waveX = Math.sin(wanderPhase + absoluteTime * 0.55);
        const waveY = Math.cos(wanderPhase * 0.7 + absoluteTime * 0.43);
        const wander = Math.min(radius, settings.idleWanderRadius);
        next = [
          anchor[0] + waveX * wander,
          anchor[1] + waveY * wander
        ];

        if (holder && holder[0] !== id[0]) {
          const carrier = holder;
          const carrierPos = a[carrier[0]]?.[+carrier.slice(1)];
          if (carrierPos && dist(next, carrierPos) < settings.defenderAttractRadius) {
            const strength = 1 - dist(next, carrierPos) / settings.defenderAttractRadius;
            next[0] += (carrierPos[0] - next[0]) * 0.18 * strength;
            next[1] += (carrierPos[1] - next[1]) * 0.18 * strength;
          }
        }

        const fromAnchor = dist(next, anchor);
        if (fromAnchor > radius && fromAnchor > 0) {
          next = [
            anchor[0] + (next[0] - anchor[0]) * radius / fromAnchor,
            anchor[1] + (next[1] - anchor[1]) * radius / fromAnchor
          ];
        }
        const maxStep = settings.maxSpeed * dt;
        const dx = next[0] - position[0], dy = next[1] - position[1];
        const step = Math.hypot(dx, dy);
        if (step > maxStep) next = [position[0] + dx / step * maxStep, position[1] + dy / step * maxStep];
        next = [clamp(next[0], 0, 68), clamp(next[1], 0, 105)];
      }
      next = projectForFrame(next, sampleFrame);
      position = next;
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
    const sample = Math.min(count - 1, Math.floor(time / dt));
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

  const result = { start: a.t, end: b.t, duration, players, ball: ballSamples, holder: receiver, holderSamples, possession: [], specialEvents };
  projectCache.segments.set(segmentKey, cacheKey);
  projectCache.tracks.set(cacheKey, result);
  return result;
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

function teamCameraAnchor(D, id, role, home, attackingTeam, sw) {
  if (!attackingTeam || id[0] !== attackingTeam || role === 'GK') return [...home];
  const depth = Math.max(55, depthOf(attackingTeam, home, sw));
  return [home[0], yAtDepth(attackingTeam, depth, sw)];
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
  if (!kfs.length || t < kfs[0].t || t > kfs.at(-1).t) return null;
  let index = 0;
  while (index < kfs.length - 1 && t >= kfs[index + 1].t) index++;
  if (index >= kfs.length - 1) return null;
  const track = bakeSegment(D, index, index + 1);
  if (!track) return null;
  const u = Math.max(0, Math.min(1, (t - track.start) / track.duration));
  const samplePosition = u * (track.ball.length - 1);
  const n = Math.floor(samplePosition);
  const sampleFraction = samplePosition - n;
  const samples = id === 'ball' ? track.ball : track.players[id]?.samples;
  const current = samples?.[n];
  const next = samples?.[Math.min(n + 1, samples.length - 1)] || current;
  const position = current && next
    ? [current[0] + (next[0] - current[0]) * sampleFraction, current[1] + (next[1] - current[1]) * sampleFraction]
    : null;
  return {
    position,
    holder: track.holderSamples[n] || null,
    track,
    sampleIndex: n,
    frame: kfs[index]
  };
}

export function getBakedSpecialAt(D, t, playerId = null) {
  const kfs = D.kfs || [];
  let index = 0;
  while (index < kfs.length - 1 && t >= kfs[index + 1].t) index++;
  const track = index < kfs.length - 1 ? bakeSegment(D, index, index + 1) : null;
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
