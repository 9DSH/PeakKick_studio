import { positionForFormationSlot, formationSlots } from '../simulation.js';

export function kickoffPlayerId(D, side) {
  const team = side === 'B' ? 'B' : 'A';
  const slots = formationSlots(D.teams[team].formation);
  const players = D.teams[team].players || [];
  const forwardIndex = players.findIndex((player, index) => {
    if (player.bench || player.join === 'never') return false;
    const slot = slots.find((entry) =>
      entry.row === Number(player.row) && entry.col === Number(player.col)
    ) || slots[index];
    return slot?.role === 'FWD';
  });
  if (forwardIndex >= 0) return `${team}${forwardIndex}`;
  const roleIndex = players.findIndex((player) =>
    !player.bench && player.join !== 'never' &&
    /^(FWD|ST|CF|SS|W|LW|RW)$/i.test(String(player.role || player.autoRole || ''))
  );
  if (roleIndex >= 0) return `${team}${roleIndex}`;
  const outfieldIndex = players.findIndex((player) =>
    !player.bench && player.join !== 'never' &&
    !/^(GK|G)$/i.test(String(player.role || player.autoRole || ''))
  );
  return outfieldIndex >= 0 ? `${team}${outfieldIndex}` : null;
}

export function deterministicLineupStart(D, half, id) {
  const sw = half === 2;
  const holder = kickoffPlayerId(D, half === 1 ? 'A' : 'B');
  const positions = { A: [], B: [] };
  ['A', 'B'].forEach((team) => {
    const slots = formationSlots(D.teams[team].formation);
    D.teams[team].players.forEach((player, index) => {
      const slot = slots.find((entry) =>
        entry.row === Number(player.row) && entry.col === Number(player.col)
      ) || slots[index];
      const joinFrame = player.join != null && player.join !== 'never'
        ? Number(player.join) : null;
      const leaveFrame = player.leave != null ? Number(player.leave) : null;
      const hasJoined = player.join !== 'never' &&
        (!Number.isFinite(joinFrame) || joinFrame <= id);
      const hasLeft = Number.isFinite(leaveFrame) && leaveFrame <= id;
      const isBench = player.bench && !Number.isFinite(joinFrame) || !hasJoined || hasLeft;
      if (isBench) {
        positions[team][index] = [34, -6];
      } else {
        const point = slot ? positionForFormationSlot(slot, team, sw) : [34, 52.5];
        const ownHalfTowardTop = (team === 'A') !== sw;
        const depth = ownHalfTowardTop ? point[1] : 105 - point[1];
        const roleDepth = slot?.role === 'GK'
          ? 5.5
          : Math.max(5.5, Math.min(48.5, 5.5 + (depth - 5.5) * 0.6));
        positions[team][index] = [
          point[0],
          ownHalfTowardTop ? roleDepth : 105 - roleDepth
        ];
      }
    });
  });
  return {
    id, t: half === 1 ? 0 : 30, minute: half === 1 ? 0 : 45, field: 'full', sw,
    sl: half === 1 ? '1H' : '2H', half, lineupStart: true, instant: true, score: [0, 0],
    A: positions.A, B: positions.B, actor: holder, hold: holder, ball: [34, 52.5],
    comment: { type: 'info', text: half === 1 ? 'Starting lineups' : 'Second-half lineups' }
  };
}

export function kickoffFrameFromLineup(D, lineup, kickoffSide, id, t) {
  const holder = kickoffPlayerId(D, kickoffSide);
  const frame = {
    ...lineup,
    id,
    t,
    A: lineup.A.map((point) => [...point]),
    B: lineup.B.map((point) => [...point]),
    lineupStart: false,
    actor: holder,
    hold: holder,
    kickoff: true,
    instant: true,
    reset: true,
    ball: [34, 52.5],
    comment: {
      type: 'info',
      text: `Kick-off · ${D.teams[kickoffSide].name} restart`
    }
  };
  if (holder) {
    frame[kickoffSide][Number(holder.slice(1))] = [34, 52.5];
    frame.zoneExempt = { ...(frame.zoneExempt || {}), [holder]: 'kickoff lineup' };
    delete frame.ball;
  }
  return frame;
}
