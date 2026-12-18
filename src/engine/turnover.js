import matchRules from '../rules/matchRules.js';

function stableHash(seed, momentKey, tick) {
  let value = (Number(seed) >>> 0) ^ (momentKey || '').split('').reduce(
    (hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 2166136261
  );
  value ^= Math.round(Number(tick) * 100);
  value = Math.imul(value ^ (value >>> 16), 2246822507);
  return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

export function protectedTurnover(kf) {
  return !!kf?.goalFor || !!kf?.penalty || kf?.momentType === 'penalty' ||
    kf?.preset?.id === 'penalty' || !!kf?.apiFact && kf?.comment?.type === 'goal';
}

export function resolveTurnover(D, kf, frameIndex, tick, defenderId) {
  if (!defenderId || protectedTurnover(kf) ||
      kf?.t < (kf._turnoverCooldownUntil || 0)) return { kind: 'none' };
  const narration = kf.narration?.params?.turnover;
  const tackle = kf.generated?.tackle || kf.preset?.turnover;
  let success;
  if (narration === 'success' || narration === 'fail') success = narration === 'success';
  else if (tackle?.outcome === 'success' || tackle?.outcome === 'fail') {
    success = tackle.outcome === 'success';
  } else {
    success = stableHash(D.meta?.rules?.seed ?? matchRules.seed,
      kf.momentId || kf.preset?.group || `frame-${kf.id}`, tick) <
      matchRules.turnover.baseSuccess;
  }
  kf._turnoverCooldownUntil = kf.t + matchRules.turnover.cooldownSeconds;
  return success ? { kind: 'success', defenderId }
    : { kind: 'near-miss', defenderId };
}
