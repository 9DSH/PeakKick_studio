import { frameSw, opponentGoalY } from '../orientation.js';

export const STAT_SOURCES = [
  ['minute', 'Goal minute'], ['distance', 'Shot distance'], ['xg', 'xG'], ['score', 'Score'],
  ['scorer', 'Scorer'], ['assist', 'Assist'], ['custom', 'Custom text']
];
export const DEFAULT_STATS = [
  { id: 'minute', label: 'Score minute', source: 'minute', value: '' },
  { id: 'distance', label: 'Distance', source: 'distance', value: '' },
  { id: 'xg', label: 'xG', source: 'xg', value: '' }
];
// ===== FONTS: try your own here =====
const LABEL_FONT = { family: 'Bahnschrift, "Segoe UI", sans-serif', weight: 600 };
const VALUE_FONT = { family: 'Impact, "Arial Narrow", sans-serif', weight: 400 };
// ====================================
const clamp = (v, a, b, d) => Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d;

export function normalizeFieldStats(s = {}) {
  return {
    enabled: s.enabled !== false,
    delay: clamp(s.delay, 0, 6, 0.6),
    writeSeconds: clamp(s.writeSeconds, 0.5, 8, 2),
    holdSeconds: clamp(s.holdSeconds, 2, 10, 4),
    startDelay: clamp(s.startDelay, 0, 15, 0),         // seconds after the preset starts
    displaySeconds: clamp(s.displaySeconds, 0, 30, 0), // 0 = until the preset ends
    posX: clamp(s.posX, 10, 58, 34),      // metres across the pitch
    depth: clamp(s.depth, 8, 50, 29),     // metres out from the goal line
    width: clamp(s.width, 20, 62, 46),    // metres wide
    stats: (Array.isArray(s.stats) ? s.stats : DEFAULT_STATS).map((x) => ({
      id: String(x.id), label: String(x.label ?? ''), source: x.source || 'custom', value: String(x.value ?? '')
    }))
  };
}

export const isGoalFrame = (f) => !!(f && (f.goalFor || f.comment?.type === 'goal' || f.ev === 'goal') &&
  !['missed', 'saved', 'post'].includes(f.outcome));
export const showsStats = (f) => !!f && f.popup?.enabled !== false &&
  (isGoalFrame(f) || f.popup?.enabled === true);

export function autoValue(D, frame, source) {
  const event = (D.events || []).find((e) => e.id === frame.evId) || {};
  const id = frame.scorer || event.scorer || event.player || frame.actor;
  const player = (pid) => D.teams?.[pid?.[0]]?.players?.[Number(pid?.slice(1))];
  const shot = (D.source?.shots || []).find((s) => s.playerId === id &&
    (event.m == null || s.minute == null || s.minute === event.m));
  if (source === 'minute') {
    const m = Math.floor(Number(event.m ?? frame.minute) || 0);
    return (frame.half === 1 && m > 45 ? '45+' + (m - 45) : String(m)) + "'";
  }
  if (source === 'xg') {
    const v = frame.xg ?? event.xg ?? shot?.expectedGoals;
    return v == null ? '–' : Number(v).toFixed(2);
  }
  if (source === 'distance') {
    if (shot?.distance != null) return Math.round(shot.distance) + ' m';
    const p = frame[id?.[0]]?.[Number(id?.slice(1))];
    if (!p) return '–';
    const goalY = opponentGoalY(id[0], frameSw(frame));
    return Math.round(Math.hypot(p[0] - 34, p[1] - goalY)) + ' m';
  }
  if (source === 'score') return frame.score ? frame.score[0] + ' – ' + frame.score[1] : '–';
  if (source === 'scorer') return player(id)?.name || '–';
  if (source === 'assist') return player(frame.assister || event.assister)?.name || '–';
  return '';
}

// Order: value set for this goal, then fixed value from settings, then automatic.
export function statValue(D, frame, stat) {
  const legacy = ['minute', 'distance', 'xg'].includes(stat.source) ? frame.popup?.[stat.source] : null;
  const own = frame.popup?.values?.[stat.id] ?? legacy;
  if (own != null && own !== '') return String(own);
  return stat.value !== '' ? stat.value : autoValue(D, frame, stat.source);
}

let layer = null;
// Draws the chalk lettering flat. progress 0..1 is how much has been written.
function paint(items, progress, accent) {
  const cols = Math.min(3, items.length), rows = Math.ceil(items.length / cols);
  const W = 1200, rowH = 270;
  if (!layer) layer = document.createElement('canvas');
  layer.width = W; layer.height = rows * rowH;
  const c = layer.getContext('2d');
  c.textBaseline = 'middle';
  c.lineCap = 'round';
  const units = items.length * 2;
  let pen = null;
  const write = (text, cx, y, size, max, unit, font) => {
    const local = Math.max(0, Math.min(1, progress * units - unit));
    if (!local) return;
    c.font = font.weight + ' ' + size + 'px ' + font.family;
    const w = Math.min(max, c.measureText(text).width);
    const left = cx - w / 2;
    c.save();
    c.beginPath();
    c.rect(left - 8, y - size * 0.8, (w + 16) * local, size * 1.6);
    c.clip();
    c.textAlign = 'center';
    c.lineWidth = size * 0.09;
    c.strokeStyle = 'rgba(6, 30, 14, 0)';
    c.strokeText(text, cx, y, max);
    c.fillStyle = '#fbfff7d1';
    c.fillText(text, cx, y, max);
    c.restore();
    if (local < 1) pen = [left + w * local, y + Math.sin(local * 40) * size * 0.2];
  };
  items.forEach((item, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, items.length - row * cols);
    const colW = W / inRow, cx = colW * (i % cols + 0.5), top = row * rowH;
    write(item.label, cx, top + 55, 52, colW - 30, i * 2, LABEL_FONT);
    write(item.value, cx, top + 165, 118, colW - 40, i * 2 + 1, VALUE_FONT);
  });
  if (pen) {
    c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 30;
    c.beginPath(); c.arc(pen[0], pen[1], 11, 0, Math.PI * 2); c.fill();
  }
  return layer;
}

// Maps one texture triangle onto its projected position on the pitch.
function triangle(ctx, image, s, d) {
  const [[x0, y0], [x1, y1], [x2, y2]] = s;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const solve = (a, b, c) => {
    const p = ((b - a) * (y2 - y0) - (c - a) * (y1 - y0)) / det;
    const q = ((c - a) * (x1 - x0) - (b - a) * (x2 - x0)) / det;
    return [p, q, a - p * x0 - q * y0];
  };
  const [a, c, e] = solve(d[0][0], d[1][0], d[2][0]);
  const [b, dd, f] = solve(d[0][1], d[1][1], d[2][1]);
  const mx = (d[0][0] + d[1][0] + d[2][0]) / 3, my = (d[0][1] + d[1][1] + d[2][1]) / 3;
  ctx.save();
  ctx.beginPath();
  d.forEach(([x, y], i) => {
    const len = Math.hypot(x - mx, y - my) || 1;   // small overlap hides seams
    ctx[i ? 'lineTo' : 'moveTo'](x + (x - mx) / len * 0.6, y + (y - my) / len * 0.6);
  });
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, dd, e, f);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

// The goal preset running at match time t: from its first keyframe until its
// celebration ends (the kick-off or reset that follows).
export function goalWindowAt(D, t, includeHidden = false) {
  const kfs = D.kfs, seen = new Set();
  for (let i = 0; i < kfs.length; i++) {
    const frame = kfs[i];
    if (!(showsStats(frame) || (includeHidden && isGoalFrame(frame)))) continue;
    const group = frame.preset?.group, moment = frame.momentId;
    const key = group || moment || frame.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const same = (f) => !f.reset && !f.kickoffRestart && (group
      ? f.preset?.group === group
      : !!moment && f.momentId === moment && f.generated?.source !== 'quiet-moment');
    let first = i, next = i + 1;
    while (first > 0 && same(kfs[first - 1])) first--;
    if (group) first = kfs.findIndex((f) => f.preset?.group === group);
    while (next < kfs.length && (same(kfs[next]) ||
      (kfs[next].celebration && kfs[next].momentId === moment))) next++;
    let startT = kfs[first].t;
    let endT = kfs[next]?.t ?? kfs[kfs.length - 1].t + 1.2;
    if (!group && !moment) { // a hand-made goal with no preset
      startT = frame.t - 3;
      endT = frame.t + 3;
    }
    if (t >= startT && t < endT) return { frame, startT, endT };
  }
  return null;
}

export function drawFieldStats(ctx, D, v, { proj, t, frame: editFrame }) {
  const settings = normalizeFieldStats(D.meta?.overlays?.goalPopup);
  if (!settings.enabled || !settings.stats.length) return;
  const time = editFrame ? editFrame.t : t;
  const span = goalWindowAt(D, time);
  if (!span) return;
  const { frame, startT, endT } = span;
  let progress = 1, alpha = 0.94;
  if (!editFrame) {
    const from = startT + Math.min(settings.startDelay, Math.max(0, endT - startT - 0.5));
    const until = settings.displaySeconds > 0 ? Math.min(endT, from + settings.displaySeconds) : endT;
    if (time < from || time >= until) return;
    progress = Math.min(1, (time - from) / Math.min(settings.writeSeconds, (until - from) * 0.8));
    alpha *= Math.min(1, (until - time) / 0.3);
  }
  const team = frame.goalFor || frame.actor?.[0] || 'A';
  const image = paint(settings.stats.map((s) => ({ label: s.label, value: statValue(D, frame, s) })),
    progress, D.teams[team]?.color || '#f5c542');
  const width = settings.width * (frame.popup?.cardSize || 1);
  const depth = width * image.height / image.width * 1.35;   // stretched like road markings
  const cy = opponentGoalY(team, frameSw(frame)) === 0 ? settings.depth : 105 - settings.depth;
  const nx = 12, ny = 6;
  const src = (i, j) => [image.width * i / nx, image.height * j / ny];
  const dst = (i, j) => proj(v, [settings.posX - width / 2 + width * i / nx, cy + depth / 2 - depth * j / ny]);
  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      [[[i, j], [i + 1, j], [i + 1, j + 1]], [[i, j], [i + 1, j + 1], [i, j + 1]]].forEach((t) =>
        triangle(ctx, image, t.map((p) => src(...p)), t.map((p) => dst(...p))));
    }
  }
  ctx.restore();
}
