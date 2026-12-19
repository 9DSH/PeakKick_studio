// PitchAPI shot payload mapping: on target when shot.onTarget/on_target is true,
// or when eventType/situation detail contains on-target/goal/saved. This is
// documented only after inspecting the real payload; there is no synthetic guess.
export function shotMatchMinute(shot) {
  const minute = Number(shot?.minute ?? shot?.time?.elapsed ?? shot?.matchMinute ?? 0);
  const added = Number(shot?.minuteAdded ?? shot?.time?.extra ?? 0);
  return minute + (added > 0 ? added : 0);
}

export function shotIsOnTarget(shot) {
  if (shot?.onTarget === true || shot?.on_target === true ||
      shot?.isOnTarget === true || shot?.is_on_target === true) return true;
  const text = `${shot?.eventType || ''} ${shot?.situation || ''} ${shot?.detail || ''} ${shot?.outcome || ''}`
    .toLowerCase();
  return /\bon.target\b|\bsaved\b|\bgoal\b/.test(text);
}

function periodTotals(D, period) {
  const totals = { poss: [50, 50], shots: [null, null], sot: [null, null], big: [null, null], xg: [null, null] };
  ['A', 'B'].forEach((team, index) => {
    const stats = D?.teams?.[team]?.stats?.[period] ||
      (period === 'full' ? D?.teams?.[team]?.stats?.full : D?.teams?.[team]?.stats?.h1);
    if (stats) {
      const toNullableNumber = (value) => {
        if (value == null || value === '' || value === '–') return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
      };
      const poss = toNullableNumber(stats.poss ?? stats.possession);
      const shots = toNullableNumber(stats.shots);
      const sot = toNullableNumber(stats.sot);
      const big = toNullableNumber(stats.big ?? stats.corners);
      const xg = toNullableNumber(stats.xg ?? stats.expectedGoals ?? stats.expected_goals);
      totals.poss[index] = poss ?? totals.poss[index];
      totals.shots[index] = shots;
      totals.sot[index] = sot;
      totals.big[index] = big;
      totals.xg[index] = xg;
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
  const firstHalfMaximum = (D?.kfs || [])
    .filter((frame) => Number(frame.half) === 1 || (!frame.half && frame.sl !== '2H'))
    .reduce((maximum, frame) => Math.max(maximum, Number(frame.minute) || 0), 45);
  const cumulativeMinute = period === 'h2' || period === 'full'
    ? Math.max(minute, firstHalfMaximum)
    : minute;
  const teamsById = {};
  ['A', 'B'].forEach((team) => {
    const id = D?.teams?.[team]?.id;
    if (id != null) teamsById[String(id)] = team;
  });
  const countShots = [0, 0], countOnTarget = [0, 0];
  let xg = [0, 0];
  shots.forEach((shot) => {
    if (shotMatchMinute(shot) > cumulativeMinute) return;
    const sideValue = shot.teamId ?? shot.team?.id ?? shot.team ?? shot.side;
    const team = teamsById[String(sideValue)] ||
      (sideValue === 'A' || sideValue === 'B'
        ? sideValue
        : String(sideValue).toLowerCase() === 'home' ? 'A'
          : String(sideValue).toLowerCase() === 'away' ? 'B'
            : 'B');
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
    const h1Official = period === 'h1' ? official : periodTotals(D, 'h1');
    const baselineShots = period === 'h1' && minute >= 45
      ? h1Official.shots
      : period === 'h2'
        ? h1Official.shots
        : period === 'full' && minute >= 90
          ? official.shots
          : null;
    const baselineSot = period === 'h1' && minute >= 45
      ? h1Official.sot
      : period === 'h2'
        ? h1Official.sot
        : period === 'full' && minute >= 90
          ? official.sot
          : null;
    const baselineXg = period === 'h1' && minute >= 45
      ? h1Official.xg
      : period === 'h2'
        ? h1Official.xg
        : period === 'full' && minute >= 90
          ? official.xg
          : null;
    stats = {
      ...stats,
      shots: baselineShots
        ? baselineShots.map((value, index) =>
          value == null ? stats.shots[index] : Math.max(stats.shots[index], value))
        : stats.shots,
      sot: baselineSot
        ? baselineSot.map((value, index) =>
          value == null ? stats.sot[index] : Math.max(stats.sot[index], value))
        : stats.sot,
      poss: official.poss,
      xg: baselineXg
        ? baselineXg.map((value, index) =>
          value == null ? stats.xg[index] : Math.max(stats.xg[index], value))
        : stats.xg,
      big: official.big
    };
  }
  return stats;
}
