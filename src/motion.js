import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from './roleZones.js';
import { limitSpeed } from './movementEngine.js';

export const MAX_PLAYER_SPEED = 8;
const SAMPLE_RATE = 30;
const cache = new WeakMap();
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerpPoint = (a, b, amount) => [
  a[0] + (b[0] - a[0]) * amount,
  a[1] + (b[1] - a[1]) * amount
];

function routePosition(route, amount) {
  const scaled = amount * (route.length - 1);
  const low = Math.min(route.length - 2, Math.floor(scaled));
  return lerpPoint(route[low], route[low + 1], scaled - low);
}

function movementRoute(movement, start, end) {
  if (!movement) return [start, end];
  const waypoints = Array.isArray(movement.waypoints)
    ? movement.waypoints.map((waypoint) => Array.isArray(waypoint) ? waypoint : [waypoint.x, waypoint.y])
    : [];
  return [movement.start || start, ...waypoints, movement.end || end];
}

function isGoalExempt(frame, id) {
  return frame?.zoneExempt?.[id] === 'goal-involvement';
}

function projectPlayer(D, frame, team, index, point, sw, exempt) {
  if (exempt || point?.[1] < 0 || point?.[1] > 105 || point?.[0] < 0 || point?.[0] > 68) return [...point];
  const player = D.teams?.[team]?.players?.[index];
  if (!player) return [...point];
  const zone = zoneFor(player, team, D.teams[team].formation, sw);
  return pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, sw)), sw);
}

function segmentKey(a, b) {
  return JSON.stringify([a, b]);
}

function bakeSegmentCore(D, startIndex, endIndex) {
  const a = D.kfs?.[startIndex], b = D.kfs?.[endIndex];
  if (!a || !b) return null;
  let projectCache = cache.get(D);
  if (!projectCache) {
    projectCache = new Map();
    cache.set(D, projectCache);
  }
  const key = `${startIndex}:${endIndex}:${segmentKey(a, b)}`;
  if (projectCache.has(key)) return projectCache.get(key);
  const duration = Math.max(1 / SAMPLE_RATE, b.t - a.t);
  const count = Math.max(2, Math.ceil(duration * SAMPLE_RATE) + 1);
  const sampleTimes = Array.from({ length: count }, (_, index) =>
    index === count - 1 ? duration : Math.min(duration, index / SAMPLE_RATE)
  );
  const players = {};
  const holderSamples = [];
  const ballSamples = [];
  const ids = ['A', 'B'].flatMap((team) =>
    (D.teams?.[team]?.players || []).map((_, index) => `${team}${index}`)
  );
  const previousTrack = startIndex > 0 && !a.instant && !a.reset
    ? bakeSegmentCore(D, startIndex - 1, startIndex)
    : null;
  const specialEvents = [];

  ids.forEach((id) => {
    const team = id[0], index = Number(id.slice(1));
    const start = previousTrack?.players[id]?.samples.at(-1) ||
      a[team]?.[index] || b[team]?.[index] || [34, 52.5];
    const end = b[team]?.[index] || start;
    const movement = b.movements?.[id] || a.movements?.[id];
    const route = movementRoute(movement, start, end);
    const exemption = isGoalExempt(a, id) || isGoalExempt(b, id);
    const bypassLimit = !!(a.instant || b.instant || a.reset || b.reset ||
      movement?.type === 'benchExit' || movement?.type === 'benchEntry');
    let position = [...start];
    const samples = sampleTimes.map((elapsed, sampleIndex) => {
      const progress = elapsed / duration;
      const raw = routePosition(route, progress);
      const orientation = progress >= 1 ? !!b.sw : !!a.sw;
      const projected = projectPlayer(D, progress >= 1 ? b : a, team, index, raw, orientation, exemption);
      if (sampleIndex > 0 && !bypassLimit) {
        const dt = elapsed - sampleTimes[sampleIndex - 1];
        position = limitSpeed(position, projected, String(D.teams[team].players[index]?.role || '').toUpperCase() === 'GK' ? 5 : 8, dt);
      } else {
        position = [...projected];
      }
      return [...position];
    });
    players[id] = { samples };
    const specials = { ...(a.specials?.[id] ? { [id]: a.specials[id] } : {}), ...(b.specials?.[id] ? { [id]: b.specials[id] } : {}) };
    const special = specials[id];
    if (special?.type === 'spin') {
      specialEvents.push({
        playerId: id,
        t: (b.specials?.[id] ? b.t : a.t) + Number(special.start || 0),
        duration: Math.max(0.1, Number(special.duration || 1.2)),
        revolutions: Math.max(1, Number(special.revolutions || 2)),
        dir: special.dir || 'forward',
        vfx: special.vfx !== false,
        sound: special.sound !== false
      });
    }
  });

  for (let index = 0; index < count; index++) {
    const amount = sampleTimes[index] / duration;
    const holder = amount >= 1 ? b.hold || null : a.hold || null;
    holderSamples.push(holder);
    if (holder && players[holder]) {
      ballSamples.push([...players[holder].samples[index]]);
      continue;
    }
    const from = a.ball || [34, 52.5];
    const to = b.ball || from;
    const route = movementRoute(b.ballMovement || a.ballMovement, from, to);
    ballSamples.push(routePosition(route, amount));
  }

  const result = {
    start: a.t, end: b.t, duration, sampleTimes, players,
    ball: ballSamples, holder: b.hold || a.hold || null, holderSamples,
    possession: [], specialEvents, frame: a
  };
  projectCache.set(key, result);
  return result;
}

export function bakeSegment(D, startIndex, endIndex) {
  return bakeSegmentCore(D, startIndex, endIndex);
}

export function bakeAllTracks(D) {
  const tracks = [];
  for (let index = 0; index < (D.kfs?.length || 0) - 1; index++) {
    tracks.push(bakeSegment(D, index, index + 1));
  }
  return tracks;
}

function sampleTrack(track, samples, t) {
  if (!track || !samples?.length) return null;
  const elapsed = Math.max(0, Math.min(track.duration, t - track.start));
  let index = 0;
  while (index < track.sampleTimes.length - 2 && track.sampleTimes[index + 1] < elapsed) index++;
  const nextIndex = Math.min(index + 1, track.sampleTimes.length - 1);
  const span = track.sampleTimes[nextIndex] - track.sampleTimes[index];
  const blend = span > 0 ? (elapsed - track.sampleTimes[index]) / span : 0;
  return lerpPoint(samples[index], samples[nextIndex] || samples[index], blend);
}

export function getBakedPosition(D, id, t) {
  return getBakedState(D, id, t)?.position || null;
}

export function getBakedState(D, id, t) {
  const keyframes = D.kfs || [];
  if (keyframes.length < 2 || t < keyframes[0].t) return null;
  let index = 0;
  while (index < keyframes.length - 2 && t >= keyframes[index + 1].t) index++;
  const track = bakeSegment(D, index, index + 1);
  const samples = id === 'ball' ? track?.ball : track?.players[id]?.samples;
  const position = sampleTrack(track, samples, t);
  if (!position) return null;
  const sampleIndex = Math.min(track.sampleTimes.length - 1,
    Math.max(0, track.sampleTimes.findIndex((time) => time >= t - track.start)));
  return {
    position,
    holder: track.holderSamples[sampleIndex] || null,
    track,
    sampleIndex,
    frame: track.frame
  };
}

export function getBakedSpecialAt(D, t, playerId = null) {
  const keyframes = D.kfs || [];
  let index = 0;
  while (index < keyframes.length - 2 && t >= keyframes[index + 1].t) index++;
  return bakeSegment(D, index, index + 1)?.specialEvents.find((event) =>
    (!playerId || event.playerId === playerId) && t >= event.t && t <= event.t + event.duration
  ) || null;
}

export function specialMovesInRange(D, start, end) {
  return bakeAllTracks(D).flatMap((track) =>
    track.specialEvents.filter((event) => event.t >= start && event.t <= end)
  );
}
