// Goal celebration keyframes that belong to their preset.
import { attackDir, frameSw, opponentGoalY } from './orientation.js';
import { RESET_EVENT_KEYS } from './engine/apiFacts.js';
import matchRules from './rules/matchRules.js';

export const CORNERS = [['auto', 'Auto (nearest side)'], ['left', 'Left corner'], ['right', 'Right corner']];
export const cornerFor = (D, group) =>
  D.meta?.celebrationCorners?.[group] || D.meta?.celebrationCorner || 'auto';

const isGoal = (f) => !!f.goalFor;
const goalIndex = (D, group) => D.kfs.findIndex((f) => f.preset?.group === group && isGoal(f));
const round = (v) => +v.toFixed(3);

// Removes the celebration after a preset goal and closes the time gap. Changes D.
export function removeCelebration(D, group) {
  const g = goalIndex(D, group);
  if (g < 0) return D;
  const goal = D.kfs[g];
  let end = g + 1;
  while (end < D.kfs.length && D.kfs[end].celebration &&
    (D.kfs[end].preset?.group === group || D.kfs[end].momentId === goal.momentId)) end++;
  if (end === g + 1) return D;
  const gap = D.kfs[end - 1].t - goal.t;
  const removed = new Set(D.kfs.slice(g + 1, end).map((f) => f.id));
  D.kfs.splice(g + 1, end - g - 1);
  for (let i = g + 1; i < D.kfs.length; i++) D.kfs[i].t = round(D.kfs[i].t - gap);
  ['A', 'B'].forEach((team) => D.teams[team].players.forEach((p) => {
    if (removed.has(p.join)) p.join = goal.id;
    if (removed.has(p.leave)) p.leave = goal.id;
  }));
  return D;
}

// (Re)builds the celebration of one preset. Changes D and returns it.
export function applyCelebration(D, group) {
  removeCelebration(D, group);
  const g = goalIndex(D, group);
  if (g < 0) return D;
  const goal = D.kfs[g];
  const side = goal.goalFor;
  const sw = frameSw(goal);
  const cfg = matchRules.celebration;
  const onPitch = (q) => Array.isArray(q) && q[0] >= 0 && q[0] <= 68 &&
    Math.abs(q[0] - 65.5) > 0.01 && q[1] >= 0 && q[1] <= 105;
  const squad = D.teams[side].players.map((p, index) => ({
    id: side + index, index, role: String(p.role || p.autoRole || 'MID').toUpperCase(),
    point: goal[side]?.[index]
  })).filter((e) => e.role !== 'GK' && onPitch(e.point) && !goal.hidden?.includes(e.id));

  const scorerId = goal.scorer || goal.actor;
  const scorer = squad.find((e) => e.id === scorerId);
  const choice = cornerFor(D, group);
  const left = choice === 'left' || (choice !== 'right' && (scorer?.point[0] ?? 34) < 34);
  const goalY = opponentGoalY(side, sw);
  const dir = attackDir(side, sw);
  const corner = [left ? cfg.cornerInset : 68 - cfg.cornerInset, goalY - dir * cfg.cornerInset];

  const mates = squad.filter((e) => e !== scorer)
    .sort((a, b) => Math.hypot(a.point[0] - corner[0], a.point[1] - corner[1]) -
      Math.hypot(b.point[0] - corner[0], b.point[1] - corner[1]))
    .slice(0, cfg.teammates);
  const group_ = scorer ? [scorer, ...mates] : mates;
  if (!group_.length) return D;

  const targets = new Map();
  if (scorer) targets.set(scorer.id, corner);
  mates.forEach((mate, j) => {
    const angle = mates.length > 1 ? j * (Math.PI / 2) / (mates.length - 1) : Math.PI / 4;
    targets.set(mate.id, [
      corner[0] + (left ? 1 : -1) * Math.cos(angle) * cfg.ringRadius,
      corner[1] - dir * Math.sin(angle) * cfg.ringRadius
    ]);
  });

  const RUN_FRAMES = 3;
  const HOLD_SECONDS = 0.4;
  const RUN_SPEED = 14; // metres per second: raise for a faster celebration
  const distance = Math.max(...group_.map((e) => {
    const to = targets.get(e.id);
    return Math.hypot(to[0] - e.point[0], to[1] - e.point[1]);
  }));
  const runSeconds = Math.min(1.8, Math.max(0.9, distance / RUN_SPEED));
  const step = runSeconds / RUN_FRAMES;
  const total = RUN_FRAMES + 1;
  let id = Math.max(0, ...D.kfs.map((f) => Number(f.id) || 0));
  const added = [];

  for (let n = 1; n <= total; n++) {
    const frame = structuredClone(goal);
    [...RESET_EVENT_KEYS, 'popup', 'banner', 'spotlights', 'specials', 'engineTargets',
      'engineTurnover', 'instant', 'shot', 'pass', 'kickoff', 'ballMovement', 'manual']
      .forEach((key) => delete frame[key]);
    const amount = Math.min(1, n / RUN_FRAMES);
    frame.movements = {};
    group_.forEach((e) => {
      const to = targets.get(e.id);
      frame[side][e.index] = [
        e.point[0] + (to[0] - e.point[0]) * amount,
        e.point[1] + (to[1] - e.point[1]) * amount
      ];
    });
    Object.assign(frame, {
      id: ++id,
      t: round(goal.t + Math.min(n, RUN_FRAMES) * step + (n > RUN_FRAMES ? HOLD_SECONDS : 0)),
      celebration: true,
      hold: null,
      actor: scorer?.id || null,
      zoneExempt: Object.fromEntries(group_.map((e) => [e.id, 'celebration'])),
      comment: { type: 'info', text: 'Goal celebration' },
      generated: { source: 'preset' },
      preset: {
        ...structuredClone(goal.preset),
        role: 'celebration',
        tactical: false,
        participants: Object.fromEntries(group_.map((e) => [e.id, true]))
      }
    });
    added.push(frame);
  }

  const shift = runSeconds + HOLD_SECONDS;
  for (let i = g + 1; i < D.kfs.length; i++) D.kfs[i].t = round(D.kfs[i].t + shift);
  D.kfs.splice(g + 1, 0, ...added);
  return D;
}

export function applyAllCelebrations(D) {
  const groups = new Set((D.kfs || []).filter((f) => isGoal(f) && f.preset?.group)
    .map((f) => f.preset.group));
  groups.forEach((group) => applyCelebration(D, group));
  return D;
}
