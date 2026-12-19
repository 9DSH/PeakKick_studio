import { callOpenAI } from './openaiClient.js';
import { buildDirectorContext } from './context.js';
import {
  buildRuleDirectorScripts,
  cacheDirectorScripts,
  directorCacheKey,
  isActivePlayer,
  MomentBatchSchema,
  validateMomentScript
} from './director.js';
import { deterministicLineupStart, kickoffPlayerId } from './lineups.js';
import { writeDirectorKeyframes } from './keyframeWriter.js';
import { validateProject } from './validate.js';
import { applyReplayLimit } from '../timelineEngine.js';
import { applyMovementEngine } from '../movementEngine.js';
import { ensureFormationResetKeyframes } from '../simulation.js';
import matchRules from '../rules/matchRules.js';
import { eventHalf, isHalfTimeSubstitution, parseMatchMinute } from '../timelineEngine.js';
import { normalizeEvents } from '../events.js';
import { normalizeProjectMeta } from '../projectMeta.js';
import { BudgetTracker } from '../agents/budget.js';
import { createAgentBus } from '../agents/bus.js';
import { supervisorCritique } from '../agents/supervisor.js';
import { recordLearningRun } from '../agents/learning.js';

export function captureManualGoalPopups(kfs) {
  return (kfs || []).filter((frame) =>
    frame.popup && (Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ||
      Object.prototype.hasOwnProperty.call(frame.popup, 'assist'))
  ).map((frame) => ({
    evId: frame.evId,
    momentId: frame.momentId,
    presetGroup: frame.preset?.group,
    minute: frame.minute,
    goalFor: frame.goalFor,
    scorer: frame.scorer,
    popup: {
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ? { distance: frame.popup.distance } : {}),
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'assist') ? { assist: frame.popup.assist } : {})
    }
  }));
}

export function restoreManualGoalPopups(kfs, savedPopups) {
  (kfs || []).forEach((frame) => {
    const saved = (savedPopups || []).find((item) =>
      (item.evId && item.evId === frame.evId) ||
      (item.momentId && item.momentId === frame.momentId) ||
      (item.presetGroup && item.presetGroup === frame.preset?.group) ||
      (!item.evId && item.minute === frame.minute && item.goalFor === frame.goalFor && item.scorer === frame.scorer)
    );
    if (saved) frame.popup = { ...(frame.popup || {}), ...saved.popup };
  });
  return kfs;
}

const BATCH_SIZE = 4;

function normalizeSide(value) {
  const side = String(value || '').toLocaleLowerCase();
  if (side === 'a' || side === 'home') return 'A';
  if (side === 'b' || side === 'away') return 'B';
  return 'neutral';
}

export function buildDirectorMoments(D) {
  D.events = normalizeEvents(D.events);
  D.meta = normalizeProjectMeta(D.meta);
  const events = (D.events || []).filter((event) =>
    ['goal', 'card', 'sub'].includes(event.kind) &&
    D.evOn?.[event.kind] !== false && !isHalfTimeSubstitution(event)
  );
  const moments = [
    { key: 'opening-1', momentType: 'opening', side: 'A', half: 1, minute: 0, time: 0, apiOrder: -2, passCount: Math.max(3, Number(D.meta?.initialPassCount) || 3), kickoffHolder: kickoffPlayerId(D, 'A') },
    { key: 'opening-2', momentType: 'opening', side: 'B', half: 2, minute: 45, time: 0, apiOrder: -1, passCount: Math.max(3, Number(D.meta?.initialPassCount) || 3), kickoffHolder: kickoffPlayerId(D, 'B') }
  ];

  events.forEach((event, index) => {
    const half = eventHalf(event);
    const minute = event.m ?? 0;
    moments.push({
      key: `api-${event.id ?? index}`,
      momentType: event.kind === 'goal'
        ? event.penalty ? 'penalty' : 'event'
        : event.kind === 'card' ? 'card' : 'substitution',
      side: normalizeSide(event.team || event.k),
      half, minute, time: 0, apiOrder: index, event, apiFact: true
    });
  });

  (D.narration || []).forEach((narration, index) => {
    const minute = narration.minute ?? narration.m ?? 0;
    const half = Number(narration.half ?? narration.h) === 2 ||
      Number(narration.half ?? narration.h) !== 1 &&
      parseMatchMinute(minute).minute > 45 ? 2 : 1;
    const side = normalizeSide(narration.side);
    const matching = moments.find((moment) => moment.event &&
      moment.half === half && moment.side === side &&
      Math.abs(parseMatchMinute(moment.minute).elapsed - parseMatchMinute(minute).elapsed) <= 1);
    if (matching) {
      matching.narration = narration;
    } else {
      moments.push({
        key: `narration-${narration.id ?? index}`,
        momentType: narration.preset === 'kickoff' ? 'kickoff' : 'buildup',
        side, half, minute, time: 0, apiOrder: events.length + index, narration, narrated: true
      });
    }
  });
  const ordered = moments.sort((a, b) =>
    (a.half - b.half) ||
    (parseMatchMinute(a.minute).elapsed - parseMatchMinute(b.minute).elapsed) ||
    ((a.apiOrder ?? 999) - (b.apiOrder ?? 999))
  );
  return ordered;
}

function endingPossession(script) {
  const action = script?.actions?.at(-1);
  if (!action) return null;
  if (action.type === 'pass' || action.type === 'cross' ||
      action.type === 'take' && /^[AB]\d+$/.test(action.to || '')) return action.to;
  if (['run', 'take', 'tackle', 'save'].includes(action.type)) return action.from;
  return null;
}

function makePrompt(D, context, moments, previousScripts, validationErrors = []) {
  return JSON.stringify({
    task: 'Create validated action-only football moment scripts.',
    contract: {
      noCoordinates: true,
      output: 'Return exactly one object per input moment in scripts, preserving order.',
      actions: 'Actions describe possession and movement; targets may be active player IDs or goal/space/box/ball/team/near-post/far-post.',
      legalSequence: 'A pass receiver becomes the next holder. A shot ends possession. Passes, runs, and tackles belong to the indicated side; a save is made by the opposing goalkeeper. Keep pass/cross/take within the same team. When previousEndingPossession is supplied for a continuing same-side sequence, start from that player.',
      noInventedFacts: 'Never invent API goals, cards, substitutions, scorers, assists, score changes, or event outcomes.',
      goalBuildUp: 'For a non-penalty scored goal, build at least three completed passes before a final shot by the API scorer; include the API assister as a pass receiver when present.',
      penalty: 'For an API penalty, use one shot by the API taker; the deterministic writer supplies the penalty set-piece template.',
      roles: 'Use only active player IDs from the indicated side. Keep action chains concise, tactically plausible, and consistent with narration.'
    },
    matchContext: context,
    previousMomentScripts: previousScripts.map((entry) => ({
      momentKey: entry.momentKey,
      momentType: entry.momentType,
      side: entry.side,
      half: entry.half,
      minute: entry.minute,
      apiEvent: entry.apiEvent,
      endingPossession: entry.endingPossession,
      script: entry.script
    })),
    moments: moments.map((moment, index) => ({
      key: moment.key,
      momentType: moment.momentType,
      side: moment.side,
      half: moment.half,
      minute: moment.minute,
      kickoffHolder: moment.kickoffHolder || null,
      activePlayers: ['A', 'B'].flatMap((team) =>
        D.teams[team].players.map((_, index) => `${team}${index}`)
          .filter((id) => isActivePlayer(D, id, moment))
      ),
      previousEndingPossession: index === 0
        ? previousScripts.at(-1)?.endingPossession || null : null,
      passCount: moment.passCount || null,
      apiFact: moment.event || null,
      narration: moment.narration || null
    })),
    validationErrors
  });
}

function validateBatch(D, scripts, moments, previousScripts = []) {
  if (!Array.isArray(scripts) || scripts.length !== moments.length) {
    return moments.map((moment) => [`Expected ${moments.length} scripts for the current batch.`]);
  }
  const errors = [];
  scripts.forEach((script, index) => {
    const previous = index
      ? { moment: moments[index - 1], script: scripts[index - 1] }
      : previousScripts.at(-1);
    const previousHolder = endingPossession(previous?.script);
    const continueSequence = previous && !previous.apiEvent && !previous.moment?.event &&
      !moments[index].event && moments[index].momentType !== 'opening' &&
      previous.moment.half === moments[index].half &&
      previous.moment.side === moments[index].side && previousHolder &&
      isActivePlayer(D, previousHolder, moments[index]);
    errors[index] = validateMomentScript(
      D, script, moments[index], continueSequence ? previous.script : null
    );
    if (!Array.isArray(script?.actions)) return;
    if (moments[index].momentType === 'opening') {
      const requiredPasses = moments[index].passCount || 3;
      const passes = script.actions.filter((action) => action.type === 'pass').length;
      if (passes !== requiredPasses) errors[index].push(`Opening requires exactly ${requiredPasses} completed passes.`);
    }
    if (moments[index].momentType === 'quiet' &&
      script.actions.filter((action) => action.type === 'pass').length < 3) {
      errors[index].push('A quiet-play segment requires at least three completed passes.');
    }
    if (moments[index].event?.kind === 'goal' && moments[index].event.outcome === 'goal' &&
      !moments[index].event.penalty &&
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

function captureRosterState(D) {
  return Object.fromEntries(['A', 'B'].map((team) => [
    team,
    D.teams[team].players.map(({ join, leave, bench }) => ({ join, leave, bench: !!bench }))
  ]));
}

function restoreRosterState(D, state) {
  if (!state) return;
  ['A', 'B'].forEach((team) => {
    D.teams[team].players.forEach((player, index) => {
      const base = state[team]?.[index];
      if (!base) return;
      player.join = base.join;
      player.leave = base.leave;
      player.bench = base.bench;
    });
  });
}

function updateRosterFromEvents(project) {
  project.kfs.forEach((frame) => {
    (frame.htSubs || []).forEach((swap) => {
      const outgoing = project.teams[swap.k]?.players?.[Number(swap.o.slice(1))];
      const incoming = project.teams[swap.k]?.players?.[Number(swap.i.slice(1))];
      if (outgoing) outgoing.leave = frame.id;
      if (incoming) {
        incoming.join = frame.id;
        incoming.bench = false;
      }
    });
    const event = project.events.find((item) => item.id === frame.evId);
    if (event?.kind !== 'sub') return;
    (event.swaps || []).forEach((swap) => {
      const outgoing = project.teams[swap.k]?.players?.[Number(swap.o.slice(1))];
      const incoming = project.teams[swap.k]?.players?.[Number(swap.i.slice(1))];
      if (outgoing) outgoing.leave = frame.id;
      if (incoming) incoming.join = frame.id;
    });
  });
}

function addTimelineStats(project) {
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
}

function finalizeTimeline(project, moments, scripts, options = {}) {
  project.meta = normalizeProjectMeta(project.meta);
  project.kfs = writeDirectorKeyframes(project, moments, scripts);
  applyAuthoritativeScores(project.kfs, initialScore(project));
  addTimelineStats(project);
  updateRosterFromEvents(project);
  ensureFormationResetKeyframes(project);
  applyReplayLimit(project, {
    enabled: options.replayLimit?.enabled ?? project.meta?.replayLimit?.enabled ?? false,
    seconds: options.replayLimit?.seconds ?? project.meta?.replayLimit?.seconds ?? 60
  });
  applyMovementEngine(project, {
    dt: project.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
    seed: project.meta?.rules?.seed ?? matchRules.seed
  });
  project.validationReport = validateProject(project);
  recordLearningRun(project, {
    summary: {
      source: project.directorScripts?.source,
      issues: project.validationReport?.length || 0
    }
  });
  return project;
}

export async function generateMatch(D, settings = {}, onProgress = () => {}) {
  if (!D?.source) throw new Error('AI generation requires an imported match with saved API source data.');
  if (!D.teams?.A?.players || !D.teams?.B?.players) throw new Error('AI generation requires both team lineups.');
  const manualGoalPopups = (D.kfs || []).filter((frame) =>
    frame.popup && (Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ||
      Object.prototype.hasOwnProperty.call(frame.popup, 'assist'))
  ).map((frame) => ({
    evId: frame.evId,
    momentId: frame.momentId,
    presetGroup: frame.preset?.group,
    minute: frame.minute,
    goalFor: frame.goalFor,
    scorer: frame.scorer,
    popup: {
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ? { distance: frame.popup.distance } : {}),
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'assist') ? { assist: frame.popup.assist } : {})
    }
  }));
  if (settings.signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');

  const options = {
    model: settings.model || D.meta?.ai?.model || 'gpt-4.1-mini',
    maxRetries: Math.max(0, Math.min(2, Number(settings.maxRetries ?? D.meta?.ai?.maxRetries ?? 1))),
    timeoutSec: Math.max(5, Number(settings.timeoutSec ?? D.meta?.ai?.timeoutSec ?? 90)),
    temperature: settings.temperature ?? D.meta?.ai?.temperature
  };
  const budget = new BudgetTracker({
    maxCalls: settings.maxCalls ?? D.meta?.ai?.maxCalls ?? matchRules.ai.maxCalls,
    maxRevisionRounds: settings.maxRevisionRounds ?? D.meta?.ai?.maxRevisionRounds ?? matchRules.ai.maxRevisionRounds,
    maxTotalTokens: settings.maxTotalTokens ?? D.meta?.ai?.maxTotalTokens ?? matchRules.ai.maxTotalTokens
  });
  const agentBus = createAgentBus();
  const moments = buildDirectorMoments(D);
  const cached = D.directorScripts;
  const rosterBaseline = cached?.rosterBaseline || captureRosterState(D);
  const cacheKey = directorCacheKey(D, options.model, rosterBaseline);
  const cachedByKey = new Map((cached?.momentKeys || []).map((key, index) =>
    [key, cached.scripts?.[index]]
  ));
  let scripts = null;
  let reusedCache = false;
  if (['ai', 'mixed', 'rule'].includes(cached?.source) && cached.cacheKey === cacheKey) {
    if (cachedByKey.size) {
      if (moments.every((moment) => cachedByKey.has(moment.key))) {
        scripts = moments.map((moment) => structuredClone(cachedByKey.get(moment.key)));
        reusedCache = true;
      }
    } else if (cached.scripts?.length === moments.length) {
      scripts = structuredClone(cached.scripts);
      reusedCache = true;
    }
  }
  let usage = [];
  let fallbackCount = reusedCache ? Number(cached.fallbackCount) || 0 : 0;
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
        if (!budget.canCall()) throw new Error('Agent call budget exhausted.');
        agentBus.send({ from: 'supervisor', to: 'director', type: 'task', moments: batch.map((moment) => moment.key),
          payload: { phase: 'generate' } });
        const response = await callOpenAI({
          ...options, signal: settings.signal, schema: MomentBatchSchema, strict: true,
          system: 'You are a football match director. Return only the requested strict JSON action scripts.',
          prompt: makePrompt(D, context, batch, usedScripts.slice(-3))
        });
        usage.push(response.usage);
        budget.record(response.usage);
        batchScripts = response.data.scripts;
        validationErrors = validateBatch(D, batchScripts, batch, usedScripts);
        const invalid = validationErrors.some((errors) => errors.length);
        if (invalid) {
          onProgress({ ...progress, phase: 'retrying', attempt: 1 });
          try {
            if (!budget.canCall() || budget.revisionRounds >= budget.maxRevisionRounds) {
              throw new Error('Agent revision budget exhausted.');
            }
            budget.revisionRounds++;
            const retry = await callOpenAI({
              ...options, signal: settings.signal, schema: MomentBatchSchema, strict: true,
              system: 'You are a football match director. Correct all validation errors and return strict JSON.',
              prompt: makePrompt(D, context, batch, usedScripts.slice(-3), validationErrors)
            });
            usage.push(retry.usage);
            budget.record(retry.usage);
            batchScripts = retry.data.scripts;
            validationErrors = validateBatch(D, batchScripts, batch, usedScripts);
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
          agentBus.send({
            from: 'supervisor',
            to: 'director',
            type: 'approve',
            moments: [moment.key],
            payload: { valid: true }
          });
          usedScripts.push({
            momentKey: moment.key, momentType: moment.momentType,
            side: moment.side, half: moment.half, minute: moment.minute,
            apiEvent: !!moment.event, moment,
            endingPossession: endingPossession(script), script
          });
        } else {
          const fallback = buildRuleDirectorScripts(D, [moment])[0];
          scripts[offset + index] = fallback;
          agentBus.send({
            from: 'supervisor',
            to: 'rule-director',
            type: 'critique',
            moments: [moment.key],
            payload: { valid: false, errors: [validation[0]], fallback: true }
          });
          usedScripts.push({
            momentKey: moment.key, momentType: moment.momentType,
            side: moment.side, half: moment.half, minute: moment.minute,
            apiEvent: !!moment.event, moment,
            endingPossession: endingPossession(fallback), script: fallback
          });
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
  project.agents = { budget: budget.snapshot(), bus: agentBus.list() };
  restoreRosterState(project, rosterBaseline);
  finalizeTimeline(project, moments, scripts, settings);
  project.kfs.forEach((frame) => {
    const saved = manualGoalPopups.find((item) =>
      (item.evId && item.evId === frame.evId) ||
      (item.momentId && item.momentId === frame.momentId) ||
      (item.presetGroup && item.presetGroup === frame.preset?.group) ||
      (!item.evId && item.minute === frame.minute && item.goalFor === frame.goalFor && item.scorer === frame.scorer)
    );
    if (saved) frame.popup = { ...(frame.popup || {}), ...saved.popup };
  });
  project.meta = { ...project.meta, ai: { ...project.meta?.ai, ...options } };
  project.aiUsage = usage;
  project.directorScripts = undefined;
  const scriptSource = reusedCache ? cached.source : fallbackCount === 0 ? 'ai'
    : fallbackCount === scripts.length ? 'rule' : 'mixed';
  const cachedKeys = cachedByKey.size && reusedCache
    ? [...cachedByKey.keys()] : moments.map((moment) => moment.key);
  const scriptsToCache = cachedByKey.size && reusedCache
    ? cachedKeys.map((key) => cachedByKey.get(key)) : scripts;
  cacheDirectorScripts(project, scriptsToCache, cacheKey, scriptSource, fallbackCount);
  project.directorScripts.momentKeys = cachedKeys;
  project.directorScripts.rosterBaseline = rosterBaseline;
  return project;
}

export function rebuildDirectorTimelineFromCache(D) {
  if (!Array.isArray(D?.directorScripts?.scripts)) {
    throw new Error('No cached director scripts are available to rebuild the timeline.');
  }
  const project = structuredClone(D);
  const manualGoalPopups = (D.kfs || []).filter((frame) =>
    frame.popup && (Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ||
      Object.prototype.hasOwnProperty.call(frame.popup, 'assist'))
  ).map((frame) => ({
    evId: frame.evId,
    momentId: frame.momentId,
    presetGroup: frame.preset?.group,
    minute: frame.minute,
    goalFor: frame.goalFor,
    scorer: frame.scorer,
    popup: {
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'distance') ? { distance: frame.popup.distance } : {}),
      ...(Object.prototype.hasOwnProperty.call(frame.popup, 'assist') ? { assist: frame.popup.assist } : {})
    }
  }));
  const cached = project.directorScripts;
  const moments = buildDirectorMoments(project);
  const cachedByKey = new Map((cached.momentKeys || []).map((key, index) =>
    [key, cached.scripts[index]]
  ));
  let generatedFallbacks = 0;
  const scripts = moments.map((moment) => {
    if (cachedByKey.has(moment.key)) {
      const cachedScript = cachedByKey.get(moment.key);
      if (moment.momentType === 'opening') {
        const required = Math.max(1, Number(project.meta?.initialPassCount) || 3);
        const passes = cachedScript?.actions?.filter((action) =>
          action.type === 'pass' || action.type === 'cross'
        ).length || 0;
        if (passes === required) return cachedScript;
      } else {
        return cachedScript;
      }
    }
    generatedFallbacks++;
    const script = buildRuleDirectorScripts(project, [moment])[0];
    cachedByKey.set(moment.key, script);
    return script;
  });
  restoreRosterState(project, cached.rosterBaseline);
  finalizeTimeline(project, moments, scripts, { replayLimit: project.meta?.replayLimit });
  project.kfs.forEach((frame) => {
    const saved = manualGoalPopups.find((item) =>
      (item.evId && item.evId === frame.evId) ||
      (item.momentId && item.momentId === frame.momentId) ||
      (item.presetGroup && item.presetGroup === frame.preset?.group) ||
      (!item.evId && item.minute === frame.minute && item.goalFor === frame.goalFor && item.scorer === frame.scorer)
    );
    if (saved) frame.popup = { ...(frame.popup || {}), ...saved.popup };
  });
  const allKeys = [...cachedByKey.keys()];
  const allScripts = allKeys.map((key) => cachedByKey.get(key));
  const fallbackCount = (Number(cached.fallbackCount) || 0) + generatedFallbacks;
  const source = generatedFallbacks && cached.source === 'ai' ? 'mixed' : cached.source;
  cacheDirectorScripts(project, allScripts, cached.cacheKey, source, fallbackCount);
  project.directorScripts.momentKeys = allKeys;
  project.directorScripts.rosterBaseline = cached.rosterBaseline || captureRosterState(D);
  return project;
}

export function regenerateDirectorMoment(D, momentKey) {
  if (!momentKey) throw new Error('This keyframe is not attached to a director moment.');
  if (!Array.isArray(D?.directorScripts?.scripts)) {
    throw new Error('No cached director scripts are available.');
  }
  const project = structuredClone(D);
  const moment = buildDirectorMoments(project).find((item) =>
    item.key === momentKey || item.key === project.kfs.find((frame) =>
      frame.preset?.group === momentKey || frame.momentId === momentKey
    )?.momentId
  );
  if (!moment) throw new Error(`The director moment "${momentKey}" was not found.`);

  const snapshots = project.kfs.filter((frame) =>
    frame.momentId === moment.key || frame.preset?.group === moment.key
  ).map((frame) => structuredClone({
    id: frame.id,
    A: frame.A,
    B: frame.B,
    ball: frame.ball,
    hold: frame.hold,
    movements: frame.movements,
    hidden: frame.hidden,
    visiblePlayers: frame.visiblePlayers,
    manual: frame.manual,
    popup: frame.popup?.distance != null || frame.popup?.assist != null
      ? {
          distance: frame.popup.distance,
          assist: frame.popup.assist
        }
      : null
  }));

  const cached = project.directorScripts;
  const scripts = [...cached.scripts];
  const index = (cached.momentKeys || []).findIndex((key) => key === moment.key);
  const fallback = buildRuleDirectorScripts(project, [moment])[0];
  if (index >= 0) scripts[index] = fallback;
  else {
    cached.momentKeys = cached.momentKeys || [];
    cached.momentKeys.push(moment.key);
    scripts.push(fallback);
  }
  cacheDirectorScripts(project, scripts, cached.cacheKey, 'mixed',
    (Number(cached.fallbackCount) || 0) + 1);
  project.directorScripts.momentKeys = cached.momentKeys;

  const rebuilt = rebuildDirectorTimelineFromCache(project);
  rebuilt.kfs.filter((frame) =>
    frame.momentId === moment.key || frame.preset?.group === moment.key
  ).forEach((frame, frameIndex) => {
    const snapshot = snapshots[frameIndex];
    if (!snapshot) return;
    if (snapshot.manual?.keyframeLocked || snapshot.manual?.momentLocked ||
        snapshot.manual?.players?.length) {
      frame.A = structuredClone(snapshot.A);
      frame.B = structuredClone(snapshot.B);
      frame.ball = snapshot.ball === undefined ? frame.ball : structuredClone(snapshot.ball);
      frame.hold = snapshot.hold;
      frame.movements = structuredClone(snapshot.movements || {});
      if (snapshot.hidden) frame.hidden = structuredClone(snapshot.hidden);
      if (snapshot.visiblePlayers) frame.visiblePlayers = structuredClone(snapshot.visiblePlayers);
    }
    frame.manual = {
      ...(frame.manual || {}),
      ...(snapshot.manual || {}),
      modified: !!snapshot.manual?.modified,
      source: snapshot.manual?.source || frame.manual?.source || 'manual'
    };
    if (snapshot.popup) {
      frame.popup = {
        ...(frame.popup || {}),
        ...Object.fromEntries(Object.entries(snapshot.popup).filter(([, value]) => value !== undefined))
      };
    }
  });
  applyMovementEngine(rebuilt, {
    dt: rebuilt.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
    seed: rebuilt.meta?.rules?.seed ?? matchRules.seed,
    trace: true
  });
  rebuilt.validationReport = validateProject(rebuilt);
  recordLearningRun(rebuilt);
  return rebuilt;
}
