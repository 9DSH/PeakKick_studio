import {
  clamp,
  distance,
  emitChain,
  GOALKEEPER_DEPTH_M,
  lerp,
  MAX_PLAYER_SPEED
} from './presetUtils.js';
import { attackDir, depthOf, fieldForAttacker, goalBallPoint, opponentGoalY, yAtDepth } from './orientation.js';
import { projectIntoZone, pointTeamFrame, pointWorld, zoneFor } from './roleZones.js';
import matchRules, { roleSpeed } from './rules/matchRules.js';

const p = (type, defaultValue, extra = {}) => ({ type, default: defaultValue, ...extra });
const schemas = {
  corner: {
    side: p('enum', 'left', { enum: ['left', 'right'] }),
    variant: p('enum', 'standard', { enum: ['standard', 'short', 'inswinging', 'outswinging'] }),
    taker: p('player', ''),
    target: p('player', ''),
    sequence: p('array', []),
    steps: p('array', [], { ui: false }),
    attackersInBox: p('number', 5, { min: 1, max: 10 }),
    defendersInBox: p('number', 6, { min: 1, max: 10 }),
    edgeOfBox: p('number', 2, { min: 0, max: 5 }),
    outcome: p('enum', 'goal', { enum: ['goal', 'shot', 'saved', 'cleared'] })
  },
  counter: {
    attackers: p('number', 3, { min: 2, max: 10 }),
    defenders: p('number', 3, { min: 1, max: 10 }),
    startZone: p('enum', 'own-half', { enum: ['own-half', 'midfield', 'attacking-half'] }),
    sequence: p('array', []),
    steps: p('array', [], { ui: false }),
    lanes: p('object', {}),
    finishZone: p('enum', 'penalty-area', { enum: ['six-yard-box', 'penalty-area', 'outside-box'] }),
    finisher: p('player', ''),
    assister: p('player', ''),
    shotTarget: p('enum', 'right-low', { enum: ['left-low', 'left-high', 'right-low', 'right-high'] }),
    outcome: p('enum', 'goal', { enum: ['goal', 'saved', 'wide', 'offside'] })
  },
  penalty: {
    taker: p('player', ''),
    keeper: p('player', ''),
    side: p('enum', 'center', { enum: ['left', 'center', 'right'] }),
    outcome: p('enum', 'goal', { enum: ['goal', 'saved', 'post', 'missed', 'wide', 'over'] })
  },
  buildUp: {
    defenders: p('number', 3, { min: 1, max: 10 }),
    attackers: p('number', 4, { min: 2, max: 10 }),
    sequence: p('array', []),
    steps: p('array', [], { ui: false }),
    lanes: p('object', {}),
    passes: p('number', 4, { min: 1, max: 10 }),
    shotFrom: p('text', '', { ui: false }),
    finishZone: p('enum', 'penalty-area', { enum: ['six-yard-box', 'penalty-area', 'outside-box'] }),
    shotTarget: p('enum', 'right-low', { enum: ['left-low', 'left-high', 'right-low', 'right-high'] }),
    dribblePast: p('boolean', false),
    disallowReason: p('text', ''),
    countsAsGoal: p('boolean', false, { ui: false }),
    scorer: p('player', ''),
    assister: p('player', ''),
    outcome: p('enum', 'goal', { enum: ['goal', 'saved', 'wide', 'offside'] })
  },
  freeKick: {
    distance: p('number', 25, { min: 16.5, max: 45 }),
    lateral: p('number', 34, { min: 0, max: 68 }),
    taker: p('player', ''),
    wallSize: p('number', 0, { min: 0, max: 10 }),
    attackersInBox: p('number', 4, { min: 0, max: 10 }),
    defendersInBox: p('number', 5, { min: 0, max: 10 }),
    kind: p('enum', 'direct', { enum: ['direct', 'cross'] }),
    outcome: p('enum', 'goal', { enum: ['goal', 'saved', 'cleared'] })
  },
  longShot: {
    shooter: p('player', ''),
    distance: p('number', 23, { min: 17, max: 40 }),
    angle: p('number', 0, { min: -60, max: 60 }),
    blockers: p('number', 2, { min: 0, max: 8 }),
    shotTarget: p('enum', 'right-low', { enum: ['left-low', 'left-high', 'right-low', 'right-high'] }),
    outcome: p('enum', 'goal', { enum: ['goal', 'saved', 'wide'] })
  }
};

const definitions = [
  { id: 'corner', label: 'Corner', slots: ['taker', 'target'], params: schemas.corner, defaultDuration: { min: 3, max: 7 }, build: buildCorner },
  { id: 'counter', label: 'Counter-attack', slots: ['attackers', 'defenders', 'finisher'], params: schemas.counter, defaultDuration: { min: 4, max: 9 }, build: buildCounter },
  { id: 'penalty', label: 'Penalty', slots: ['taker', 'keeper'], params: schemas.penalty, defaultDuration: { min: 2, max: 5 }, build: buildPenalty },
  { id: 'buildUp', label: 'Build-up', slots: ['defenders', 'attackers', 'scorer'], params: schemas.buildUp, defaultDuration: { min: 5, max: 11 }, build: buildBuildUp },
  { id: 'freeKick', label: 'Free kick', slots: ['taker'], params: schemas.freeKick, defaultDuration: { min: 3, max: 7 }, build: buildFreeKick },
  { id: 'longShot', label: 'Long shot', slots: ['shooter'], params: schemas.longShot, defaultDuration: { min: 2, max: 5 }, build: buildLongShot }
];

export const PRESETS = Object.freeze(Object.fromEntries(definitions.map((item) => [item.id, item])));
export const PRESET_LIST = Object.freeze(definitions);
export const PRESET_SCHEMAS = Object.freeze(schemas);

export function presetPromptSchema() {
  return Object.fromEntries(definitions.map(({ id, label, slots, params, defaultDuration }) => [
    id,
    {
      label,
      slots,
      params: Object.fromEntries(Object.entries(params).map(([key, spec]) => {
        const { ui, ...promptSpec } = spec;
        return [key, promptSpec];
      })),
      defaultDuration
    }
  ]));
}

function playersFor(ctx, side) {
  const team = ctx?.teams?.[side] || {};
  const raw = team.players || ctx?.players?.[side] || [];
  const hasGoalkeeper = raw.some((player) => player.goalkeeper === true || player.role === 'GK' || /gk|goalkeeper/i.test(`${player.role || ''} ${player.position || ''}`));
  const positions = ctx?.positions?.[side] || ctx?.frame?.[side] || [];
  return raw.map((player, index) => ({
    ...player,
    id: `${side}${index}`,
    index,
    goalkeeper: player.goalkeeper === true || player.role === 'GK' ||
      /gk|goalkeeper/i.test(`${player.role || ''} ${player.position || ''}`),
    active: player.join !== 'never' && !player.inactive &&
      (!player.bench || player.join != null) &&
      (!positions[index] || positions[index][1] >= 0 && positions[index][1] <= 105)
  }));
}

function formationPosition(side, index, sw) {
  const points = [
    [34, 8], [10, 24], [25, 20], [43, 20], [58, 24],
    [20, 42], [34, 38], [48, 42], [14, 76], [34, 80], [54, 76]
  ];
  const q = points[index] || [10 + (index % 6) * 9, 28 + Math.floor(index / 6) * 12];
  return [q[0], yAtDepth(side, q[1], sw)];
}

function paramsWithDefaults(definition, input, warnings) {
  const result = {};
  const given = input && typeof input === 'object' ? input : {};
  Object.entries(definition.params).forEach(([key, spec]) => {
    let value = given[key] === undefined ? structuredClone(spec.default) : given[key];
    if (spec.type === 'number') {
      let number = Number(value);
      if (value == null || String(value).trim() === '' || !Number.isFinite(number)) {
        warnings.push(`Invalid "${key}"; using ${spec.default}.`);
        number = spec.default;
      }
      value = clamp(number, spec.min, spec.max);
      if (value !== number) warnings.push(`"${key}" was clamped to ${value}.`);
    } else if (spec.type === 'enum' && !spec.enum.includes(value)) {
      warnings.push(`Invalid "${key}" value; using ${spec.default}.`);
      value = spec.default;
    } else if (spec.type === 'array' && !Array.isArray(value)) {
      warnings.push(`Invalid "${key}"; using an empty list.`);
      value = [];
    } else if (spec.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) {
      warnings.push(`Invalid "${key}"; using an empty object.`);
      value = {};
    } else if (spec.type === 'boolean' && typeof value !== 'boolean') {
      warnings.push(`Invalid "${key}"; using ${spec.default}.`);
      value = spec.default;
    } else if (spec.type === 'text' && typeof value !== 'string') {
      warnings.push(`Invalid "${key}"; using an empty value.`);
      value = '';
    }
    result[key] = value;
  });
  return result;
}

function resolvePlayer(players, ref, warnings, label) {
  if (ref == null || ref === '') return null;
  const needle = normalizeName(ref);
  const matches = players.filter((player) =>
    [player.id, player.name, player.surname, player.n, player.number]
      .filter((value) => value != null && value !== '')
      .some((value) => normalizeName(value) === needle)
  );
  if (matches.length === 1) return matches[0].index;
  warnings.push(matches.length ? `Ambiguous ${label} player reference "${ref}".` : `Unknown ${label} player "${ref}".`);
  return null;
}

function normalizeName(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function clampCount(value, players, warnings, label) {
  const active = players.filter((player) => player.active);
  if (value > active.length) warnings.push(`${label} requested ${value}; only ${active.length} players are available.`);
  return Math.min(value, active.length);
}

function initialContext(ctx, attackSide, warnings) {
  const side = attackSide === 'B' || attackSide === 'away' ? 'B' : 'A';
  const other = side === 'A' ? 'B' : 'A';
  const sw = !!ctx?.sw;
  const rosters = { A: playersFor(ctx, 'A'), B: playersFor(ctx, 'B') };
  const manualPlayers = new Set(ctx?.manualPlayers || []);
  const positions = { A: [], B: [] };
  const sourcePositions = { A: [], B: [] };
  ['A', 'B'].forEach((team) => {
    const supplied = ctx?.positions?.[team] || ctx?.frame?.[team] || [];
    positions[team] = rosters[team].map((player, index) => {
      let q = supplied[index] || player.position || formationPosition(team, index, sw);
      if (!Array.isArray(q) || !q.every(Number.isFinite)) {
        warnings.push(`Invalid starting position for ${team}${index}; using a formation position.`);
        q = formationPosition(team, index, sw);
      }
      sourcePositions[team][index] = [clamp(q[0], 0, 68), clamp(q[1], 0, 105)];
      if (rosters[team][index].goalkeeper && !manualPlayers.has(`${team}${index}`)) {
        return [34, yAtDepth(team, GOALKEEPER_DEPTH_M, sw)];
      }
      return [clamp(q[0], 0, 68), clamp(q[1], 0, 105)];
    });
  });
  if (ctx?.presetId && ctx.presetId !== 'penalty') {
    const margin = matchRules.goals.cameraMargin;
    const visible = ctx.field === 'away'
      ? [52.5 + margin, 105]
      : ctx.field === 'home'
        ? [0, 52.5 - margin]
        : null;
    if (visible) {
      rosters[side].forEach((player) => {
        if (!player.active) return;
        const index = player.index;
        const point = positions[side]?.[index];
        if (!point) return;
        if (ctx.field === 'away' && point[1] < visible[0]) {
          positions[side][index] = [point[0], clamp(point[1] + 52.5, visible[0], visible[1])];
        } else if (ctx.field === 'home' && point[1] > visible[1]) {
          positions[side][index] = [point[0], clamp(point[1] - 52.5, visible[0], visible[1])];
        }
      });
    }
  }
  return {
    side, other, sw, rosters, positions, sourcePositions, manualPlayers,
    minute: Number.isFinite(Number(ctx?.minute)) ? Number(ctx.minute) : 0,
    startT: Number.isFinite(Number(ctx?.startT)) ? Number(ctx.startT) : 0,
    score: Array.isArray(ctx?.score) ? [...ctx.score] : [0, 0],
    field: ctx?.field === 'full' ? 'full' : fieldForAttacker(side, sw),
    stats: structuredClone(ctx?.stats || { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] }),
    group: ctx?.group || `${ctx?.presetId || 'preset'}-${ctx?.minute || 0}-${ctx?.startT || 0}`
  };
}

function builder(definition, ctx, input, createStages) {
  const warnings = [];
  const params = paramsWithDefaults(definition, input, warnings);
  const state = initialContext(ctx, ctx?.side, warnings);
  const stages = createStages(state, params, warnings);
  let time = state.startT;
  let previous = state.sourcePositions;
  const frames = stages.map((stage, index) => {
    const positions = stage.pos
      ? { A: stage.pos.A.map((q) => [...q]), B: stage.pos.B.map((q) => [...q]) }
      : previous;
    let travel = 0;
    ['A', 'B'].forEach((team) => positions[team].forEach((q, i) => {
      const from = previous[team][i];
      if (from) travel = Math.max(travel, distance(from, q));
    }));
    const duration = index === 0
      ? 0.6
      : Math.min(matchRules.timeline?.maxKeyframeGapSeconds || 1,
        Math.max(0.6, travel / MAX_PLAYER_SPEED + 0.02));
    {
      ['A', 'B'].forEach((team) => positions[team].forEach((q, i) => {
        const from = previous[team]?.[i];
        if (!from) return;
        const displacement = distance(from, q);
        const player = state.rosters[team]?.[i];
        const playerRole = player?.goalkeeper || /gk|goalkeeper/i.test(`${player?.role || ''} ${player?.position || ''}`)
          ? 'GK' : player?.role || player?.autoRole;
        if (playerRole === 'GK') return;
        const maxTravel = roleSpeed(playerRole) * duration;
        if (displacement > maxTravel) {
          const scale = maxTravel / displacement;
          positions[team][i] = [
            from[0] + (q[0] - from[0]) * scale,
            from[1] + (q[1] - from[1]) * scale
          ];
        }
      }));
    }
    time += duration;
    const movements = {};
    ['A', 'B'].forEach((team) => positions[team].forEach((q, i) => {
      const from = previous[team][i];
      if (from && distance(from, q) > 0.05) {
        movements[`${team}${i}`] = {
          start: [...from], end: [...q], duration,
          type: stage.movementType || (stage.role === 'delivery' ? 'support' : 'run')
        };
      }
    }));
    const participants = Object.fromEntries(['A', 'B'].flatMap((side) =>
      state.rosters[side]
        .filter((player) => player.active && !stage.hidden?.includes(player.id))
        .map((player) => [player.id, true])
    ));
    const metadata = {
      id: definition.id,
      group: state.group,
      side: state.side,
      params: structuredClone(params),
      role: stage.role,
      participants
    };
    const frame = {
      id: ctx?.nextId == null ? index + 1 : ctx.nextId + index,
      t: +time.toFixed(2),
      ...(stage.role === 'setup' || stage.instant ? { instant: true } : {}),
      minute: state.minute,
      score: [...state.score],
      stats: structuredClone(state.stats),
      field: state.field,
      sw: state.sw,
      A: positions.A.map((q) => [...q]),
      B: positions.B.map((q) => [...q]),
      ball: [...(stage.ball || [34, 52.5])],
      hold: stage.hold || null,
      actor: stage.actor || stage.hold || null,
      movements,
      comment: { type: stage.type || 'info', text: stage.text || definition.label },
      ...(stage.type === 'pass' ? { pass: true } : {}),
      ...(stage.type === 'shot' || stage.type === 'goal' ? { shot: stage.type === 'shot' } : {}),
      preset: metadata
    };
    if (stage.goalFor) frame.goalFor = stage.goalFor;
    if (stage.outcome) frame.outcome = stage.outcome;
    if (stage.hidden) frame.hidden = [...stage.hidden];
    if (frame.field !== 'full') {
      const visibleY = frame.field === 'away' ? [52.5, 105] : [0, 52.5];
      const requiredIds = [...new Set([frame.actor, frame.hold].filter(Boolean))];
      if (requiredIds.some((id) => {
        const point = frame[id[0]]?.[+id.slice(1)];
        return !point || point[1] < visibleY[0] || point[1] > visibleY[1];
      })) {
        // Camera changes are not stage-local; record a full-view fallback only in
        // the goal writer. Preset stages retain their computed defender camera.
        frame.field = state.field === 'full' ? 'full' : state.field;
      }
    }
    previous = positions;
    return frame;
  });
  for (let index = 1; index < frames.length; index++) {
    const previous = frames[index - 1];
    const frame = frames[index];
    const elapsed = Math.max(0.05, frame.t - previous.t);
    ['A', 'B'].forEach((team) => {
      frame[team].forEach((point, playerIndex) => {
        const from = previous[team]?.[playerIndex];
        if (!from) return;
        const player = state.rosters[team]?.[playerIndex];
        const role = player?.goalkeeper || /gk|goalkeeper/i.test(`${player?.role || ''} ${player?.position || ''}`)
          ? 'GK' : player?.role || player?.autoRole;
        const maxDistance = roleSpeed(role) * elapsed;
        const dx = point[0] - from[0], dy = point[1] - from[1];
        const displacement = Math.hypot(dx, dy);
        if (displacement > maxDistance) {
          const scale = maxDistance / displacement;
          frame[team][playerIndex] = [
            from[0] + dx * scale,
            from[1] + dy * scale
          ];
          const movement = frame.movements?.[`${team}${playerIndex}`];
          if (movement) movement.end = [...frame[team][playerIndex]];
        }
      });
    });
  }
  frames.forEach((frame) => {
    ['A', 'B'].forEach((team) => {
      const roster = ctx?.teams?.[team]?.players || state.rosters[team] || [];
      frame[team]?.forEach((position, index) => {
        const player = roster[index] || {};
          if (frame.preset?.participants?.[`${team}${index}`]) return;
          if (frame.manual?.players?.includes(`${team}${index}`) ||
              ctx?.manualPlayers?.includes(`${team}${index}`)) return;
        if (frame.hidden?.includes(`${team}${index}`) || frame.zoneExempt?.[`${team}${index}`]) return;
        const zone = zoneFor(player, team, ctx?.teams?.[team]?.formation || '4-3-3', !!frame.sw);
        const teamPoint = pointTeamFrame(team, position, !!frame.sw);
        frame[team][index] = pointWorld(team, projectIntoZone(zone, teamPoint), !!frame.sw);
      });
    });
  });
  frames.forEach((frame) => {
    if (frame.field === 'full') return;
    // Preserve the preset's defender camera across every stage.
  });
  Object.defineProperty(frames, 'warnings', { value: warnings, enumerable: false });
  return frames;
}

function shiftedDepth(state, depth) {
  return yAtDepth(state.side, depth, state.sw);
}

function aimPoint(state, target) {
  const [side, height] = String(target || 'right-low').split('-');
  const x = side === 'left' ? 31 : side === 'right' ? 37 : 34;
  return goalBallPoint(state.side, state.sw, x);
}

export function outcomeBallPoint(state, outcome, target = 'right-low') {
  const normalized = String(outcome || '').toLowerCase();
  const opponentLine = opponentGoalY(state.side, state.sw);
  const direction = attackDir(state.side, state.sw);
  const [side] = String(target || 'right-low').split('-');
  const goalX = side === 'left' ? 31 : side === 'right' ? 37 : 34;
  if (normalized === 'goal') return goalBallPoint(state.side, state.sw, goalX);
  if (normalized === 'wide' || normalized === 'missed') {
    const x = side === 'left' ? 24 : 44;
    return [x, opponentLine + direction * 2.5];
  }
  if (normalized === 'over') return [goalX, opponentLine + direction * 3];
  if (normalized === 'post') return [side === 'left' ? 27 : 41, opponentLine + direction * 0.8];
  if (normalized === 'saved') return [goalX, opponentLine - direction * 2];
  if (normalized === 'cleared') return [side === 'left' ? 8 : 60, yAtDepth(state.side, 65, state.sw)];
  return [goalX, opponentLine - direction * 2];
}

function finishStage(state, pos, params, scorer, outcome, role = 'finish', target = 'right-low') {
  const goal = outcome === 'goal';
  const ball = outcomeBallPoint(state, outcome, target);
  return {
    role,
    pos,
    ball,
    hold: goal ? null : scorer,
    actor: scorer,
    goalFor: goal ? state.side : undefined,
    outcome,
    type: goal ? 'goal' : outcome === 'offside' ? 'offside' : 'shot',
    text: goal ? 'GOAL!' : outcome === 'offside' ? params.disallowReason || 'Goal disallowed for offside' : outcome === 'saved' ? 'Saved by the goalkeeper' : outcome === 'cleared' ? 'Defence clears the ball' : 'Shot misses the target'
  };
}

function finishDepth(zone) {
  return zone === 'six-yard-box' ? 97 : zone === 'outside-box' ? 78 : 91;
}

function laneFor(params, player, side, order) {
  const lane = params.lanes?.[`${side}${player.index}`] ??
    params.lanes?.[player.name] ??
    params.lanes?.[player.n] ??
    ['left', 'center', 'right'][order % 3];
  const text = String(lane).toLowerCase();
  return /left|wide-left/.test(text) ? 'left' : /right|wide-right/.test(text) ? 'right' : 'center';
}

function goalPassPath(players, scorer, preferred, passCount = 3, assister = null) {
  const pool = [...new Set([...(preferred || []), ...(players || [])])]
    .filter((index) => Number.isInteger(index));
  if (!pool.includes(scorer)) return null;
  const alternatives = pool.filter((index) => index !== scorer);
  if (!alternatives.length) return null;
  const count = Math.max(3, Math.floor(Number(passCount) || 3));
  const start = pool.length === 2 && count % 2 === 0 ? scorer : alternatives[0];
  const path = [start];
  for (let pass = 1; pass <= count; pass++) {
    const previous = path.at(-1);
    let next;
    if (pass === count) {
      next = scorer;
    } else if (pass === count - 1 && assister != null && pool.includes(assister) && assister !== scorer) {
      next = assister;
    } else if (pass === count - 1) {
      next = alternatives.find((index) => index !== previous);
    } else {
      next = pool.find((index) => index !== previous);
    }
    if (next == null || next === previous) return null;
    path.push(next);
  }
  return path;
}

function shotStage(state, pos, actor, target = 'right-low', text = 'Shot on goal') {
  const [x] = aimPoint(state, target);
  return {
    role: 'finish',
    pos,
    ball: [x, attackDir(state.side, state.sw) > 0 ? 104.5 : 0.5],
    hold: actor,
    actor,
    type: 'shot',
    text
  };
}

function eligible(state, side = state.side, preferredRoles = []) {
  const priority = new Map(preferredRoles.map((role, index) => [role, index]));
  return state.rosters[side]
    .filter((player) => player.active && !player.goalkeeper)
    .sort((a, b) => (priority.get(a.role) ?? preferredRoles.length) -
      (priority.get(b.role) ?? preferredRoles.length) || a.index - b.index);
}

function choosePlayers(state, count, warnings, label, side = state.side, preferredRoles = []) {
  const available = eligible(state, side, preferredRoles);
  const safeCount = clampCount(count, available, warnings, label);
  return available.slice(0, safeCount).map((player) => player.index);
}

function setAtDepth(state, pos, side, index, x, depth) {
  if (pos[side]?.[index]) pos[side][index] = [clamp(x, 0, 68), yAtDepth(side, depth, state.sw)];
}

function setKeeper(state, pos, side, index) {
  if (pos[side]?.[index] && !state.manualPlayers.has(`${side}${index}`)) {
    pos[side][index] = [34, yAtDepth(side, GOALKEEPER_DEPTH_M, state.sw)];
  }
}

function goalkeeperIndex(state, side) {
  return state.rosters[side].find((player) => player.active && player.goalkeeper)?.index ??
    state.rosters[side].find((player) => player.goalkeeper)?.index ?? -1;
}

function showParticipants(state, stages, participants) {
  const attackLimit = Math.min(5, matchRules.goals.attackers[1]);
  const defenseLimit = Math.min(4, matchRules.goals.defenders[1]);
  const visible = {
    A: new Set((participants.A || []).slice(0, participants.A?.[0] != null ? attackLimit : attackLimit)),
    B: new Set((participants.B || []).slice(0, participants.B?.[0] != null ? defenseLimit : defenseLimit))
  };
  const attackingSide = state.side;
  if (attackingSide === 'A') {
    visible.A = new Set((participants.A || []).slice(0, attackLimit));
    visible.B = new Set((participants.B || []).slice(0, defenseLimit));
  } else {
    visible.B = new Set((participants.B || []).slice(0, attackLimit));
    visible.A = new Set((participants.A || []).slice(0, defenseLimit));
  }
  const defendingSide = state.other;
  const keeper = state.rosters[defendingSide].find((player) =>
    player.goalkeeper || String(player.role || '').toUpperCase() === 'GK'
  );
  if (keeper) visible[defendingSide].add(keeper.index);
  const hidden = ['A', 'B'].flatMap((side) =>
    state.rosters[side].filter((player) => !visible[side].has(player.index)).map((player) => player.id)
  );
  stages.forEach((stage) => { stage.hidden = [...hidden]; });
  return stages;
}

function pressureDefenders(state, positions, side, ids, target, progress) {
  const amount = 0.12 + progress * 0.28;
  ids.forEach((index, order) => {
    const player = state.rosters[side][index];
    const start = state.positions[side][index];
    if (!player || !start || !positions[side][index]) return;

    const maxDepth = player.role === 'DEF' ? 50 : 62;
    const startDepth = clamp(depthOf(side, start, state.sw), 8, maxDepth);
    const targetDepth = clamp(depthOf(side, target, state.sw) - 6, 18, maxDepth);
    const laneOffset = (order - (ids.length - 1) / 2) * 2.5;
    positions[side][index] = [
      clamp(lerp(start[0], target[0] + laneOffset, amount), 3, 65),
      yAtDepth(side, lerp(startDepth, targetDepth, amount), state.sw)
    ];
  });
}

function buildCorner(ctx, params) {
  return builder(PRESETS.corner, { ...ctx, presetId: 'corner' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other, d = attackDir(attack, state.sw);
    const offense = choosePlayers(state, p.attackersInBox, warnings, 'Attackers in box', attack, ['FWD', 'MID', 'DEF']);
    const defending = choosePlayers(state, p.defendersInBox, warnings, 'Defenders in box', defense, ['DEF', 'MID', 'FWD']);
    const edgeAttackers = eligible(state, attack, ['FWD', 'MID', 'DEF']).filter((player) => !offense.includes(player.index)).slice(0, p.edgeOfBox);
    const edgeDefenders = eligible(state, defense, ['DEF', 'MID', 'FWD']).filter((player) => !defending.includes(player.index)).slice(0, Math.max(0, Math.ceil(p.edgeOfBox / 2)));
    const requestedTaker = resolvePlayer(state.rosters[attack], p.taker, warnings, 'taker');
    const taker = requestedTaker != null && !state.rosters[attack][requestedTaker].goalkeeper
      ? requestedTaker : offense[0] ?? 0;
    if (requestedTaker != null && state.rosters[attack][requestedTaker].goalkeeper) warnings.push('A goalkeeper cannot take the corner preset; an outfield taker was selected.');
    const requestedTarget = resolvePlayer(state.rosters[attack], p.target, warnings, 'target');
    const target = requestedTarget != null && !state.rosters[attack][requestedTarget].goalkeeper
      ? requestedTarget : offense.find((i) => i !== taker) ?? taker;
    if (requestedTarget != null && state.rosters[attack][requestedTarget].goalkeeper) warnings.push('A goalkeeper cannot be the corner target; an outfield target was selected.');
    const namedSequence = [...new Set((p.sequence || [])
      .map((ref) => resolvePlayer(state.rosters[attack], ref, warnings, 'sequence'))
      .filter((index) => index != null && !state.rosters[attack][index].goalkeeper))];
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    const cornerX = p.side === 'left' ? 0.7 : 67.3;
    const cornerY = d > 0 ? 104.3 : 0.7;
    offense.filter((i) => i !== taker).forEach((i, order) => setAtDepth(state, pos, attack, i, 19 + (order % 4) * 8, 90 + (order % 3) * 4));
    namedSequence.filter((i) => !offense.includes(i) && i !== taker).forEach((i, order) =>
      setAtDepth(state, pos, attack, i, 16 + (order % 5) * 9, 88 + (order % 3) * 3)
    );
    edgeAttackers.forEach((player, order) => setAtDepth(state, pos, attack, player.index, 21 + order * 9, 87));
    defending.forEach((i, order) => setAtDepth(state, pos, defense, i, order < 2 ? (order === 0 ? 23 : 45) : 18 + (order % 5) * 8, order < 2 ? 7 : 12 + (order % 3) * 2));
    edgeDefenders.forEach((player, order) => setAtDepth(state, pos, defense, player.index, 24 + order * 10, 20));
    const keeper = goalkeeperIndex(state, defense);
    setKeeper(state, pos, defense, keeper);
    pos[attack][taker] = [cornerX, cornerY];
    const setup = { role: 'setup', pos, ball: [cornerX, cornerY], hold: `${attack}${taker}`, actor: `${attack}${taker}`, type: 'info', text: `${p.side} corner setup` };
    const delivery = { A: pos.A.map((q) => [...q]), B: pos.B.map((q) => [...q]) };
    setAtDepth(state, delivery, attack, target, p.variant === 'short' ? (p.side === 'left' ? 9 : 59) : 34, p.variant === 'short' ? 83 : 96);
    const receiver = `${attack}${target}`;
    const setupFrames = [setup, {
      role: 'delivery', pos: delivery, ball: [...delivery[attack][target]], hold: receiver, actor: `${attack}${taker}`,
      movementType: 'support', movements: {}, type: 'pass',
      text: p.variant === 'short' ? 'Short corner played to a teammate' : 'Corner delivered into the penalty area'
    }];
    const last = { A: delivery.A.map((q) => [...q]), B: delivery.B.map((q) => [...q]) };
    const outcome = p.outcome === 'shot' ? 'wide' : p.outcome;
    if (outcome === 'goal') setupFrames.push(shotStage(state, last, receiver, 'right-low', 'Header or shot from the corner'));
    setupFrames.push(finishStage(state, last, p, receiver, outcome, 'finish'));
    return showParticipants(state, setupFrames, {
      [attack]: [...offense, ...edgeAttackers.map((player) => player.index), ...namedSequence, taker, target],
      [defense]: [...defending, ...edgeDefenders.map((player) => player.index), ...(keeper < 0 ? [] : [keeper])]
    });
  });
}

function buildCounter(ctx, params) {
  return builder(PRESETS.counter, { ...ctx, presetId: 'counter' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other, d = attackDir(attack, state.sw);
    let attackIds = choosePlayers(state, p.attackers, warnings, 'Attackers', attack, ['FWD', 'MID', 'DEF']);
    const defenseIds = choosePlayers(state, p.defenders, warnings, 'Defenders', defense, ['DEF', 'MID', 'FWD']);
    const allRefs = Array.isArray(p.sequence) ? p.sequence : [];
    let sequence = allRefs.map((ref) => resolvePlayer(state.rosters[attack], ref, warnings, 'sequence'))
      .filter((i) => {
        if (i == null) return false;
        if (state.rosters[attack][i].goalkeeper) {
          warnings.push('A goalkeeper cannot be part of the counter-attack sequence.');
          return false;
        }
        return true;
      });
    const namedFinisher = resolvePlayer(state.rosters[attack], p.finisher, warnings, 'finisher');
    if (namedFinisher != null && state.rosters[attack][namedFinisher].goalkeeper) {
      warnings.push('The goalkeeper cannot be used as a counter-attack finisher.');
    }
    sequence = [...new Set(sequence)];
    const explicit = [...new Set([
      ...sequence,
      ...(namedFinisher == null || state.rosters[attack][namedFinisher].goalkeeper ? [] : [namedFinisher])
    ])];
    if (explicit.length > p.attackers) warnings.push(`Narration names ${explicit.length} attackers; all named players are included.`);
    const targetCount = Math.max(p.attackers, explicit.length);
    attackIds = [...explicit];
    eligible(state, attack, ['FWD', 'MID', 'DEF']).forEach((player) => {
      if (attackIds.length < targetCount && !attackIds.includes(player.index)) attackIds.push(player.index);
    });
    if (!sequence.length) sequence = attackIds.slice(0, Math.max(2, Math.min(attackIds.length, 3)));
    if (sequence.length < 2) warnings.push('A counter needs at least two available attackers to create a pass sequence.');
    const finisher = namedFinisher != null && !state.rosters[attack][namedFinisher].goalkeeper
      ? namedFinisher : sequence.at(-1) ?? attackIds.at(-1) ?? 0;
    const namedAssister = resolvePlayer(state.rosters[attack], p.assister, warnings, 'assister');
    if (!attackIds.includes(finisher)) attackIds.push(finisher);
    if (p.outcome === 'goal') {
      const activeIds = attackIds.filter((index) => state.rosters[attack][index]?.active);
      const path = goalPassPath(activeIds, finisher,
        sequence.filter((index) => state.rosters[attack][index]?.active),
        3, namedAssister);
      if (path) sequence = path;
      else warnings.push('A three-pass goal needs at least two active outfield attackers; fewer are available.');
    } else if (sequence.at(-1) !== finisher) {
      sequence.push(finisher);
    }
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    const startDepth = Math.max(54, p.startZone === 'own-half' ? 34 : p.startZone === 'midfield' ? 52 : 67);
    attackIds.forEach((i, order) => {
      const player = state.rosters[attack].find((item) => item.index === i);
      const lane = laneFor(p, player, attack, order);
      const x = lane === 'left' ? 15 : lane === 'right' ? 53 : 34;
      setAtDepth(state, pos, attack, i, x, startDepth + (order === 0 ? 0 : 4));
    });
    const stages = [{ role: 'setup', pos, ball: [...pos[attack][sequence[0]]], hold: `${attack}${sequence[0]}`, actor: `${attack}${sequence[0]}`, type: 'info', text: 'The counter-attack starts' }];
    const destinations = {};
    sequence.forEach((index, order) => {
      const player = state.rosters[attack].find((item) => item.index === index);
      const lane = laneFor(p, player, attack, order);
      const x = lane === 'left' ? 17 : lane === 'right' ? 51 : 34;
      destinations[`${attack}${index}`] = [x, shiftedDepth(state, 77 + order * 3)];
    });
    const frames = emitChain({
      base: pos, side: attack, holders: sequence, destinations,
      frame: (next, id, index) => {
        pressureDefenders(state, next, defense, defenseIds, next[attack][id], (index + 1) / sequence.length);
        return {
          role: 'delivery', pos: next, ball: [...next[attack][id]], hold: `${attack}${id}`, actor: `${attack}${id}`,
          type: index ? 'pass' : 'run', text: index ? 'Quick pass in the counter-attack' : 'Runners break forward'
        };
      },
      makeFrame: (frame) => frame
    });
    stages.push(...frames);
    const shot = { A: stages.at(-1).pos.A.map((q) => [...q]), B: stages.at(-1).pos.B.map((q) => [...q]) };
    pressureDefenders(state, shot, defense, defenseIds, stages.at(-1).pos[attack][sequence.at(-1)], 1);
    const finisherLane = laneFor(p, state.rosters[attack][finisher], attack, attackIds.indexOf(finisher));
    setAtDepth(state, shot, attack, finisher, finisherLane === 'left' ? 29 : finisherLane === 'right' ? 39 : 34, finishDepth(p.finishZone));
    stages.push({ role: 'finish', pos: shot, ball: [...shot[attack][finisher]], hold: `${attack}${finisher}`, actor: `${attack}${finisher}`, type: 'shot', text: 'Counter-attack shot' });
    stages.push(finishStage(state, shot, p, `${attack}${finisher}`, p.outcome, 'finish', p.shotTarget));
    const keeper = goalkeeperIndex(state, defense);
    return showParticipants(state, stages, { [attack]: attackIds, [defense]: [...defenseIds, ...(keeper < 0 ? [] : [keeper])] });
  });
}

function buildPenalty(ctx, params) {
  return builder(PRESETS.penalty, { ...ctx, presetId: 'penalty' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other, d = attackDir(attack, state.sw);
    const requestedTaker = resolvePlayer(state.rosters[attack], p.taker, warnings, 'taker');
    const taker = requestedTaker != null && !state.rosters[attack][requestedTaker].goalkeeper
      ? requestedTaker : eligible(state).at(-1)?.index ?? 0;
    if (requestedTaker != null && state.rosters[attack][requestedTaker].goalkeeper) warnings.push('A goalkeeper cannot take the penalty preset; an outfield taker was selected.');
    const requestedKeeper = resolvePlayer(state.rosters[defense], p.keeper, warnings, 'keeper');
    const keeper = requestedKeeper != null && state.rosters[defense][requestedKeeper].goalkeeper
      ? requestedKeeper       : goalkeeperIndex(state, defense);
    if (requestedKeeper != null && !state.rosters[defense][requestedKeeper].goalkeeper) warnings.push('The selected penalty keeper is not a goalkeeper; the lineup goalkeeper was used.');
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    const spot = [34, shiftedDepth(state, 94)];
    pos[attack][taker] = [34, shiftedDepth(state, 93)];
    setKeeper(state, pos, defense, keeper);
    ['A', 'B'].forEach((team) => state.rosters[team].forEach((player) => {
      if (player.goalkeeper) {
        setKeeper(state, pos, team, player.index);
        return;
      }
      if (team === attack && player.index === taker || team === defense && player.index === keeper) return;
      setAtDepth(state, pos, team, player.index, 20 + (player.index % 5) * 7, 86.5);
    }));
    const setup = { role: 'setup', pos, ball: spot, hold: null, actor: `${attack}${taker}`, type: 'info', text: 'Penalty kick' };
    const end = { A: pos.A.map((q) => [...q]), B: pos.B.map((q) => [...q]) };
    end[attack][taker][1] = shiftedDepth(state, 98);
    const targetX = p.side === 'left' ? 31 : p.side === 'right' ? 37 : 34;
    const goal = p.outcome === 'goal';
    const endBall = outcomeBallPoint(state, p.outcome, p.side === 'left' ? 'left-low' : p.side === 'right' ? 'right-low' : 'center-low');
    const stages = [setup, shotStage(state, end, `${attack}${taker}`, `${p.side}-low`, 'Penalty kick taken')];
    stages.push({
      role: 'finish', pos: end, ball: endBall, actor: `${attack}${taker}`,
      goalFor: goal ? attack : undefined, outcome: p.outcome,
      type: goal ? 'goal' : 'shot',
      text: goal ? 'Penalty scored' : p.outcome === 'saved' ? 'Penalty saved' : p.outcome === 'post' ? 'Penalty hits the post' : 'Penalty missed'
    });
    return showParticipants(state, stages, { [attack]: [taker], [defense]: [keeper] });
  });
}

function buildBuildUp(ctx, params) {
  return builder(PRESETS.buildUp, { ...ctx, presetId: 'buildUp' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other;
    let attackers = choosePlayers(state, p.attackers, warnings, 'Attackers', attack, ['FWD', 'MID', 'DEF']);
    const defenders = choosePlayers(state, p.defenders, warnings, 'Defenders', defense, ['DEF', 'MID', 'FWD']);
    const namedScorer = resolvePlayer(state.rosters[attack], p.scorer, warnings, 'scorer');
    const namedAssister = resolvePlayer(state.rosters[attack], p.assister, warnings, 'assister');
    if (namedScorer != null && state.rosters[attack][namedScorer].goalkeeper) warnings.push('The goalkeeper cannot be the build-up scorer.');
    const scorer = namedScorer != null && !state.rosters[attack][namedScorer].goalkeeper
      ? namedScorer : attackers.at(-1) ?? 0;
    let sequence = (Array.isArray(p.sequence) ? p.sequence : [])
      .map((ref) => resolvePlayer(state.rosters[attack], ref, warnings, 'sequence'))
      .filter((index) => {
        if (index == null) return false;
        if (state.rosters[attack][index].goalkeeper) {
          warnings.push('A goalkeeper cannot be part of the build-up sequence.');
          return false;
        }
        return true;
      });
    const explicit = [...new Set([
      ...sequence,
      ...(namedScorer == null || state.rosters[attack][namedScorer].goalkeeper ? [] : [namedScorer])
    ])];
    if (explicit.length > p.attackers) warnings.push(`Narration names ${explicit.length} attackers; all named players are included.`);
    const targetCount = Math.max(p.attackers, explicit.length);
    attackers = [...explicit];
    eligible(state, attack, ['FWD', 'MID', 'DEF']).forEach((player) => {
      if (attackers.length < targetCount && !attackers.includes(player.index)) attackers.push(player.index);
    });
    if (!sequence.length) sequence = attackers.filter((index) => index !== scorer).slice(0, Math.max(2, Math.min(p.passes, attackers.length - 1)));
    sequence = [...new Set(sequence.filter((index) => index !== scorer))];
    const activeAttackers = attackers.filter((index) => state.rosters[attack][index]?.active);
    const holders = p.outcome === 'goal'
      ? goalPassPath(activeAttackers, scorer,
        sequence.filter((index) => state.rosters[attack][index]?.active), p.passes,
        namedAssister)
      : null;
    if (p.outcome === 'goal' && !holders) {
      warnings.push('A three-pass goal needs at least two active outfield attackers; fewer are available.');
    }
    const activeHolders = holders || [
      ...sequence.slice(0, Math.max(1, Math.min(p.passes, sequence.length || 1))),
      scorer
    ];
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    attackers.forEach((i, order) => {
      const lane = laneFor(p, state.rosters[attack][i], attack, order);
      setAtDepth(state, pos, attack, i, lane === 'left' ? 14 : lane === 'right' ? 54 : 34, Math.max(54, 47 + order * 2));
    });
    defenders.forEach((i, order) => setAtDepth(state, pos, defense, i, 10 + (order % 5) * 12, 38 + Math.floor(order / 5) * 7 + (order % 2) * 2));
    const destinations = {};
    activeHolders.forEach((index, order) => {
      const lane = laneFor(p, state.rosters[attack][index], attack, order);
      const x = lane === 'left' ? 14 : lane === 'right' ? 54 : 34;
      const targetDepth = order === activeHolders.length - 1
        ? finishDepth(p.finishZone)
        : Math.min(87, 59 + order * 6);
      destinations[`${attack}${index}`] = [x, yAtDepth(attack, targetDepth, state.sw)];
    });
    const setup = { role: 'setup', pos, ball: [...pos[attack][activeHolders[0]]], hold: `${attack}${activeHolders[0]}`, actor: `${attack}${activeHolders[0]}`, type: 'info', text: 'Build-up starts from the defending third' };
    const chain = emitChain({
      base: pos, side: attack, holders: activeHolders,
      destinations,
      frame: (next, index, order) => ({
        role: 'delivery', pos: next, ball: [...next[attack][index]], hold: `${attack}${index}`, actor: `${attack}${index}`,
        type: order ? 'pass' : 'run', text: order ? `Completed pass ${order} of the move` : 'The team plays out from the back'
      }),
      makeFrame: (frame) => frame
    });
    const end = chain.at(-1)?.pos || pos;
    const shotPos = { A: end.A.map((q) => [...q]), B: end.B.map((q) => [...q]) };
    setAtDepth(state, shotPos, attack, scorer, 34, finishDepth(p.finishZone));
    const keeper = goalkeeperIndex(state, defense);
    const shotText = p.dribblePast ? 'Shot after dribbling past the goalkeeper' : 'Shot after the build-up';
    return showParticipants(state, [setup, ...chain, { role: 'finish', pos: shotPos, ball: [...shotPos[attack][scorer]], hold: `${attack}${scorer}`, actor: `${attack}${scorer}`, type: 'shot', text: shotText },
      finishStage(state, shotPos, p, `${attack}${scorer}`, p.outcome, 'finish', p.shotTarget)], { [attack]: [...attackers, scorer], [defense]: [...defenders, ...(keeper < 0 ? [] : [keeper])] });
  });
}

function buildFreeKick(ctx, params) {
  return builder(PRESETS.freeKick, { ...ctx, presetId: 'freeKick' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other, d = attackDir(attack, state.sw);
    const requestedTaker = resolvePlayer(state.rosters[attack], p.taker, warnings, 'taker');
    const taker = requestedTaker != null && !state.rosters[attack][requestedTaker].goalkeeper
      ? requestedTaker : eligible(state)[0]?.index ?? 0;
    if (requestedTaker != null && state.rosters[attack][requestedTaker].goalkeeper) warnings.push('A goalkeeper cannot take the free kick preset; an outfield taker was selected.');
    const wallSize = p.wallSize || (p.distance <= 25 ? 5 : p.distance <= 30 ? 4 : p.distance <= 35 ? 2 : 0);
    const attackers = choosePlayers(state, p.attackersInBox, warnings, 'Attackers in box', attack, ['FWD', 'MID', 'DEF']);
    const defenders = choosePlayers(state, p.defendersInBox, warnings, 'Defenders in box', defense, ['DEF', 'MID', 'FWD']);
    const depth = 105 - p.distance;
    const spot = [clamp(p.lateral, 0, 68), shiftedDepth(state, depth)];
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    pos[attack][taker] = [...spot];
    const wallX = clamp(34 + (spot[0] - 34) * 0.18, 30, 38);
    const wallDepth = clamp(p.distance - 9.15, 5, 51);
    const wall = defenders.slice(0, wallSize);
    wall.forEach((index, order) => setAtDepth(state, pos, defense, index, wallX + (order - (wall.length - 1) / 2) * 0.9, wallDepth));
    attackers.forEach((index, order) => setAtDepth(state, pos, attack, index, 18 + (order % 5) * 8, 91 + (order % 2) * 4));
    defenders.slice(wallSize).forEach((index, order) => setAtDepth(state, pos, defense, index, 10 + (order % 5) * 12, clamp(p.distance + 8 + (order % 3) * 3, 10, 50)));
    const keeper = goalkeeperIndex(state, defense);
    setKeeper(state, pos, defense, keeper);
    const setup = { role: 'setup', pos, ball: [...spot], hold: `${attack}${taker}`, actor: `${attack}${taker}`, type: 'info', text: `Free kick from ${p.distance} m` };
    const delivered = { A: pos.A.map((q) => [...q]), B: pos.B.map((q) => [...q]) };
    attackers.forEach((index, order) =>
      setAtDepth(state, delivered, attack, index, 18 + (order % 5) * 8, 94 + (order % 2) * 4)
    );
    const target = `${attack}${attackers.find((index) => index !== taker) ?? taker}`;
    if (p.kind === 'cross') setAtDepth(state, delivered, attack, Number(target.slice(1)), 34, 96);
    const isGoal = p.outcome === 'goal';
    const ball = outcomeBallPoint(state, p.outcome, 'right-high');
    const stages = [setup];
    if (p.kind === 'cross') stages.push({
      role: 'delivery', pos: delivered, ball: [...delivered[attack][Number(target.slice(1))]], hold: target,
      actor: `${attack}${taker}`, type: 'pass', text: 'Free kick crossed into the box'
    });
    stages.push(shotStage(state, delivered, target, 'right-high', 'Free-kick shot'));
    stages.push({
      role: p.kind === 'cross' ? 'delivery' : 'finish', pos: delivered,
      ball, hold: isGoal ? null : target, actor: `${attack}${taker}`,
      goalFor: isGoal ? attack : undefined, outcome: p.outcome,
      type: isGoal ? 'goal' : 'shot',
      text: isGoal ? 'Free kick scored' : p.kind === 'cross' ? 'Free-kick chance cleared' : 'Direct free kick on goal'
    });
    return showParticipants(state, stages, {
      [attack]: [...attackers, taker, ...(p.kind === 'cross' ? [Number(target.slice(1))] : [])],
      [defense]: [...defenders, ...(keeper < 0 ? [] : [keeper])]
    });
  });
}

function buildLongShot(ctx, params) {
  return builder(PRESETS.longShot, { ...ctx, presetId: 'longShot' }, params, (state, p, warnings) => {
    const attack = state.side, defense = state.other;
    const namedShooter = resolvePlayer(state.rosters[attack], p.shooter, warnings, 'shooter');
    const shooter = namedShooter != null && !state.rosters[attack][namedShooter].goalkeeper
      ? namedShooter : eligible(state, attack, ['FWD', 'MID'])[0]?.index ?? 0;
    if (namedShooter != null && state.rosters[attack][namedShooter].goalkeeper) warnings.push('A goalkeeper cannot take the long shot preset; an outfield shooter was selected.');
    const depth = 105 - p.distance;
    const angleRadians = p.angle * Math.PI / 180;
    const x = clamp(34 + Math.sin(angleRadians) * p.distance, 3, 65);
    const pos = { A: state.positions.A.map((q) => [...q]), B: state.positions.B.map((q) => [...q]) };
    setAtDepth(state, pos, attack, shooter, x, depth);
    const defenders = choosePlayers(state, p.blockers, warnings, 'Blockers', defense, ['DEF', 'MID', 'FWD']);
    defenders.forEach((index, order) => setAtDepth(state, pos, defense, index, x + (order - (defenders.length - 1) / 2) * 2, clamp(p.distance - 8 + order, 5, 50)));
    const setup = { role: 'setup', pos, ball: [...pos[attack][shooter]], hold: `${attack}${shooter}`, actor: `${attack}${shooter}`, type: 'info', text: `Long-range effort from ${p.distance} m` };
    const goal = p.outcome === 'goal';
    const target = aimPoint(state, p.shotTarget);
    const ball = outcomeBallPoint(state, p.outcome, p.shotTarget);
    const keeper = goalkeeperIndex(state, defense);
    const shotPos = { A: pos.A.map((q) => [...q]), B: pos.B.map((q) => [...q]) };
    setAtDepth(state, shotPos, attack, shooter, x, Math.min(98, depth + 2));
    return showParticipants(state, [setup, shotStage(state, shotPos, `${attack}${shooter}`, p.shotTarget, 'Long-range shot'), {
      role: 'finish', pos: shotPos, ball, actor: `${attack}${shooter}`, hold: goal ? null : `${attack}${shooter}`,
      goalFor: goal ? attack : undefined, outcome: p.outcome,
      type: goal ? 'goal' : 'shot', text: goal ? 'Long-range goal!' : p.outcome === 'saved' ? 'Long shot saved' : 'Long shot goes wide'
    }], { [attack]: [shooter], [defense]: [...defenders, ...(keeper < 0 ? [] : [keeper])] });
  });
}

export function buildPreset(id, ctx = {}, params = {}) {
  const definition = PRESETS[id];
  if (!definition) {
    const result = [];
    Object.defineProperty(result, 'warnings', { value: [`Unknown preset "${id}".`], enumerable: false });
    return result;
  }
  try {
    const frames = definition.build(ctx, params);
    if (!Array.isArray(frames) || frames.length < 3) {
      const result = [];
      Object.defineProperty(result, 'warnings', {
        value: [`Preset "${id}" was skipped: minimum setup/action/finish keyframes were not available.`],
        enumerable: false
      });
      return result;
    }
    return frames;
  } catch (error) {
    const result = [];
    Object.defineProperty(result, 'warnings', {
      value: [`Could not build "${id}" preset: ${error.message}`],
      enumerable: false
    });
    return result;
  }
}

export function listPresetSchemas() {
  return PRESET_LIST.map(({ id, label, slots, params, defaultDuration }) => ({
    id, label, slots, params, defaultDuration
  }));
}
