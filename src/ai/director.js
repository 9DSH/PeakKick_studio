import matchRules from '../rules/matchRules.js';
import { eventHalf, parseMatchMinute } from '../timelineEngine.js';
import { kickoffPlayerId } from './lineups.js';

const MOMENT_TYPES = [
  'opening', 'kickoff', 'buildup', 'event', 'reaction', 'reset',
  'quiet', 'substitution', 'card', 'penalty', 'halftime', 'fulltime'
];
const ACTION_TYPES = ['pass', 'run', 'cross', 'shot', 'save', 'take', 'tackle', 'celebrate'];
const PRESET_IDS = ['buildUp', 'counter', 'corner', 'penalty', 'freeKick', 'longShot'];
const TARGETS = new Set(['goal', 'space', 'box', 'ball', 'team', 'near-post', 'far-post']);

export const MomentSchema = {
  type: 'object',
  properties: {
    momentType: { type: 'string', enum: MOMENT_TYPES },
    side: { type: 'string', enum: ['A', 'B', 'neutral'] },
    preset: { type: ['string', 'null'], enum: [...PRESET_IDS, null] },
    attackers: { type: ['integer', 'null'], minimum: 2, maximum: 8 },
    defenders: { type: ['integer', 'null'], minimum: 2, maximum: 8 },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ACTION_TYPES },
          from: { type: 'string' },
          to: { type: 'string' },
          lane: { type: ['string', 'null'], enum: ['left', 'center', 'right', null] },
          tempo: { type: 'string', enum: ['slow', 'measured', 'normal', 'fast'] }
        },
        required: ['type', 'from', 'to', 'lane', 'tempo'],
        additionalProperties: false
      }
    },
    outcome: { type: ['string', 'null'] }
  },
  required: ['momentType', 'side', 'actions', 'outcome'],
  additionalProperties: false
};

export const MomentBatchSchema = {
  type: 'object',
  properties: {
    scripts: { type: 'array', items: MomentSchema }
  },
  required: ['scripts'],
  additionalProperties: false
};

function isRosterPlayer(D, id) {
  return /^[AB]\d+$/.test(id || '') && !!D.teams?.[id[0]]?.players?.[Number(id.slice(1))];
}

export function isActivePlayer(D, id, moment = {}) {
  if (!isRosterPlayer(D, id)) return false;
  const player = D.teams[id[0]].players[Number(id.slice(1))];
  const momentHalf = Number(moment.half) || 1;
  const momentMinute = parseMatchMinute(moment.minute).elapsed;
  const currentEventIndex = moment.event
    ? (D.events || []).findIndex((event) => event.id === moment.event.id)
    : Number.POSITIVE_INFINITY;
  const precedesMoment = (event, index) => {
    const half = eventHalf(event);
    if (half !== momentHalf) return half < momentHalf;
    const minute = parseMatchMinute(event.m).elapsed;
    return minute < momentMinute || minute === momentMinute && index < currentEventIndex;
  };
  const timelineEvents = D.events || [];
  const sentOff = timelineEvents.some((event, index) =>
    event.kind === 'card' && event.red && event.player === id && precedesMoment(event, index)
  );
  const substitutedOff = timelineEvents.some((event, index) =>
    event.kind === 'sub' && D.evOn?.sub !== false && precedesMoment(event, index) &&
    (event.swaps || []).some((swap) => swap.o === id)
  );
  if (sentOff || substitutedOff) return false;
  if (!player.bench && player.join !== 'never') return true;
  return timelineEvents.some((event, index) =>
    event.kind === 'sub' && D.evOn?.sub !== false && precedesMoment(event, index) &&
    (event.swaps || []).some((swap) => swap.i === id)
  );
}

export function validateMomentScript(D, script, moment = {}, previousScript = null) {
  const errors = [];
  if (!script || typeof script !== 'object' || Array.isArray(script)) {
    return ['Director returned no moment script.'];
  }
  if (!MOMENT_TYPES.includes(script.momentType)) errors.push('Unknown moment type.');
  if (moment.momentType && script.momentType !== moment.momentType) {
    errors.push(`The moment type must be "${moment.momentType}".`);
  }
  if (!['A', 'B', 'neutral'].includes(script.side)) errors.push('Unknown side.');
  if (moment.side && moment.side !== 'neutral' && script.side !== moment.side) {
    errors.push(`The moment belongs to side ${moment.side}.`);
  }
  if (script.preset != null && !PRESET_IDS.includes(script.preset)) {
    errors.push(`Unknown preset "${script.preset}".`);
  }
  if (script.attackers != null &&
      (!Number.isInteger(script.attackers) || script.attackers < 2 || script.attackers > 8)) {
    errors.push('Attackers must be an integer from 2 to 8.');
  }
  if (script.defenders != null &&
      (!Number.isInteger(script.defenders) || script.defenders < 2 || script.defenders > 8)) {
    errors.push('Defenders must be an integer from 2 to 8.');
  }
  if (!Array.isArray(script.actions)) return [...errors, 'Director actions must be an array.'];
  const previousActions = previousScript?.script?.actions || previousScript?.actions || [];
  const previousAction = previousActions.at(-1);
  let holder = previousAction && ['pass', 'cross', 'run', 'take', 'tackle', 'save'].includes(previousAction.type)
    ? previousAction.type === 'pass' || previousAction.type === 'cross' ||
      previousAction.type === 'take' && isRosterPlayer(D, previousAction.to)
      ? previousAction.to : previousAction.from
    : null;
  let shotSeen = false;
  script.actions.forEach((action, index) => {
    if (!action || !ACTION_TYPES.includes(action.type)) {
      errors.push(`Action ${index + 1} has an unknown action type.`);
      return;
    }
    if (shotSeen && action.type !== 'celebrate') {
      errors.push(`Action ${index + 1} cannot continue after a shot ends the sequence.`);
    }
    if (!isActivePlayer(D, action.from, moment)) {
      errors.push(`Action ${index + 1} references inactive or unknown player ${action.from || '(missing)'}.`);
    }
    if (script.side !== 'neutral' && isRosterPlayer(D, action.from)) {
      const expectedSide = action.type === 'save'
        ? script.side === 'A' ? 'B' : 'A'
        : script.side;
      if (action.from[0] !== expectedSide) {
        errors.push(`Action ${index + 1} must be made by side ${expectedSide}.`);
      }
    }
    const targetIsPlayer = isRosterPlayer(D, action.to);
    if (!targetIsPlayer && !TARGETS.has(action.to)) {
      errors.push(`Action ${index + 1} has invalid target ${action.to || '(missing)'}.`);
    } else if (targetIsPlayer && !isActivePlayer(D, action.to, moment)) {
      errors.push(`Action ${index + 1} targets inactive or unknown player ${action.to}.`);
    }
    if (['pass', 'cross'].includes(action.type) && !targetIsPlayer) {
      errors.push(`${action.type} action ${index + 1} must target a player.`);
    }
    if (action.type === 'tackle' &&
      (!targetIsPlayer || action.to[0] === action.from[0])) {
      errors.push(`Tackle action ${index + 1} must target an opposing player.`);
    }
    if (action.type === 'save' &&
      String(D.teams[action.from[0]]?.players[Number(action.from.slice(1))]?.role || '').toUpperCase() !== 'GK') {
      errors.push(`Save action ${index + 1} must be made by a goalkeeper.`);
    }
    if (targetIsPlayer && ['pass', 'cross', 'run', 'take'].includes(action.type) &&
      action.to[0] !== action.from[0]) {
      errors.push(`Action ${index + 1} cannot transfer possession to the opposing side.`);
    }
    if (holder && action.type !== 'tackle' && action.type !== 'save' &&
      action.from !== holder) {
      errors.push(`Action ${index + 1} starts with ${action.from}, but possession is with ${holder}.`);
    }
    if (action.type === 'pass' || action.type === 'cross') {
      holder = action.to;
    } else if (action.type === 'take') {
      holder = isRosterPlayer(D, action.to) ? action.to : action.from;
    } else if (action.type === 'tackle' || action.type === 'save') {
      holder = action.from;
    } else if (action.type === 'shot') {
      holder = null;
      shotSeen = true;
    } else if (action.type === 'run') {
      holder = action.from;
    }
  });

  const event = moment.event;
  if ((moment.momentType === 'opening' || moment.momentType === 'kickoff') &&
      moment.kickoffHolder &&
      script.actions[0]?.from !== moment.kickoffHolder) {
    errors.push(`The opening pass must start with kickoff player ${moment.kickoffHolder}.`);
  }
  if (event?.kind === 'goal') {
    const expectedOutcome = event.outcome || 'goal';
    if (script.outcome !== expectedOutcome) {
      errors.push(`Outcome must match the PitchAPI goal outcome "${expectedOutcome}".`);
    }
    const apiScorer = event.player || event.scorer;
    if (apiScorer && !event.ownGoal &&
      !script.actions.some((action) => action.type === 'shot' && action.from === apiScorer)) {
      errors.push(`The shot must be taken by API scorer ${apiScorer}.`);
    }
    if (event.assister && !script.actions.some((action) =>
      action.type === 'pass' && action.to === event.assister
    )) {
      errors.push(`The action sequence must include API assister ${event.assister}.`);
    }
    if (!event.ownGoal && !event.penalty) {
      const shotIndex = script.actions.findIndex((action) => action.type === 'shot');
      const preShotPasses = shotIndex < 0 ? [] : script.actions.slice(0, shotIndex)
        .filter((action) => action.type === 'pass');
      if (preShotPasses.length < matchRules.goals.minPassesBeforeShot.openPlay) {
        errors.push('An open-play goal needs at least three passes before the shot.');
      }
      if (event.assister) {
        const lastPass = preShotPasses.at(-1);
        if (!lastPass || lastPass.from !== event.assister) {
          errors.push(`The API assister ${event.assister} must make the last pass.`);
        }
      }
    }
  } else if (event && script.outcome !== (event.outcome || event.kind)) {
    errors.push(`Outcome must match the PitchAPI event "${event.outcome || event.kind}".`);
  }
  if (moment.narration?.params?.outcome &&
    event?.kind !== 'goal' &&
    script.outcome !== moment.narration.params.outcome) {
    errors.push('Narration outcome does not match the generated outcome.');
  }
  return errors;
}

function playerIdOnSide(D, side, ref, moment) {
  if (typeof ref === 'string' && isActivePlayer(D, ref, moment) && ref[0] === side) return ref;
  const players = D.teams?.[side]?.players || [];
  const needle = String(ref ?? '').trim().toLocaleLowerCase();
  const found = players.findIndex((player, index) => {
    if (!isActivePlayer(D, `${side}${index}`, moment)) return false;
    return [player.name, player.surname, player.n, player.number]
      .filter((value) => value != null)
      .some((value) => String(value).trim().toLocaleLowerCase() === needle);
  });
  return found < 0 ? null : `${side}${found}`;
}

function fallbackScript(D, moment) {
  const event = moment.event;
  const narration = moment.narration;
  const side = moment.side === 'neutral' ? 'A' : moment.side;
  const players = (D.teams?.[side]?.players || [])
    .map((player, index) => ({ player, id: `${side}${index}` }))
    .filter(({ id }) => isActivePlayer(D, id, moment) && String(D.teams[side].players[Number(id.slice(1))].role || '').toUpperCase() !== 'GK');
  const actions = [];
  const sequenceRefs = narration?.params?.sequence || narration?.passOrder || [];
  const sequence = sequenceRefs.map((ref) => playerIdOnSide(D, side, ref, moment)).filter(Boolean);
  const scorer = event?.player && !event.ownGoal ? playerIdOnSide(D, side, event.player, moment) : null;
  const assister = event?.assister ? playerIdOnSide(D, side, event.assister, moment) : null;
  const first = moment.kickoffHolder ||
    (moment.momentType === 'opening' ? kickoffPlayerId(D, side) : null) ||
    players[0]?.id || null;
  const preset = moment.event?.kind === 'goal'
    ? moment.event.penalty ? 'penalty' : 'buildUp'
    : moment.narration?.preset || null;
  const attackers = moment.event?.kind === 'goal'
    ? Math.max(3, Math.min(8, players.length || 3)) : null;
  const defenders = moment.event?.kind === 'goal'
    ? Math.max(2, Math.min(8, (D.teams?.[side === 'A' ? 'B' : 'A']?.players || []).length)) : null;

  if (moment.momentType === 'opening' || moment.momentType === 'kickoff') {
    const count = Math.max(1, Number(moment.passCount) || 3);
    let from = first;
    for (let index = 0; index < count && players.length > 1; index++) {
      const receiver = players[(index + 1) % players.length].id;
      if (from && from !== receiver) {
        actions.push({ type: 'pass', from, to: receiver, lane: index % 2 ? 'left' : 'right', tempo: 'measured' });
        from = receiver;
      }
    }
  } else if (moment.momentType === 'quiet' && players.length > 1) {
    const count = Math.max(3, Number(moment.passCount) || 3);
    let from = first;
    for (let index = 0; index < count; index++) {
      const receiver = players[(index + 1) % players.length].id;
      if (from && from !== receiver) {
        actions.push({
          type: 'pass', from, to: receiver,
          lane: index % 2 ? 'left' : 'right', tempo: 'measured'
        });
        from = receiver;
      }
    }
  } else if (moment.momentType === 'penalty' && players.length) {
    const taker = scorer || players.at(-1)?.id || first;
    if (taker) {
      actions.push({
        type: 'shot', from: taker, to: 'goal',
        lane: narration?.lane || 'center', tempo: narration?.tempo || 'fast'
      });
    }
  } else if (event?.kind === 'goal') {
    const finisher = scorer || players.at(-1)?.id || first;
    let from = first;
    const available = players.map(({ id }) => id).filter((id) => id !== finisher);
    const intermediates = [...new Set([
      ...sequence,
      ...available
    ])].filter((id) => id && id !== first && id !== finisher && id !== assister).slice(0, 2);
    for (const receiver of intermediates) {
      actions.push({ type: 'pass', from, to: receiver, lane: narration?.lane || 'center', tempo: narration?.tempo || 'normal' });
      from = receiver;
    }
    while (actions.filter((action) => action.type === 'pass').length < 2) {
      const receiver = available.find((id) => id !== from);
      if (!receiver) break;
      actions.push({ type: 'pass', from, to: receiver, lane: narration?.lane || 'center', tempo: narration?.tempo || 'normal' });
      from = receiver;
    }
    if (assister && assister !== finisher) {
      actions.push({ type: 'pass', from, to: assister, lane: narration?.lane || 'center', tempo: narration?.tempo || 'normal' });
      from = assister;
    }
    if (finisher) {
      actions.push({ type: 'pass', from, to: finisher, lane: narration?.lane || 'center', tempo: narration?.tempo || 'fast' });
    }
    if (finisher) actions.push({ type: 'shot', from: finisher, to: 'goal', lane: narration?.lane || 'center', tempo: narration?.tempo || 'fast' });
  } else if (narration && players.length > 1) {
    let from = first;
    for (const receiver of sequence.slice(0, 3)) {
      if (from && receiver !== from) {
        actions.push({ type: 'pass', from, to: receiver, lane: narration.lane || 'center', tempo: narration.tempo || 'normal' });
        from = receiver;
      }
    }
    if (!actions.length && players[1]) {
      actions.push({ type: 'pass', from: first, to: players[1].id, lane: narration.lane || 'center', tempo: narration.tempo || 'normal' });
    }
  }

  return {
    momentType: moment.momentType,
    side: moment.side,
    actions,
    preset,
    attackers,
    defenders,
    outcome: event ? event.outcome || event.kind : narration?.params?.outcome || null
  };
}

export function buildRuleDirectorScripts(D, moments = []) {
  return moments.map((moment) => fallbackScript(D, moment));
}

export function cacheDirectorScripts(D, scripts, cacheKey = '', source = 'ai', fallbackCount = 0) {
  D.directorScripts = {
    version: 1,
    cacheKey,
    source,
    fallbackCount,
    seed: matchRules.seed,
    model: D.meta?.ai?.model || matchRules.director.model,
    notes: matchRules.director.notes,
    scripts: structuredClone(scripts)
  };
  return D.directorScripts;
}

export function directorCacheKey(D, model = D.meta?.ai?.model || matchRules.director.model, rosterBaseline = null) {
  const source = JSON.stringify({
    match: D.match,
    model,
    rulesVersion: matchRules.rulesVersion,
    initialPassCount: D.meta?.initialPassCount ?? 3,
    initialSequenceSeconds: D.meta?.initialSequenceSeconds ?? 3,
    idleSequenceSeconds: D.meta?.idleSequenceSeconds ?? 3,
    teams: ['A', 'B'].map((team) => ({
      name: D.teams?.[team]?.name,
      formation: D.teams?.[team]?.formation,
      players: D.teams?.[team]?.players?.map((player, index) => {
        const baseline = rosterBaseline?.[team]?.[index];
        const bench = baseline?.bench ?? !!player.bench;
        const join = baseline?.join ?? player.join;
        return [
          player.name, player.surname, player.n, player.role,
          player.row, player.col, bench,
          join === 'never' ? 'never' : null
        ];
      })
    })),
    events: D.events,
    narration: D.narration,
    directorNotes: matchRules.director.notes
  });
  let hash = 2166136261;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `director-v2-${(hash >>> 0).toString(16)}`;
}
