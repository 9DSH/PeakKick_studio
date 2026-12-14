import { buildPreset } from '../presets.js';

const API_FIELDS = [
  'minute', 'sw', 'field', 'evId', 'ev', 'apiFact', 'goalFor', 'actor', 'scorer',
  'assister', 'ownGoal', 'pen', 'og', 'outcome', 'score', 'stats', 'comment'
];

function replaceFrames(D, group, newPresetId, oldFrames, generated) {
  const firstIndex = D.kfs.findIndex((frame) => frame.preset?.group === group);
  const previous = D.kfs[firstIndex - 1];
  const duration = Math.max(0, oldFrames.at(-1).t - oldFrames[0].t);
  const next = structuredClone(D);
  const replacement = oldFrames.map((oldFrame, index) => {
    const sourceIndex = Math.round(index * Math.max(0, generated.length - 1) / Math.max(1, oldFrames.length - 1));
    const frame = structuredClone(generated[sourceIndex] || oldFrame);
    API_FIELDS.forEach((key) => {
      if (oldFrame.apiFact || oldFrame.evId) {
        if (oldFrame[key] !== undefined) frame[key] = structuredClone(oldFrame[key]);
        else delete frame[key];
      }
    });
    frame.id = oldFrame.id;
    frame.t = oldFrame.t;
    frame.minute = oldFrame.minute;
    frame.sw = oldFrame.sw;
    frame.preset = {
      ...(frame.preset || oldFrame.preset),
      id: newPresetId,
      group
    };
    frame.preset.role = oldFrame.preset?.role;
    frame.preset.core = {
      minute: oldFrame.minute,
      side: oldFrame.goalFor || oldFrame.actor?.[0] || oldFrame.hold?.[0],
      group,
      timeWindow: [oldFrames[0].t, oldFrames.at(-1).t],
      scorer: oldFrames.find((item) => item.goalFor)?.actor || null,
      outcome: oldFrames.find((item) => item.outcome)?.outcome || oldFrame.preset?.params?.outcome,
      score: structuredClone(oldFrame.score),
      apiFacts: oldFrames.filter((item) => item.apiFact || item.evId).map((item) => ({
        evId: item.evId, minute: item.minute, score: item.score, goalFor: item.goalFor, actor: item.actor
      }))
    };
    return frame;
  });
  if (previous && replacement.length && duration >= 0) {
    replacement[0].t = oldFrames[0].t;
  }
  const indexes = next.kfs.map((frame, index) => frame.preset?.group === group ? index : -1)
    .filter((index) => index >= 0);
  next.kfs.splice(indexes[0], indexes.length, ...replacement);
  return next;
}

export async function swapPreset(D, group, newPresetId, options = {}) {
  const oldFrames = D.kfs.filter((frame) => frame.preset?.group === group);
  if (!oldFrames.length) throw new Error(`Preset group "${group}" was not found.`);
  const firstIndex = D.kfs.findIndex((frame) => frame.preset?.group === group);
  const first = oldFrames[0], last = oldFrames.at(-1), previous = D.kfs[firstIndex - 1];
  const core = {
    minute: first.minute,
    side: first.goalFor || first.actor?.[0] || first.hold?.[0],
    group,
    timeWindow: [first.t, last.t],
    scorer: oldFrames.find((frame) => frame.goalFor)?.actor || null,
    outcome: oldFrames.find((frame) => frame.outcome)?.outcome || first.preset?.params?.outcome,
    score: structuredClone(first.score),
    apiFacts: oldFrames.filter((frame) => frame.apiFact || frame.evId).map((frame) => ({
      evId: frame.evId, score: frame.score, minute: frame.minute, goalFor: frame.goalFor, actor: frame.actor
    }))
  };
  if (options.generate) {
    const generated = await options.generate({ core, presetId: newPresetId, frames: oldFrames });
    if (!Array.isArray(generated?.frames) || generated.frames.length === 0) {
      throw new Error('AI preset swap returned no replacement frames.');
    }
    return replaceFrames(D, group, newPresetId, oldFrames, generated.frames);
  }
  const built = buildPreset(newPresetId, {
    side: core.side || 'A', sw: !!first.sw, field: first.field,
    minute: core.minute, startT: previous?.t ?? first.t, nextId: first.id, group,
    teams: D.teams, positions: { A: previous?.A || first.A, B: previous?.B || first.B },
    score: core.score, stats: previous?.stats || first.stats
  }, { ...(first.preset?.params || {}), outcome: core.outcome || first.preset?.params?.outcome });
  if (!built.length) throw new Error(built.warnings.join(' ') || 'Preset fallback produced no frames.');
  return replaceFrames(D, group, newPresetId, oldFrames, built);
}
