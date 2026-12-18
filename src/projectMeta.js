import matchRules from './rules/matchRules.js';

const finite = (value, fallback, min, max) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
};

export function normalizeProjectMeta(meta = {}) {
  const source = meta && typeof meta === 'object' ? meta : {};
  const overlays = source.overlays && typeof source.overlays === 'object' ? source.overlays : {};
  const ai = source.ai && typeof source.ai === 'object' ? source.ai : {};
  return {
    ...source,
    showNames: source.showNames !== false,
    fit: source.fit || 'stretch',
    bigLabel: source.bigLabel || 'Corners',
    fieldSemantics: source.fieldSemantics ?? 2,
    initialPassCount: finite(source.initialPassCount, 3, 3, 7),
    initialSequenceSeconds: finite(source.initialSequenceSeconds, 3, 1.8, 15),
    idleSequenceSeconds: finite(source.idleSequenceSeconds, 3, 0, 20),
    idleForwardBlend: finite(source.idleForwardBlend, 0.65, 0, 1),
    replayLimit: {
      enabled: source.replayLimit?.enabled === true,
      seconds: finite(source.replayLimit?.seconds, 60, 1, 86400)
    },
    ai: {
      model: ai.model || matchRules.ai.model,
      maxRetries: finite(ai.maxRetries, 1, 0, 2),
      timeoutSec: finite(ai.timeoutSec, 90, 5, 600),
      maxCalls: finite(ai.maxCalls, matchRules.ai.maxCalls, ...matchRules.ai.rangeCalls),
      maxRevisionRounds: finite(ai.maxRevisionRounds, matchRules.ai.maxRevisionRounds,
        ...matchRules.ai.rangeRevisionRounds),
      maxTotalTokens: finite(ai.maxTotalTokens, matchRules.ai.maxTotalTokens,
        ...matchRules.ai.rangeTotalTokens)
    },
    simulationFrameVisibility: {
      firstHalfOpening: source.simulationFrameVisibility?.firstHalfOpening !== false,
      secondHalfOpening: source.simulationFrameVisibility?.secondHalfOpening !== false,
      goals: source.simulationFrameVisibility?.goals !== false,
      fittingIdle: source.simulationFrameVisibility?.fittingIdle !== false,
      eventIdle: source.simulationFrameVisibility?.eventIdle !== false
    },
    sound: source.sound && typeof source.sound === 'object' ? source.sound : {},
    visual: source.visual && typeof source.visual === 'object' ? source.visual : {},
    learning: source.learning && typeof source.learning === 'object' ? source.learning : {
      runs: [], lessons: [], exemplars: {}
    },
    overlays: {
      ...matchRules.overlays,
      ...overlays,
      notifications: {
        ...matchRules.overlays.notifications,
        ...(overlays.notifications || {})
      },
      summary: {
        ...matchRules.overlays.summary,
        ...(overlays.summary || {}),
        firstHalfEnabled: overlays.summary?.firstHalfEnabled !== false,
        fullTimeEnabled: overlays.summary?.fullTimeEnabled !== false
      },
      goalPopup: {
        ...matchRules.overlays.goalPopup,
        ...(overlays.goalPopup || {})
      }
    }
  };
}
