const freezeDeep = (value) => {
  if (!value || typeof value !== 'object') return value;
  Object.values(value).forEach(freezeDeep);
  return Object.freeze(value);
};

export const matchRules = {
  replayLimit: { enabled: false, seconds: 60 },
  seed: 1,
  tickSeconds: 0.1,
  reaction: { enterRadius: 6, exitRadius: 10, delaySeconds: 0.35 },
  leash: { CB: 12, FB: 18, WB: 22, DM: 16, CM: 20, WM: 22, AM: 22, W: 24, SS: 20, ST: 20, GK: 6 },
  defending: { pressers: 1, coverers: 1, lineGap: 12, compactness: 0.35 },
  attacking: { supportRunners: 2, passChoice: 'bestOpen', pressureDistance: 3, dribbleSpeed: 5 },
  idle: { radius: 1.5, periodSeconds: 3 },
  speed: { outfield: 8, goalkeeper: 5, acceleration: 4 },
  spacing: { minDistance: 1.5 },
  ball: { passSpeed: 18, shotSpeed: 28 },
  quietPhase: { minSeconds: 6, maxSeconds: 12 },
  roleOverrides: {
    reaction: {},
    speed: {},
    idle: {}
  },
  zones: {
    GK: { d: [0.5, 5.5], u: [24.84, 43.16] },
    CB: { d: [8, 48], uSlotOffset: 12, uGlobal: [12, 56] },
    FB: { d: [12, 75], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 },
    WB: { d: [12, 75], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 },
    DM: { d: [20, 62], u: [14, 54] },
    CM: { d: [28, 72], uSlotOffset: 16 },
    WM: { d: [36, 82], uSlotOffset: 14 },
    AM: { d: [36, 82], uSlotOffset: 14 },
    W: { d: [42, 100], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 },
    SS: { d: [48, 100], u: [16, 52] },
    ST: { d: [52, 103], u: [18, 50] }
  },
  director: {
    model: 'gpt-4.1-mini',
    notes: 'Write concise, legal football action sequences from active roster IDs. Never output coordinates or alter API-confirmed match facts.'
  }
};

freezeDeep(matchRules);

export function validateMatchRules(rules = matchRules) {
  const errors = [];
  const positive = (path, value) => {
    if (!Number.isFinite(value) || value < 0) errors.push(`${path} must be a non-negative number`);
  };
  positive('replayLimit.seconds', rules.replayLimit?.seconds);
  positive('tickSeconds', rules.tickSeconds);
  positive('reaction.enterRadius', rules.reaction?.enterRadius);
  positive('reaction.exitRadius', rules.reaction?.exitRadius);
  positive('reaction.delaySeconds', rules.reaction?.delaySeconds);
  positive('idle.radius', rules.idle?.radius);
  positive('idle.periodSeconds', rules.idle?.periodSeconds);
  positive('speed.outfield', rules.speed?.outfield);
  positive('speed.goalkeeper', rules.speed?.goalkeeper);
  positive('speed.acceleration', rules.speed?.acceleration);
  positive('spacing.minDistance', rules.spacing?.minDistance);
  positive('ball.passSpeed', rules.ball?.passSpeed);
  positive('ball.shotSpeed', rules.ball?.shotSpeed);
  if (!['bestOpen', 'closest'].includes(rules.attacking?.passChoice)) {
    errors.push("attacking.passChoice must be 'bestOpen' or 'closest'");
  }
  if (!rules.director?.model) errors.push('director.model is required');
  if (typeof rules.director?.notes !== 'string') errors.push('director.notes must be a string');
  if (rules.reaction?.exitRadius < rules.reaction?.enterRadius) {
    errors.push('reaction.exitRadius must be greater than or equal to reaction.enterRadius');
  }
  if (!rules.zones || typeof rules.zones !== 'object') errors.push('zones must be an object');
  if (errors.length) throw new Error(`Invalid match rules:\n- ${errors.join('\n- ')}`);
  return rules;
}

export function roleReactionRadius(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.reaction[key]?.enterRadius
    ?? matchRules.reaction.enterRadius;
}

export function roleSpeed(role) {
  const key = String(role || '').toUpperCase();
  return key === 'GK'
    ? matchRules.roleOverrides.speed[key]?.value ?? matchRules.speed.goalkeeper
    : matchRules.roleOverrides.speed[key]?.value ?? matchRules.speed.outfield;
}

export function roleIdleRadius(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.idle[key]?.radius ?? matchRules.idle.radius;
}

export function roleLeash(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.leash[key] ?? matchRules.leash.CM;
}

export function describePlayerRule(D, kf, id) {
  if (!D || !kf || !id) return { rule: 'idle', reason: 'no active player or frame' };
  const team = id[0], index = Number(id.slice(1));
  const player = D.teams?.[team]?.players?.[index];
  if (!player) return { rule: 'idle', reason: 'player is not on the roster' };
  const role = String(player.role || player.autoRole || 'CM').toUpperCase();
  const point = kf[team]?.[index];
  if (kf.hidden?.includes(id) || kf.manual?.players?.includes(id)) {
    return { rule: 'fixed', reason: kf.hidden?.includes(id) ? 'hidden or off pitch' : 'locked by a manual edit' };
  }
  if (kf.hold === id) return { rule: 'carry', reason: 'this player has the ball and is moving toward goal' };
  if (kf.hold) {
    const holderTeam = kf.hold[0];
    const holderIndex = Number(kf.hold.slice(1));
    const holderPoint = kf[holderTeam]?.[holderIndex];
    if (holderTeam === team && holderPoint && point) {
      const distance = Math.hypot(point[0] - holderPoint[0], point[1] - holderPoint[1]);
      if (distance <= 18) return { rule: 'support', reason: `supporting ${kf.hold}; ${distance.toFixed(1)} m away` };
    }
    if (holderTeam !== team && point) {
      const holderPoint = kf[holderTeam]?.[holderIndex];
      if (holderPoint) {
        const distance = Math.hypot(point[0] - holderPoint[0], point[1] - holderPoint[1]);
        if (distance <= roleReactionRadius(role) + roleLeash(role) * 0.25) {
          return { rule: 'defending', reason: `within ${distance.toFixed(1)} m of ${kf.hold}` };
        }
      }
    }
  }
  if (kf.actor === id) return { rule: 'scripted', reason: 'this player is carrying a director or preset action' };
  return { rule: 'idle', reason: `holding shape within the ${role} role zone` };
}

validateMatchRules(matchRules);
export default matchRules;
