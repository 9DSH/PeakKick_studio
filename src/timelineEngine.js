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
  const tailSeconds = matchRules.tailSeconds ?? matchRules.timeline.replayTailSeconds;
  const originalLength = +(kfs.at(-1)?.t || 0) + tailSeconds;
  const actions = [];
  const dropped = [];
  let working = kfs.map((frame) => structuredClone(frame));

  if (enabled && +(working.at(-1)?.t || 0) + tailSeconds > maxSeconds) {
    // 1. Shorten idle groups before touching event or protected moments.
    const idleFrames = working.filter((frame) =>
      (frame.idle || frame.momentType === 'idle' || frame.momentType === 'quiet') &&
      !frame.manual?.keyframeLocked && !frame.manual?.momentLocked && !frame.manual?.players?.length);
    if (idleFrames.length) {
      const byMoment = new Map();
      idleFrames.forEach((frame) => {
        const key = frame.momentId || `idle-${frame.id}`;
        if (!byMoment.has(key)) byMoment.set(key, []);
        byMoment.get(key).push(frame);
      });
      byMoment.forEach((frames) => {
        if (frames.length < 2) return;
        const start = Math.min(...frames.map((frame) => frame.t));
        frames.sort((a, b) => a.t - b.t);
        frames.forEach((frame, index) => {
          frame.t = +(start + index * 0.5).toFixed(3);
        });
      });
      working.sort((a, b) => a.t - b.t || a.id - b.id);
      actions.push('idle keyframes shortened');
    }

    // 2. Close dead gaps by compacting whole moments.
    const groups = collectMoments(working);
    const selected = new Set(groups.map((group) => group.key));
    let cursor = 0;
    groups.forEach((group, index) => {
      const duration = Math.max(0, group.end - group.start);
      const start = index === 0 ? 0 : cursor + matchRules.timeline.betweenMomentsSeconds;
      const offset = start - group.start;
      group.frames.forEach((frame) => {
        frame.t = +(Number(frame.t) + offset).toFixed(3);
      });
      cursor = start + duration;
    });
    working.sort((a, b) => a.t - b.t || a.id - b.id);
    if (+(working.at(-1)?.t || 0) + tailSeconds <= maxSeconds) {
      actions.push('dead gaps closed');
    } else {
      actions.push('dead gaps closed');
    }

    // 3. Remove idle keyframes that are no longer needed.
    if (+(working.at(-1)?.t || 0) + tailSeconds > maxSeconds) {
      const removableIdle = working.filter((frame) =>
        (frame.idle || frame.momentType === 'idle' || frame.momentType === 'quiet') &&
        !frame.manual?.keyframeLocked && !frame.manual?.momentLocked && !frame.manual?.players?.length);
      if (removableIdle.length) {
        const removedIds = new Set(removableIdle.map((frame) => frame.id));
        const remaining = working.filter((frame) => !removedIds.has(frame.id));
        if (remaining.length) {
          working = remaining;
          retimeGroups(working, collectMoments(working),
            new Set(collectMoments(working).map((group) => group.key)),
            matchRules.timeline.betweenMomentsSeconds);
          actions.push('idle keyframes removed');
          dropped.push(...removableIdle.map(droppedMomentForFrame));
        }
      }
    }

    // 4. Drop low-priority whole moments, never protected moments or goals.
    if (+(working.at(-1)?.t || 0) + tailSeconds > maxSeconds) {
      const groups = collectMoments(working);
      const selected = new Set(groups.map((group) => group.key));
      const candidates = groups
        .filter((group) => !group.protected && !group.goal &&
          !group.frames.some((frame) =>
            frame.manual?.keyframeLocked || frame.manual?.momentLocked || frame.manual?.players?.length))
        .sort((a, b) => a.priority - b.priority || b.start - a.start);
      for (const group of candidates) {
        if (+(working.at(-1)?.t || 0) + tailSeconds <= maxSeconds) break;
        selected.delete(group.key);
        dropped.push(droppedMoment(group));
        working = working.filter((frame) => selected.has(frame.momentId));
        retimeGroups(working, collectMoments(working),
          new Set(collectMoments(working).map((group) => group.key)),
          matchRules.timeline.betweenMomentsSeconds);
      }
    }
  }

  working.sort((a, b) => a.t - b.t || a.id - b.id);
  const removedIds = new Set(kfs.filter((frame) =>
    !working.some((kept) => kept.id === frame.id)
  ).map((frame) => frame.id));
  if (removedIds.size) {
    const remainingIds = working.map((frame) => frame.id).sort((a, b) => a - b);
    ['A', 'B'].forEach((team) => {
      (project.teams?.[team]?.players || []).forEach((player) => {
        if (removedIds.has(player.join)) {
          player.join = remainingIds.find((id) => id >= player.join) || remainingIds.at(-1) || null;
        }
        if (removedIds.has(player.leave)) {
          player.leave = remainingIds.find((id) => id >= player.leave) || remainingIds.at(-1) || null;
        }
      });
    });
  }

  project.kfs = working;
  recomputeMovementDurations(project);
  const newLength = +(working.at(-1)?.t || 0) + tailSeconds;
  const originalGroups = collectMoments(kfs);
  const goalsAloneDoNotFit = compactedLength(
    originalGroups,
    new Set(originalGroups.filter((group) => group.goal).map((group) => group.key)),
    matchRules.timeline.betweenMomentsSeconds,
    tailSeconds
  ) > maxSeconds;
  project.meta.replayLimit = {
    enabled,
    seconds: maxSeconds,
    dropped,
    replayLength: +(working.at(-1)?.t || 0),
    oldLength: originalLength,
    newLength,
    actions,
    goalsAloneDoNotFit,
    overLimit: newLength > maxSeconds
  };
  return project;
}

function droppedMomentForFrame(frame) {
  return {
    id: frame.momentId || `frame:${frame.id}`,
    eventId: frame.evId || null,
    minute: frame.minute ?? null,
    type: frame.comment?.type || frame.momentType || frame.ev || 'idle',
    text: frame.comment?.text || ''
  };
}

export function recomputeMovementDurations(project) {
  if (!project || !Array.isArray(project.kfs)) return project;
  project.kfs.forEach((frame, index) => {
    const previous = index > 0 ? project.kfs[index - 1] : null;
    const elapsed = previous
      ? Math.max(0.05, Number(frame.t) - Number(previous.t))
      : 0;
    Object.values(frame.movements || {}).forEach((movement) => {
      if (movement && typeof movement === 'object') {
        movement.duration = elapsed > 0 ? +elapsed.toFixed(3) : movement.duration;
      }
    });
  });
  return project;
}

export function fitProjectTo60(project) {
  return applyReplayLimit(project, { enabled: true, seconds: 60 });
}

export function priorityReport(project) {
  return {
    replayLength: project?.meta?.replayLimit?.replayLength ?? project?.kfs?.at(-1)?.t ?? 0,
    dropped: project?.meta?.replayLimit?.dropped || [],
    goalsAloneDoNotFit: !!project?.meta?.replayLimit?.goalsAloneDoNotFit,
    overLimit: !!project?.meta?.replayLimit?.overLimit
  };
}
