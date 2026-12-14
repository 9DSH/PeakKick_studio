import { positionForFormationSlot, formationSlots } from '../simulation.js';

export function deterministicLineupStart(D, half, id) {
  const sw = half === 2;
  const positions = { A: [], B: [] };
  ['A', 'B'].forEach((team) => {
    const slots = formationSlots(D.teams[team].formation);
    D.teams[team].players.forEach((player, index) => {
      const slot = slots.find((entry) =>
        entry.row === Number(player.row) && entry.col === Number(player.col)
      ) || slots[index];
      positions[team][index] = player.bench || player.join === 'never'
        ? [34, -6]
        : slot ? positionForFormationSlot(slot, team, sw) : [34, 52.5];
    });
  });
  return {
    id, t: half === 1 ? 0 : 30, minute: half === 1 ? 0 : 45, field: 'full', sw,
    sl: half === 1 ? '1H' : '2H', half, lineupStart: true, instant: true, score: [0, 0],
    A: positions.A, B: positions.B, ball: [34, 52.5], actor: null, hold: null,
    comment: { type: 'info', text: half === 1 ? 'Starting lineups' : 'Second-half lineups' }
  };
}
