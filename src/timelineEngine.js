import matchRules from './rules/matchRules.js';

export function parseMatchMinute(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d+(?:\.\d+)?)(?:\s*\+\s*(\d+(?:\.\d+)?))?$/);
  if (match) {
    const minute = Number(match[1]);
    const added = Number(match[2]) || 0;
    return { minute, added, elapsed: minute + added, label: text };
  }
  const minute = Number(value);
  return {
    minute: Number.isFinite(minute) ? minute : 0,
    added: 0,
    elapsed: Number.isFinite(minute) ? minute : 0,
    label: value ?? 0
  };
}

export function eventHalf(event) {
  const explicit = Number(event?.h ?? event?.half);
  if (explicit === 1 || explicit === 2) return explicit;
  return parseMatchMinute(event?.m).minute <= 45 ? 1 : 2;
}

export function isHalfTimeSubstitution(event) {
  if (event?.kind !== 'sub') return false;
  if (event.halfTime || event.htSubs) return true;
  const minute = parseMatchMinute(event.m);
  return eventHalf(event) === 1 && minute.minute === 45 && minute.added === 0;
}

export function isProtectedMoment(frame) {
  return !!frame.lineupStart || frame.ph === 'HT' || frame.ph === 'H2' ||
    frame.ph === 'FT' || frame.kind === 'opening' ||
    frame.momentType === 'opening' || frame.momentType === 'kickoff';
}

function momentPriority(frame) {
  if (frame.pen || frame.penalty || frame.preset?.id === 'penalty' ||
      frame.momentType === 'penalty') return 100;
  if (frame.goalFor || frame.comment?.type === 'goal') return 100;
  if (frame.comment?.type === 'red' || frame.red) return 90;
  if (frame.narrated || frame.momentType === 'buildup') return 80;
  if (frame.apiFact || frame.ev) return 50;
  if (frame.momentType === 'opening' || frame.momentType === 'kickoff') return 40;
  if (frame.reset || frame.idle || frame.momentType === 'quiet' ||
      ['idle-event', 'quiet-phase', 'time-filler', 'stat-filler'].includes(frame.generated?.source)) return 10;
  return 30;
}

function collectMoments(kfs) {
  const groups = new Map();
  kfs.forEach((frame, index) => {
    const key = frame.momentId || (frame.preset?.group
      ? `preset:${frame.preset.group}` : `frame:${frame.id ?? index}`);
    const group = groups.get(key) || {
      key, frames: [], start: Number.POSITIVE_INFINITY,
      end: Number.NEGATIVE_INFINITY, priority: 0
    };
    const time = Number(frame.t) || 0;
    group.frames.push(frame);
    group.start = Math.min(group.start, time);
    group.end = Math.max(group.end, time);
    group.priority = Math.max(group.priority, momentPriority(frame));
    group.protected ||= isProtectedMoment(frame);
    group.goal ||= !!(frame.goalFor || frame.comment?.type === 'goal' ||
      frame.pen || frame.penalty || frame.preset?.id === 'penalty' ||
      frame.momentType === 'penalty');
    frame.momentId = key;
    groups.set(key, group);
  });
  return [...groups.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

function compactedLength(groups, selected, gapSeconds, tailSeconds) {
  const kept = groups.filter((group) => selected.has(group.key));
  if (!kept.length) return tailSeconds;
  return kept.reduce((total, group) => total + Math.max(0, group.end - group.start), 0) +
    Math.max(0, kept.length - 1) * gapSeconds + tailSeconds;
}

function droppedMoment(group) {
  const frame = group.frames.find((item) => item.apiFact || item.evId) || group.frames[0];
  return {
    id: group.key,
    eventId: frame.evId || null,
    minute: frame.minute ?? null,
    type: frame.comment?.type || frame.momentType || frame.ev || 'quiet',
    text: frame.comment?.text || ''
  };
}

function retimeGroups(kfs, groups, selected, gapSeconds) {
  const kept = groups.filter((group) => selected.has(group.key));
  let cursor = 0;
  kept.forEach((group, index) => {
    const start = index === 0 ? Math.min(0, group.start) : cursor + gapSeconds;
    const offset = start - group.start;
    group.frames.forEach((frame) => {
      frame.t = +(Number(frame.t) + offset).toFixed(3);
    });
    cursor = start + Math.max(0, group.end - group.start);
  });
  return kfs.filter((frame) => selected.has(frame.momentId));
}

export function applyReplayLimit(project, options = {}) {
  const enabled = options.enabled ?? project?.meta?.replayLimit?.enabled ?? matchRules.replayLimit.enabled;
  const seconds = Number(options.seconds ?? project?.meta?.replayLimit?.seconds ?? matchRules.replayLimit.seconds);
  const maxSeconds = Math.max(1, Number.isFinite(seconds) ? seconds : matchRules.replayLimit.seconds);
  project.meta = project.meta || {};
  if (!enabled) {
    project.meta.replayLimit = {
      enabled: false, seconds: maxSeconds, dropped: [],
      replayLength: project.kfs?.at(-1)?.t || 0, goalsAloneDoNotFit: false
    };
    return project;
  }

  const kfs = [...(project.kfs || [])];
  const groups = collectMoments(kfs);
  const selected = new Set(groups.map((group) => group.key));
  const tailSeconds = matchRules.timeline.replayTailSeconds;
  const gapSeconds = matchRules.timeline.betweenMomentsSeconds;
  const dropped = [];
  const originalLength = (kfs.at(-1)?.t || 0) + tailSeconds;

  if (originalLength > maxSeconds) {
    const mandatory = groups.filter((group) => group.protected || group.goal);
    const goalsAloneDoNotFit = compactedLength(
      groups, new Set(groups.filter((group) => group.goal).map((group) => group.key)),
      gapSeconds, tailSeconds
    ) > maxSeconds;
    const candidates = groups
      .filter((group) => !group.protected && !group.goal)
      .sort((a, b) => a.priority - b.priority || b.start - a.start);

    while (compactedLength(groups, selected, gapSeconds, tailSeconds) > maxSeconds &&
        candidates.length) {
      const group = candidates.shift();
      selected.delete(group.key);
      dropped.push(droppedMoment(group));
    }

    const selectedLength = compactedLength(groups, selected, gapSeconds, tailSeconds);
    if (dropped.length && selectedLength < originalLength) {
      retimeGroups(kfs, groups, selected, gapSeconds);
    }
    project.kfs = kfs.filter((frame) => selected.has(frame.momentId));
    project.kfs.sort((a, b) => a.t - b.t || a.id - b.id);
    project.meta.replayLimit = {
      enabled: true, seconds: maxSeconds, dropped,
      replayLength: project.kfs.at(-1)?.t || 0,
      goalsKept: groups.filter((group) => group.goal && selected.has(group.key)).length,
      goalsAloneDoNotFit,
      overLimit: selectedLength > maxSeconds
    };
    return project;
  }

  project.meta.replayLimit = {
    enabled: true, seconds: maxSeconds, dropped: [],
    replayLength: kfs.at(-1)?.t || 0,
    goalsKept: groups.filter((group) => group.goal).length,
    goalsAloneDoNotFit: false, overLimit: false
  };
  return project;
}

export function priorityReport(project) {
  return {
    replayLength: project?.meta?.replayLimit?.replayLength ?? project?.kfs?.at(-1)?.t ?? 0,
    dropped: project?.meta?.replayLimit?.dropped || [],
    goalsAloneDoNotFit: !!project?.meta?.replayLimit?.goalsAloneDoNotFit,
    overLimit: !!project?.meta?.replayLimit?.overLimit
  };
}
