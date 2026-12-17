import { fieldForAttacker } from '../orientation.js';
import { formationSlots } from '../simulation.js';
import { pointTeamFrame, zoneFor } from '../roleZones.js';
import { PRESET_LIST, presetPromptSchema } from '../presets.js';
import { BEHAVIOURS } from '../behaviours.js';
import matchRules from '../rules/matchRules.js';

const immutableEvent = (event) => ({
  id: event.id,
  kind: event.kind,
  minute: event.m,
  half: event.h ?? event.half ?? null,
  side: event.team || event.k || null,
  player: event.player || event.scorer || null,
  assister: event.assister || null,
  outcome: event.outcome || null,
  penalty: !!event.penalty,
  ownGoal: !!event.ownGoal,
  red: !!event.red,
  swaps: (event.swaps || []).map((swap) => ({
    team: swap.k,
    outgoing: swap.o,
    incoming: swap.i
  })),
  text: event.text || '',
  score: event.score || null,
  source: 'PitchAPI'
});

export function buildMatchContext(D) {
  const replayLimitEnabled = !!D.meta?.replayLimit?.enabled;
  const replayLimitSeconds = Number(D.meta?.replayLimit?.seconds || matchRules.replayLimit.seconds);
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
    timeBudget: {
      maximumSeconds: replayLimitEnabled ? replayLimitSeconds : null,
      lastFrameSeconds: replayLimitEnabled
        ? replayLimitSeconds - (matchRules.tailSeconds ?? matchRules.timeline.replayTailSeconds) : null,
      initialPassCount: Math.max(3, D.meta?.initialPassCount || 3)
    },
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
        params: item.params || null,
        tempo: item.tempo, buildUp: item.buildUp, passOrder: item.passOrder,
        pressure: item.pressure, lane: item.lane, assistType: item.assistType,
        finishType: item.finishType, keeperAction: item.keeperAction, notes: item.notes
      }))
    }
  };
}

export function buildDirectorContext(D) {
  return {
    teams: Object.fromEntries(['A', 'B'].map((team) => [team, {
      name: D.teams[team].name,
      formation: D.teams[team].formation,
      players: D.teams[team].players.map((player, index) => ({
        id: `${team}${index}`,
        name: [player.name, player.surname].filter(Boolean).join(' '),
        number: player.n,
        role: player.role || player.autoRole || 'CM',
        activeAtKickoff: !player.bench && player.join !== 'never',
        changes: (D.events || []).flatMap((event) => {
          if (event.kind === 'card' && event.red && event.player === `${team}${index}`) {
            return [{ kind: 'sent-off', minute: event.m, half: event.h ?? event.half ?? null }];
          }
          if (event.kind !== 'sub') return [];
          return (event.swaps || []).flatMap((swap) => [
            ...(swap.o === `${team}${index}`
              ? [{ kind: 'substituted-off', minute: event.m, half: event.h ?? event.half ?? null }]
              : []),
            ...(swap.i === `${team}${index}`
              ? [{ kind: 'substituted-on', minute: event.m, half: event.h ?? event.half ?? null }]
              : [])
          ]);
        })
      }))
    }])),
    apiFacts: {
      match: D.match,
      events: (D.events || []).map(immutableEvent),
      stats: ['A', 'B'].map((team) => ({ team, stats: D.teams[team].stats || null }))
    },
    narration: {
      version: D.narrationDocument?.version || 3,
      events: (D.narration || []).map((item) => ({
        id: item.id ?? null,
        minute: item.minute ?? item.m ?? null,
        half: item.half ?? item.h ?? null,
        side: item.side ?? null,
        preset: item.preset ?? null,
        text: item.text ?? '',
        params: item.params || null,
        tempo: item.tempo ?? null,
        buildUp: item.buildUp ?? null,
        passOrder: item.passOrder || null,
        pressure: item.pressure ?? null,
        lane: item.lane ?? null,
        assistType: item.assistType ?? null,
        finishType: item.finishType ?? null,
        keeperAction: item.keeperAction ?? null,
        notes: item.notes ?? null
      }))
    },
    directorNotes: matchRules.director.notes,
    rules: {
      outputActionsOnly: true,
      noCoordinates: true,
      noInventedApiFacts: true,
      minimumOpeningPasses: Math.max(3, Number(D.meta?.initialPassCount) || 3),
      roleZonesEnforcedByDeterministicWriter: true
    }
  };
}
