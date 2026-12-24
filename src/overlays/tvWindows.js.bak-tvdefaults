import matchRules from '../rules/matchRules.js';

const isGoal = (f) => !!f.goalFor || f.comment?.type === 'goal';
const keyOf = (f) => f.preset?.group ?? f.momentId;

export const clipId = (D, key) => (D.match?.id ?? 'local') + '|' + key;

// Read only: never changes D.
export function getTvWindows(D) {
  const frames = D.kfs || [];
  const groups = new Map();
  frames.forEach((f, i) => {
    const key = keyOf(f);
    if (key == null || f.reset || f.kickoffRestart || (!f.preset && !isGoal(f))) return;
    const g = groups.get(key) || { first: i, last: i, goal: null };
    g.last = i;
    if (g.goal == null && isGoal(f)) g.goal = i;
    groups.set(key, g);
  });

  return [...groups].map(([key, g]) => {
    const anchor = g.goal ?? g.last;
    const head = frames[anchor];
    let next = anchor + 1;
    while (next < frames.length) {
      const f = frames[next];
      const samePreset = head.preset && f.preset?.group === head.preset.group;
      const celebrating = f.celebration && f.momentId === head.momentId;
      if (f.reset || f.kickoffRestart || !(samePreset || celebrating)) break;
      next++;
    }
    const clip = D.meta?.tvClips?.[clipId(D, key)];
    const fromStart = g.goal == null || clip?.startAt === 'presetStart';
    return {
      key,
      startT: frames[fromStart ? g.first : g.goal].t,
      endT: frames[next]?.t ?? frames.at(-1).t + (matchRules.tailSeconds ?? 1.2),
      isGoal: g.goal != null,
      goalT: g.goal == null ? null : frames[g.goal].t,
      half: head.half,
      score: head.score,
      minute: head.minute,
      team: head.goalFor || head.preset?.side || head.actor?.[0] || 'A',
      scorer: head.scorer || head.actor || null
    };
  }).sort((a, b) => a.startT - b.startT);
}
