// Pure logic: data model, camera views, interpolation, canvas drawing. No React in here.
// WORLD COORDINATES (metres): x 0-68 across, y 0-105 along the pitch. HOME goal is at y=0, AWAY goal is at y=105. Home attacks up (y=105), Away attacks down (y=0).
// Team keys: A = Home, B = Away.
import { VIEW_CALIBRATION } from './viewCalibration.js';
import { attackDir, depthOf, frameSw, mirrorBallPoint, mirrorPoint } from './orientation.js';
import { normalizeSoundSettings } from './sound.js';
import { drawStadiumFlashes, drawVisualDebugZones, normalizeVisualSettings } from './visualEffects.js';
import { getBakedPosition, getBakedSpecialAt, getBakedState } from './motion.js';
import { isInZone, pointTeamFrame, pointWorld, projectIntoZone, roleClass, zoneFor } from './roleZones.js';
import { roleLeash, roleReactionExitRadius, roleReactionRadius } from './rules/matchRules.js';
import { cumulativeXg, getOfficialXg } from './overlays/stats.js';
import { normalizeOverlaySettings } from './overlays/overlaySettings.js';
import { drawNotifications } from './overlays/notifications.js';
import { drawSpotlights } from './overlays/spotlights.js';
import { statsAt } from './overlays/matchStats.js';

export const W = 1080, H = 1920, HOLD_ANGLE = 45, HOLD_GAP = 3;
export const SIDE = 50;            // gap left and right of the field (px)
export const BOTTOM_GAP = 50;      // gap under the field (px). Raise it to keep the field clear of the YouTube Shorts UI
export const FIELD_TOP = 530;      // anchor below the compacted header overlay
export const FIELD_BOTTOM = H - BOTTOM_GAP;
export const RIGHT_BENCH_POINT = [65.5, 52.5];
export const TEAM_LAYOUT_DEFAULTS = {
  A: { badge: { x: 180, y: 120, size: 170 }, name: { x: 180, y: 132, size: 28 } },
  B: { badge: { x: 890, y: 120, size: 170 }, name: { x: 890, y: 132, size: 28 } }
};
const benchPosition = (team, n = 0) =>
  [RIGHT_BENCH_POINT[0], RIGHT_BENCH_POINT[1] + (team === 'A' ? 1 : -1) * (4 + 3 * n)];
export const cl = (v, a, b) => Math.max(a, Math.min(b, v));
export function copyKeyframeState(source, destination) {
  const mirror = frameSw(source) !== frameSw(destination);
  const copyPositions = (team) => structuredClone(source[team]).map((q) =>
    mirror ? mirrorPoint(q) : q
  );
  const copied = {
    ...destination,
    A: copyPositions('A'),
    B: copyPositions('B'),
    ball: mirror ? mirrorBallPoint(source.ball) : structuredClone(source.ball),
    hold: source.hold ?? null,
    movements: {},
    manual: {
      ...(destination.manual || {}),
      modified: true,
      source: 'manual',
      players: [...new Set([
        ...(destination.manual?.players || []),
        ...source.A.map((_, index) => `A${index}`),
        ...source.B.map((_, index) => `B${index}`)
      ])]
    }
  };
  ['hidden', 'visiblePlayers'].forEach((key) => {
    if (Array.isArray(source[key])) copied[key] = [...source[key]];
    else delete copied[key];
  });
  if (Array.isArray(source.manual?.players)) {
    copied.manual.players = [...source.manual.players];
  } else {
    delete copied.manual.players;
  }
  return copied;
}

export function updateManualMovementPaths(project, frameIndex, id, position) {
  if (!project?.kfs || !/^([AB])(\d+)$/.test(id || '')) return;
  const current = project.kfs[frameIndex];
  if (!current) return;
  const team = id[0];
  const [x, y] = position;
  current[team][Number(id.slice(1))] = [x, y];
  current.manual = {
    ...(current.manual || {}),
    modified: true,
    source: 'manual',
    players: [...new Set([...(current.manual?.players || []), id])]
  };
  const previous = project.kfs[frameIndex - 1];
  if (previous) {
    const start = previous[team]?.[Number(id.slice(1))] || position;
    const movement = current.movements?.[id] || {};
    current.movements = current.movements || {};
    current.movements[id] = {
      ...movement,
      start: [...start],
      end: [x, y],
      duration: +Math.max(0.1, current.t - previous.t).toFixed(2),
      type: movement.type || 'run'
    };
  }
  const next = project.kfs[frameIndex + 1];
  if (next) {
    const end = next[team]?.[Number(id.slice(1))] || position;
    const movement = next.movements?.[id] || {};
    next.movements = next.movements || {};
    next.movements[id] = {
      ...movement,
      start: [x, y],
      end: [...end],
      duration: +Math.max(0.1, next.t - current.t).toFixed(2),
      type: movement.type || 'run'
    };
  }
}
const FONT = "Verdana, Tahoma, Arial, sans-serif";
const teamLineCache = new Map();
// ---------- camera: calibrated projective mapping into each background ----------
const imageSources = { full: '/bg-full.png', home: '/bg-home.png', away: '/bg-away.png' };
const homographyCache = new Map();
const viewCache = new Map();

function solveLinear(matrix, values) {
  const n = values.length;
  const rows = matrix.map((row, i) => [...row, values[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) < 1e-10) throw new Error('Pitch calibration is singular.');
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    for (let j = col; j <= n; j++) rows[col][j] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = rows[row][col];
      for (let j = col; j <= n; j++) rows[row][j] -= factor * rows[col][j];
    }
  }
  return rows.map((row) => row[n]);
}

function homography(field) {
  if (homographyCache.has(field)) return homographyCache.get(field);
  const calibration = VIEW_CALIBRATION[field] || VIEW_CALIBRATION.full;
  const rows = [], values = [];
  calibration.points.forEach(({ world: [x, y], pixel: [u, v] }) => {
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    values.push(u);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    values.push(v);
  });
  const normal = Array.from({ length: 8 }, () => Array(8).fill(0));
  const target = Array(8).fill(0);
  rows.forEach((row, i) => {
    for (let a = 0; a < 8; a++) {
      target[a] += row[a] * values[i];
      for (let b = 0; b < 8; b++) normal[a][b] += row[a] * row[b];
    }
  });
  const matrix = [...solveLinear(normal, target), 1];
  homographyCache.set(field, matrix);
  return matrix;
}

function inverse3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-10) throw new Error('Pitch transform is singular.');
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det
  ];
}

const transformPoint = (m, x, y) => {
  const d = m[6] * x + m[7] * y + m[8];
  if (Math.abs(d) < 1e-10) return [Infinity, Infinity];
  return [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d];
};

export const view = (field, fit = 'stretch', sw = false) => {
  const key = `${field}:${fit}:${!!sw}`;
  if (viewCache.has(key)) return viewCache.get(key);
  const mode = imageSources[field] ? field : 'full';
  const { image: [iw, ih] } = VIEW_CALIBRATION[mode];
  const scale = fit === 'crop' ? Math.max(W / iw, H / ih) : null;
  const sx = scale || W / iw, sy = scale || H / ih;
  const isFull = mode === 'full';
  const visibleY = isFull ? [0, 105] : mode === 'home' ? [0, 52.5] : [52.5, 105];
  const up = mode === 'away';
  const matrix = homography(mode);
  const v = {
    field: mode, sw: !!sw, rotate: false, up, top: 0, bot: H,
    y0: visibleY[0], y1: visibleY[1], k: isFull ? 0.8 : 1,
    matrix, inverse: inverse3(matrix), sx, sy,
    offsetX: (W - iw * sx) / 2, offsetY: (H - ih * sy) / 2,
    reference: isFull ? [34, 52.5] : [34, up ? 78.75 : 26.25]
  };
  v.referenceScale = localPixelScale(v, v.reference);
  v.ballLimits = computeBallWorldLimits(v);
  viewCache.set(key, v);
  return v;
};

export const proj = (v, q) => {
  let [x, py] = transformPoint(v.matrix, q[0], q[1]);
  x = x * v.sx + v.offsetX;
  py = py * v.sy + v.offsetY;
  return [x, py];
};

export const unproj = (v, x, y) => {
  return transformPoint(v.inverse, (x - v.offsetX) / v.sx, (y - v.offsetY) / v.sy);
};

function localPixelScale(v, q) {
  const x = q[0], y = q[1];
  const [a, b, c, d, e, f, g, h, i] = v.matrix;
  const den = g * x + h * y + i, den2 = den * den;
  if (Math.abs(den) < 1e-10) return 1;
  const px = (a * x + b * y + c), py = (d * x + e * y + f);
  const dxX = (a * den - px * g) / den2 * v.sx;
  const dxY = (b * den - px * h) / den2 * v.sx;
  const dyX = (d * den - py * g) / den2 * v.sy;
  const dyY = (e * den - py * h) / den2 * v.sy;
  return Math.sqrt(Math.abs(dxX * dyY - dxY * dyX));
}

export const depthScale = (v, q) =>
  v.k * localPixelScale(v, q) / (v.referenceScale || 1);

export const inView = (v, q, margin = 0) =>
  q[0] >= -margin && q[0] <= 68 + margin &&
  q[1] >= v.y0 - margin && q[1] <= v.y1 + margin;

export const insideField = (v, x, y) => {
  const q = unproj(v, x, y);
  return Number.isFinite(q[0]) && Number.isFinite(q[1]) &&
    q[0] >= 0 && q[0] <= 68 && q[1] >= v.y0 && q[1] <= v.y1;
};

export const BALL_WORLD_LIMITS = Object.freeze({ x: [-25, 93], y: [-30, 135] });

export function computeBallWorldLimits(v) {
  if (!v?.matrix) return BALL_WORLD_LIMITS;
  const eps = 1e-4;
  const referenceScale = v.referenceScale || localPixelScale(v, v.reference || [34, 52.5]);
  let minX = 68, maxX = 0, minY = 105, maxY = 0;
  let found = false;
  for (let x = -40; x <= 108; x += 0.5) {
    for (let y = -40; y <= 145; y += 0.5) {
      const d = v.matrix[6] * x + v.matrix[7] * y + v.matrix[8];
      if (!Number.isFinite(d) || d <= eps) continue;
      const scale = localPixelScale(v, [x, y]);
      if (!Number.isFinite(scale) || scale > referenceScale * 3) continue;
      const p = proj(v, [x, y]);
      if (!p.every(Number.isFinite)) continue;
      found = true;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  return found
    ? Object.freeze({ x: [Math.max(-25, minX), Math.min(93, maxX)], y: [Math.max(-30, minY), Math.min(135, maxY)] })
    : BALL_WORLD_LIMITS;
}

export const insideBallWorldLimits = (v, q) => {
  if (!Array.isArray(q) || q.length < 2) return false;
  const limits = v?.ballLimits || BALL_WORLD_LIMITS;
  return Number.isFinite(q[0]) && Number.isFinite(q[1]) &&
    q[0] >= limits.x[0] && q[0] <= limits.x[1] &&
    q[1] >= limits.y[0] && q[1] <= limits.y[1];
};

export const insideCanvas = (v, x, y) => {
  if (x < 0 || x > W || y < 0 || y > H) return false;
  const q = unproj(v, x, y);
  return Number.isFinite(q[0]) && Number.isFinite(q[1]) && insideBallWorldLimits(v, q);
};

const visualDrawHelpers = Object.freeze({ W, H, insideField });

export const renderPlayerPosition = (v, q, player) => {
  const scale = localPixelScale(v, q);
  const radius = 27 * (player.size || 1) * depthScale(v, q);
  const inset = (radius + 2) / Math.max(scale, 1e-6);
  return [
    cl(q[0], inset, 68 - inset),
    cl(q[1], v.y0 + inset, v.y1 - inset)
  ];
};

export const renderBallPosition = (v, q) => {
  const limits = v?.ballLimits || BALL_WORLD_LIMITS;
  if (!Array.isArray(q) || q.length < 2) return [34, 52.5];
  const x = Number.isFinite(q[0]) ? cl(q[0], limits.x[0], limits.x[1]) : 34;
  const y = Number.isFinite(q[1]) ? cl(q[1], limits.y[0], limits.y[1]) : 52.5;
  const px = proj(v, [x, y]);
  return px.every(Number.isFinite) ? [x, y] : [34, 52.5];
};

export function isBallInsideGoal(team, sw, ball) {
  return Array.isArray(ball) && depthOf(team, ball, sw) > 105;
}

export function shouldShowGoalTrail(D, t) {
  for (let goalIndex = 1; goalIndex < D.kfs.length; goalIndex++) {
    const goal = D.kfs[goalIndex];
    if (!goal.goalFor || goal.comment?.type !== 'goal' || t >= goal.t) continue;

    let startTime = D.kfs[goalIndex - 1].t;
    for (let shotIndex = goalIndex - 1; shotIndex > 0; shotIndex--) {
      if (!D.kfs[shotIndex].shot && D.kfs[shotIndex].comment?.type !== 'shot') continue;
      startTime = D.kfs[shotIndex - 1].t;
      break;
    }
    if (t < startTime) continue;
    return !isBallInsideGoal(goal.goalFor, frameSw(goal), pos(D, 'ball', t));
  }
  return false;
}

export const mustShowNames = (D, frame) => frame.field === 'full' &&
  (D.kfs[0] === frame || frame.initial || frame.half === 2 || frame.ph === 'H2');

// ---------- data model ----------
export const dflt = (k, i) => [10 + (i % 4) * 16, (k === 'A' ? 25 : 85) + Math.floor(i / 4) * (k === 'A' ? 14 : -14)];
const STAT0 = () => ({ poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0], xg: [null, null] });
export const mk = (t, nA, nB, id = 1, field = 'away') => {
  const a = dflt('A', 0);
  return {
    id, t, sw: false, sl: '1H', minute: 0, score: [0, 0], field,
    actor: null, hold: null, ball: [a[0] + 3, a[1] + 2],
    A: Array.from({ length: nA }, (_, i) => dflt('A', i)),
    B: Array.from({ length: nB }, (_, i) => dflt('B', i)),
    stats: STAT0(), comment: { type: 'info', text: '' }
  };
};

const RAW = [
  [0, [[34,60],[34,60],[30,68],[52,74],[36,84],[22,82],[28,72],[40,74],[24,80],[44,80],[34,104]]],
  [1, [[24,74],[34,64],[24,74],[50,80],[36,88],[20,86],[28,76],[38,80],[24,84],[44,84],[34,104]]],
  [2, [[47,86],[38,66],[26,78],[47,86],[37,92],[24,92],[30,80],[40,86],[26,88],[44,88],[34,104]]],
  [2.7, [[45,90],[40,68],[28,80],[45,90],[37,94],[26,96],[32,84],[40,90],[28,92],[42,92],[34,104]]],
  [3.4, [[36,95],[40,70],[30,82],[46,92],[36,95],[30,98],[34,90],[40,92],[30,96],[44,94],[34,104]]],
  [3.9, [[37.5,105.4],[40,70],[30,82],[46,92],[36,95],[30,98],[34,90],[40,92],[30,96],[44,94],[32,104.4]]],
  [4.6, [[37.5,105.4],[40,80],[31,88],[44,96],[36,95],[30,98],[34,90],[40,92],[30,96],[44,94],[32,104.4]]],
  [5.6, [[37.5,105.4],[40,92],[32,92],[41,97],[36,95],[31,98],[34,90],[40,92],[30,96],[44,94],[32,104.4]]]
];

const MOM = [
  [72, [1, 1], 'A0', 'A0', [54, 8, 3, 1], ['info', 'Home keep the ball in midfield']],
  [72.3, [1, 1], 'A1', null, [54, 8, 3, 1], ['pass', 'Nice pass to the number 10']],
  [72.6, [1, 1], 'A2', null, [55, 8, 3, 1], ['pass', 'Through ball for the winger']],
  [72.8, [1, 1], 'A2', 'A2', [55, 8, 3, 1], ['info', 'The winger races down the right']],
  [73, [1, 1], 'A3', null, [55, 8, 3, 1], ['pass', 'Cut back to the striker']],
  [73.2, [2, 1], 'A3', null, [55, 9, 4, 2], ['goal', 'GOAL! The striker finishes low']],
  [73.4, [2, 1], 'A3', null, [56, 9, 4, 2], ['info', 'Celebrations in the box']],
  [73.6, [2, 1], 'A3', null, [56, 9, 4, 2], ['info', 'Home lead 2-1']]
];

export const demo = () => ({
  meta: { showNames: true, visual: normalizeVisualSettings({}) },
  teams: {
    A: { name: 'HOME', color: '#00e5ff', players: [8, 10, 7, 9, 11].map((n, i) => ({ n, name: ['Midfielder', 'Playmaker', 'Winger', 'Striker', ''][i], role: ['MID', 'MID', 'FWD', 'FWD', 'MID'][i] })) },
    B: { name: 'AWAY', color: '#f5c542', players: [4, 5, 3, 2, 1].map((n) => ({ n, name: n === 1 ? 'Keeper' : '', role: n === 1 ? 'GK' : 'DEF' })) }
  },
  kfs: RAW.map((r, i) => {
    const m = MOM[i];
    return {
      id: i + 1, t: r[0], minute: m[0], score: m[1], field: 'away',
      actor: m[2], hold: m[3], ball: r[1][0],
      A: r[1].slice(1, 6), B: r[1].slice(6, 11),
      stats: {
        poss: [m[4][0], 100 - m[4][0]],
        shots: [m[4][1], 6],
        sot: [m[4][2], 2],
        big: [m[4][3], 1]
      },
      comment: { type: m[5][0], text: m[5][1] }
    };
  })
});

// Accepts AI-written JSON: anything missing is carried forward from the previous keyframe,
// and `mv` lets a keyframe list only the entities that moved.
export function normalize(n) {
  n.meta = n.meta || { showNames: true };
  n.meta.sound = normalizeSoundSettings(n.meta);
  n.meta.visual = normalizeVisualSettings(n.meta);
  n.meta.overlays = normalizeOverlaySettings(n.meta);
  n.schemaVersion = n.schemaVersion || 2;
  n.narration = n.narration || [];
  n.pendingNarration = n.pendingNarration || null;

  ['A', 'B'].forEach((k) => {
    const T = (n.teams[k] = n.teams[k] || {});
    T.name = T.name || (k === 'A' ? 'HOME' : 'AWAY');
    T.color = T.color || (k === 'A' ? '#00e5ff' : '#f5c542');
    T.players = Array.isArray(T.players) ? T.players : [];
  });

  const nA = n.teams.A.players.length, nB = n.teams.B.players.length;
  let prev = null;

  n.kfs = n.kfs.map((f, i) => {
    const base = prev || mk(0, nA, nB);
    const g = { ...structuredClone(base), ...structuredClone(f) };

    if (g.subs?.length || g.ev === 'sub' || g.comment?.type === 'sub') {
      g.isolation = 'substitution';
      g.field = 'full';
      g.movements = {};
      delete g.ballMovement;
      g.hold = null;
    }

    g.id = f.id ?? i + 1;
    g.hold = f.hold ?? null;
    g.comment = f.comment || { type: 'info', text: '' };
    g.stats = { ...structuredClone(base.stats), ...(f.stats || {}) };

    if (f.mv) {
      Object.entries(f.mv).forEach(([id, q]) => {
        if (id === 'ball') g.ball = q;
        else if (g[id[0]]) g[id[0]][+id.slice(1)] = q;
      });
    }

    delete g.mv;

    // Do not carry event-specific data into later keyframes.
    ['subs', 'ev', 'evId', 'goalFor', 'og', 'pen', 'ph', 'htSubs', 'instant',
      'preset', 'movements', 'ballMovement', 'manual', 'generated', 'isolation', 'hidden', 'visiblePlayers', 'spotlights'].forEach((x) => {
      if (f[x] === undefined) delete g[x];
    });
    ['showNames', 'showBallTrail'].forEach((x) => {
      if (f[x] === undefined) delete g[x];
    });

    ['A', 'B'].forEach((k) => {
      const N = n.teams[k].players.length;
      while (g[k].length < N) g[k].push(dflt(k, g[k].length));
      g[k].length = N;
    });

    prev = g;
    return g;
  });

  return n;
}

// ---------- state at a moment ----------
export const stAt = (D, t) => {
  let r = D.kfs[0];
  for (const k of D.kfs) if (k.t <= t + 1e-6) r = k;
  return r;
};

export const minuteAt = (D, t) => {
  const k = D.kfs;
  if (!Array.isArray(k) || !k.length) return 0;
  let j = 0;
  while (j < k.length - 1 && t >= k[j + 1].t) j++;
  const a = k[j], b = k[j + 1];
  if (!b) return Number(a.minute) || 0;
  const rawA = Number(a.minute) || 0;
  const rawB = Number(b.minute) || rawA;
  const halfA = Number(a.half) || (a.sw ? 2 : 1);
  const halfB = Number(b.half) || (b.sw ? 2 : 1);
  let value = rawA + (rawB - rawA) * cl((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  if (halfA === 1 && halfB === 1) {
    const firstHalfStoppage = k
      .filter((frame) => Number(frame.half) === 1 || (!frame.half && !frame.sw))
      .reduce((maximum, frame) => Math.max(maximum, Number(frame.minute) || 0), 45);
    value = Math.min(value, firstHalfStoppage);
  }
  if (halfA === 2 || halfB === 2) {
    const secondA = rawA < 45 ? 45 : rawA;
    const secondB = rawB < 45 ? 45 : rawB;
    value = secondA + (secondB - secondA) *
      cl((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  }
  if (halfA === 1 && halfB === 2) value = 45;
  return value;
};

export function scoreAt(D, t) {
  const initial = [0, 0];
  const opening = D?.kfs?.find((frame) => frame.lineupStart)?.score;
  if (Array.isArray(opening) && opening.length === 2) {
    initial[0] = Number(opening[0]) || 0;
    initial[1] = Number(opening[1]) || 0;
  }
  let score = [...initial];
  const goals = (D?.events || []).filter((event) =>
    event.kind === 'goal' && event.outcome === 'goal'
  ).map((event) => ({
    event,
    frame: (D?.kfs || []).find((frame) =>
      frame.apiFact && frame.evId === event.id && frame.outcome === 'goal'
    )
  })).filter((item) => item.frame)
    .sort((left, right) => left.frame.t - right.frame.t);
  goals.forEach(({ event, frame }) => {
    if (frame.t > t + 1e-6) return;
    if (event.team === 'A' || event.team === 'B') {
      score[event.team === 'A' ? 0 : 1]++;
    } else if (frame.goalFor === 'A' || frame.goalFor === 'B') {
      score[frame.goalFor === 'A' ? 0 : 1]++;
    }
  });
  return score;
}

export function goalRowsAt(D, t, team) {
  const scorers = new Map();
  (D?.events || []).filter((event) =>
    event.kind === 'goal' && event.outcome === 'goal'
  ).forEach((event) => {
    const frame = (D.kfs || []).find((kf) =>
      kf.apiFact && kf.evId === event.id && kf.outcome === 'goal'
    );
    if (!frame || frame.t > t + 1e-6) return;
    const eventTeam = event.team || frame.goalFor;
    if (eventTeam !== team) return;
    const actor = event.ownGoal
      ? event.player
      : event.scorer || event.player || frame.scorer || frame.actor;
    if (!actor) return;
    const player = D.teams?.[actor[0]]?.players?.[Number(actor.slice(1))] || {};
    const name = player.name?.trim().split(/\s+/).filter(Boolean).at(-1) ||
      (player.n != null ? `#${player.n}` : actor);
    if (!scorers.has(actor)) scorers.set(actor, { name, minutes: [] });
    scorers.get(actor).minutes.push(
      `${Math.floor(frame.minute || event.m || 0)}'${event.ownGoal ? ' (OG)' : event.penalty ? ' (P)' : ''}`
    );
  });
  return [...scorers.values()].map(({ name, minutes }) =>
    `⚽ ${name} ${minutes.join(', ')}`
  );
}

// Player visibility:
// - join: player enters at the referenced keyframe.
// - leave: player exits at the referenced keyframe.
// - instant: no fade animation; useful for half-time substitutions.
export const presence = (D, p, t, edit) => {
  if (p.join === 'never') return 0;

  let al = 1;

  const jf = p.join != null && D.kfs.find((k) => k.id === p.join);
  const lf = p.leave != null && D.kfs.find((k) => k.id === p.leave);

  if (jf) {
    al = edit || jf.instant
      ? (t >= jf.t - 1e-6 ? 1 : 0)
      : Math.min(1, Math.max(0, (t - jf.t) / 0.4));
  }

  if (lf) {
    al *= edit || lf.instant
      ? (t >= lf.t - 1e-6 ? 0 : 1)
      : Math.min(1, Math.max(0, 1 - (t - lf.t) / 1.2));
  }

  return al;
};

export const isVisibleAt = (D, id, t, frame = stAt(D, t)) => {
  if (frame?.visiblePlayers?.includes(id)) return true;
  if (frame?.hidden?.includes(id)) return false;
  const player = D.teams[id[0]]?.players?.[Number(id.slice(1))];
  return !!player && presence(D, player, t, true) > 0;
};

const gp = (f, id) => (id === 'ball' ? f.ball : f[id[0]][+id.slice(1)]);

export const holdOff = (D, id, field, sw, position = null) => {
  const v = view(field, D.meta?.fit, sw);
  const p = D.teams[id[0]].players[+id.slice(1)] || {};
  const q = position || [34, field === 'away' ? 78.75 : 26.25];
  const d = (27 * (p.size || 1) + 15 + HOLD_GAP) * depthScale(v, q);
  const a = (HOLD_ANGLE * Math.PI) / 180;
  const screen = proj(v, q);
  const world = unproj(v, screen[0] + Math.cos(a) * d, screen[1] + Math.sin(a) * d);
  return [world[0] - q[0], world[1] - q[1]];
};

export const bAt = (D, f) => {
  if (!f.hold) return f.ball;
  const q = gp(f, f.hold), o = holdOff(D, f.hold, f.field, f.sw, q);
  return [q[0] + o[0], q[1] + o[1]];
};

export function pos(D, id, t) {
  const k = D.kfs, L = k[k.length - 1];
  const get = id === 'ball' ? (f) => bAt(D, f) : (f) => gp(f, id);

  const activeSub = k.find((f) =>
    f.subs?.length &&
    f.subs?.length &&
    t >= f.t &&
    t <= f.t + (+f.subDuration || 2.4)
  );

  if (activeSub) {
    const sub = activeSub.subs.find((s) => s.o === id || s.i === id);

    if (sub) {
      const player = D.teams[id[0]]?.players?.[+id.slice(1)];
      const movement = activeSub.movements?.[id];
      if (String(player?.role || '').toUpperCase() === 'GK') {
        return sub.o === id
          ? movement?.start || gp(activeSub, id)
          : movement?.end || gp(activeSub, id);
      }
      const team = sub.k || sub.o[0];
      const benchIndex = activeSub.subs.slice(0, activeSub.subs.indexOf(sub)).filter((item) => (item.k || item.o[0]) === team).length;
      const bench = benchPosition(team, benchIndex);
      const duration = +activeSub.subDuration || movement?.duration || 2.4;
      const u = cl((t - activeSub.t) / duration, 0, 1);
      const eased = u * u * (3 - 2 * u);

      if (movement?.start && movement?.end) {
        return [
          movement.start[0] + (movement.end[0] - movement.start[0]) * eased,
          movement.start[1] + (movement.end[1] - movement.start[1]) * eased
        ];
      }

      if (sub.o === id) return bench;
      if (sub.i === id) return gp(activeSub, id);
    }
  }

  const baked = getBakedState(D, id, t);
  if (baked?.position) {
    if (id !== 'ball') return baked.position;
    if (baked.holder) {
      const holderPosition = pos(D, baked.holder, t);
      const offset = holdOff(D, baked.holder, baked.frame.field, baked.frame.sw, holderPosition);
      const special = getBakedSpecialAt(D, t, baked.holder);
      if (special) {
        const v = view(baked.frame.field, D.meta?.fit, baked.frame.sw);
        const screen = proj(v, holderPosition);
        const scale = depthScale(v, holderPosition);
        const player = D.teams[baked.holder[0]].players[+baked.holder.slice(1)] || {};
        const orbit = (27 * (player.size || 1) + 15 + HOLD_GAP) * scale;
        const angle = -Math.PI / 2 + ((t - special.t) / special.duration) * Math.PI * 2 * special.revolutions;
        const world = unproj(v, screen[0] + Math.cos(angle) * orbit, screen[1] + Math.sin(angle) * orbit);
        return world.every(Number.isFinite) ? world : [holderPosition[0] + offset[0], holderPosition[1] + offset[1]];
      }
      return [holderPosition[0] + offset[0], holderPosition[1] + offset[1]];
    }
    return baked.position;
  }

  if (t >= L.t) return get(L);
  if (t <= 0) return get(k[0]);

  let j = 0;
  while (t >= k[j + 1].t) j++;

  const a = k[j], b = k[j + 1];

  if (b.subs?.length) {
    const sub = b.subs.find((s) => s.o === id || s.i === id);

    if (sub) {
      const duration = +b.subDuration || (+b.movements?.[id]?.duration) || 2.4;
      const elapsed = t - b.t;
      const u = cl(elapsed / duration, 0, 1);
      const eased = u * u * (3 - 2 * u);
      const movement = b.movements?.[id];
      const team = sub.k || sub.o[0];
      const benchIndex = b.subs.slice(0, b.subs.indexOf(sub)).filter((item) => (item.k || item.o[0]) === team).length;
      const bench = benchPosition(team, benchIndex);

      if (sub.o === id) {
        if (movement?.start && movement?.end) {
          return [
            movement.start[0] + (movement.end[0] - movement.start[0]) * eased,
            movement.start[1] + (movement.end[1] - movement.start[1]) * eased
          ];
        }

        const start = a[id[0]]?.[+id.slice(1)] || gp(a, id);
        return [
          start[0] + (bench[0] - start[0]) * eased,
          start[1] + (bench[1] - start[1]) * eased
        ];
      }

      if (sub.i === id) {
        if (movement?.start && movement?.end) {
          return [
            movement.start[0] + (movement.end[0] - movement.start[0]) * eased,
            movement.start[1] + (movement.end[1] - movement.start[1]) * eased
          ];
        }

        const end = gp(b, id);
        return [
          bench[0] + (end[0] - bench[0]) * eased,
          bench[1] + (end[1] - bench[1]) * eased
        ];
      }
    }
  }

  if (id === 'ball' && a.hold && a.hold === b.hold) {
    const q = pos(D, a.hold, t), o = holdOff(D, a.hold, a.field, a.sw, q);
    return [q[0] + o[0], q[1] + o[1]];
  }

  const p = get(a), q = get(b);
  let u = (t - a.t) / (b.t - a.t);

  u = id === 'ball'
    ? 1 - (1 - u) * (1 - u)
    : u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

  return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
}
// ---------- drawing ----------
const cache = new Map();

const img = (src) => {
  if (!src) return null;
  let i = cache.get(src);
  if (!i) {
    i = new Image();
    i.src = src;
    cache.set(src, i);
  }
  return i.complete && i.naturalWidth ? i : null;
};

const ink = (c) => {
  const n = parseInt(c.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#10181d' : '#fff';
};

function face(ctx, im, x, y, r, zoom, xo, yo) {
  const s = ((2 * r) / Math.min(im.naturalWidth, im.naturalHeight)) * zoom;
  const w = im.naturalWidth * s, h = im.naturalHeight * s;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.clip();
  ctx.drawImage(im, x - w / 2 + (xo / 100) * r, y - h / 2 + (yo / 100) * r, w, h);
  ctx.restore();
}

function tx(ctx, s, x, y, size, col, al = 'center', w = 800, maxWidth) {
  ctx.font = `${w} ${size}px ${FONT}`;
  ctx.fillStyle = col;
  ctx.textAlign = al;
  ctx.textBaseline = 'middle';
  maxWidth ? ctx.fillText(s, x, y, maxWidth) : ctx.fillText(s, x, y);
}

function panel(ctx, x, y, w, h, accent = '#22d3ee') {
  const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(32,46,56,.97)'); g.addColorStop(1, 'rgba(13,20,25,.97)');
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 28; ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x, y, w, h, 34); ctx.fill(); ctx.restore();
  ctx.strokeStyle = accent + '99'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x, y, w, h, 34); ctx.stroke();
  ctx.fillStyle = accent; ctx.beginPath(); ctx.roundRect(x + w / 2 - 70, y - 2, 140, 6, 3); ctx.fill();
}

function commentatorAt(D, t, edit, sel) {
  const substitutions = (frame) => D.evOn?.sub === false
    ? []
    : frame?.htSubs?.length ? frame.htSubs : frame?.subs || [];
  const selected = edit ? D.kfs[sel] : null;
  const subFrame = substitutions(selected).length
    ? selected
    : [...D.kfs].reverse().find((k) =>
      substitutions(k).length &&
      t >= k.t &&
      t < Math.min(
        k.t + Math.max(2.4, substitutions(k).length * 1.2),
        D.kfs.find((next) => next.t > k.t && next.comment?.type !== 'sub' && next.comment?.text)?.t ?? Infinity
      )
    );

  if (subFrame) {
    const subs = substitutions(subFrame);
    const duration = Math.max(2.4, subs.length * 1.2);
    const elapsed = edit ? 0 : cl(t - subFrame.t, 0, duration - 1e-6);
    const index = Math.min(subs.length - 1, Math.floor(elapsed / (duration / subs.length)));
    const sub = subs[index];
    const incoming = D.teams[sub.i[0]]?.players?.[+sub.i.slice(1)] || {};
    const outgoing = D.teams[sub.o[0]]?.players?.[+sub.o.slice(1)] || {};
    if (subFrame.comment?.displayText != null) {
      return {
        type: 'sub',
        text: subFrame.comment.displayText,
        substitution: null
      };
    }
    return {
      type: 'sub',
      substitution: {
        incoming: `${incoming.name || 'Player'}${incoming.n != null ? ` #${incoming.n}` : ''}`,
        outgoing: `${outgoing.name || 'Player'}${outgoing.n != null ? ` #${outgoing.n}` : ''}`
      }
    };
  }

  const current = selected || stAt(D, t);
  if (D.evOn?.sub === false && current.htSubs?.length && current.comment?.type === 'sub') {
    return { type: 'info', text: 'Second half kick-off: teams swap ends' };
  }
  return current.comment || { type: 'info', text: '' };
}

function ui(ctx, D, t, edit, sel) {
  ctx.save();
  const st = stAt(D, t), TA = D.teams.A, TB = D.teams.B;
  const sc = scoreAt(D, t);
  const statsMinute = minuteAt(D, t);
  const statsPeriod = st.half === 2 ? (statsMinute >= 90 ? 'full' : 'h2') : 'h1';
  const s = statsAt(D, statsMinute, statsPeriod), tot = D.kfs.at(-1).t + 1.2;
  panel(ctx, 40, 6, 1000, 285);

  const minuteValue = minuteAt(D, t);
  const minute = st.half === 1 && minuteValue > 45
    ? `45+${Math.floor(minuteValue - 45)}'`
    : `${Math.floor(minuteValue)}'`;
  ctx.fillStyle = '#0a1115'; ctx.beginPath(); ctx.roundRect(494, 27, 92, 34, 17); ctx.fill();
  ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2; ctx.stroke();
  tx(ctx, minute, 540, 44, 23, '#00e5ff', 'center', 800);
  ctx.fillStyle = '#0a1115'; ctx.beginPath(); ctx.roundRect(450, 68, 180, 51, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 2; ctx.stroke();
  tx(ctx, `${sc[0]} : ${sc[1]}`, 540, 94, fit(ctx, `${sc[0]} : ${sc[1]}`, 165, 42, 800), '#fff', 'center', 800);

  const homeLayout = TEAM_LAYOUT_DEFAULTS.A, awayLayout = TEAM_LAYOUT_DEFAULTS.B;
  const homeBadge = { ...homeLayout.badge, ...(TA.badgeLayout || {}) };
  const awayBadge = { ...awayLayout.badge, ...(TB.badgeLayout || {}) };
  const homeName = { ...homeLayout.name, ...(TA.nameLayout || {}) };
  const awayName = { ...awayLayout.name, ...(TB.nameLayout || {}) };
  badge(ctx, TA, homeBadge.x, homeBadge.y, homeBadge.size);
  badge(ctx, TB, awayBadge.x, awayBadge.y, awayBadge.size);
  const homeLines = teamLines(ctx, TA.name || 'HOME'), awayLines = teamLines(ctx, TB.name || 'AWAY');
  [[homeLines, homeName], [awayLines, awayName]].forEach(([lines, layout]) => {
    lines.forEach((line, i) => {
      const lineSize = lines.length > 1 ? layout.size * (22 / 28) : layout.size;
      const baseY = layout.y + (lines.length > 1 ? 57 : 0);
      const y = baseY + i * lineSize * (18 / 22);
      tx(ctx, line, layout.x, y, fit(ctx, line, 300, lineSize, 700, Math.min(16, lineSize)), '#fff', 'center', 700, 270);
    });
  });

  [['A', 420, 'right'], ['B', 660, 'left']].forEach(([team, x, align]) => {
    const rows = goalRowsAt(D, t, team), lineHeight = Math.min(24, 88 / Math.max(rows.length, 1));
    const fontSize = Math.min(21, lineHeight * .9);
    rows.forEach((text, i) => tx(ctx, text, x, 43 + i * lineHeight, fit(ctx, text, 220, fontSize, 700, Math.min(18, fontSize)), '#e7f0f3', align, 700, 220));
  });

  const period = { '1H': '1st half', '2H': '2nd half', FT: 'Full time' }[st.sl] || '';
  const cumulative = cumulativeXg(D, minuteValue);
  let xgA = cumulative.A, xgB = cumulative.B;
  if (Array.isArray(s.xg)) {
    if (s.xg[0] != null) xgA = +s.xg[0];
    if (s.xg[1] != null) xgB = +s.xg[1];
  }
  if (minuteValue >= 45 && st.sl !== '2H') {
    const official = getOfficialXg(D, 'h1');
    if (official.A != null) xgA = official.A;
    if (official.B != null) xgB = official.B;
  }
  if (st.sl === 'FT' || minuteValue >= 90) {
    const official = getOfficialXg(D, 'full');
    if (official.A != null) xgA = official.A;
    if (official.B != null) xgB = official.B;
  }
  const stats = [
    { key: 'poss', label: `Possession${period ? ` · ${period}` : ''}`, suffix: '%' },
    { key: 'sot', label: 'Shots on target', suffix: '' },
    { key: 'xg', label: 'xG', suffix: '', valuesOverride: [xgA, xgB] }
  ];
  const statValue = (text, x, y, color) => {
    ctx.save();
    ctx.font = `800 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.2)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink(color);
    ctx.fillText(text, x, y);
    ctx.restore();
  };
  stats.forEach(({ key, label, suffix }, i) => {
    const configured = Array.isArray(s[key]) ? s[key] : [0, 0];
    const values = stats[i].valuesOverride || configured;
    const y = 140 + i * 42, aRaw = values[0], bRaw = values[1];
    const a = key === 'xg'
      ? (aRaw == null ? '–' : Number(aRaw).toFixed(2))
      : (+aRaw || 0);
    const b = key === 'xg'
      ? (bRaw == null ? '–' : Number(bRaw).toFixed(2))
      : (+bRaw || 0);
    ctx.fillStyle = TA.color; ctx.beginPath(); ctx.roundRect(288, y, 80, 32, 10); ctx.fill();
    ctx.fillStyle = TB.color; ctx.beginPath(); ctx.roundRect(712, y, 80, 32, 10); ctx.fill();
    statValue(`${a}${suffix}`, 327, y + 16, TA.color);
    statValue(`${b}${suffix}`, 753, y + 16, TB.color);
    tx(ctx, label, 540, y + 16, fit(ctx, label, 310, 23, 700, 15), '#fff', 'center', 700);
  });

  drawNotifications(ctx, D, t, edit, D.kfs[sel]);
  ctx.restore();
}

function wrap(ctx, text, maxW) {
  const out = [];
  let line = '';

  (text || '').split(' ').forEach((w) => {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) {
      out.push(line);
      line = w;
    } else {
      line = t;
    }
  });

  if (line) out.push(line);
  return out.slice(0, 2);
}

const EV = {
  info: ['\u2139\ufe0f', 'MATCH UPDATE'],
  pass: ['\ud83c\udfaf', 'NICE PASS'],
  shot: ['\ud83d\udca5', 'SHOT'],
  save: ['\ud83e\udde4', 'GREAT SAVE'],
  goal: ['\u26bd', 'GOAL'],
  yellow: ['\ud83d\udfe8', 'YELLOW CARD'],
  red: ['\ud83d\udfe5', 'RED CARD'],
  offside: ['\ud83d\udea9', 'OFFSIDE'],
  foul: ['\u26a0\ufe0f', 'FOUL'],
  corner: ['\ud83d\udcd0', 'CORNER'],
  sub: ['\ud83d\udd01', 'SUBSTITUTION']
};

export const EVENT_TYPES = Object.keys(EV);

const fit = (ctx, str, max, size, w = 700, min = 12) => {
  let z = size;
  ctx.font = `${w} ${z}px ${FONT}`;
  while (z > min && ctx.measureText(str).width > max) {
    z -= 2;
    ctx.font = `${w} ${z}px ${FONT}`;
  }
  return z;
};

function teamLines(ctx, value) {
  const text = String(value).trim();
  if (teamLineCache.has(text)) return teamLineCache.get(text);
  ctx.font = `600 16px ${FONT}`;
  const lines = [''];
  let truncated = false;
  for (const word of text.split(/\s+/)) {
    const i = lines.length - 1, candidate = lines[i] ? `${lines[i]} ${word}` : word;
    if (ctx.measureText(candidate).width <= 118 || !lines[i]) {
      lines[i] = candidate;
    } else if (lines.length < 3) {
      lines.push(word);
    } else {
      truncated = true;
      break;
    }
  }
  if (truncated) {
    let tail = lines[2];
    while (tail && ctx.measureText(`${tail}…`).width > 118) tail = tail.slice(0, -1);
    lines[2] = `${tail.trimEnd()}…`;
  }
  teamLineCache.set(text, lines);
  return lines;
}

function badge(ctx, T, cx, cy, size = 100) {
  const im = img(T.badge);

  if (im) {
    const k = Math.min(size / im.naturalWidth, size / im.naturalHeight);
    const w = im.naturalWidth * k, h = im.naturalHeight * k;
    ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = T.color;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.44, 0, 7);
    ctx.fill();
    tx(ctx, (T.name || '').slice(0, 3).toUpperCase(), cx, cy + 2, Math.max(14, size * 0.34), ink(T.color), 'center', 800);
  }
}

function pitch(ctx, v, field) {
  const image = img(imageSources[field] || imageSources.full);
  ctx.fillStyle = '#071018';
  ctx.fillRect(0, 0, W, H);
  if (!image) return;
  const imageWidth = image.naturalWidth * v.sx, imageHeight = image.naturalHeight * v.sy;
  ctx.drawImage(image, v.offsetX, v.offsetY, imageWidth, imageHeight);
}

function zoneDebug(ctx, D, v, frame) {
  const showAny = D.meta?.showZoneDebug || D.meta?.showReactionRadius ||
    D.meta?.showLeash || D.meta?.showHomePosition || D.meta?.showTargetLines;
  if (!showAny) return;
  ctx.save();
  ctx.lineWidth = 2;
  ['A', 'B'].forEach((team) => {
    (D.teams[team]?.players || []).forEach((player, index) => {
      const point = frame[team]?.[index];
      if (!point) return;
      const ballWorld = bAt(D, frame) || [34, 52.5];
      const zone = zoneFor(player, team, D.teams[team].formation, !!frame.sw,
        pointTeamFrame(team, ballWorld, !!frame.sw));
      const role = roleClass(player, zone.slot.rowSize, D.teams[team].formation);
      if (D.meta?.showZoneDebug) {
        const corners = [
          pointWorld(team, [zone.u[0], zone.d[0]], !!frame.sw),
          pointWorld(team, [zone.u[1], zone.d[0]], !!frame.sw),
          pointWorld(team, [zone.u[1], zone.d[1]], !!frame.sw),
          pointWorld(team, [zone.u[0], zone.d[1]], !!frame.sw)
        ];
        ctx.beginPath();
        corners.forEach((corner, i) => {
          const px = proj(v, corner);
          if (i) ctx.lineTo(px[0], px[1]); else ctx.moveTo(px[0], px[1]);
        });
        ctx.closePath();
        ctx.strokeStyle = isInZone(zone, pointTeamFrame(team, point, !!frame.sw)) ? 'rgba(64,220,255,.65)' : '#ff3040';
        ctx.stroke();
      }
      if (frame.zoneExempt?.[`${team}${index}`]) ctx.strokeStyle = '#ffd166';
      const p = proj(v, point);
      if (D.meta?.showHomePosition) {
        const home = proj(v, pointWorld(team, zone.anchor, !!frame.sw));
        ctx.strokeStyle = 'rgba(255,255,255,.7)';
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(home[0], home[1]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(home[0], home[1], 5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (D.meta?.showReactionRadius) {
        const scale = depthScale(v, point);
        ctx.strokeStyle = 'rgba(255,209,102,.8)';
        ctx.beginPath();
        ctx.arc(p[0], p[1], roleReactionRadius(role) * 4.5 * scale, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(p[0], p[1], roleReactionExitRadius(role) * 4.5 * scale, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (D.meta?.showLeash) {
        const home = proj(v, pointWorld(team, zone.anchor, !!frame.sw));
        ctx.strokeStyle = 'rgba(0,229,255,.55)';
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(home[0], home[1], roleLeash(role) * 4.5 * depthScale(v, pointWorld(team, zone.anchor, !!frame.sw)), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const targetPoint = frame.engineTargets?.[`${team}${index}`]?.target ||
        frame.movements?.[`${team}${index}`]?.end;
      if (D.meta?.showTargetLines && targetPoint) {
        const target = proj(v, targetPoint);
        ctx.strokeStyle = 'rgba(255,48,64,.8)';
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(target[0], target[1]);
        ctx.stroke();
      }
    });
  });
  ctx.restore();
}

function pitchDebug(ctx, v) {
  const line = (points) => {
    ctx.beginPath();
    points.forEach((point, index) => {
      const [x, y] = proj(v, point);
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
  };
  const box = (x1, y1, x2, y2) => line([[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]);
  const circle = (cx, cy, radius, start = 0, end = Math.PI * 2) => {
    const points = [];
    for (let i = 0; i <= 48; i++) {
      const angle = start + (end - start) * i / 48;
      points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
    }
    line(points);
  };

  ctx.save();
  const boundary = [[0, v.y0], [68, v.y0], [68, v.y1], [0, v.y1]];
  ctx.beginPath();
  boundary.forEach((point, index) => {
    const [x, y] = proj(v, point);
    if (index) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,0,190,.08)';
  ctx.fill();
  ctx.strokeStyle = '#ff00be';
  ctx.lineWidth = 8;
  ctx.stroke();
  boundary.forEach((point) => {
    const [x, y] = proj(v, point);
    ctx.fillStyle = '#ffe600';
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, 7);
    ctx.fill();
    ctx.strokeStyle = '#101820';
    ctx.lineWidth = 3;
    ctx.stroke();
  });

  const y0 = v.field === 'full' ? -2.4 : v.y0 - 2.4;
  const y1 = v.field === 'full' ? 107.4 : v.y1 + 2.4;
  const corners = [[0, y0], [68, y0], [68, y1], [0, y1]];
  ctx.beginPath();
  corners.forEach((point, index) => {
    const [x, y] = proj(v, point);
    if (index) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.clip();
  ctx.strokeStyle = 'rgba(0,255,255,.9)';
  ctx.fillStyle = 'rgba(0,255,255,.95)';
  ctx.lineWidth = 3;
  box(0, 0, 68, 105);
  line([[0, 52.5], [68, 52.5]]);
  circle(34, 52.5, 9.15);
  [[0, 1], [105, -1]].forEach(([goalY, direction]) => {
    const boxY = direction > 0 ? 0 : 105 - 16.5;
    const sixY = direction > 0 ? 0 : 105 - 5.5;
    box(34 - 20.16, boxY, 34 + 20.16, boxY + 16.5);
    box(34 - 9.16, sixY, 34 + 9.16, sixY + 5.5);
    circle(34, goalY + direction * 11, 9.15, direction > 0 ? .645 : -2.497, direction > 0 ? 2.497 : -.645);
    circle(34, goalY + direction * 11, .4);
    box(34 - 3.66, direction > 0 ? -2.4 : 105, 34 + 3.66, direction > 0 ? 0 : 107.4);
  });
  ctx.restore();
}
function dot(ctx, v, q, p, color, hi, showName, alpha = 1, special = null, t = 0) {
  const [x, y] = proj(v, q);
  const scale = depthScale(v, q), r = 27 * (p.size || 1) * scale, im = img(p.photo);
  ctx.globalAlpha = alpha;

  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath();
  ctx.ellipse(x + 4 * scale, y + r * .9, r, r * .45, 0, 0, 7);
  ctx.fill();

  const spinActive = special?.type === 'spin';
  const rotation = spinActive
    ? ((t - (special.startTime ?? t)) / Math.max(0.01, special.duration || 1)) * Math.PI * 2 * (special.revolutions || 2)
    : 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 7);
  ctx.fill();

  if (im) face(ctx, im, 0, 0, r, p.zoom || 1, p.x || 0, p.y || 0);

  ctx.strokeStyle = hi ? '#fff' : im ? color : 'rgba(0,0,0,.55)';
  ctx.lineWidth = (hi ? 8 : im ? 6 : 3) * scale;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 7);
  ctx.stroke();

  if (!im) {
    const number = String(p.n ?? '');
    ctx.save();
    ctx.fillStyle = ink(color);
    ctx.font = `700 ${Math.round(28 * scale)}px Arial,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,.65)';
    ctx.shadowBlur = 2 * scale;
    ctx.shadowOffsetY = 1 * scale;
    ctx.lineWidth = 1 * scale;
    ctx.strokeStyle = '#fff';
    ctx.strokeText(number, 0, 1);
    ctx.fillText(number, 0, 1);
    ctx.restore();
  }
  ctx.restore();

  if (spinActive && special.vfx !== false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t * 7);
    ctx.globalAlpha = Math.max(0, Math.min(1, special.vfxIntensity ?? 1));
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 2 * scale;
    ctx.setLineDash([5 * scale, 7 * scale]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.35, 0, Math.PI * 1.7);
    ctx.stroke();
    ctx.restore();
  }

  if (showName && p.name) {
    ctx.font = `700 ${Math.round(28 * scale)}px Arial,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 7 * scale;
    ctx.strokeStyle = '#0b1216';
    ctx.lineJoin = 'round';
    ctx.strokeText(p.name, x, y + r + 22 * scale);
    ctx.fillStyle = '#fff';
    ctx.fillText(p.name, x, y + r + 22 * scale);
  }

  ctx.globalAlpha = 1;
}

const rnd = (i) => {
  const s = Math.sin(i * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

function subFx(ctx, D, v, t, edit, sel) {
  // Half-time substitutions have no bench or movement animation.
  const hk = edit
    ? (D.kfs[sel]?.htSubs?.length ? D.kfs[sel] : null)
    : [...D.kfs].reverse().find((f) => f.htSubs?.length && t >= f.t && t < f.t + 3);
  if (hk) return;

  const k = edit ? D.kfs[sel] : [...D.kfs].reverse().find((f) => f.subs?.length && t >= f.t && t < f.t + 2.4);
  if (!k?.subs?.length) return;

  const pulse = 6 * (1 + Math.sin(t * 9)), tt = edit ? k.t : t;
  const P = (id) => (!id || !D.teams[id[0]] ? {} : D.teams[id[0]].players[+id.slice(1)] || {});

  k.subs.forEach((s, index) => {
    const team = s.k || s.o[0];
    const benchIndex = k.subs.slice(0, index).filter((item) => (item.k || item.o[0]) === team).length;
    const bw = k.movements?.[s.o]?.benchPoint || benchPosition(team, benchIndex), bench = proj(v, bw);
    const benchScale = depthScale(v, bw);
    ctx.save(); ctx.setLineDash([10 * benchScale, 10 * benchScale]); ctx.strokeStyle = '#bde8f2'; ctx.lineWidth = 5 * benchScale;
    ctx.beginPath(); ctx.arc(bench[0], bench[1], 34 * benchScale, 0, 7); ctx.stroke(); ctx.restore();
    tx(ctx, 'BENCH', bench[0], bench[1] - 42 * benchScale, 22 * benchScale, '#bde8f2', 'center', 800);

    [['i', '\u25b2 ON', '#3ddc84'], ['o', '\u25bc OFF', '#ff5d5d']].forEach(([key, lab, c]) => {
      const playerId = key === 'o' ? s.o : s.i, m = k.movements?.[playerId], duration = m?.duration || k.subDuration || 2.4;
      const u = edit ? 1 : cl(t - k.t, 0, duration) / duration, eased = u * u * (3 - 2 * u);
      const p = P(playerId);
      const goalkeeper = String(p.role || '').toUpperCase() === 'GK';
      const world = goalkeeper
        ? (key === 'o' ? m?.start : m?.end) || pos(D, playerId, tt)
        : m?.start && m?.end
        ? [m.start[0] + (m.end[0] - m.start[0]) * eased, m.start[1] + (m.end[1] - m.start[1]) * eased]
        : (key === 'o' ? bw : pos(D, s.i, tt));
      const point = renderPlayerPosition(v, world, p), q = proj(v, point);
      const scale = depthScale(v, point), r = 27 * (p.size || 1) * scale;

      ctx.strokeStyle = c; ctx.lineWidth = 7 * scale;
      ctx.beginPath(); ctx.arc(q[0], q[1], r + (10 + pulse) * scale, 0, 7); ctx.stroke();
      tx(ctx, lab, q[0], q[1] - r - 30 * scale, 24 * scale, c, 'center', 800);

      if (!goalkeeper && m?.start && m?.end) { // the path: OFF = spot -> bench, ON = bench -> spot
        const a = proj(v, m.start), b = proj(v, m.end);
        const pathScale = depthScale(v, world);
        ctx.save(); ctx.setLineDash([14 * pathScale, 12 * pathScale]); ctx.strokeStyle = c + 'aa'; ctx.lineWidth = 5 * pathScale;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore();
      }
    });
  });

}

export function draw(ctx, D, t, edit, sel, se, previousRun = null) {
  const cur = D.kfs[sel];
  const s0 = edit ? cur : stAt(D, t);
  const substitutionFrame = !!(s0.subs?.length || s0.htSubs?.length || s0.isolation === 'substitution');
  const field = substitutionFrame ? 'full' : s0.field;
  const v = view(field, D.meta.fit, frameSw(s0));
  const m = D.meta, TA = D.teams.A, TB = D.teams.B;
  const prev = edit && sel > 0 ? D.kfs[sel - 1] : null;
  const celebration = edit ? null : [...D.kfs].reverse().find((k) =>
    k.comment?.type === 'goal' && t >= k.t && t < k.t + 2.4
  );
  const scoringTeam = celebration && (celebration.goalFor || celebration.actor?.[0]);
  const attacksUp = !!scoringTeam && attackDir(scoringTeam, frameSw(celebration)) > 0;
  const celebrationTeam = scoringTeam;
  const celebrationReset = celebration && D.kfs.slice(D.kfs.indexOf(celebration) + 1)
    .find((frame) => frame.reset);
  const scorerId = celebration && (
    (() => {
      const goalEvent = D.events?.find((event) => event.id === celebration.evId);
      return Number.isInteger(goalEvent?.i) ? `${celebrationTeam}${goalEvent.i}` : null;
    })()
  );
  const celebrationStart = celebration ? Object.fromEntries(['A', 'B'].map((team) => [
    team,
    (D.teams[team]?.players || []).map((_, index) => pos(D, `${team}${index}`, celebration.t))
  ])) : null;
  const celebrationGroup = new Set();
  if (celebration && celebrationTeam) {
    const candidates = (D.teams[celebrationTeam]?.players || [])
      .map((player, index) => ({ player, id: `${celebrationTeam}${index}`, index }))
      .filter(({ player, id }) =>
        String(player.role || '').toUpperCase() !== 'GK' &&
        presence(D, player, celebration.t, false) > 0 &&
        (id !== scorerId)
      );
    const scorer = scorerId && D.teams[celebrationTeam]?.players?.[+scorerId.slice(1)];
    if (scorer && String(scorer.role || '').toUpperCase() !== 'GK') celebrationGroup.add(scorerId);
    const scorerPoint = scorerId
      ? celebrationStart?.[celebrationTeam]?.[+scorerId.slice(1)]
      : celebrationStart?.[celebrationTeam]?.find(Boolean);
    candidates.sort((a, b) => {
      const pa = celebrationStart[celebrationTeam][a.index];
      const pb = celebrationStart[celebrationTeam][b.index];
      return Math.hypot(pa[0] - scorerPoint[0], pa[1] - scorerPoint[1]) -
        Math.hypot(pb[0] - scorerPoint[0], pb[1] - scorerPoint[1]);
    });
    for (const candidate of candidates) {
      if (celebrationGroup.size >= 5) break;
      celebrationGroup.add(candidate.id);
    }
  }
  const celebrationPosition = (id) => {
    const player = D.teams[id[0]]?.players[+id.slice(1)];
    if (!celebration || !player || presence(D, player, celebration.t, false) <= 0) return pos(D, id, t);
    const start = celebrationStart[id[0]][+id.slice(1)];
    if (id[0] !== celebrationTeam || !celebrationGroup.has(id)) {
      const target = celebrationReset?.[id[0]]?.[+id.slice(1)];
      if (!target) return start;
      const zone = zoneFor(player, id[0], D.teams[id[0]].formation, !!celebration.sw);
      const targetTeam = projectIntoZone(zone, pointTeamFrame(id[0], target, !!celebration.sw));
      const boundedTarget = pointWorld(id[0], targetTeam, !!celebration.sw);
      const u = cl((t - celebration.t) / 2.2, 0, 1);
      const eased = u * u * (3 - 2 * u);
      return [start[0] + (boundedTarget[0] - start[0]) * eased, start[1] + (boundedTarget[1] - start[1]) * eased];
    }

    const cornerX = rnd((celebration.id || 1) * 31) < 0.5 ? 3 : 65;
    const goalY = attacksUp ? 103 : 2;
    const seed = (celebration.id || 1) * 101 + (id[0] === 'A' ? 37 : 73) + (+id.slice(1) * 17);
    const inward = Math.atan2(goalY > 52 ? -1 : 1, cornerX < 34 ? 1 : -1);
    const angle = inward + (rnd(seed) - 0.5) * Math.PI / 2, radius = 5 + rnd(seed + 11) * 7;
    const target = [
      cl(cornerX + Math.cos(angle) * radius, 2, 66),
      cl(goalY + Math.sin(angle) * radius, 1, 104)
    ];
    const zone = zoneFor(player, id[0], D.teams[id[0]].formation, !!celebration.sw);
    const targetTeam = projectIntoZone(zone, pointTeamFrame(id[0], target, !!celebration.sw));
    const boundedTarget = pointWorld(id[0], targetTeam, !!celebration.sw);
    const u = cl((t - celebration.t) / 0.7, 0, 1);
    const eased = u * u * (3 - 2 * u);
    return [start[0] + (boundedTarget[0] - start[0]) * eased, start[1] + (boundedTarget[1] - start[1]) * eased];
  };

  pitch(ctx, v, field);
  if (edit && m.showPitchDebug) pitchDebug(ctx, v);
  if (edit && (m.showZoneDebug || m.showReactionRadius || m.showLeash || m.showHomePosition || m.showTargetLines)) zoneDebug(ctx, D, v, s0);
  if (m.showGhost && previousRun) {
    ctx.save();
    ctx.globalAlpha = 0.22;
    const ghostTime = edit ? s0.t : t;
    ['A', 'B'].forEach((team) => {
      (previousRun.teams?.[team]?.players || []).forEach((player, index) => {
        const position = getBakedPosition(previousRun, `${team}${index}`, ghostTime);
        if (!position || !inView(v, position, 2.5)) return;
        const rendered = renderPlayerPosition(v, position, player);
        const q = proj(v, rendered);
        ctx.fillStyle = team === 'A' ? '#00e5ff' : '#f5c542';
        ctx.beginPath();
        ctx.arc(q[0], q[1], 18 * depthScale(v, rendered), 0, Math.PI * 2);
        ctx.fill();
      });
    });
    ctx.restore();
  }
  drawStadiumFlashes(ctx, D, v, t, edit, visualDrawHelpers);
  if (import.meta.env?.DEV && edit && m.showVisualDebug) drawVisualDebugZones(ctx, v);
  ctx.save();
  try {
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  if (prev && cur.isolation !== 'substitution') {
    // Dashed lines: how far everything moves from the previous keyframe.
    ctx.globalAlpha = .55;

    const L = (a, b, c) => {
      const p1 = proj(v, a), p2 = proj(v, b);
      ctx.strokeStyle = c;
      ctx.lineWidth = 5 * depthScale(v, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      ctx.setLineDash([12 * depthScale(v, a), 12 * depthScale(v, a)]);
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
    };

    L(renderBallPosition(v, bAt(D, prev)), renderBallPosition(v, bAt(D, cur)), '#f5c542');

    cur.A.forEach((p, i) => {
      if (isVisibleAt(D, `A${i}`, prev.t, prev) && isVisibleAt(D, `A${i}`, cur.t, cur)) L(prev.A[i], p, TA.color);
    });

    cur.B.forEach((p, i) => {
      if (isVisibleAt(D, `B${i}`, prev.t, prev) && isVisibleAt(D, `B${i}`, cur.t, cur)) L(prev.B[i], p, TB.color);
    });

    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  const scoredGoalReached = s0.goalFor && isBallInsideGoal(s0.goalFor, frameSw(s0), pos(D, 'ball', t));
  const showBallTrail = shouldShowGoalTrail(D, t) ||
    ((s0.comment?.type === 'goal' || !!s0.showBallTrail) && !scoredGoalReached);
  if (!edit && showBallTrail) {
    ctx.strokeStyle = '#f5c542';
    ctx.lineCap = 'round';
    const trail = [];
    for (let s = 18; s >= 0; s--) {
      const world = pos(D, 'ball', Math.max(0, t - s * .05));
      if (!insideBallWorldLimits(v, world)) {
        trail.push(null);
        continue;
      }
      const visibleWorld = renderBallPosition(v, world);
      trail.push({ world: visibleWorld, screen: proj(v, visibleWorld) });
    }
    for (let i = 1; i < trail.length; i++) {
      if (!trail[i - 1] || !trail[i]) continue;
      const point = trail[i].world, scale = depthScale(v, point);
      ctx.lineWidth = 7 * scale;
      ctx.setLineDash([18 * scale, 14 * scale]);
      ctx.beginPath();
      ctx.moveTo(trail[i - 1].screen[0], trail[i - 1].screen[1]);
      ctx.lineTo(trail[i].screen[0], trail[i].screen[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  const P = (k, T) => T.players.forEach((p, i) => {
    const id = k + i;

    const activeSub = D.kfs.find((f) =>
      f.isolation === 'substitution' &&
      f.subs?.length &&
      t >= f.t &&
      t <= f.t + (+f.subDuration || 2.4)
    );

    let al = s0.visiblePlayers?.includes(id) ? 1 : s0.hidden?.includes(id) ? 0 : presence(D, p, t, edit);

    if (activeSub?.subs?.some((s) => s.i === id || s.o === id)) al = 1;   // both walk at full opacity (the outgoing no longer fades before he reaches the bench)

    if (al > 0) {
      const original = edit ? gp(cur, id) : pos(D, id, t);
      if (!inView(v, original, 2.5)) return;
      const position = renderPlayerPosition(v, original, p);
      const nameOverride = s0.nameVisibility?.[id];
      const showNames = mustShowNames(D, s0) ||
        (nameOverride === true ? true : nameOverride === false ? false : (s0.showNames ?? m.showNames));
      const configuredSpecial = s0.specials?.[id];
      const specialStart = s0.t + (+configuredSpecial?.start || 0);
      const special = edit
        ? configuredSpecial?.type === 'spin' && t >= specialStart &&
          t <= specialStart + (+configuredSpecial.duration || 1.2)
          ? {
            ...configuredSpecial,
            startTime: specialStart,
            revolutions: configuredSpecial.revolutions || 2
          }
          : null
        : getBakedSpecialAt(D, t, id);
      dot(ctx, v, position, p, T.color, edit && se === id, showNames, al,
        special, t);
      if (edit && m.showLineupDebug) {
        const q = proj(v, position);
        const scale = depthScale(v, position);
        const rowCol = p.row && p.col ? `${p.row}:${p.col}` : '-:-';
        tx(ctx, `${rowCol} ${p.role || '?'} id:${p.apiPositionId ?? '-'}`,
          q[0] + 30 * scale, q[1] - 25 * scale, 14 * scale, '#fff', 'left', 700, 160 * scale);
      }
    }
  });

  P('B', TB);
  P('A', TA);

  const ballPosition = renderBallPosition(v, edit ? bAt(D, cur) : pos(D, 'ball', t)), bp = proj(v, ballPosition), ballScale = depthScale(v, ballPosition), br = 15 * ballScale;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(bp[0], bp[1], br, 0, 7);
  ctx.fill();

  ctx.strokeStyle = edit && se === 'ball' ? '#00e5ff' : '#14202a';
  ctx.lineWidth = (edit && se === 'ball' ? 9 : 4) * ballScale;
  ctx.stroke();

  subFx(ctx, D, v, t, edit, sel);
  drawSpotlights(
    ctx,
    D,
    s0,
    prev,
    v,
    proj,
    (id) => edit ? gp(cur, id) : pos(D, id, t),
    t
  );

  } finally {
  ctx.restore();
  }

  ui(ctx, D, t, edit, sel);

  if (edit) {
    tx(
      ctx,
      `KEYFRAME ${sel + 1} \u00b7 ${cur.t}s \u00b7 ${field.toUpperCase()} FIELD${cur.hold ? ' \u00b7 ball with ' + cur.hold : ''}`,
      W - SIDE, FIELD_TOP + 16, 26, '#00e5ff', 'right', 700
    );
  }

  if (!edit) {
    for (let i = 1; i < D.kfs.length; i++) {
      const k = D.kfs[i];

      if (
        (k.field !== D.kfs[i - 1].field || !!k.sw !== !!D.kfs[i - 1].sw) &&
        t >= k.t &&
        t - k.t < .25
      ) {
        ctx.globalAlpha = .9 * (1 - (t - k.t) / .25);
        ctx.fillStyle = '#0c1115';
        ctx.fillRect(0, v.top, W, v.bot - v.top);
        ctx.globalAlpha = 1;
      }
    }

    const g = celebration;

    if (g) {
      const k = t - g.t;
      const celebrationWorld = g.actor ? celebrationPosition(g.actor) : [34, 90];
      const sp = proj(v, celebrationWorld), celebrationScale = depthScale(v, celebrationWorld);

      ctx.strokeStyle = `rgba(255,255,255,${.5 + .4 * Math.sin(t * 8)})`;
      ctx.lineWidth = 6 * celebrationScale;
      ctx.beginPath();
      ctx.arc(sp[0], sp[1], 44 * celebrationScale, 0, 7);
      ctx.stroke();

      for (let j = 0; j < 40; j++) {
        const a = rnd(j) * 6.283, vv = 150 + rnd(j + 50) * 320;
        ctx.globalAlpha = Math.max(0, 1 - k / 2.2);
        ctx.fillStyle = ['#00e5ff', '#f5c542', '#fff'][j % 3];
        ctx.fillRect(
          sp[0] + Math.cos(a) * vv * k,
          sp[1] - 60 + Math.sin(a) * vv * k + 220 * k * k,
          14 * celebrationScale, 14 * celebrationScale
        );
      }

      ctx.globalAlpha = Math.min(1, (2.4 - k) / .5);
      const s = Math.min(1, k / .3), e = 1 + .18 * Math.sin(s * 3.14);

      ctx.save();
      ctx.translate(W / 2, 1060);
      ctx.scale(s * e, s * e);
      ctx.font = `900 230px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 22;
      ctx.strokeStyle = '#0b1216';
      ctx.lineJoin = 'round';
      ctx.strokeText('GOAL!', 0, 0);
      ctx.fillStyle = '#f5c542';
      ctx.fillText('GOAL!', 0, 0);
      ctx.restore();

      ctx.globalAlpha = 1;
    }
  }
}