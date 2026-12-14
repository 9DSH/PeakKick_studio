import { callOpenAI } from './openaiClient.js';
import { ChunkSchema } from './schemas.js';
import { buildMatchContext } from './context.js';
import { chunkPrompt, SYSTEM_PROMPT } from './prompts.js';
import { validateChunk, validateProject } from './validate.js';
import { repairFrames } from './repair.js';
import { positionForFormationSlot, formationSlots } from '../simulation.js';
import { fieldForAttacker } from '../orientation.js';
import { goalBallPoint } from '../orientation.js';

const EMPTY_STATS = Object.freeze({
  poss: [50, 50],
  shots: [0, 0],
  sot: [0, 0],
  big: [0, 0]
});
const STAT_KEYS = Object.keys(EMPTY_STATS);

function completeStats(stats, previous = EMPTY_STATS) {
  return Object.fromEntries(STAT_KEYS.map((key) => {
    const values = stats?.[key];
    if (!Array.isArray(values)) return [key, [...previous[key]]];
    return [key, [0, 1].map((index) =>
      Number.isFinite(Number(values[index])) ? Number(values[index]) : previous[key][index]
    )];
  }));
}

export function applyAuthoritativeScores(frames, initialScore = [0, 0]) {
  let score = Array.isArray(initialScore) && initialScore.length === 2
    ? initialScore.map((value) => Number(value) || 0)
    : [0, 0];
  const goals = frames.filter((frame) =>
    frame.apiFact && frame.ev === 'goal' && frame.outcome === 'goal'
  ).sort((a, b) => a.t - b.t);
  let goalIndex = 0;
  frames.forEach((frame) => {
    while (goalIndex < goals.length && goals[goalIndex].t <= frame.t + 1e-6) {
      const goal = goals[goalIndex++];
      if (Array.isArray(goal.score) && goal.score.length === 2) {
        score = goal.score.map((value) => Number(value) || 0);
      } else {
        const teamIndex = goal.goalFor === 'B' ? 1 : goal.goalFor === 'A' ? 0 : -1;
        if (teamIndex >= 0) score[teamIndex]++;
      }
    }
    frame.score = [...score];
  });
  return frames;
}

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
    id, t: half === 1 ? 0 : 29.4, minute: half === 1 ? 0 : 45, field: 'full', sw,
    sl: half === 1 ? '1H' : '2H', half, lineupStart: true, instant: true, score: [0, 0],
    A: positions.A, B: positions.B, ball: [34, 52.5], actor: null, hold: null,
    comment: { type: 'info', text: half === 1 ? 'Starting lineups' : 'Second-half lineups' }
  };
}

function factsFrames(D, startId) {
  let score = [0, 0];
  const positions = {
    A: (D.kfs[0]?.A || []).map((point) => [...point]),
    B: (D.kfs[0]?.B || []).map((point) => [...point])
  };
  const lastMinute = Math.max(90, ...(D.events || []).map((event) => Number(event.m) || 0));
  const events = [...(D.events || [])].filter((event) => ['goal', 'card', 'sub'].includes(event.kind))
    .sort((a, b) => Number(a.m) - Number(b.m));
  return events.map((event, index) => {
    const side = event.team || event.k || 'A';
    const actor = event.player || event.scorer || null;
    if (event.kind === 'goal' && event.outcome === 'goal') {
      score = event.score ? [...event.score] : score.map((value, index) => value + (index === (side === 'A' ? 0 : 1) ? 1 : 0));
    }
    const minute = Number(event.m) || 0;
    const half = minute > 45 ? 2 : 1;
    const sw = half === 2;
    const time = Math.min(58.8, (minute / lastMinute) * 58.8);
    const changes = {};
    if (event.kind === 'sub') {
      (event.swaps || []).forEach((sub) => {
        const team = sub.k || sub.o?.[0];
        const outgoing = Number(String(sub.o || '').slice(1));
        const incoming = Number(String(sub.i || '').slice(1));
        if (positions[team]?.[outgoing]) {
          positions[team][incoming] = [...positions[team][outgoing]];
          positions[team][outgoing] = [65.5, 52.5];
          changes[sub.o] = { start: [...positions[team][incoming]], end: [65.5, 52.5], duration: 1.8, type: 'benchExit' };
          changes[sub.i] = { start: [65.5, 52.5], end: [...positions[team][incoming]], duration: 1.8, type: 'benchEntry' };
        }
      });
    }
    const frame = {
      id: startId + index, t: time,
      minute, half, sw, sl: half === 1 ? '1H' : '2H',
      field: event.kind === 'goal' && event.outcome === 'goal'
        ? fieldForAttacker(side, sw) : 'full',
      actor, hold: null, score: [...(event.score || score)],
      A: positions.A.map((point) => [...point]), B: positions.B.map((point) => [...point]),
      ball: event.kind === 'goal' && event.outcome === 'goal'
        ? goalBallPoint(side, sw) : [34, 52.5],
      comment: {
        type: event.kind === 'goal' ? (event.outcome === 'goal' ? 'goal' : 'shot')
          : event.kind === 'card' ? (event.red ? 'red' : 'yellow') : event.kind,
        text: event.text || `${event.kind} at ${minute}'`
      },
      evId: event.id, ev: event.kind, apiFact: true,
      ...(event.kind === 'goal' && event.outcome === 'goal' ? {
        goalFor: side, actor, scorer: actor, assister: event.assister,
        ownGoal: !!event.ownGoal, outcome: event.outcome,
        score: [...(event.score || score)],
        zoneExempt: actor ? { [actor]: 'goal-involvement' } : {}
      } : {}),
      ...(event.kind === 'goal' && event.outcome !== 'goal' ? { outcome: event.outcome } : {}),
      ...(event.kind === 'sub' ? { subs: event.swaps || [], movements: changes, instant: false } : {})
    };
    return frame;
  });
}

function compactFrame(frame, index, previous) {
  const result = { ...frame, id: frame.id ?? index + 1 };
  if (!result.mv && previous) {
    result.mv = {};
    ['A', 'B'].forEach((team) => (result[team] || []).forEach((point, player) => {
      const old = previous[team]?.[player];
      if (!old || Math.hypot(point[0] - old[0], point[1] - old[1]) > 0.05) result.mv[`${team}${player}`] = point;
    }));
    delete result.A;
    delete result.B;
  }
  result.comment = result.comment || { type: 'info', text: '' };
  if (!result.hold) result.ball = result.ball || [34, 52.5];
  else delete result.ball;
  return result;
}

function materializeFrames(D, frames, initialPositions) {
  const positions = {
    A: initialPositions.A.map((point) => [...point]),
    B: initialPositions.B.map((point) => [...point])
  };
  return [...frames].sort((a, b) => a.t - b.t).map((frame) => {
    const next = structuredClone(frame);
    if (next.A) positions.A = next.A.map((point) => [...point]);
    if (next.B) positions.B = next.B.map((point) => [...point]);
    Object.entries(next.mv || {}).forEach(([id, point]) => {
      const team = id[0], index = Number(id.slice(1));
      if (positions[team]?.[index]) positions[team][index] = [...point];
    });
    next.A = positions.A.map((point) => [...point]);
    next.B = positions.B.map((point) => [...point]);
    if (next.hold) delete next.ball;
    return next;
  });
}

export async function generateMatch(D, settings = {}, onProgress = () => {}) {
  if (!D?.source) throw new Error('AI generation requires an imported match with saved API source data.');
  const controller = settings.signal;
  const options = {
    model: settings.model || D.meta?.ai?.model || 'gpt-4.1-mini',
    maxRetries: Math.max(0, Math.min(2, Number(settings.maxRetries ?? D.meta?.ai?.maxRetries ?? 1))),
    timeoutSec: Math.max(5, Number(settings.timeoutSec ?? D.meta?.ai?.timeoutSec ?? 90)),
    temperature: settings.temperature ?? D.meta?.ai?.temperature
  };
  const context = buildMatchContext(D);
  const opening = [deterministicLineupStart(D, 1, 1), deterministicLineupStart(D, 2, 100000)];
  const prompts = [
    { kind: 'opening', detail: { half: 1, startT: 0, initialPassCount: context.timeBudget.initialPassCount, seconds: D.meta?.initialSequenceSeconds ?? 3 } },
    { kind: 'opening', detail: { half: 2, startT: 29.4, initialPassCount: context.timeBudget.initialPassCount, seconds: D.meta?.initialSequenceSeconds ?? 3 } },
    { kind: 'match', detail: { allApiEvents: context.immutableFacts.events, idleSeconds: D.meta?.idleSequenceSeconds ?? 3, idleForwardBlend: D.meta?.idleForwardBlend ?? 0.65 } }
  ];
  let frames = [opening[0]];
  let usage = [];
  let errors = [];
  for (let index = 0; index < prompts.length; index++) {
    if (controller?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');
    if (index === 1) frames.push(opening[1]);
    const stage = index === 0 ? 'opening-first-half'
      : index === 1 ? 'opening-second-half' : 'match-build-up';
    const progress = { stage, current: index + 1, total: prompts.length + 1 };
    onProgress({ ...progress, phase: 'generating' });
    const previous = frames.at(-1);
    const prompt = chunkPrompt({
      kind: prompts[index].kind,
      context,
      previousPositions: previous ? { A: previous.A, B: previous.B, t: previous.t } : null,
      detail: prompts[index].detail,
      repairs: errors
    });
    let response;
    try {
      response = await callOpenAI({
        ...options,
        signal: controller,
        schema: ChunkSchema,
        system: SYSTEM_PROMPT,
        prompt
      });
    } catch (error) {
      throw new Error(`AI generation failed during ${prompts[index].kind}: ${error.message}`, { cause: error });
    }
    usage.push(response.usage);
    const prepare = (incoming) => {
      const markedPrevious = frames.map((frame, frameIndex) => ({ ...frame, __priorIndex: frameIndex }));
      const markedIncoming = incoming.map((frame, frameIndex) => ({ ...frame, __chunkIndex: frameIndex }));
      const completed = materializeFrames(D, [...markedPrevious, ...markedIncoming], {
        A: opening[0].A, B: opening[0].B
      });
      return {
        prior: completed.filter((frame) => Number.isInteger(frame.__priorIndex))
          .sort((a, b) => a.__priorIndex - b.__priorIndex)
          .map(({ __priorIndex, ...frame }) => frame),
        chunk: completed.filter((frame) => Number.isInteger(frame.__chunkIndex))
          .sort((a, b) => a.__chunkIndex - b.__chunkIndex)
          .map(({ __chunkIndex, ...frame }) => frame)
      };
    };
    let prepared = prepare(response.data.frames);
    let chunk = prepared.chunk;
    onProgress({ ...progress, phase: 'validating' });
    errors = validateChunk(D, chunk, { previousFrames: prepared.prior });
    if (errors.length) {
      onProgress({ ...progress, phase: 'retrying', attempt: 1 });
      const retry = await callOpenAI({
        ...options,
        signal: controller,
        schema: ChunkSchema,
        system: SYSTEM_PROMPT,
        prompt: chunkPrompt({ kind: prompts[index].kind, context, detail: prompts[index].detail, repairs: errors })
      });
      usage.push(retry.usage);
      prepared = prepare(retry.data.frames);
      chunk = prepared.chunk;
      onProgress({ ...progress, phase: 'validating', attempt: 1 });
      errors = validateChunk(D, chunk, { previousFrames: prepared.prior });
    }
    chunk = repairFrames(D, chunk, prepared.prior);
    frames = [...prepared.prior, ...chunk];
  }
  onProgress({ stage: 'finalizing', current: prompts.length + 1, total: prompts.length + 1, phase: 'finalizing' });
  const facts = factsFrames(D, Math.max(100001, ...frames.map((frame) => Number(frame.id) || 0)) + 1);
  frames = [...frames, ...facts].sort((a, b) => a.t - b.t);
  const unique = [];
  let id = 1;
  frames.forEach((frame, index) => {
    if (frame.lineupStart) return;
    frame.id = id++;
    if (!Number.isFinite(frame.t)) frame.t = index * 0.2;
    frame.t = Math.min(58.8, frame.t);
    const previous = unique.at(-1);
    unique.push(compactFrame(frame, index, previous));
  });
  const starts = opening.map((frame) => ({ ...frame, id: id++ }));
  const uniqueStarts = starts.filter((frame) => frame.half === 1);
  const structural = [
    { id: id++, t: 29.2, minute: 45, field: 'full', sw: false, half: 1, sl: 'HT', ph: 'HT', score: [0, 0], ball: [34, 52.5], hold: null, comment: { type: 'info', text: 'Half time' } },
    { ...opening[1], id: id++, t: 29.4, minute: 45, field: 'full', half: 2, sl: '2H', ph: 'H2', lineupStart: true, score: [0, 0], comment: { type: 'info', text: 'Second-half kickoff' } },
    { id: id++, t: 58.8, minute: 90, field: 'full', sw: true, half: 2, sl: 'FT', ph: 'FT', score: [0, 0], hold: null, ball: [34, 52.5], comment: { type: 'info', text: 'Full time' } }
  ];
  const materialized = materializeFrames(D, [...unique, ...structural], {
    A: opening[0].A, B: opening[0].B
  });
  const kfs = [...uniqueStarts, ...materialized].sort((a, b) => a.t - b.t);
  const project = structuredClone(D);
  project.kfs = applyAuthoritativeScores(kfs, D.kfs?.[0]?.score);
  const fullStats = ['A', 'B'].reduce((stats, team) => {
    const values = project.teams[team].stats?.full || {};
    stats[team] = values;
    return stats;
  }, {});
  const fullTime = project.kfs.find((frame) => frame.ph === 'FT');
  if (fullTime) {
    fullTime.stats = {
      poss: [fullStats.A.poss || 50, fullStats.B.poss || 50],
      shots: [fullStats.A.shots || 0, fullStats.B.shots || 0],
      sot: [fullStats.A.sot || 0, fullStats.B.sot || 0],
      big: [fullStats.A.big || 0, fullStats.B.big || 0]
    };
  }
  let carriedStats = { ...EMPTY_STATS };
  project.kfs.forEach((frame) => {
    frame.stats = completeStats(frame.stats, carriedStats);
    carriedStats = frame.stats;
  });
  project.kfs.forEach((frame) => {
    const apiEvent = project.events.find((event) => event.id === frame.evId);
    if (apiEvent?.kind === 'sub') {
      (apiEvent.swaps || []).forEach((sub) => {
        const outgoing = project.teams[sub.k]?.players?.[Number(sub.o.slice(1))];
        const incoming = project.teams[sub.k]?.players?.[Number(sub.i.slice(1))];
        if (outgoing) outgoing.leave = frame.id;
        if (incoming) incoming.join = frame.id;
      });
    }
  });
  project.meta = { ...project.meta, ai: { ...project.meta?.ai, ...options } };
  project.aiUsage = usage;
  project.validationReport = validateProject(project);
  return project;
}
