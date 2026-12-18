// PitchAPI shot payload mapping: on target when shot.onTarget/on_target is true,
// or when eventType/situation detail contains on-target/goal/saved. This is
// documented only after inspecting the real payload; there is no synthetic guess.
export function shotMatchMinute(shot) {
  const minute = Number(shot?.minute ?? shot?.time?.elapsed ?? shot?.matchMinute ?? 0);
  const added = Number(shot?.minuteAdded ?? shot?.time?.extra ?? 0);
  return minute + (added > 0 ? added : 0);
}

export function shotIsOnTarget(shot) {
  if (shot?.onTarget === true || shot?.on_target === true || shot?.isOnTarget === true) return true;
  const text = `${shot?.eventType || ''} ${shot?.situation || ''} ${shot?.detail || ''} ${shot?.outcome || ''}`
    .toLowerCase();
  return /\bon.target\b|\bsaved\b|\bgoal\b/.test(text);
}

function periodTotals(D, period) {
  const totals = { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0], xg: [0, 0] };
  ['A', 'B'].forEach((team, index) => {
    const stats = D?.teams?.[team]?.stats?.[period] ||
      (period === 'full' ? D?.teams?.[team]?.stats?.full : D?.teams?.[team]?.stats?.h1);
    if (stats) {
      totals.poss[index] = Number(stats.poss ?? stats.possession) || totals.poss[index];
      totals.shots[index] = Number(stats.shots) || 0;
      totals.sot[index] = Number(stats.sot) || 0;
      totals.big[index] = Number(stats.big ?? stats.corners) || 0;
      totals.xg[index] = Number(stats.xg ?? stats.expectedGoals ?? stats.expected_goals) || 0;
    }
  });
  return totals;
}

export function statsAt(D, matchMinute, period) {
  if (D?.kfs?.find((frame) => frame.manual?.stats === true && frame.minute === matchMinute)?.stats) {
    return D.kfs.find((frame) => frame.manual?.stats === true && frame.minute === matchMinute).stats;
  }
  const minute = Number(matchMinute) || 0;
  const shots = D?.source?.shots || [];
  const teamsById = {};
  ['A', 'B'].forEach((team) => {
    const id = D?.teams?.[team]?.id;
    if (id != null) teamsById[String(id)] = team;
  });
  const countShots = [0, 0], countOnTarget = [0, 0];
  let xg = [0, 0];
  shots.forEach((shot) => {
    if (shotMatchMinute(shot) > minute) return;
    const team = teamsById[String(shot.teamId ?? shot.team?.id)] ||
      (String(shot.team || shot.side).toLowerCase() === 'a' ||
       String(shot.team || shot.side).toLowerCase() === 'home' ? 'A' : 'B');
    const index = team === 'A' ? 0 : 1;
    countShots[index]++;
    if (shotIsOnTarget(shot)) countOnTarget[index]++;
    xg[index] += Number(shot.xg ?? shot.expectedGoals ?? 0);
  });
  let stats = {
    poss: period === 'h2'
      ? periodTotals(D, 'h2').poss
      : period === 'full'
        ? periodTotals(D, 'full').poss
        : periodTotals(D, 'h1').poss,
    shots: countShots,
    sot: countOnTarget,
    xg: [Number(xg[0].toFixed(3)), Number(xg[1].toFixed(3))],
    big: periodTotals(D, period || 'h1').big
  };
  if (period === 'h1' || period === 'h2' || period === 'full') {
    const official = periodTotals(D, period);
    stats = {
      ...stats,
      shots: minute >= (period === 'h1' ? 45 : period === 'h2' ? 46 : 90)
        ? official.shots
        : stats.shots,
      sot: minute >= (period === 'h1' ? 45 : period === 'h2' ? 46 : 90)
        ? official.sot
        : stats.sot,
      poss: official.poss,
      xg: official.xg,
      big: official.big
    };
  }
  return stats;
}
