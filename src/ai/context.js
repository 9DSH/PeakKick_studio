import { fieldForAttacker } from '../orientation.js';
import { formationSlots } from '../simulation.js';
import { pointTeamFrame, zoneFor } from '../roleZones.js';
import { PRESET_LIST, presetPromptSchema } from '../presets.js';
import { BEHAVIOURS } from '../behaviours.js';

const immutableEvent = (event) => ({
  id: event.id,
  kind: event.kind,
  minute: event.m,
  side: event.team || event.k || null,
  player: event.player || event.scorer || null,
  assister: event.assister || null,
  outcome: event.outcome || null,
  text: event.text || '',
  score: event.score || null,
  source: 'PitchAPI'
});

export function buildMatchContext(D) {
  const players = {};
  ['A', 'B'].forEach((team) => {
    const data = D.teams[team];
    players[team] = data.players.map((player, index) => {
      const id = `${team}${index}`;
      const zone = zoneFor(player, team, data.formation, false);
      const half2Zone = zoneFor(player, team, data.formation, true);
      const slot = formationSlots(data.formation).find((entry) =>
        entry.row === Number(player.row) && entry.col === Number(player.col)
      );
      return {
        id, name: player.name, number: player.n, role: player.role, grid: player.grid,
        bench: !!player.bench || player.join === 'never',
        lineupStart: slot ? [...slot.ownHalfPos] : null,
        zone: { u: [...zone.u], d: [...zone.d] },
        secondHalfZone: { u: [...half2Zone.u], d: [...half2Zone.d] },
        firstHalfWorldZone: {
          x: [zone.u[0], zone.u[1]],
          y: team === 'A' ? [zone.d[0], zone.d[1]] : [105 - zone.d[1], 105 - zone.d[0]]
        },
        firstHalfTeamZone: { u: [...zone.u], d: [...zone.d] },
        cameraField: fieldForAttacker(team, false),
        slotTeamPoint: slot ? pointTeamFrame(team, slot.ownHalfPos, false) : null
      };
    });
  });
  return {
    coordinatePack: {
      world: { x: [0, 68], y: [0, 105] },
      teamFrame: 'u is lateral (0..68), d is depth from own goal (0..105); sw rotates team-frame orientation only.',
      orientation: { firstHalfSw: false, secondHalfSw: true, fieldRule: 'fieldForAttacker(side, sw)', neverRotateView: true }
    },
    teams: Object.fromEntries(['A', 'B'].map((team) => [team, {
      name: D.teams[team].name,
      formation: D.teams[team].formation,
      slots: formationSlots(D.teams[team].formation),
      players: players[team]
    }])),
    immutableFacts: {
      match: D.match,
      events: (D.events || []).map(immutableEvent),
      stats: ['A', 'B'].map((team) => ({ team, stats: D.teams[team].stats || null }))
    },
    timeBudget: { maximumSeconds: 60, lastFrameSeconds: 58.8, initialPassCount: Math.max(3, D.meta?.initialPassCount || 3) },
    phaseScript: ['lineupStart (deterministic)', 'kickoff', 'initial passes', 'API event build-up', 'event fact', 'idle sequence', 'half-time switch', 'full-time'],
    behaviours: BEHAVIOURS,
    presets: presetPromptSchema(),
    presetCatalogue: PRESET_LIST.map(({ id, label, defaultDuration }) => ({ id, label, defaultDuration })),
    realism: [
      'API facts always win; only build-up details may be invented.',
      'Use role zones in team-frame coordinates for every active player.',
      'Use speed limits of 8 m/s outfield and 5 m/s goalkeeper.',
      'Each half starts with at least three completed passes after its deterministic lineup frame.',
      'After each event, preset, and substitution, create an idle pass sequence.',
      'A goal needs three passes, a shot, then its API goal frame.'
    ],
    narration: {
      version: 3,
      events: (D.narration || []).map((item) => ({
        minute: item.minute, side: item.side, preset: item.preset, text: item.text,
        tempo: item.tempo, buildUp: item.buildUp, passOrder: item.passOrder,
        pressure: item.pressure, lane: item.lane, assistType: item.assistType,
        finishType: item.finishType, keeperAction: item.keeperAction, notes: item.notes
      }))
    }
  };
}
