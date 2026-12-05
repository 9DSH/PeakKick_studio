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

const cache = new Map();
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
  if (a.manual?.players?.includes(id) || b.manual?.players?.includes(id)) return true;
  if (a.actor === id || b.actor === id) return true;
  if (a.preset || b.preset) {
    const start = a.preset?.participants?.[id] != null;
    const end = b.preset?.participants?.[id] != null;
    if (start || end) return true;
  }
  if (a.subs?.some((sub) => sub.o === id || sub.i === id) ||
      b.subs?.some((sub) => sub.o === id || sub.i === id)) return true;
  return false;
}

export function bakeSegment(D, startIndex, endIndex) {
  const kfs = D.kfs || [];
  const a = kfs[startIndex], b = kfs[endIndex];
  if (!a || !b) return null;
  const settings = normalizeMotionSettings(D.meta);
  const seed = seedFrom(D.match?.id || D.id || 'match', a.id ?? startIndex);
  const key = stableHash({
    segment: [startIndex, endIndex],
    start: [a.A, a.B, a.ball, a.hold],
    end: [b.A, b.B, b.ball, b.hold],
    settings,
    seed
  });
  if (cache.has(key)) return cache.get(key);

  const dt = 1 / 30;
  const duration = Math.max(dt, b.t - a.t);
  const count = Math.ceil(duration / dt) + 1;
  const players = {};
  const ids = ['A', 'B'].flatMap((team) => (D.teams[team]?.players || []).map((_, i) => `${team}${i}`));
  const rng = mulberry32(seed);
  const specialEvents = [];
  let holder = a.hold || null;
  let ball = holder ? [...(a[holder[0]]?.[+holder.slice(1)] || [34, 52.5])] : [...(a.ball || [34, 52.5])];

  ids.forEach((id) => {
    const start = a[id[0]]?.[+id.slice(1)] || [34, 52.5];
    const end = b[id[0]]?.[+id.slice(1)] || start;
    const pinned = isPinned(D, a, b, id);
    const samples = [];
    let position = [...start];
    const wanderPhase = rng() * Math.PI * 2;
    let threatStarted = -1;
    let carryElapsed = 0;
    const role = roleOf(D, id);
    const radius = settings.roamRadius[role] ?? settings.idleWanderRadius;
    for (let n = 0; n < count; n++) {
      const t = n * dt;
      const u = clamp(t / duration, 0, 1);
      let next;
      if (pinned) {
        next = [start[0] + (end[0] - start[0]) * u, start[1] + (end[1] - start[1]) * u];
      } else {
        const anchor = start;
        const waveX = Math.sin(wanderPhase + t * 0.55 + id.charCodeAt(0) * 0.1);
        const waveY = Math.cos(wanderPhase * 0.7 + t * 0.43 + id.charCodeAt(1) * 0.1);
        const wander = settings.idleWanderRadius + Math.min(radius, settings.idleWanderRadius);
        next = [
          anchor[0] + waveX * wander,
          anchor[1] + waveY * wander
        ];

        if (holder && holder[0] !== id[0]) {
          const carrier = holder;
          const carrierPos = positionForCarrier(a, carrier, u);
          if (dist(next, carrierPos) < settings.defenderAttractRadius && carrierPos) {
            const strength = 1 - dist(next, carrierPos) / settings.defenderAttractRadius;
            threatStarted = threatStarted < 0 ? t : threatStarted;
            if (t - threatStarted >= settings.attackerReactionSeconds) {
              next[0] += (next[0] - carrierPos[0]) * 0.35 * strength;
            } else {
              next[0] += (carrierPos[0] - next[0]) * 0.25 * strength;
            }
          }
        }

        const maxStep = settings.maxSpeed * dt;
        const dx = next[0] - position[0], dy = next[1] - position[1];
        const step = Math.hypot(dx, dy);
        if (step > maxStep) next = [position[0] + dx / step * maxStep, position[1] + dy / step * maxStep];
        next = [clamp(next[0], 0, 68), clamp(next[1], 0, 105)];
      }
      position = next;
      samples.push([...position]);
    }
    players[id] = { samples };
  });

  const ballSamples = [];
  const passAt = b.hold && holder && b.hold !== holder ? settings.attackerCarrySeconds : null;
  const passStartIndex = passAt == null ? -1 : clamp(Math.floor(passAt * 30), 0, count - 1);
  let receiver = b.hold || holder;
  for (let n = 0; n < count; n++) {
    const t = n * dt;
    if (holder) {
      const point = players[holder]?.samples[n] || ball;
      if (n >= passStartIndex && passStartIndex >= 0 && receiver && receiver !== holder) {
        const receiverPoint = players[receiver]?.samples[n] || point;
        const flightU = clamp((n - passStartIndex) / Math.max(1, count - passStartIndex), 0, 1);
        const start = players[holder]?.samples[passStartIndex] || point;
        ball = [
          start[0] + (receiverPoint[0] - start[0]) * flightU,
          start[1] + (receiverPoint[1] - start[1]) * flightU
        ];
        if (flightU >= 1) holder = receiver;
      } else {
        ball = [...point];
      }
    } else if (!holder && ball) {
      const eligible = ids
        .map((id) => ({ id, point: players[id]?.samples[n] }))
        .filter((item) => item.point)
        .sort((left, right) => dist(left.point, ball) - dist(right.point, ball))[0];
      if (eligible && dist(eligible.point, ball) <= 5) holder = eligible.id;
    }
    ballSamples.push([...ball]);

    const carrierSpecial = b.specials?.[holder];
    if (holder && carrierSpecial?.type === 'spin') {
      const local = carrierSpecial.start ?? 0;
      const end = local + (carrierSpecial.duration ?? 1.2);
      if (t >= local && t <= end) {
        specialEvents.push({ type: 'spin', playerId: holder, t: a.t + t, duration: end - local, dir: carrierSpecial.dir || 'forward', vfx: carrierSpecial.vfx !== false, sound: carrierSpecial.sound !== false });
      }
    } else if (holder && settings.spinEnabled && rng() < settings.spinProbability * dt) {
      const duration = settings.spinMinDuration + rng() * Math.max(0, settings.spinMaxDuration - settings.spinMinDuration);
      specialEvents.push({ type: 'spin', playerId: holder, t: a.t + t, duration, dir: 'forward', vfx: true, sound: settings.spinSound });
    }
  }

  const result = { start: a.t, end: b.t, duration, players, ball: ballSamples, holder: receiver, possession: [], specialEvents };
  cache.set(key, result);
  return result;
}

function positionForCarrier(frame, holder, u) {
  const point = frame[holder[0]]?.[+holder.slice(1)];
  return point ? [...point] : [34, 52.5];
}

export function bakeAllTracks(D) {
  const tracks = [];
  for (let i = 0; i < (D.kfs?.length || 0) - 1; i++) tracks.push(bakeSegment(D, i, i + 1));
  return tracks;
}

export function getBakedPosition(D, id, t) {
  const kfs = D.kfs || [];
  if (!kfs.length || t < kfs[0].t || t > kfs.at(-1).t) return null;
  let index = 0;
  while (index < kfs.length - 1 && t >= kfs[index + 1].t) index++;
  if (index >= kfs.length - 1) return null;
  const track = bakeSegment(D, index, index + 1);
  if (!track) return null;
  const u = Math.max(0, Math.min(1, (t - track.start) / track.duration));
  const n = Math.round(u * (track.ball.length - 1));
  if (id === 'ball') return track.ball[n] || null;
  return track.players[id]?.samples[n] || null;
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
