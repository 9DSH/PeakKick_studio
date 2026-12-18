import { validateMomentScript } from '../ai/director.js';

export function supervisorCritique(D, moment, script) {
  const errors = validateMomentScript(D, script, moment);
  if (!errors.length) {
    return { type: 'approve', moments: [moment.key], payload: { valid: true } };
  }
  return {
    type: 'critique',
    moments: [moment.key],
    payload: { valid: false, errors }
  };
}
