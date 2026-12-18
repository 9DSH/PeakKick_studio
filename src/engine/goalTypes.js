import matchRules from '../rules/matchRules.js';

export function classifyGoal(event = {}, narration = null) {
  if (event.missed) return 'longShot';
  if (event.penalty) return 'penalty';
  if (event.ownGoal) return 'ownGoal';
  if (event.missed) return 'longShot';
  const preset = String(narration?.preset || narration?.params?.preset || '').toLowerCase();
  const knownPresets = new Set([
    'openPlay', 'penalty', 'ownGoal', 'freeKick', 'corner', 'header', 'longShot'
  ]);
  if (knownPresets.has(preset) && preset !== 'penalty') return preset;
  if (preset === 'penalty') return 'penalty';
  return 'openPlay';
}

export function presetForGoal(event = {}, narration = null, directorChoice = null) {
  if (event.penalty) return 'penalty';
  const narrativePreset = narration?.preset || narration?.params?.preset;
  if (narrativePreset && narrativePreset === 'penalty') return 'penalty';
  if (narrativePreset && ['buildUp', 'counter', 'corner', 'freeKick', 'longShot', 'penalty'].includes(narrativePreset)) {
    return narrativePreset;
  }
  if (directorChoice && ['buildUp', 'counter', 'corner', 'freeKick', 'longShot', 'penalty'].includes(directorChoice)) {
    return directorChoice;
  }
  const type = classifyGoal(event, narration);
  const choices = matchRules.goals.presetByType[type];
  if (Array.isArray(choices)) return choices[0];
  return choices || 'buildUp';
}
