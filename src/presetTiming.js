import { roleSpeed } from './rules/matchRules.js';

const MIN_STEP = 0.1;
const round = (value) => +value.toFixed(3);

export function getPresetSpan(D, group) {
  const indexes = D.kfs.flatMap((frame, index) => frame.preset?.group === group ? [index] : []);
  if (indexes.length < 2) return null;
  const first = indexes[0], last = indexes.at(-1);
  return { first, last, duration: D.kfs[last].t - D.kfs[first].t, min: (last - first) * MIN_STEP };
}

// Players who would have to run faster than their top speed at this length.
function tooFast(D, first, last) {
  const ids = new Set();
  for (let i = first + 1; i <= last; i++) {
    const a = D.kfs[i - 1], b = D.kfs[i];
    ['A', 'B'].forEach((team) => D.teams[team].players.forEach((player, p) => {
      const from = a[team]?.[p], to = b[team]?.[p];
      if (!from || !to || b.hidden?.includes(`${team}${p}`)) return;
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) / (b.t - a.t) > roleSpeed(player.role) + 0.05) {
        ids.add(`${team}${p}`);
      }
    }));
  }
  return ids.size;
}

// Mutates D: rescales the group's keyframes and moves everything after it.
export function setPresetDuration(D, group, seconds) {
  const span = getPresetSpan(D, group);
  if (!span || !Number.isFinite(seconds) || span.duration <= 0) return null;
  const { first, last } = span;
  const factor = Math.max(span.min, seconds) / span.duration;
  const old = D.kfs.map((frame) => frame.t);
  for (let i = first + 1; i <= last; i++) {
    const frame = D.kfs[i];
    frame.t = round(Math.max(D.kfs[i - 1].t + MIN_STEP, old[first] + (old[i] - old[first]) * factor));
    frame.timeScaled = true;
    Object.values(frame.movements || {}).forEach((movement) => {
      if (!String(movement.type).startsWith('bench')) movement.duration = round(frame.t - D.kfs[i - 1].t);
    });
  }
  for (let i = first; i <= last; i++) {
    Object.values(D.kfs[i].specials || {}).forEach((special) => {
      if (special.start) special.start = round(special.start * factor);
      if (special.duration) special.duration = round(Math.max(0.1, special.duration * factor));
    });
  }
  const shift = D.kfs[last].t - old[last];
  for (let i = last + 1; i < D.kfs.length; i++) D.kfs[i].t = round(old[i] + shift);
  const duration = round(D.kfs[last].t - D.kfs[first].t);
  D.meta.presetDurations = { ...D.meta.presetDurations, [group]: duration };
  return { duration, tooFast: tooFast(D, first, last) };
}

// Re-applies chosen lengths after a timeline has been rebuilt.
export function applyPresetDurations(D) {
  Object.entries(D.meta?.presetDurations || {}).forEach(([group, seconds]) =>
    setPresetDuration(D, group, seconds));
  return D;
}
