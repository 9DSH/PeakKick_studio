const isGoal = (f) => !!f.goalFor || f.comment?.type === 'goal';

// Removes a preset with its celebration and the reset / kick-off that followed it.
// Changes D. Returns the number of keyframes removed (0 = none, -1 = too few would remain).
export function removePreset(D, group) {
  const kfs = D.kfs;
  const drop = new Set(kfs.flatMap((f, i) => (f.preset?.group === group ? [i] : [])));
  if (!drop.size) return 0;
  const moments = new Set([...drop].map((i) => kfs[i].momentId).filter(Boolean));
  const hadGoal = [...drop].some((i) => isGoal(kfs[i]));
  kfs.forEach((f, i) => {
    if (drop.has(i) || !drop.has(i - 1) || f.lineupStart || f.ph) return;
    if ((f.celebration && moments.has(f.momentId)) ||
        (f.reset && f.generated?.source === 'reset') ||
        (hadGoal && f.kickoffRestart)) drop.add(i);
  });
  if (kfs.length - drop.size < 2) return -1;

  const removedIds = new Set([...drop].map((i) => kfs[i].id));
  const kept = [];
  const goals = [0, 0];
  let shift = 0;
  kfs.forEach((f, i) => {
    if (drop.has(i)) {
      if (i > 0) shift += f.t - kfs[i - 1].t;
      if (f.apiFact && f.ev === 'goal' && f.outcome === 'goal') goals[f.goalFor === 'B' ? 1 : 0]++;
      return;
    }
    f.t = +Math.max(0, f.t - shift).toFixed(3);
    if (Array.isArray(f.score)) f.score = f.score.map((s, side) => Math.max(0, s - goals[side]));
    kept.push(f);
  });

  // Players who joined or left on a removed keyframe move to the next kept one.
  const replacement = (id) => {
    const from = kfs.findIndex((f) => f.id === id);
    const next = kfs.slice(from).find((f) => !removedIds.has(f.id));
    return (next || kept.at(-1)).id;
  };
  ['A', 'B'].forEach((team) => D.teams[team].players.forEach((p) => {
    if (removedIds.has(p.join)) p.join = replacement(p.join);
    if (removedIds.has(p.leave)) p.leave = replacement(p.leave);
  }));

  D.kfs = kept;
  if (D.meta?.presetDurations) delete D.meta.presetDurations[group];
  return drop.size;
}
