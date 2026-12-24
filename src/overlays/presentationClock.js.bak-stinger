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
