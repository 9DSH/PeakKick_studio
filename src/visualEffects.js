import { VISUAL_ZONES } from './visualZones.js';

export const VISUAL_DEFAULTS = Object.freeze({
  enabled: true,
  photographers: Object.freeze({ enabled: true, frequency: 2.5, intensity: 0.8, size: 1 }),
  crowd: Object.freeze({ enabled: true, frequency: 8, intensity: 0.55, size: 1 }),
  goalBoost: Object.freeze({ enabled: true, multiplier: 4, durationSeconds: 8 }),
  previewInEditor: true
});

export const MAX_FLASH_EVENTS = 4000;
const MAX_ACTIVE_FLASHES = 80;
const PHOTO_DECAY = 0.28;
const CROWD_DECAY = 0.15;
const FLASH_ATTACK = 0.03;
const SCOREBOARD_CLEARANCE = 410;
const CROWD_EMITTERS = 24;
const MAX_GENERATED_EVENTS = MAX_FLASH_EVENTS * 32;

let cachedScheduleKey = '';
let cachedSchedule = [];
const pointCache = new Map();
const sprites = {};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function numberOr(value, fallback, min, max) {
  const parsed = Number(value);
  return clamp(Number.isFinite(parsed) ? parsed : fallback, min, max);
}

function normalizeGroup(input, defaults, frequencyMax) {
  const group = input && typeof input === 'object' ? input : {};
  return {
    enabled: group.enabled !== false,
    frequency: numberOr(group.frequency, defaults.frequency, 0, frequencyMax),
    intensity: numberOr(group.intensity, defaults.intensity, 0, 1),
    size: numberOr(group.size, defaults.size, 0.5, 2)
  };
}

export function normalizeVisualSettings(meta) {
  const source = meta?.visual && typeof meta.visual === 'object' ? meta.visual : {};
  const boost = source.goalBoost && typeof source.goalBoost === 'object' ? source.goalBoost : {};
  return {
    enabled: source.enabled !== false,
    photographers: normalizeGroup(source.photographers, VISUAL_DEFAULTS.photographers, 12),
    crowd: normalizeGroup(source.crowd, VISUAL_DEFAULTS.crowd, 40),
    goalBoost: {
      enabled: boost.enabled !== false,
      multiplier: numberOr(boost.multiplier, VISUAL_DEFAULTS.goalBoost.multiplier, 1, 10),
      durationSeconds: numberOr(boost.durationSeconds, VISUAL_DEFAULTS.goalBoost.durationSeconds, 1, 30)
    },
    previewInEditor: source.previewInEditor !== false
  };
}

function hash32(value) {
  let hash = 2166136261;
  const text = String(value);
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash += hash << 13;
  hash ^= hash >>> 7;
  hash += hash << 3;
  hash ^= hash >>> 17;
  hash += hash << 5;
  return hash >>> 0;
}

function random01(seed) {
  return hash32(seed) / 4294967296;
}

function goalTimes(D) {
  const times = (D.kfs || []).filter((frame) => {
    const outcome = String(frame.outcome || frame.preset?.params?.outcome || '').toLowerCase();
    if (['miss', 'missed', 'saved', 'save', 'wide', 'post'].includes(outcome)) return false;
    return !!frame.goalFor || String(frame.comment?.type || '').toLowerCase() === 'goal';
  }).map((frame) => Number(frame.t)).filter((time) => Number.isFinite(time) && time >= 0).sort((a, b) => a - b);
  const unique = [];
  for (const time of times) {
    if (!unique.length || time - unique.at(-1) >= 1) unique.push(time);
  }
  return unique;
}

function goalEnvelope(elapsed, duration) {
  if (elapsed < 0 || elapsed >= duration) return 0;
  if (elapsed < 0.3) return elapsed / 0.3;
  const holdEnd = Math.min(0.85, duration * 0.45);
  if (elapsed <= holdEnd) return 1;
  const progress = (elapsed - holdEnd) / Math.max(0.001, duration - holdEnd);
  return 1 - progress * progress * (3 - 2 * progress);
}

function boostAt(time, goalTimesList, settings) {
  if (!settings.goalBoost.enabled) return 1;
  let envelope = 0;
  for (const goalTime of goalTimesList) {
    if (goalTime > time) break;
    envelope = Math.max(envelope, goalEnvelope(time - goalTime, settings.goalBoost.durationSeconds));
  }
  return 1 + (settings.goalBoost.multiplier - 1) * envelope;
}

function scheduleKey(D, settings, goals, length) {
  return JSON.stringify({ settings, goals, length });
}

function emitterEvents(kind, frequency, emitters, length, goals, settings, seed, result) {
  if (!emitters || frequency <= 0) return;
  const rate = frequency / emitters;
  const baseGap = 1 / rate;
  for (let emitter = 0; emitter < emitters && result.length < MAX_GENERATED_EVENTS; emitter++) {
    let time = 0;
    let count = 0;
    while (time < length && result.length < MAX_GENERATED_EVENTS) {
      const eventSeed = hash32(`${seed}:${emitter}:${count}`);
      let hazard = baseGap * (0.4 + random01(eventSeed) * 1.2);
      let cursor = time;
      let found = false;
      while (cursor < length) {
        const step = Math.min(0.05, length - cursor);
        const rateBoost = boostAt(cursor + step / 2, goals, settings);
        const stepHazard = step * rateBoost;
        if (stepHazard >= hazard) {
          time = cursor + hazard / rateBoost;
          found = true;
          break;
        }
        hazard -= stepHazard;
        cursor += step;
      }
      if (!found || time > length) break;
      result.push({
        t: time,
        kind,
        emitter,
        seed: eventSeed,
        strength: 0.55 + random01(eventSeed ^ 0x9e3779b9) * 0.45
      });
      count++;
    }
  }
}

export function buildFlashSchedule(D, settingsArg = normalizeVisualSettings(D.meta)) {
  const settings = normalizeVisualSettings({ visual: settingsArg });
  const length = Math.max(0, Number(D.kfs?.at(-1)?.t) || 0);
  const goals = goalTimes(D);
  const key = scheduleKey(D, settings, goals, length);
  if (key === cachedScheduleKey) return cachedSchedule;

  cachedScheduleKey = key;
  pointCache.clear();
  const events = [];
  if (settings.enabled && length > 0) {
    emitterEvents('photo', settings.photographers.enabled ? settings.photographers.frequency : 0,
      VISUAL_ZONES.full.photographers.length, length, goals, settings, 'photo', events);
    emitterEvents('crowd', settings.crowd.enabled ? settings.crowd.frequency : 0,
      CROWD_EMITTERS, length, goals, settings, 'crowd', events);
  }
  events.sort((a, b) => a.t - b.t || a.kind.localeCompare(b.kind) || a.emitter - b.emitter);
  if (events.length > MAX_FLASH_EVENTS) {
    const stride = events.length / MAX_FLASH_EVENTS;
    cachedSchedule = Array.from({ length: MAX_FLASH_EVENTS }, (_, index) => events[Math.floor(index * stride)]);
  } else {
    cachedSchedule = events;
  }
  return cachedSchedule;
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    const crosses = yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function sourceToCanvas(point, v, helpers) {
  const x = point[0] * v.sx + v.offsetX;
  const y = point[1] * v.sy + v.offsetY;
  if (x < 0 || x >= helpers.W || y < SCOREBOARD_CLEARANCE || y >= helpers.H) return null;
  if (helpers.insideField(v, x, y)) return null;
  return [x, y];
}

function sourcePointForFlash(flash, field, v, helpers) {
  const zones = VISUAL_ZONES[field] || VISUAL_ZONES.full;
  if (flash.kind === 'photo') {
    return sourceToCanvas(zones.photographers[flash.emitter % zones.photographers.length], v, helpers);
  }
  const key = `${cachedScheduleKey}:${field}:${v.sx}:${v.sy}:${v.offsetX}:${v.offsetY}:${flash.seed}`;
  if (pointCache.has(key)) return pointCache.get(key);
  const polygons = zones.crowd;
  if (!polygons.length) return null;
  const start = hash32(flash.seed) % polygons.length;
  let selected = null;
  for (let zoneOffset = 0; zoneOffset < polygons.length && !selected; zoneOffset++) {
    const polygon = polygons[(start + zoneOffset) % polygons.length];
    const xs = polygon.map((point) => point[0]), ys = polygon.map((point) => point[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    for (let attempt = 0; attempt < 32; attempt++) {
      const seed = flash.seed + zoneOffset * 97 + attempt * 193;
      const point = [
        minX + random01(seed) * (maxX - minX),
        minY + random01(seed ^ 0x51ed270b) * (maxY - minY)
      ];
      if (!pointInPolygon(point[0], point[1], polygon)) continue;
      selected = sourceToCanvas(point, v, helpers);
      if (selected) break;
    }
  }
  if (pointCache.size > MAX_FLASH_EVENTS * 6) pointCache.clear();
  pointCache.set(key, selected);
  return selected;
}

export function getFlashCanvasPoint(flash, v, helpers) {
  return sourcePointForFlash(flash, v.field, v, helpers);
}

function flashSprite(kind) {
  if (sprites[kind]) return sprites[kind];
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const dimension = kind === 'photo' ? 128 : 64;
  canvas.width = dimension;
  canvas.height = dimension;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const center = dimension / 2;
  const radius = dimension * (kind === 'photo' ? 0.46 : 0.48);
  const glow = ctx.createRadialGradient(center, center, 0, center, center, radius);
  if (kind === 'photo') {
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.055, 'rgba(255,255,255,.98)');
    glow.addColorStop(0.18, 'rgba(210,238,255,.8)');
    glow.addColorStop(0.52, 'rgba(150,205,255,.22)');
    glow.addColorStop(1, 'rgba(110,175,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, dimension, dimension);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(center, 8);
    ctx.lineTo(center, dimension - 8);
    ctx.moveTo(8, center);
    ctx.lineTo(dimension - 8, center);
    ctx.stroke();
    ctx.restore();
  } else {
    glow.addColorStop(0, 'rgba(255,255,255,.95)');
    glow.addColorStop(0.16, 'rgba(220,240,255,.65)');
    glow.addColorStop(0.55, 'rgba(180,215,255,.16)');
    glow.addColorStop(1, 'rgba(180,215,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, dimension, dimension);
  }
  sprites[kind] = canvas;
  return canvas;
}

function activeFlashRange(schedule, time) {
  const earliest = time - PHOTO_DECAY;
  let low = 0, high = schedule.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (schedule[middle].t < earliest) low = middle + 1;
    else high = middle;
  }
  const start = low;
  while (low < schedule.length && schedule[low].t <= time) low++;
  return [start, low];
}

function isHalfTimeFade(D, time) {
  const halfTime = D.kfs?.find((frame) => frame.ph === 'HT');
  const secondHalf = halfTime && D.kfs.find((frame) => frame.ph === 'H2' && frame.t > halfTime.t);
  return !!secondHalf && time >= halfTime.t && time < secondHalf.t;
}

export function drawStadiumFlashes(ctx, D, v, time, edit, helpers) {
  const settings = normalizeVisualSettings(D.meta);
  if (!settings.enabled || (edit && !settings.previewInEditor) || (!edit && isHalfTimeFade(D, time))) return;
  const length = Math.max(0, Number(D.kfs?.at(-1)?.t) || 0);
  if (!length) return;
  const displayTime = edit
    ? (typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000) % length
    : time;
  const schedule = buildFlashSchedule(D, settings);
  const [start, end] = activeFlashRange(schedule, displayTime);
  if (start === end) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  let drawn = 0;
  for (let index = end - 1; index >= start && drawn < MAX_ACTIVE_FLASHES; index--) {
    const flash = schedule[index];
    const group = flash.kind === 'photo' ? settings.photographers : settings.crowd;
    if (!group.enabled || group.intensity <= 0) continue;
    const age = displayTime - flash.t;
    const decay = flash.kind === 'photo' ? PHOTO_DECAY : CROWD_DECAY;
    const attack = clamp(age / FLASH_ATTACK, 0, 1);
    const tail = clamp((decay - age) / (decay - FLASH_ATTACK), 0, 1);
    const alpha = attack * tail * tail * flash.strength * group.intensity;
    if (alpha <= 0) continue;
    const point = sourcePointForFlash(flash, v.field, v, helpers);
    if (!point) continue;
    const sprite = flashSprite(flash.kind);
    if (!sprite) continue;
    const [x, y] = point;
    const crowdDepth = flash.kind === 'crowd' ? 0.55 + 0.45 * (point[1] / helpers.H) : 1;
    const size = (flash.kind === 'photo' ? 132 : 48) * group.size * crowdDepth;
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
    drawn++;
  }
  ctx.restore();
}

export function drawVisualDebugZones(ctx, v) {
  const zones = VISUAL_ZONES[v.field] || VISUAL_ZONES.full;
  const [imageWidth, imageHeight] = zones.image;
  const project = ([x, y]) => [x * v.sx + v.offsetX, y * v.sy + v.offsetY];
  ctx.save();
  ctx.lineWidth = 2;
  zones.crowd.forEach((polygon) => {
    ctx.beginPath();
    polygon.forEach((point, index) => {
      const [x, y] = project(point);
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(0,220,255,.12)';
    ctx.strokeStyle = '#00dcff';
    ctx.fill();
    ctx.stroke();
  });
  zones.photographers.forEach((point) => {
    const [x, y] = project(point);
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#ff4ad8';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  });
  ctx.strokeStyle = 'rgba(255,255,255,.4)';
  ctx.strokeRect(v.offsetX, v.offsetY, imageWidth * v.sx, imageHeight * v.sy);
  ctx.restore();
}
