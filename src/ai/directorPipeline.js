import { callOpenAI } from './openaiClient.js';
import { buildDirectorContext } from './context.js';
import {
  buildRuleDirectorScripts,
  cacheDirectorScripts,
  directorCacheKey,
  MomentBatchSchema,
  validateMomentScript
} from './director.js';
import { deterministicLineupStart } from './lineups.js';
import { writeDirectorKeyframes } from './keyframeWriter.js';
import { validateProject } from './validate.js';
import { applyReplayLimit } from '../timelineEngine.js';
import { applyMovementEngine } from '../movementEngine.js';
import matchRules from '../rules/matchRules.js';

const BATCH_SIZE = 4;

const parseMinute = (value) => {
  const parsed = Number(String(value ?? '').split('+')[0]);
  return Number.isFinite(parsed) ? parsed : 0;
};

function eventHalf(event) {
  if (Number(event.h ?? event.half) === 1 || Number(event.h ?? event.half) === 2) {
    return Number(event.h ?? event.half);
  }
  return Number(event.m) >= 45 ? 2 : 1;
}

function normalizeSide(value) {
  const side = String(value || '').toLocaleLowerCase();
  if (side === 'a' || side === 'home') return 'A';
  if (side === 'b' || side === 'away') return 'B';
  return 'neutral';
}

export function buildDirectorMoments(D) {
  const events = (D.events || []).filter((event) => ['goal', 'card', 'sub'].includes(event.kind));
  const secondHalfMax = Math.max(90, ...events.filter((event) => eventHalf(event) === 2)
    .map((event) => Number(event.m) || 0));
  const mapTime = (minute, half) => half === 1
    ? Math.max(0.1, Math.min(29.5, (minute / 45) * 29.5))
    : 32 + Math.max(0, Math.min(26, ((minute - 45) / Math.max(1, secondHalfMax - 45)) * 26));
  const moments = [
    { key: 'opening-1', momentType: 'opening', side: 'A', half: 1, minute: 0, time: 0.1, passCount: Math.max(3, Number(D.meta?.initialPassCount) || 3) },
    { key: 'opening-2', momentType: 'opening', side: 'B', half: 2, minute: 45, time: 32, passCount: Math.max(3, Number(D.meta?.initialPassCount) || 3) }
  ];

  events.forEach((event, index) => {
    const half = eventHalf(event);
    const minute = Number(event.m) || 0;
    moments.push({
      key: `api-${event.id ?? index}`,
      momentType: event.kind === 'goal'
        ? event.outcome === 'goal' ? 'event' : 'penalty'
        : event.kind === 'card' ? 'card' : 'substitution',
      side: normalizeSide(event.team || event.k),
      half, minute, time: mapTime(minute, half), event
    });
  });

  (D.narration || []).forEach((narration, index) => {
    const minute = parseMinute(narration.minute ?? narration.m);
    const half = Number(narration.half ?? narration.h) === 2 || minute > 45 ? 2 : 1;
    const side = normalizeSide(narration.side);
    const matching = moments.find((moment) => moment.event &&
      moment.half === half && moment.side === side &&
      Math.abs(moment.minute - minute) <= 1);
    if (matching) {
      matching.narration = narration;
    } else {
      moments.push({
        key: `narration-${narration.id ?? index}`,
        momentType: narration.preset === 'kickoff' ? 'kickoff' : 'buildup',
        side, half, minute, time: mapTime(minute, half), narration
      });
    }
  });
  const ordered = moments.sort((a, b) => a.time - b.time);
  const quietMoments = [];
  for (const half of [1, 2]) {
    const halfMoments = ordered.filter((moment) => moment.half === half);
    const endingTime = half === 1 ? 30 : 58;
    let previous = halfMoments[0];
    for (const next of [...halfMoments.slice(1), { time: endingTime, half }]) {
      if (!previous) break;
      for (let time = previous.time + 4; time < next.time - 2.2; time += 4.5) {
        const side = previous.event?.kind === 'goal' && previous.event.outcome === 'goal'
          ? previous.side === 'A' ? 'B' : 'A'
          : previous.side === 'neutral' ? half === 1 ? 'A' : 'B' : previous.side;
        const minute = half === 1
          ? Math.round((time / 29.5) * 45)
          : Math.round(45 + ((time - 32) / 26) * (secondHalfMax - 45));
        quietMoments.push({
          key: `quiet-${half}-${Math.round(time * 10)}`,
          momentType: 'quiet', side, half, minute, time, passCount: 3
        });
      }
      previous = next;
    }
  }
  return [...ordered, ...quietMoments].sort((a, b) => a.time - b.time);
}

function makePrompt(context, moments, previousScripts, validationErrors = []) {
  return JSON.stringify({
    task: 'Create validated action-only football moment scripts.',
    contract: {
      noCoordinates: true,
      output: 'Return exactly one object per input moment in scripts, preserving order.',
      actions: 'Actions describe possession and movement; targets may be active player IDs or goal/space/box/ball/team/near-post/far-post.',
      legalSequence: 'A pass receiver becomes the next holder. A shot ends possession. Passes, runs, and tackles belong to the indicated side; a save is made by the opposing goalkeeper. Keep pass/cross/take within the same team.',
      noInventedFacts: 'Never invent API goals, cards, substitutions, scorers, assists, score changes, or event outcomes.',
      goalBuildUp: 'For a scored goal, build at least three completed passes before a final shot by the API scorer; include the API assister as a pass receiver when present.',
      roles: 'Use only active player IDs from the indicated side. Keep action chains concise, tactically plausible, and consistent with narration.'
    },
    matchContext: context,
    previousMomentScripts: previousScripts,
    moments: moments.map((moment) => ({
      key: moment.key,
      momentType: moment.momentType,
      side: moment.side,
      half: moment.half,
      minute: moment.minute,
      passCount: moment.passCount || null,
      apiFact: moment.event || null,
      narration: moment.narration || null
    })),
    validationErrors
  });
}

function validateBatch(D, scripts, moments) {
  if (!Array.isArray(scripts) || scripts.length !== moments.length) {
    return moments.map((moment) => [`Expected ${moments.length} scripts for the current batch.`]);
  }
  const errors = [];
  scripts.forEach((script, index) => {
    errors[index] = validateMomentScript(D, script, moments[index]);
    if (!Array.isArray(script?.actions)) return;
    if (moments[index].momentType === 'opening') {
      const requiredPasses = moments[index].passCount || 3;
      const passes = script.actions.filter((action) => action.type === 'pass').length;
      if (passes < requiredPasses) errors[index].push(`Opening requires at least ${requiredPasses} completed passes.`);
    }
    if (moments[index].momentType === 'quiet' &&
      script.actions.filter((action) => action.type === 'pass').length < 3) {
      errors[index].push('A quiet-play segment requires at least three completed passes.');
    }
    if (moments[index].event?.kind === 'goal' && moments[index].event.outcome === 'goal' &&
      !moments[index].event.ownGoal) {
      const passes = script.actions.filter((action) => action.type === 'pass').length;
      const shotIndex = script.actions.findIndex((action) => action.type === 'shot');
      if (passes < 3 || shotIndex < 0 ||
        script.actions.slice(shotIndex + 1).some((action) => action.type === 'pass')) {
        errors[index].push('A scored goal needs at least three passes before its final shot.');
      }
    }
  });
  return errors;
}

function initialScore(D) {
  const openingScore = D.kfs?.find((frame) => frame.lineupStart)?.score;
  return Array.isArray(openingScore) && openingScore.length === 2
    ? openingScore.map((value) => Number(value) || 0) : [0, 0];
}

export function applyAuthoritativeScores(frames, initial = [0, 0]) {
  let score = Array.isArray(initial) && initial.length === 2
    ? initial.map((value) => Number(value) || 0) : [0, 0];
  const goals = frames.filter((frame) =>
    frame.apiFact && frame.ev === 'goal' && frame.outcome === 'goal'
  ).sort((a, b) => a.t - b.t);
  let index = 0;
  frames.forEach((frame) => {
    while (index < goals.length && goals[index].t <= frame.t + 1e-6) {
      const goal = goals[index++];
      if (Array.isArray(goal.score)) score = goal.score.map((value) => Number(value) || 0);
      else if (goal.goalFor === 'A' || goal.goalFor === 'B') score[goal.goalFor === 'B' ? 1 : 0]++;
    }
    frame.score = [...score];
  });
  return frames;
}

export async function generateMatch(D, settings = {}, onProgress = () => {}) {
  if (!D?.source) throw new Error('AI generation requires an imported match with saved API source data.');
  if (!D.teams?.A?.players || !D.teams?.B?.players) throw new Error('AI generation requires both team lineups.');
  if (settings.signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');

  const options = {
    model: settings.model || D.meta?.ai?.model || 'gpt-4.1-mini',
    maxRetries: Math.max(0, Math.min(2, Number(settings.maxRetries ?? D.meta?.ai?.maxRetries ?? 1))),
    timeoutSec: Math.max(5, Number(settings.timeoutSec ?? D.meta?.ai?.timeoutSec ?? 90)),
    temperature: settings.temperature ?? D.meta?.ai?.temperature
  };
  const moments = buildDirectorMoments(D);
  const cacheKey = directorCacheKey(D, options.model);
  const cached = D.directorScripts;
  let scripts = ['ai', 'mixed', 'rule'].includes(cached?.source) && cached.cacheKey === cacheKey &&
    cached.scripts?.length === moments.length ? structuredClone(cached.scripts) : null;
  let usage = [];
  let fallbackCount = 0;
  const context = buildDirectorContext(D);
  if (!scripts) {
    scripts = Array(moments.length);
    const progressTotal = Math.ceil(moments.length / BATCH_SIZE) + 1;
    const usedScripts = [];
    for (let offset = 0; offset < moments.length; offset += BATCH_SIZE) {
      if (settings.signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');
      const batch = moments.slice(offset, offset + BATCH_SIZE);
      const batchIndex = Math.floor(offset / BATCH_SIZE) + 1;
      const progress = { stage: 'match-director', current: batchIndex, total: progressTotal };
      onProgress({ ...progress, phase: 'generating' });
      let batchScripts = null;
      let validationErrors = [];
      try {
        const response = await callOpenAI({
          ...options, signal: settings.signal, schema: MomentBatchSchema, strict: true,
          system: 'You are a football match director. Return only the requested strict JSON action scripts.',
          prompt: makePrompt(context, batch, usedScripts.slice(-3))
        });
        usage.push(response.usage);
        batchScripts = response.data.scripts;
        validationErrors = validateBatch(D, batchScripts, batch);
        const invalid = validationErrors.some((errors) => errors.length);
        if (invalid) {
          onProgress({ ...progress, phase: 'retrying', attempt: 1 });
          try {
            const retry = await callOpenAI({
              ...options, signal: settings.signal, schema: MomentBatchSchema, strict: true,
              system: 'You are a football match director. Correct all validation errors and return strict JSON.',
              prompt: makePrompt(context, batch, usedScripts.slice(-3), validationErrors)
            });
            usage.push(retry.usage);
            batchScripts = retry.data.scripts;
            validationErrors = validateBatch(D, batchScripts, batch);
          } catch (error) {
            if (settings.signal?.aborted) throw error;
            validationErrors = batch.map(() => [`Director retry failed: ${error.message}`]);
          }
        }
      } catch (error) {
        if (settings.signal?.aborted) throw error;
        validationErrors = batch.map(() => [`Director request failed: ${error.message}`]);
      }
      const fallbackReasons = [];
      batch.forEach((moment, index) => {
        const validation = validationErrors[index] || ['Director did not return this moment.'];
        const script = !validation.length ? batchScripts[index] : null;
        if (script) {
          scripts[offset + index] = script;
          usedScripts.push(script);
        } else {
          const fallback = buildRuleDirectorScripts(D, [moment])[0];
          scripts[offset + index] = fallback;
          usedScripts.push(fallback);
          fallbackCount++;
          fallbackReasons.push(`${moment.key}: ${validation[0]}`);
        }
      });
      onProgress({
        ...progress,
        phase: fallbackCount ? 'fallback' : 'validating',
        ...(fallbackReasons.length ? {
          message: `${fallbackCount} moment(s) are using the rule-based director. ${fallbackReasons.join(' ')}`
        } : {})
      });
    }
  }

  if (settings.signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');
  onProgress({ stage: 'finalizing', current: Math.ceil(moments.length / BATCH_SIZE) + 1,
    total: Math.ceil(moments.length / BATCH_SIZE) + 1, phase: 'finalizing' });
  const project = structuredClone(D);
  project.kfs = writeDirectorKeyframes(project, moments, scripts);
  applyAuthoritativeScores(project.kfs, initialScore(D));
  const fullStats = ['A', 'B'].reduce((stats, team) => {
    stats[team] = project.teams[team].stats?.full || {};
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
  let carriedStats = { poss: [50, 50], shots: [0, 0], sot: [0, 0], big: [0, 0] };
  project.kfs.forEach((frame) => {
    frame.stats = frame.stats || structuredClone(carriedStats);
    carriedStats = frame.stats;
  });
  project.kfs.forEach((frame) => {
    const event = project.events.find((item) => item.id === frame.evId);
    if (event?.kind === 'sub') {
      (event.swaps || []).forEach((swap) => {
        const outgoing = project.teams[swap.k]?.players?.[Number(swap.o.slice(1))];
        const incoming = project.teams[swap.k]?.players?.[Number(swap.i.slice(1))];
        if (outgoing) outgoing.leave = frame.id;
        if (incoming) incoming.join = frame.id;
      });
    }
  });
  applyMovementEngine(project, {
    dt: project.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
    seed: project.meta?.rules?.seed ?? matchRules.seed
  });
  project.meta = { ...project.meta, ai: { ...project.meta?.ai, ...options } };
  project.aiUsage = usage;
  project.directorScripts = undefined;
  const scriptSource = fallbackCount === 0 ? 'ai'
    : fallbackCount === scripts.length ? 'rule' : 'mixed';
  cacheDirectorScripts(project, scripts, cacheKey, scriptSource, fallbackCount);
  project.validationReport = validateProject(project);
  applyReplayLimit(project, {
    enabled: settings.replayLimit?.enabled ?? D.meta?.replayLimit?.enabled ?? false,
    seconds: settings.replayLimit?.seconds ?? D.meta?.replayLimit?.seconds ?? 60
  });
  return project;
}
