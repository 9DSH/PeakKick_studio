export function buildPresentationHolds(D) {
  const holds = [];
  const settings = D?.meta?.overlays || {};
  settings.summary = settings.summary || {};
  settings.goalPopup = settings.goalPopup || {};
  const frames = D?.kfs || [];

  if (settings?.summary?.enabled !== false) {
    const ht = frames.find((frame) => frame.ph === 'HT');
    if (ht && settings.summary.firstHalfEnabled !== false) {
      holds.push({ atMatchTime: ht.t, duration: Math.max(2, settings.summary.seconds || 4), type: 'summary', data: { period: 'h1' } });
    }
    const ft = frames.find((frame) => frame.ph === 'FT');
    if (ft && settings.summary.fullTimeEnabled !== false) {
      holds.push({ atMatchTime: ft.t, duration: Math.max(2, settings.summary.seconds || 4), type: 'summary', data: { period: 'full' } });
    }
  }

  if (settings?.goalPopup?.enabled !== false) {
    frames.forEach((frame) => {
      const goal = !!frame.goalFor || frame.comment?.type === 'goal' || frame.ev === 'goal';
      if (!goal || frame.outcome === 'missed') return;
      if (frame.reset || frame.empty) return;
      const duration = Math.max(2, Math.min(6, settings.goalPopup.duration || 2));
      const delay = Math.max(0, settings.goalPopup.delay || 1);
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
    const before = consumed + Math.max(0, hold.atMatchTime - matchTime);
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
  for (const hold of buildPresentationHolds(D)) {
    if (hold.atMatchTime >= matchTime) break;
    presentation += hold.duration;
  }
  return presentation;
}

export function getPresentationDuration(D) {
  const matchLength = (D?.kfs?.at(-1)?.t || 0) + 1.2;
  return matchLength + buildPresentationHolds(D).reduce((sum, hold) => sum + hold.duration, 0);
}
