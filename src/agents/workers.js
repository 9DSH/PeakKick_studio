import matchRules from '../rules/matchRules.js';

export const EventWorkerSchema = {
  type: 'object',
  required: ['preset', 'attackers', 'defenders', 'outcome', 'turnoverHint'],
  properties: {
    preset: { type: 'string', enum: ['buildUp', 'counter', 'corner', 'penalty', 'freeKick', 'longShot'] },
    attackers: { type: 'integer', minimum: matchRules.goals.attackers[0], maximum: matchRules.goals.attackers[1] },
    defenders: { type: 'integer', minimum: matchRules.goals.defenders[0], maximum: matchRules.goals.defenders[1] },
    outcome: { type: 'string', enum: ['goal', 'saved', 'post', 'missed', 'wide', 'over', 'cleared', 'offside'] },
    turnoverHint: { type: ['string', 'null'], enum: ['success', 'fail', null] }
  }
};

export const BehaviourWorkerSchema = {
  type: 'object',
  required: ['actions'],
  properties: {
    actions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['type', 'from'],
        properties: {
          type: { type: 'string', enum: ['pass', 'run', 'cross', 'shot', 'tackle', 'save', 'take'] },
          from: { type: 'string' },
          to: { type: 'string' },
          lane: { type: ['string', 'null'], enum: ['left', 'center', 'right', null] },
          tempo: { type: 'string', enum: ['slow', 'measured', 'normal', 'fast'] },
          outcome: { type: ['string', 'null'], enum: ['success', 'fail', 'goal', 'saved', 'missed', null] }
        }
      }
    }
  }
};

export function buildEventWorkerPayload(D, moment) {
  return {
    eventId: moment.event?.id || null,
    goalType: moment.event?.penalty ? 'penalty'
      : moment.event?.ownGoal ? 'ownGoal'
        : moment.event?.missed ? 'longShot' : 'openPlay',
    outcome: moment.event?.outcome || 'goal',
    narration: moment.narration?.params || null
  };
}

export function buildBehaviourWorkerPayload(D, moment) {
  return {
    momentKey: moment.key,
    side: moment.side,
    half: moment.half,
    minute: moment.minute,
    players: D.teams?.[moment.side]?.players?.map((player, index) => ({
      id: `${moment.side}${index}`,
      name: player.name,
      number: player.n,
      role: player.role
    })) || [],
    narration: moment.narration?.params || null
  };
}

export function narrationWorker(narration = {}, D = {}) {
  const text = String(narration.text || '').toLowerCase();
  const lane = text.includes('left') ? 'left'
    : text.includes('right') ? 'right' : 'center';
  const ids = Object.fromEntries(['A', 'B'].flatMap((team) =>
    (D.teams?.[team]?.players || []).map((player, index) => [
      `${team}${index}`,
      `${team}${index}`
    ])
  ));
  return {
    lane,
    playerRefs: narration.params?.sequence || narration.params?.passOrder || [],
    ids
  };
}
