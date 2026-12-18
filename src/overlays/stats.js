export function shotMatchMinute(shot) {
  const minute = Number(shot?.minute ?? shot?.m ?? 0);
  const added = Number(shot?.minuteAdded ?? shot?.minute_added ?? 0);
  return minute >= 45 && added > 0 ? minute + added : minute + (added > 0 ? added / 100 : 0);
}

export function cumulativeXg(D, matchMinute) {
  const totals = { A: 0, B: 0 };
  for (const shot of D?.source?.shots || []) {
    if (shot.isOwnGoal || shot.eventType && String(shot.eventType).toLowerCase() !== 'goal' &&
      String(shot.eventType).toLowerCase() !== 'attempt') continue;
    const minute = shotMatchMinute(shot);
    if (minute <= matchMinute && shot.teamId && totals[shot.teamId] != null) {
      const value = Number(shot.expectedGoals);
      if (Number.isFinite(value)) totals[shot.teamId] += value;
    }
  }
  return totals;
}

export function getOfficialXg(D, period) {
  const result = { A: null, B: null };
  for (const team of ['A', 'B']) {
    const data = D?.teams?.[team]?.stats;
    const value = period === 'h1' ? data?.h1?.xg
      : period === 'h2' ? data?.h2?.xg
        : data?.full?.xg;
    if (value != null && value !== '' && Number.isFinite(+value)) result[team] = +value;
  }
  return result;
}

export function linkGoalToShot(D, goal) {
  if (!goal) return null;
  const matches = (D?.source?.shots || []).filter((shot) => {
    if (shot.isOwnGoal !== !!goal.ownGoal) return false;
    if (String(shot.eventType || '').toLowerCase() !== 'goal') return false;
    const minute = Number(shot.minute);
    const added = Number(shot.minuteAdded || 0);
    return minute === Number(goal.minute) && added === Number(goal.minuteAdded || 0);
  });
  const playerMatches = matches.filter((shot) => shot.playerId === goal.playerId);
  const unique = playerMatches.length === 1 ? playerMatches : matches.length === 1 ? matches : [];
  if (unique.length !== 1) {
    console.warn('No unique xG shot match for goal', goal);
    return null;
  }
  const value = Number(unique[0].expectedGoals);
  return Number.isFinite(value) ? value : null;
}
