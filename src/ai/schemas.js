const point = {
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2
};

const positionMap = {
  type: 'object',
  additionalProperties: point
};

export const FrameSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    t: { type: 'number' },
    minute: { type: 'number' },
    field: { type: 'string', enum: ['full', 'home', 'away'] },
    sw: { type: 'boolean' },
    sl: { type: 'string', enum: ['1H', '2H', 'HT', 'FT'] },
    actor: { type: ['string', 'null'] },
    hold: { type: ['string', 'null'] },
    ball: point,
    A: { type: 'array', items: point },
    B: { type: 'array', items: point },
    mv: positionMap,
    movements: { type: 'object', additionalProperties: { type: 'object' } },
    comment: {
      type: 'object',
      properties: { type: { type: 'string' }, text: { type: 'string' } },
      required: ['type', 'text'],
      additionalProperties: true
    },
    preset: { type: ['object', 'null'], additionalProperties: true },
    specials: { type: 'object', additionalProperties: true },
    zoneExempt: { type: 'object', additionalProperties: { type: 'string' } },
    hidden: { type: 'array', items: { type: 'string' } },
    fieldFrame: { type: 'string' },
    eventId: { type: 'string' },
    pass: { type: 'boolean' },
    shot: { type: 'boolean' },
    goalFor: { type: 'string' },
    scorer: { type: 'string' },
    assister: { type: 'string' },
    outcome: { type: 'string' },
    ownGoal: { type: 'boolean' },
    evId: { type: 'string' },
    apiFact: { type: 'boolean' },
    idle: { type: 'boolean' },
    score: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 },
    stats: { type: 'object', additionalProperties: true },
    instant: { type: 'boolean' },
    lineupStart: { type: 'boolean' },
    half: { type: 'integer' }
  },
  required: ['t', 'minute', 'field', 'sw', 'ball', 'comment'],
  additionalProperties: true
};

export const ChunkSchema = {
  type: 'object',
  properties: { frames: { type: 'array', items: FrameSchema } },
  required: ['frames'],
  additionalProperties: false
};

export const PresetSwapSchema = ChunkSchema;

export const ProjectSchema = {
  type: 'object',
  properties: { frames: { type: 'array', items: FrameSchema } },
  required: ['frames'],
  additionalProperties: false
};
