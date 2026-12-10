import { isInZone, pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from './roleZones.js';

export function applySpecialMove(D, kf, team, index, type = null) {
  const player = D.teams?.[team]?.players?.[index];
  const point = kf?.[team]?.[index];
  if (!player || !Array.isArray(point)) return { applied: false, point };
  if (kf.zoneExempt?.[`${team}${index}`] || String(player.role || '').toUpperCase() === 'GK') {
    return { applied: false, point };
  }
  const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw);
  const tf = pointTeamFrame(team, point, !!kf.sw);
  if (!isInZone(zone, tf)) return { applied: false, point };
  if (type !== 'feint' && type !== 'dribble' && type !== 'celebration') return { applied: false, point };
  const actor = kf.actor || kf.hold;
  if (type === 'celebration' && kf.hold !== `${team}${index}`) {
    const desired = [tf[0] + 1.5, tf[1]];
    const projected = projectIntoZone(zone, desired);
    return { applied: true, point: pointWorld(team, projected, !!kf.sw), gated: true };
  }
  if ((type === 'feint' || type === 'dribble') && actor === `${team}${index}`) {
    const desired = [tf[0] + 1.2, tf[1]];
    const projected = projectIntoZone(zone, desired);
    return { applied: true, point: pointWorld(team, projected, !!kf.sw), gated: true };
  }
  return { applied: false, point };
}

export function applySpecialMoves(D) {
  (D?.kfs || []).forEach((kf) => {
    ['A', 'B'].forEach((team) => {
      (D.teams?.[team]?.players || []).forEach((player, index) => {
        let type = null;
        if (kf.specials?.[`${team}${index}`]?.type) type = kf.specials[`${team}${index}`].type;
        else if (kf.comment?.type === 'goal' && kf.hold === `${team}${index}`) type = 'celebration';
        if (!type) return;
        const result = applySpecialMove(D, kf, team, index, type);
        if (result.applied) kf[team][index] = result.point;
        else if (type === 'celebration') kf.zoneExempt = { ...(kf.zoneExempt || {}), [`${team}${index}`]: 'celebration' };
      });
    });
  });
  return D;
}
