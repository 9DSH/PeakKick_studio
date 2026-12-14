import matchRules from './rules/matchRules.js';

export function isProtectedMoment(frame) {
  return frame.lineupStart || frame.ph === 'HT' || frame.ph === 'H2' ||
    frame.ph === 'FT' || frame.goalFor || frame.kind === 'opening';
}

function momentPriority(frame) {
  if (frame.pen || frame.preset?.params?.outcome === 'penalty') return 100;
  if (frame.goalFor || frame.comment?.type === 'goal') return 100;
  if (frame.comment?.type === 'red' || frame.red) return 90;
  if (frame.narrated) return 80;
  if (frame.comment?.type === 'pass' || frame.initial) return 20;
  if (frame.reset || frame.generated?.source === 'idle-event') return 10;
  return 40;
}

export function applyReplayLimit(project, options = {}) {
  const limit = options.enabled ?? project?.meta?.replayLimit?.enabled ?? matchRules.replayLimit.enabled;
  if (!limit) {
    project.meta = project.meta || {};
    project.meta.replayLimit = { enabled: false, seconds: options.seconds ?? project.meta.replayLimit?.seconds ?? 60, dropped: [] };
    return project;
  }
  const seconds = Number(options.seconds ?? project?.meta?.replayLimit?.seconds ?? 60);
  const maxSeconds = Math.max(1, Number.isFinite(seconds) ? seconds : 60);
  const kfs = [...(project.kfs || [])];
  const protectedFrames = kfs.filter(isProtectedMoment);
  const candidates = kfs.filter((frame) => !isProtectedMoment(frame));
  candidates.sort((a, b) => momentPriority(b) - momentPriority(a) || a.t - b.t);

  const kept = new Set(protectedFrames.map((frame) => frame.id));
  const goalCount = candidates.filter((frame) => frame.goalFor || frame.comment?.type === 'goal').length;
  let length = Math.max(...kfs.map((frame) => Number(frame.t) || 0), 0);
  const dropped = [];
  for (const frame of candidates) {
    const group = frame.preset?.group;
    const moment = group ? kfs.filter((item) => item.preset?.group === group) : [frame];
    if (length <= maxSeconds) break;
    const score = momentPriority(frame);
    if (score >= 100 && goalCount > 1 && moment.some((item) => item.goalFor)) continue;
    moment.forEach((item) => kept.delete(item.id));
    moment.forEach((item) => dropped.push({
      id: item.id,
      minute: item.minute,
      type: item.comment?.type || item.ev || 'moment',
      text: item.comment?.text || ''
    }));
    length = Math.max(...kfs.filter((item) => kept.has(item.id)).map((item) => Number(item.t) || 0), 0);
  }
  project.kfs = kfs.filter((frame) => kept.has(frame.id));
  if (!project.kfs.some((frame) => frame.ph === 'FT')) {
    const fullTime = kfs.find((frame) => frame.ph === 'FT');
    if (fullTime) project.kfs.push(fullTime);
  }
  project.kfs.sort((a, b) => a.t - b.t);
  const goalsKept = project.kfs.filter((frame) => frame.goalFor || frame.comment?.type === 'goal').length;
  project.meta = project.meta || {};
  project.meta.replayLimit = {
    enabled: true,
    seconds: maxSeconds,
    dropped,
    replayLength: project.kfs.at(-1)?.t || 0,
    goalsKept
  };
  return project;
}

export function priorityReport(project) {
  return {
    replayLength: project?.kfs?.at(-1)?.t || 0,
    dropped: project?.meta?.replayLimit?.dropped || []
  };
}
