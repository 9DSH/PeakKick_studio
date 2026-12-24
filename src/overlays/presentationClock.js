import matchRules from '../rules/matchRules.js';
import { periodStats } from './summary.js';
import { clipId, getTvWindows } from './tvWindows.js';

const cutCache = new WeakMap();

// One cut per preset or goal sequence, placed before the next event starts.
export function presetCuts(D) {
  const cfg = D?.meta?.overlays?.stinger ?? matchRules.overlays.stinger;
  if (!D?.kfs || cfg.afterPresets === false) return [];
  if (cutCache.has(D)) return cutCache.get(D);
  const stinger = Math.max(0.6, Number(cfg.duration) || matchRules.overlays.stinger.duration);
  const cuts = [];
  for (const win of getTvWindows(D)) {
    const index = D.kfs.findIndex((frame) => frame.t === win.endT);
    const boundary = D.kfs[index];
    // Half-time and full-time already have their own transition and summary.
    if (index < 1 || boundary.ph === 'HT' || boundary.ph === 'FT') continue;
    if (cuts.some((cut) => cut.at === boundary.t)) continue;
    const clip = D.meta?.tvClips?.[clipId(D, win.key)];
    const tag = clip?.scorerTag || {};
    const hasTag = clip && clip.enabled !== false && tag.enabled !== false && (win.isGoal || tag.playerId);
    // Extra pause so the scorer tag gets its full duration before the stinger.
    const wait = hasTag
      ? Math.max(0, Number(tag.delay ?? 0) + Number(tag.duration ?? 4) - (win.endT - win.startT)) : 0;
    cuts.push({ key: win.key, at: boundary.t, freezeAt: D.kfs[index - 1].t, wait, stinger });
  }
  cutCache.set(D, cuts);
  return cuts;
}

// Keeps the last picture of the preset on the pitch until the stinger covers it.
export function frozenSceneTime(D, matchTime, hold) {
  if (hold) return hold.data?.freezeAt ?? matchTime;
  const cut = presetCuts(D).find((c) => matchTime > c.freezeAt && matchTime < c.at);
  return cut ? cut.freezeAt : matchTime;
}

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

  for (const cut of presetCuts(D)) {
    if (cut.wait > 0) {
      holds.push({ atMatchTime: cut.at, duration: cut.wait, type: 'presetWait', data: { freezeAt: cut.freezeAt } });
    }
    holds.push({
      atMatchTime: cut.at, duration: cut.stinger, type: 'stinger',
      data: { preset: true, freezeAt: cut.freezeAt, nextMatchTime: cut.at, underlay: null }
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
