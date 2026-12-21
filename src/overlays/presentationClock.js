import matchRules from '../rules/matchRules.js';
import { periodStats } from './summary.js';

export function buildPresentationHolds(D) {
  const holds = [];
  const settings = D?.meta?.overlays || {};
  settings.summary = settings.summary || {};
  settings.goalPopup = settings.goalPopup || {};
  const frames = D?.kfs || [];

  if (settings?.summary?.enabled !== false) {
    const ht = frames.find((frame) => frame.ph === 'HT');
    if (ht && settings.summary.firstHalfEnabled !== false) {
      const base = settings.summary.firstHalfSeconds ?? settings.summary.seconds ?? matchRules.overlays.summary.seconds;
      const duration = Math.max(1, Number(base) || 5);
      holds.push({ atMatchTime: ht.t, duration, type: 'summary', data: { period: 'h1', frameId: ht.id } });
    }
    const ft = frames.find((frame) => frame.ph === 'FT');
    if (ft && settings.summary.fullTimeEnabled !== false) {
      const base = settings.summary.fullTimeSeconds ?? settings.summary.seconds ?? matchRules.overlays.summary.seconds;
      const duration = Math.max(1, Number(base) || 5);
      holds.push({ atMatchTime: ft.t, duration, type: 'summary', data: { period: 'full', frameId: ft.id } });
    }
  }

  const stingerCfg = settings.stinger ?? matchRules.overlays.stinger;
  const htFrame = frames.find((frame) => frame.ph === 'HT');
  if (htFrame && stingerCfg.enabled !== false) {
    const next = frames.find((frame) => frame.t > htFrame.t);
    holds.push({
      atMatchTime: htFrame.t,
      duration: Math.max(0.6, Number(stingerCfg.duration) || matchRules.overlays.stinger.duration),
      type: 'stinger',
      data: {
        nextMatchTime: next?.t ?? htFrame.t,
        underlay: settings?.summary?.enabled !== false && settings.summary.firstHalfEnabled !== false ? 'summary' : null
      }
    });
  }

  if (settings?.goalPopup?.enabled !== false) {
    const goalKeys = new Set();
    frames.forEach((frame) => {
      const manualPopup = frame.popup?.enabled === true && frame.popup?.kind === 'goal';
      if (frame.popup?.enabled === false) return;
      const automaticGoal = (frame.goalFor || frame.comment?.type === 'goal' || frame.ev === 'goal') &&
        frame.outcome !== 'missed' && frame.outcome !== 'saved' &&
        frame.outcome !== 'post';
      if (!manualPopup && !automaticGoal) return;
      if (frame.reset || frame.empty) return;
      const relatedApiGoal = frame.evId
        ? frames.find((candidate) => candidate.evId === frame.evId)
        : frame.goalFor
          ? frames.find((candidate) => candidate.evId && candidate.goalFor === frame.goalFor &&
              Math.abs((candidate.t || 0) - (frame.t || 0)) <= 5)
          : null;
      const key = manualPopup
        ? `frame:${frame.id}`
        : frame.evId
          ? `ev:${frame.evId}`
          : relatedApiGoal?.evId
            ? `ev:${relatedApiGoal.evId}`
            : frame.momentId
              ? `moment:${frame.momentId}`
              : frame.preset?.group
                ? `group:${frame.preset.group}`
                : frame.goalFor
                  ? `goal:${frame.goalFor}:${frame.minute ?? frame.t}`
                  : `frame:${frame.id}`;
      if (goalKeys.has(key)) return;
      goalKeys.add(key);
      const duration = frame.popup?.duration != null
        ? Math.max(matchRules.overlays.popup.minSeconds, Math.min(6, Number(frame.popup.duration)))
        : Math.max(matchRules.overlays.popup.minSeconds,
          Math.min(6, settings.goalPopup.duration || 2));
      const delay = Math.max(0, settings.goalPopup.delay ?? 0);
      let at = frame.t + delay;
      const nextKickoff = frames.find((next) => next.t > frame.t && next.ph === 'H2');
      if (nextKickoff) at = Math.min(at, Math.max(frame.t, nextKickoff.t - duration));
      holds.push({ atMatchTime: at, duration, type: 'goal', data: { frameId: frame.id, xg: frame.xg } });
    });
  }

  return holds.sort((a, b) => a.atMatchTime - b.atMatchTime);
}

export function mapPresentationTime(D, presentationTime) {
  const holds = buildPresentationHolds(D);
  let matchTime = 0;
  let consumed = 0;
  for (const hold of holds) {
    const before = consumed + hold.atMatchTime;
    if (presentationTime < before) {
      return { matchTime: presentationTime - consumed, hold: null, holdProgress: 0 };
    }
    if (presentationTime < before + hold.duration) {
      const progress = (presentationTime - before) / hold.duration;
      return { matchTime: hold.atMatchTime, hold, holdProgress: progress };
    }
    consumed += hold.duration;
    matchTime = hold.atMatchTime;
  }
  return { matchTime: presentationTime - consumed, hold: null, holdProgress: 0 };
}

export function matchTimeToPresentationTime(D, matchTime) {
  let presentation = matchTime;
  let consumed = 0;
  for (const hold of buildPresentationHolds(D)) {
    if (hold.atMatchTime >= matchTime) break;
    consumed += hold.duration;
  }
  return presentation + consumed;
}

export function getPresentationDuration(D) {
  const matchLength = (D?.kfs?.at(-1)?.t || 0) + 1.2;
  return matchLength + buildPresentationHolds(D).reduce((sum, hold) => sum + hold.duration, 0);
}


export function stingerWindow(D) {
  let consumed = 0;
  for (const hold of buildPresentationHolds(D)) {
    if (hold.type === 'stinger') return { start: hold.atMatchTime + consumed, duration: hold.duration };
    consumed += hold.duration;
  }
  return null;
}
