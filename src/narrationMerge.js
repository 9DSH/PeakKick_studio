import { ensureIdleKeyframes, MAX_SECONDS } from './importer.js';
import { buildPreset, PRESETS } from './presets.js';
import { normalizeNarration, resolvePlayer, validateNarration } from './narration.js';
import { ensureFormationResetKeyframes } from './simulation.js';
import { inView, view } from './engine.js';
import {
  fieldForAttacker,
  frameSw,
  goalBallPoint,
  mirrorPoint,
  normalizeSecondHalfFrames,
  sideDefendingHalf
} from './orientation.js';

const REPLAY_END = MAX_SECONDS - 1.2;
const clone = (value) => structuredClone(value);
const sideKey = (side) => side === 'A' || side === 'home' ? 'A' : side === 'B' || side === 'away' ? 'B' : null;
const frameTeam = (frame) => frame?.goalFor || frame?.evTeam || null;
const isFixedFrame = (frame) => Boolean(
  frame?.reset || frame?.initial || frame?.goalFor || ['goal', 'card', 'sub'].includes(frame?.ev) ||
  frame?.generated?.source === 'idle-event' ||
  frame?.pen && frame?.comment?.type === 'shot' ||
  frame?.htSubs || ['HT', 'H2', 'FT'].includes(frame?.ph) ||
  ['yellow', 'red', 'sub', 'goal'].includes(frame?.comment?.type)
);

function frameForApiGoal(D, event) {
  const team = event.team || null;
  const exact = D.kfs.findIndex((frame) =>
    frame.evId === event.id && (frame.comment?.type === 'goal' || event.missed)
  );
  if (exact >= 0) return exact;
  let best = -1, bestDelta = Infinity;
  D.kfs.forEach((frame, index) => {
    const goalLike = event.missed
      ? frame.pen && frame.comment?.type === 'shot'
      : frame.comment?.type === 'goal' || frame.goalFor;
    if (!goalLike || team && (frame.goalFor || frameTeam(frame)) && (frame.goalFor || frameTeam(frame)) !== team) return;
    const delta = Math.abs(Number(frame.minute || 0) - Number(event.m || 0));
    if (delta <= 2 && delta < bestDelta) { best = index; bestDelta = delta; }
  });
  return best;
}

function apiGoals(D) {
  const fromList = (D.events || []).filter((event) => event.kind === 'goal');
  if (fromList.length) return fromList;
  const result = [];
  D.kfs.forEach((frame) => {
    if (frame.goalFor || frame.pen && frame.comment?.type === 'shot') {
      result.push({
        id: frame.evId || `legacy-goal-${frame.id}`,
        kind: 'goal',
        m: Number(frame.minute || 0),
        team: frame.goalFor || (frame.actor?.[0] === 'B' ? 'B' : 'A'),
        i: frame.actor ? Number(frame.actor.slice(1)) : null,
        scorer: frame.actor || '',
        penalty: !!frame.pen,
        missed: !frame.goalFor,
        ownGoal: !!frame.og,
        text: frame.comment?.text || 'Match goal'
      });
    }
  });
  return result;
}

function narrativeScorerRef(event) {
  const p = event.params || {};
  if (event.preset === 'counter') return p.finisher;
  if (event.preset === 'buildUp') return p.scorer;
  if (event.preset === 'penalty') return p.taker;
  if (event.preset === 'corner') return p.target;
  if (event.preset === 'freeKick') return p.taker;
  if (event.preset === 'longShot') return p.shooter;
  return null;
}

function goalConflict(D, event, apiEvent, warnings) {
  const ref = narrativeScorerRef(event);
  const actual = apiEvent.ownGoalPlayer
    ? `${apiEvent.ownGoalPlayer.team}${apiEvent.ownGoalPlayer.index}`
    : apiEvent.i == null ? null : `${apiEvent.team}${apiEvent.i}`;
  if (!ref || !actual) return;
  const side = sideKey(event.side);
  const resolved = resolvePlayer(D, side, ref);
  if (resolved.status !== 'resolved' || resolved.id === actual) return;
  const realTeam = apiEvent.ownGoalPlayer?.team || apiEvent.team;
  const realIndex = apiEvent.ownGoalPlayer?.index ?? apiEvent.i;
  const real = D.teams[realTeam]?.players?.[realIndex];
  warnings.push(`Conflict at ${event.minute}': narration names ${ref}, but the API scorer is ${real?.name || `#${real?.n ?? apiEvent.i}`}. API scorer kept.`);
}

function seededCounterChoice(D, goal) {
  const scorerTeam = goal.team || 'A';
  const preceding = D.kfs.filter((frame) => Number(frame.minute || 0) < Number(goal.m || 0)).at(-1);
  const scorePoss = preceding?.stats?.poss?.[scorerTeam === 'A' ? 0 : 1] ?? 50;
  const previousEvent = (D.events || []).filter((event) => event.m < goal.m).at(-1);
  const idleGap = Number(goal.m) - Number(previousEvent?.m || 0);
  const seedText = `${D.match?.id || ''}:${goal.m}:${scorerTeam}`;
  let seed = 0;
  for (const char of seedText) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const random = (Math.imul(seed ^ (seed >>> 16), 0x45d9f3b) >>> 0) / 0xffffffff;
  return idleGap <= 3 && scorePoss < 45 && random < 0.5;
}

function eventContext(D, event, index, anchorIndex, group, targetIndex = anchorIndex) {
  const anchor = D.kfs[anchorIndex] || D.kfs[0];
  const side = sideKey(event.side);
  const target = D.kfs[targetIndex] || anchor;
  const sw = frameSw(target);
  const positions = { A: anchor.A, B: anchor.B };
  if (frameSw(anchor) !== sw) {
    positions.A = anchor.A.map(mirrorPoint);
    positions.B = anchor.B.map(mirrorPoint);
  }
  const field = fieldForAttacker(side, sw);
  return {
    side,
    sw,
    field,
    minute: Number(event.minute ?? event.m ?? anchor.minute ?? 0),
    startT: anchor.t,
    nextId: Math.max(0, ...D.kfs.map((frame) => Number(frame.id) || 0)) + index * 100,
    group,
    teams: D.teams,
    positions,
    score: anchor.score,
    stats: anchor.stats,
    manualPlayers: anchor.manual?.players || [],
    presetId: event.preset
  };
}

function hasCameraReadyGoalSequence(D, frames, team, sw) {
  const sequence = frames.filter((frame) =>
    ['pass', 'shot', 'goal'].includes(frame.comment?.type)
  );
  const passFrames = sequence.filter((frame) => frame.comment?.type === 'pass');
  if (passFrames.length < 2 || !sequence.some((frame) => frame.comment?.type === 'shot')) return false;
  const defender = team === 'A' ? 'B' : 'A';
  const keeperIndex = D.teams[defender]?.players?.findIndex((player) =>
    /gk|goalkeeper/i.test(`${player.role || ''} ${player.position || ''}`)
  ) ?? -1;
  if (keeperIndex < 0) return false;
  return sequence.every((frame) => {
    if (frameSw(frame) !== sw || !Array.isArray(frame.ball)) return false;
    const field = fieldForAttacker(team, sw);
    if (frame.field !== field) return false;
    const camera = view(field, 'stretch', sw);
    const actor = frame.actor;
    const actorTeam = actor?.[0];
    const actorIndex = Number(actor?.slice(1));
    const actorPosition = ['A', 'B'].includes(actorTeam) ? frame[actorTeam]?.[actorIndex] : null;
    if (!Array.isArray(actorPosition) || !inView(camera, actorPosition, 2.5)) return false;
    if (!inView(camera, frame.ball, 2.5)) return false;
    if (frame.comment?.type === 'goal') return inView(camera, frame[defender]?.[keeperIndex], 2.5);
    return frame.comment?.type !== 'shot' || inView(camera, frame[defender]?.[keeperIndex], 2.5);
  });
}

function goalReplacement(D, apiEvent, narrationEvent, index, warnings) {
  const targetIndex = frameForApiGoal(D, apiEvent);
  if (targetIndex < 0) {
    warnings.push(`Could not find a keyframe for API goal at ${apiEvent.m}'.`);
    return;
  }
  const side = sideKey(apiEvent.team || narrationEvent?.side) || 'A';
  const team = side;
  if (apiEvent.ownGoal) return;
  if (!apiEvent.missed && !apiEvent.penalty && !narrationEvent?.preset) {
    const anchorIndex = D.kfs.slice(0, targetIndex).map((frame, frameIndex) =>
      isFixedFrame(frame) || frame.preset || frame.manual?.modified || frame.narrated ? frameIndex : -1
    ).filter((frameIndex) => frameIndex >= 0).at(-1) ?? 0;
    const window = D.kfs.slice(anchorIndex + 1, targetIndex + 1);
    if (!window.length) return;
    if (window.some((frame) => frame.manual?.modified)) {
      warnings.push(`Manual keyframe edits near ${apiEvent.m}' were preserved; generic goal regeneration was skipped.`);
      return;
    }
    const goalFrame = D.kfs[targetIndex];
    const sw = frameSw(goalFrame);
    const players = D.teams[team]?.players || [];
    const outfield = players.map((player, playerIndex) => ({ player, playerIndex }))
      .filter(({ player }) => !/gk|goalkeeper/i.test(`${player.role || ''} ${player.position || ''}`))
      .map(({ playerIndex }) => playerIndex);
    if (!outfield.length) {
      warnings.push(`No outfield player was available to build the API goal sequence at ${apiEvent.m}'.`);
      return;
    }
    const sequenceStart = window.findIndex((frame) =>
      ['pass', 'shot'].includes(frame.comment?.type) &&
      Math.abs(Number(frame.minute || 0) - Number(apiEvent.m)) <= 2
    );
    if (sequenceStart >= 0 &&
      hasCameraReadyGoalSequence(D, window.slice(sequenceStart), team, sw)) return;
    const scorerIndex = outfield.includes(apiEvent.i) ? apiEvent.i : outfield.at(-1);
    narrationEvent = {
      ...(narrationEvent || {}),
      side: team,
      preset: 'buildUp',
      params: {
        ...(narrationEvent?.params || {}),
        outcome: 'goal',
        scorer: `${team}${scorerIndex}`,
        passes: 3
      }
    };
  }
  if (!apiEvent.missed && !apiEvent.penalty && !narrationEvent?.preset) return;
  const preset = apiEvent.missed || apiEvent.penalty ? 'penalty' : narrationEvent.preset;
  if (!PRESETS[preset]) {
    warnings.push(`Unknown preset "${preset}" at ${apiEvent.m}'; kept API-generated goal.`);
    return;
  }
  const outcome = apiEvent.missed ? 'missed' : 'goal';
  const scorerRef = apiEvent.i == null ? '' : `${apiEvent.team || side}${apiEvent.i}`;
  const params = { ...(narrationEvent?.params || {}), outcome };
  if (scorerRef) {
    if (preset === 'buildUp') params.scorer = scorerRef;
    else if (preset === 'counter') params.finisher = scorerRef;
    else if (preset === 'penalty' || preset === 'freeKick') params.taker = scorerRef;
    else if (preset === 'corner') params.target = scorerRef;
    else if (preset === 'longShot') params.shooter = scorerRef;
  }
  if (apiEvent.penalty) {
    params.taker = params.taker || (apiEvent.i == null ? '' : `${side}${apiEvent.i}`);
    params.outcome = apiEvent.missed ? 'missed' : 'goal';
  }
  if (!apiEvent.missed && params.outcome !== 'goal') {
    warnings.push(`Narration outcome conflicts with the API goal at ${apiEvent.m}'; API goal kept.`);
    params.outcome = 'goal';
  }
  if (narrationEvent) goalConflict(D, narrationEvent, apiEvent, warnings);
  const anchorIndex = D.kfs.slice(0, targetIndex).map((frame, frameIndex) =>
    isFixedFrame(frame) || frame.preset || frame.manual?.modified || frame.narrated ? frameIndex : -1
  ).filter((frameIndex) => frameIndex >= 0).at(-1) ?? 0;
  const temp = eventContext(D, { ...apiEvent, ...narrationEvent, side }, index, anchorIndex, `narration-${index}`, targetIndex);
  const generated = buildPreset(preset, temp, params);
  generated.warnings.forEach((warning) => warnings.push(`Event ${index + 1}: ${warning}`));
  if (!generated.length) return;
  generated.forEach((frame) => {
    if (frame.sw !== frameSw(D.kfs[targetIndex])) {
      throw new Error(`Goal preset orientation mismatch at ${apiEvent.m}'.`);
    }
    frame.field = fieldForAttacker(team, frame.sw);
  });

  const startIndex = anchorIndex + 1;
  const window = D.kfs.slice(startIndex, targetIndex + 1);
  if (!window.length) return;
  if (window.some((frame) => frame.manual?.modified)) {
    warnings.push(`Manual keyframe edits near ${apiEvent.m}' were preserved; preset regeneration was skipped.`);
    return;
  }
  const goalFrame = window.at(-1);
  const generatedEnd = generated.at(-1).t;
  const generatedShift = Math.max(0, goalFrame.t - generatedEnd);
  const followingShift = Math.max(0, generatedEnd - goalFrame.t);
  let nextId = Math.max(0, ...D.kfs.map((frame) => Number(frame.id) || 0)) + 1;
  const reusableIds = window.slice(0, -1).map((frame) => frame.id);
  const replacements = generated.map((frame, frameIndex) => ({
    ...clone(frame),
    id: frameIndex === generated.length - 1
      ? goalFrame.id
      : reusableIds[frameIndex] ?? nextId++,
    t: +(frame.t + generatedShift).toFixed(2),
    minute: Number(apiEvent.m)
  }));
  const final = replacements.at(-1);
  final.score = clone(goalFrame.score);
  final.stats = clone(goalFrame.stats);
  final.minute = goalFrame.minute;
  if (final.sw !== frameSw(goalFrame)) {
    throw new Error(`Goal preset orientation mismatch at ${apiEvent.m}'.`);
  }
  if (goalFrame.sl !== undefined) final.sl = goalFrame.sl;
  if (goalFrame.ph !== undefined) final.ph = goalFrame.ph;
  if (goalFrame.ev !== undefined) final.ev = goalFrame.ev;
  final.evId = apiEvent.id || goalFrame.evId;
  final.actor = goalFrame.actor || final.actor;
  final.ball = goalFrame.goalFor || !apiEvent.missed
    ? goalBallPoint(goalFrame.goalFor || side, final.sw, goalFrame.ball?.[0] ?? 34)
    : clone(goalFrame.ball);
  final.pen = goalFrame.pen || apiEvent.penalty || final.pen;
  if (!apiEvent.missed) final.goalFor = goalFrame.goalFor || side;
  else delete final.goalFor;
  final.field = fieldForAttacker(team, final.sw);
  if (goalFrame.og !== undefined) final.og = goalFrame.og;
  if (goalFrame.comment?.type === 'goal' || apiEvent.missed) {
    final.comment = goalFrame.comment?.type === 'goal'
      ? clone(goalFrame.comment)
      : { type: 'shot', text: apiEvent.text || 'Penalty missed' };
  }
  for (let cursor = targetIndex + 1; cursor < D.kfs.length; cursor++) {
    D.kfs[cursor].t = +(D.kfs[cursor].t + followingShift).toFixed(2);
  }
  D.kfs.splice(startIndex, window.length, ...replacements);
}

function insertNarratedEvent(D, event, index, warnings) {
  const minute = Number(event.minute);
  const side = sideKey(event.side);
  if (!side) {
    warnings.push(`Event ${index + 1}: invalid team side; event was not merged.`);
    return;
  }
  const nearest = D.kfs.reduce((best, frame, frameIndex) => {
    if (minute >= 45 && frame.ph === 'HT') return best;
    const delta = Math.abs(Number(frame.minute || 0) - minute);
    const bestDelta = Math.abs(Number(D.kfs[best]?.minute || 0) - minute);
    return delta <= bestDelta ? frameIndex : best;
  }, 0);
  const fixedBefore = D.kfs.slice(0, nearest + 1).map((frame, i) => isFixedFrame(frame) ? i : -1).filter((i) => i >= 0).at(-1) ?? -1;
  const available = D.kfs.map((frame, frameIndex) => ({ frame, frameIndex }))
    .filter(({ frame, frameIndex }) => frameIndex > fixedBefore && !isFixedFrame(frame) && !frame.preset && !frame.narrated &&
      Math.abs(Number(frame.minute || 0) - minute) <= 2)
    .sort((a, b) => Math.abs(Number(a.frame.minute || 0) - minute) - Math.abs(Number(b.frame.minute || 0) - minute));
  const targetIndex = available[0]?.frameIndex ?? nearest;
  const anchorIndex = available.length ? Math.max(0, fixedBefore) : nearest;
  const preset = buildPreset(event.preset, eventContext(D, event, index, anchorIndex, `narration-${index}`, targetIndex), event.params || {});
  preset.warnings.forEach((warning) => warnings.push(`Event ${index + 1}: ${warning}`));
  if (!preset.length) return;
  if ((event.params || {}).outcome === 'goal') {
    warnings.push(`Narration at ${minute}' describes a goal that does not match an API goal; API score kept and outcome changed to saved.`);
    preset.forEach((frame) => {
      if (frame.goalFor) {
        delete frame.goalFor;
        frame.score = [...(D.kfs[targetIndex].score || [0, 0])];
        frame.ball = [34, sideDefendingHalf(side, frameSw(D.kfs[nearest])) === 'bottom' ? 98 : 7];
        frame.hold = frame.actor;
        frame.comment = { type: 'shot', text: 'Shot saved; no API goal recorded' };
        frame.outcome = 'saved';
      }
    });
  }
  if (available.length) {
    const selected = available.slice(0, Math.min(available.length, preset.length)).sort((a, b) => a.frameIndex - b.frameIndex);
    selected.forEach(({ frame, frameIndex }, slot) => {
      const generatedIndex = selected.length === 1
        ? preset.length - 1
        : Math.round(slot * (preset.length - 1) / (selected.length - 1));
      const generated = preset[generatedIndex];
      D.kfs[frameIndex] = {
        ...frame,
        ...clone(generated),
        id: frame.id,
        t: frame.t,
        minute,
        evId: `narration-${index}`,
        narrated: true
      };
    });
    return;
  }
  const insertionAnchorIndex = nearest;
  const anchor = D.kfs[insertionAnchorIndex];
  const insertionIndex = Number(anchor.minute || 0) <= minute ? insertionAnchorIndex + 1 : insertionAnchorIndex;
  const duration = Math.max(0, preset.at(-1).t - anchor.t);
  const inserted = preset.map((frame, frameIndex) => ({
    ...clone(frame),
    id: Math.max(0, ...D.kfs.map((item) => Number(item.id) || 0)) + index * 100 + frameIndex + 1,
    minute,
    narrated: true
  }));
  for (let cursor = insertionIndex; cursor < D.kfs.length; cursor++) {
    D.kfs[cursor].t = +(D.kfs[cursor].t + duration).toFixed(2);
  }
  D.kfs.splice(insertionIndex, 0, ...inserted);
}

function applyRawKeyframes(D, rawFrames, goals, warnings) {
  if (!Array.isArray(rawFrames) || !rawFrames.length) return;
  rawFrames.forEach((raw, rawIndex) => {
    const minute = Number(raw.minute);
    if (!Number.isFinite(minute)) {
      warnings.push(`Raw keyframe ${rawIndex + 1} has no valid minute and was ignored.`);
      return;
    }
    let targetIndex = -1;
    const goal = goals.map((event) => ({ event, delta: Math.abs(Number(event.m) - minute) }))
      .filter(({ delta }) => delta <= 2).sort((a, b) => a.delta - b.delta)[0]?.event;
    if (goal) targetIndex = frameForApiGoal(D, goal);
    if (targetIndex < 0) {
      targetIndex = D.kfs.reduce((best, frame, index) =>
        Math.abs(Number(frame.minute || 0) - minute) < Math.abs(Number(D.kfs[best]?.minute || 0) - minute) ? index : best, 0);
    }
    const frame = D.kfs[targetIndex];
    if (!frame) return;
    const manualPlayers = new Set(frame.manual?.players || []);
    if (Array.isArray(raw.A)) D.teams.A.players.forEach((_, index) => manualPlayers.add(`A${index}`));
    if (Array.isArray(raw.B)) D.teams.B.players.forEach((_, index) => manualPlayers.add(`B${index}`));
    Object.keys(raw.mv || {}).filter((id) => /^[AB]\d+$/.test(id)).forEach((id) => manualPlayers.add(id));
    const factual = {
      goalFor: frame.goalFor,
      og: frame.og,
      pen: frame.pen,
      ev: frame.ev,
      evId: frame.evId,
      actor: frame.goalFor ? frame.actor : undefined,
      ball: frame.goalFor ? frame.ball : undefined,
      score: frame.score,
      stats: frame.stats
    };
    ['A', 'B'].forEach((team) => {
      if (Array.isArray(raw[team])) {
        if (raw[team].length !== frame[team].length) {
          warnings.push(`Raw keyframe ${rawIndex + 1} has the wrong ${team} player count; that team was not changed.`);
          return;
        }
        frame[team] = raw[team].map((q) => Array.isArray(q) && q.length >= 2
          ? [Math.max(0, Math.min(68, Number(q[0]) || 0)), Math.max(0, Math.min(105, Number(q[1]) || 0))]
          : null);
        if (frame[team].some((q) => !q)) warnings.push(`Raw keyframe ${rawIndex + 1} contains an invalid ${team} position; invalid values were clamped to the origin.`);
      }
    });
    const movement = raw.mv && typeof raw.mv === 'object' ? raw.mv : {};
    Object.entries(movement).forEach(([id, q]) => {
      if (id === 'ball' && Array.isArray(q)) frame.ball = [...q];
      else if (/^[AB]\d+$/.test(id) && Array.isArray(q) && frame[id[0]]?.[Number(id.slice(1))]) {
        frame[id[0]][Number(id.slice(1))] = [Math.max(0, Math.min(68, Number(q[0]) || 0)), Math.max(0, Math.min(105, Number(q[1]) || 0))];
      }
    });
    ['ball', 'hold', 'actor', 'field', 'comment', 'movements'].forEach((key) => {
      if (raw[key] !== undefined && !(key === 'actor' && factual.goalFor)) frame[key] = clone(raw[key]);
    });
    if (factual.goalFor) frame.ball = [...frame.ball];
    Object.entries(factual).forEach(([key, value]) => {
      if (value !== undefined) frame[key] = clone(value);
    });
    delete frame.preset;
    frame.manual = { modified: true, source: 'narration', players: [...manualPlayers] };
    frame.minute = goal ? Number(goal.m) : minute;
  });
}

function addStatFiller(D, warnings) {
  // Automatic presets and inferred shots are disabled. Stat filler is retained
  // only as an explicit user/narration feature and never generated on import.
  return;
  const full = [...D.kfs].reverse().find((frame) => frame.sl === 'FT') || D.kfs.at(-1);
  const shots = full?.stats?.shots || [0, 0];
  const goals = { A: 0, B: 0 };
  (D.events || []).filter((event) => event.kind === 'goal' && !event.missed).forEach((event) => {
    if (event.team === 'A' || event.team === 'B') goals[event.team]++;
  });
  const need = {
    A: Math.max(0, Number(shots[0] || 0) - goals.A),
    B: Math.max(0, Number(shots[1] || 0) - goals.B)
  };
  const idle = D.kfs.map((frame, index) => ({ frame, index }))
    .filter(({ frame }) => !isFixedFrame(frame) && !frame.preset && !frame.manual?.modified && !frame.narrated);
  const used = new Set();
  const total = Math.min(4, need.A + need.B, idle.length);
  const possession = full?.stats?.poss || [50, 50];
  const weighted = {
    A: Math.max(0, need.A * Number(possession[0] || 50)),
    B: Math.max(0, need.B * Number(possession[1] || 50))
  };
  const allocation = { A: 0, B: 0 };
  const schedule = [];
  for (let slot = 0; slot < total; slot++) {
    const candidates = ['A', 'B'].filter((team) => allocation[team] < need[team]);
    if (!candidates.length) break;
    candidates.sort((a, b) =>
      weighted[b] / (allocation[b] + 1) - weighted[a] / (allocation[a] + 1));
    const team = candidates[0];
    allocation[team]++;
    schedule.push(team);
  }
  const planned = [];
  for (let shot = 0; shot < schedule.length; shot++) {
    const team = schedule[shot];
    const candidates = idle.filter(({ index }) => !used.has(index));
    if (!candidates.length) break;
    const selected = candidates[Math.floor((shot + 0.5) * candidates.length / schedule.length)] || candidates[0];
    used.add(selected.index);
    planned.push({ team, selected });
  }
  planned.sort((a, b) => b.selected.index - a.selected.index);
  let nextId = Math.max(0, ...D.kfs.map((frame) => Number(frame.id) || 0)) + 1;
  let inserted = 0;
  for (const { team, selected } of planned) {
    const selectedIndex = D.kfs.findIndex((frame) => frame.id === selected.frame.id);
    if (selectedIndex < 0) continue;
    const anchorIndex = D.kfs.slice(0, selectedIndex).map((frame, index) =>
      isFixedFrame(frame) || frame.generated?.source === 'stat-filler' ? index : -1
    ).filter((index) => index >= 0).at(-1) ?? 0;
    const anchor = D.kfs[anchorIndex];
    const group = `stat-filler-${team}-${selected.frame.minute}-${selected.index}`;
    const shooterIndex = D.teams[team].players.findIndex((player, index) => index > 0 && !/gk|goalkeeper/i.test(player.role || player.position || ''));
    const fill = buildPreset('longShot', {
      side: team, sw: frameSw(selected.frame), field: selected.frame.field,
      minute: selected.frame.minute, startT: selected.frame.t, group,
      teams: D.teams,
      positions: {
        A: frameSw(anchor) === frameSw(selected.frame) ? anchor.A : anchor.A.map(mirrorPoint),
        B: frameSw(anchor) === frameSw(selected.frame) ? anchor.B : anchor.B.map(mirrorPoint)
      },
      score: selected.frame.score
    }, { outcome: 'saved', shooter: `${team}${Math.max(1, shooterIndex)}` });
    if (!fill.length) continue;
    const generated = fill.map((frame) => ({
      ...clone(frame),
      id: nextId++,
      minute: selected.frame.minute,
      score: clone(selected.frame.score),
      stats: clone(selected.frame.stats),
      manual: { modified: false, source: 'stat-filler' },
      generated: { source: 'stat-filler' }
    }));
    generated.at(-1).comment = { type: 'shot', text: 'Estimated stat-filler shot' };
    const duration = generated.at(-1).t - anchor.t;
    D.kfs.slice(anchorIndex + 1).forEach((frame) => { frame.t = +(frame.t + duration).toFixed(2); });
    D.kfs.splice(anchorIndex + 1, 0, ...generated);
    inserted++;
  }
  if (inserted) warnings.push(`Added ${inserted} estimated shot(s) in quiet periods from the final shot totals.`);
}

export function allocateReplayBudget(D) {
  const warnings = [];
  const maxFramesEnd = REPLAY_END;
  if (!D.kfs?.length || D.kfs.at(-1).t <= maxFramesEnd) return warnings;
  const idle = D.kfs.map((frame, index) => ({ frame, index }))
    .filter(({ frame }) => !frame.initial && !frame.manual?.modified &&
      (!frame.preset || frame.generated?.source === 'stat-filler') && !isFixedFrame(frame) &&
      ['info', 'pass', 'run', 'shot'].includes(frame.comment?.type))
    .sort((a, b) => {
      const priority = (frame) => frame.generated?.source === 'time-filler' ? -2 :
        frame.generated?.source === 'stat-filler' ? -1 :
          frame.comment?.type === 'info' ? 0 : frame.comment?.type === 'pass' ? 1 : 2;
      return priority(a.frame) - priority(b.frame);
    });
  const removed = new Set();
  let candidate = [...D.kfs];
  for (const item of idle) {
    if ((candidate.length - 1) * 0.1 <= maxFramesEnd) break;
    removed.add(item.frame.id);
    candidate = candidate.filter((frame) => !removed.has(frame.id));
  }
  if (removed.size) {
    D.kfs = candidate;
    warnings.push(`Removed ${removed.size} low-priority idle keyframe(s) to fit the replay budget.`);
  }
  const floorGaps = () => D.kfs.slice(1).map((frame, index) =>
    frame.generated?.source === 'time-filler' || frame.generated?.source === 'stat-filler' ||
    D.kfs[index].generated?.source === 'time-filler' || D.kfs[index].generated?.source === 'stat-filler'
      ? 0.3 : 0.1
  );
  let minimumGaps = floorGaps();
  while (minimumGaps.reduce((sum, gap) => sum + gap, 0) > maxFramesEnd) {
    const removable = idle.find((item) => !removed.has(item.frame.id));
    if (!removable) break;
    removed.add(removable.frame.id);
    candidate = candidate.filter((frame) => !removed.has(frame.id));
    D.kfs = candidate;
    minimumGaps = floorGaps();
  }
  if (removed.size && !warnings.some((warning) => warning.startsWith('Removed '))) {
    warnings.push(`Removed ${removed.size} low-priority idle keyframe(s) to fit the replay budget.`);
  }
  const floors = minimumGaps.map((gap) => Math.round(gap * 10));
  const minimum = floors.reduce((sum, gap) => sum + gap, 0);
  const maxTicks = Math.round(maxFramesEnd * 10);
  if (minimum > maxTicks) {
    warnings.push('Replay remains over 60 seconds after removing idle keyframes. Protected events and opening sequences were kept; edit the timeline to shorten it.');
    return warnings;
  }
  const startTicks = Math.round(Math.min(Math.max(0, Number(D.kfs[0].t) || 0), maxFramesEnd - minimum / 10) * 10);
  const gaps = D.kfs.slice(1).map((frame, index) =>
    Math.max(0, Math.round((frame.t - D.kfs[index].t) * 10))
  );
  const flexible = gaps.reduce((sum, gap, index) => sum + Math.max(0, gap - floors[index]), 0);
  const available = Math.max(0, maxTicks - startTicks - minimum);
  const scale = flexible ? Math.min(1, available / flexible) : 0;
  let elapsed = startTicks;
  D.kfs[0].t = +(startTicks / 10).toFixed(2);
  gaps.forEach((gap, index) => {
    elapsed += floors[index] + Math.floor(Math.max(0, gap - floors[index]) * scale);
    D.kfs[index + 1].t = +(elapsed / 10).toFixed(1);
  });
  warnings.push(`Replay times were fitted to ${MAX_SECONDS} seconds while preserving event order.`);
  return warnings;
}

export function mergeNarration(matchD, narration) {
  const D = clone(matchD);
  const warnings = [];
  const document = normalizeNarration(narration?.narration ? narration : { version: 2, narration: [] });
  const check = validateNarration(D, document);
  warnings.push(...check.warnings);
  D.narration = clone(document.narration || []);
  D.narrationDocument = clone(document);
  D.pendingNarration = null;
  D.narrationCheck = check.events;
  D.narrationWarnings = warnings;

  const goals = apiGoals(D);
  const consumed = new Set();
  const matches = new Map();
  (document.narration || []).forEach((event, index) => {
    const side = sideKey(event.side);
    const candidates = goals.map((goal, goalIndex) => ({ goal, goalIndex }))
      .filter(({ goal, goalIndex }) => !consumed.has(goalIndex) && goal.team === side &&
        Math.abs(Number(goal.m) - Number(event.minute)) <= 2)
      .sort((a, b) => Math.abs(Number(a.goal.m) - Number(event.minute)) - Math.abs(Number(b.goal.m) - Number(event.minute)));
    if (candidates.length) {
      consumed.add(candidates[0].goalIndex);
      matches.set(index, candidates[0].goal);
    }
  });

  goals.forEach((goal, index) => {
    const matched = [...matches.entries()].find(([, candidate]) => candidate.id === goal.id);
    const narrationEvent = matched ? document.narration[matched[0]] : null;
    const rawOverride = (document.kfs || []).some((frame) => Math.abs(Number(frame.minute) - Number(goal.m)) <= 2);
    if (!rawOverride) goalReplacement(D, goal, narrationEvent, matched ? matched[0] : index, warnings);
  });

  (document.narration || []).forEach((event, index) => {
    if (matches.has(index)) return;
    if ((document.kfs || []).some((frame) => Math.abs(Number(frame.minute) - Number(event.minute)) <= 2)) return;
    const apiGoal = goals.some((goal) => goal.team === sideKey(event.side) && Math.abs(Number(goal.m) - Number(event.minute)) <= 2);
    if (apiGoal) return;
    if (!PRESETS[event.preset]) {
      warnings.push(`Event ${index + 1}: unknown preset "${event.preset}"; skipped.`);
      return;
    }
    insertNarratedEvent(D, event, index + goals.length, warnings);
  });

  applyRawKeyframes(D, document.kfs, goals, warnings);
  addStatFiller(D, warnings);
  D.kfs = normalizeSecondHalfFrames(D.kfs);
  ensureFormationResetKeyframes(D);
  ensureIdleKeyframes(D);
  if (D.meta?.autoFitOnSimulate !== false) {
    allocateReplayBudget(D).forEach((warning) => warnings.push(warning));
  }
  D.narrationWarnings = [...new Set(warnings)];
  return D;
}
