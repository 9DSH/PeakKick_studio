const freezeDeep = (value) => {
  if (!value || typeof value !== 'object') return value;
  Object.values(value).forEach(freezeDeep);
  return Object.freeze(value);
};

export const matchRules = {
  rulesVersion: 2,
  ai: {
    model: 'gpt-4.1-mini',
    maxCalls: 12,
    rangeCalls: [1, 60],
    maxRevisionRounds: 2,
    rangeRevisionRounds: [0, 5],
    maxTotalTokens: 60000,
    rangeTotalTokens: [5000, 400000],
    batchSize: 8,
    llmMomentTypes: ['event', 'penalty', 'card:red', 'narrated'],
    temperature: 0.4
  },
  turnover: {
    reachRadius: 1.8,
    baseSuccess: 0.35,
    cooldownSeconds: 3,
    nearMissRecoverSeconds: 1.2,
    protect: ['goalBuildUp', 'penalty']
  },
  learning: {
    maxStoredRuns: 20,
    maxExemplarsPerType: 2,
    maxLessons: 12,
    exemplarTokenBudget: 400,
    maxStoreBytes: 2000000
  },
  tailSeconds: 1.2,
  overlays: {
    popup: {
      minSeconds: 1,
      logoIn: 0.18,
      logoHold: 0.22,
      contentIn: 0.28,
      exit: 0.32
    },
    stinger: { enabled: true, duration: 1.4, logoSize: 460, colorA: '#00e5ff', colorB: '#0c1115' },
    notifications: {
      enabled: true, duration: 2.5, width: 720, height: 100, y: 298,
      accent: { substitution: '#22d3ee' },
      fontSize: 23, animation: 'slideFade',
      fields: { avatar: true, name: true, number: true, minute: true }
    },
    summary: {
      enabled: true, seconds: 5, blur: 18, panelSize: 0.78, logoSize: 220
    },
    goalPopup: {
      enabled: true, delay: 1, duration: 2, cardSize: 1, x: 540, y: 960, logoSize: 220
    },
    cardPopup: { enabled: true, duration: 4, size: 1 }, // Card pop-up attached to the booked player.
    channelLogo: '/PeakKick_logo.png'
  },
  replayLimit: { enabled: false, seconds: 60 }, // Optional cap; disabled means retain every moment.
  goals: {
    types: ['openPlay', 'penalty', 'ownGoal', 'freeKick', 'corner', 'header', 'longShot'],
    presetByType: {
      penalty: 'penalty',
      freeKick: 'freeKick',
      corner: 'corner',
      longShot: 'longShot',
      openPlay: ['buildUp', 'counter'],
      header: ['corner', 'buildUp'],
      ownGoal: ['buildUp']
    },
    minPassesBeforeShot: {
      openPlay: 3, header: 3, ownGoal: 0, penalty: 0, freeKick: 0, corner: 0, longShot: 0
    },
    attackers: [2, 8],
    defenders: [2, 8],
    cameraMargin: 2.5
  },
  celebration: { // Scorer and teammates gather in one corner of the defender's half after a goal.
    teammates: 4,       // teammates who join the scorer (the scorer is extra)
    cornerInset: 2.5,   // m inside the touchline/goal line where the group gathers
    ringRadius: 3.2,    // m from the corner point to the teammates (keeps >= spacing.minDistance)
    moveFrames: 2,      // fixed keyframes used to run into the celebration group
    stepSeconds: 0.25,  // keyframe spacing while running to the corner (<= timeline.maxKeyframeGapSeconds)
    holdFrames: 1,      // keyframes spent standing in the corner
    speedFactor: 0.9    // share of the role's top speed used for the run
  },
  timeline: {
    maxKeyframeGapSeconds: 1, // Target and hard maximum gap between match keyframes.
    quietPassGapSeconds: 0.8,
    quietPassesMin: 2,
    quietPassesMax: 5,
    // Presentation-only exceptions: HT hold, FT frame, and popup/summary holds.
    allowedGapExceptions: ['HT hold frame', 'FT frame', 'held presentation holds'],
    secondsPerMatchMinute: 1, // Removed from timeline placement; retained only as a compatibility value.
    halfTimeBreakSeconds: 0.5, // Small separation between the half-time marker and second-half kickoff.
    betweenMomentsSeconds: 0.05, // Preserved transition when selected moments are compacted.
    replayTailSeconds: 1.2 // Playback tail after full time; also reserved by the 60-second limit.
  },
  seed: 1, // Stable random seed keeps generated movement reproducible.
  tickSeconds: 0.1, // Simulation tick used when keyframes have no elapsed time.
  reaction: { enterRadius: 6, exitRadius: 10, delaySeconds: 0.35 }, // Defenders engage, release with hysteresis, then wait before pressing.
  leash: { CB: 12, FB: 18, WB: 22, DM: 16, CM: 20, WM: 22, AM: 22, W: 24, SS: 20, ST: 20, GK: 6 }, // Maximum role-specific distance from the shifting home anchor.
  defending: { pressers: 1, coverers: 1, lineGap: 12, compactness: 0.35, coverOffset: 5, coverDepth: 4 }, // Commit counts, defensive-line shape, and cover position offsets.
  attacking: { supportRunners: 2, passChoice: 'bestOpen', maxHoldSeconds: 3, forcedPassTarget: 'closest', forcedPassMinDistance: 4, passWeights: { forwardProgress: 0.5, openSpace: 0.35, laneClearance: 0.15 }, openSpaceCap: 20, laneClearanceCap: 10, pressureDistance: 3, dribbleSpeed: 5, supportDepth: 8, supportDepthRatio: 0.35, supportLaneOffset: 2 }, // Pass scoring, pressure, carry speed, runner depth, and lane spacing.
  goalkeeper: { lineRatio: 0.08 }, // Keeper's depth along the ball-to-goal line as a fraction of ball depth.
  idle: { radius: 1.5, periodSeconds: 3 }, // Small deterministic movement around a player's home anchor.
  speed: { outfield: 8, goalkeeper: 5, acceleration: 4 }, // Maximum speeds and acceleration in metres per second.
  spacing: { minDistance: 1.5 }, // Minimum separation maintained between active players.
  ball: { passSpeed: 18, shotSpeed: 28, freeBallMaxSeconds: 1.5 }, // Flight speeds and free-ball continuity limits.
  playback: { sampleRate: 30 }, // Samples per second for interpolated replay tracks.
  quietPhase: { minSeconds: 0, maxSeconds: 1 }, // Deprecated idle window bounds; quiet moments use timeline pass gaps.
  offside: { enabled: true, depthTolerance: 2 }, // Keep support runs behind the ball and second-last defender.
  roleOverrides: { // Optional role-specific replacements for reaction, speed, and idle settings.
    reaction: {},
    speed: {},
    idle: {}
  },
  zones: { // Team-frame movement envelopes; each role target is projected into its configured bounds.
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
  const nonNegative = (path, value) => {
    if (!Number.isFinite(value) || value < 0) errors.push(`${path} must be a non-negative number`);
  };
  nonNegative('tailSeconds', rules.tailSeconds);
  nonNegative('replayLimit.seconds', rules.replayLimit?.seconds);
  nonNegative('timeline.halfTimeBreakSeconds', rules.timeline?.halfTimeBreakSeconds);
  nonNegative('timeline.betweenMomentsSeconds', rules.timeline?.betweenMomentsSeconds);
  nonNegative('timeline.replayTailSeconds', rules.timeline?.replayTailSeconds);
  nonNegative('timeline.maxKeyframeGapSeconds', rules.timeline?.maxKeyframeGapSeconds);
  nonNegative('timeline.quietPassGapSeconds', rules.timeline?.quietPassGapSeconds);
  if (!Number.isInteger(rules.timeline?.quietPassesMin) || rules.timeline.quietPassesMin < 1 ||
      !Number.isInteger(rules.timeline?.quietPassesMax) || rules.timeline.quietPassesMax < rules.timeline.quietPassesMin) {
    errors.push('timeline quiet pass bounds must be ordered positive integers');
  }
  if (!Number.isFinite(rules.timeline?.secondsPerMatchMinute) ||
      rules.timeline.secondsPerMatchMinute <= 0) {
    errors.push('timeline.secondsPerMatchMinute must be a positive number');
  }
  if (!Number.isFinite(rules.tickSeconds) || rules.tickSeconds <= 0) {
    errors.push('tickSeconds must be a positive number');
  }
  nonNegative('reaction.enterRadius', rules.reaction?.enterRadius);
  nonNegative('reaction.exitRadius', rules.reaction?.exitRadius);
  nonNegative('reaction.delaySeconds', rules.reaction?.delaySeconds);
  nonNegative('idle.radius', rules.idle?.radius);
  if (!Number.isFinite(rules.idle?.periodSeconds) || rules.idle.periodSeconds <= 0) {
    errors.push('idle.periodSeconds must be a positive number');
  }
  nonNegative('speed.outfield', rules.speed?.outfield);
  nonNegative('speed.goalkeeper', rules.speed?.goalkeeper);
  nonNegative('speed.acceleration', rules.speed?.acceleration);
  nonNegative('spacing.minDistance', rules.spacing?.minDistance);
  nonNegative('ball.passSpeed', rules.ball?.passSpeed);
  nonNegative('ball.shotSpeed', rules.ball?.shotSpeed);
  nonNegative('ball.freeBallMaxSeconds', rules.ball?.freeBallMaxSeconds);
  nonNegative('turnover.reachRadius', rules.turnover?.reachRadius);
  nonNegative('turnover.baseSuccess', rules.turnover?.baseSuccess);
  nonNegative('turnover.cooldownSeconds', rules.turnover?.cooldownSeconds);
  nonNegative('turnover.nearMissRecoverSeconds', rules.turnover?.nearMissRecoverSeconds);
  if (rules.turnover?.baseSuccess > 1) errors.push('turnover.baseSuccess must be between zero and one');
  if (!Number.isInteger(rules.ai?.maxCalls) || rules.ai.maxCalls < 1 ||
      !Array.isArray(rules.ai?.rangeCalls) || rules.ai.maxCalls < rules.ai.rangeCalls[0] ||
      rules.ai.maxCalls > rules.ai.rangeCalls[1]) {
    errors.push('ai.maxCalls must be within ai.rangeCalls');
  }
  if (!Number.isInteger(rules.playback?.sampleRate) || rules.playback.sampleRate <= 0) {
    errors.push('playback.sampleRate must be a positive integer');
  }
  nonNegative('attacking.pressureDistance', rules.attacking?.pressureDistance);
  nonNegative('attacking.dribbleSpeed', rules.attacking?.dribbleSpeed);
  nonNegative('attacking.maxHoldSeconds', rules.attacking?.maxHoldSeconds);
  nonNegative('attacking.forcedPassMinDistance', rules.attacking?.forcedPassMinDistance);
  nonNegative('defending.lineGap', rules.defending?.lineGap);
  nonNegative('defending.compactness', rules.defending?.compactness);
  nonNegative('defending.coverOffset', rules.defending?.coverOffset);
  nonNegative('defending.coverDepth', rules.defending?.coverDepth);
  nonNegative('offside.depthTolerance', rules.offside?.depthTolerance);
  nonNegative('attacking.supportDepth', rules.attacking?.supportDepth);
  nonNegative('attacking.supportDepthRatio', rules.attacking?.supportDepthRatio);
  nonNegative('attacking.supportLaneOffset', rules.attacking?.supportLaneOffset);
  nonNegative('attacking.openSpaceCap', rules.attacking?.openSpaceCap);
  nonNegative('attacking.laneClearanceCap', rules.attacking?.laneClearanceCap);
  nonNegative('goalkeeper.lineRatio', rules.goalkeeper?.lineRatio);
  nonNegative('quietPhase.minSeconds', rules.quietPhase?.minSeconds);
  nonNegative('quietPhase.maxSeconds', rules.quietPhase?.maxSeconds);
  ['pressers', 'coverers'].forEach((key) => {
    if (!Number.isInteger(rules.defending?.[key]) || rules.defending[key] < 0) {
      errors.push(`defending.${key} must be a non-negative integer`);
    }
  });
  if (!Number.isInteger(rules.attacking?.supportRunners) || rules.attacking.supportRunners < 0) {
    errors.push('attacking.supportRunners must be a non-negative integer');
  }
  if (!['bestOpen', 'closest'].includes(rules.attacking?.passChoice)) {
    errors.push("attacking.passChoice must be 'bestOpen' or 'closest'");
  }
  if (typeof rules.replayLimit?.enabled !== 'boolean') errors.push('replayLimit.enabled must be a boolean');
  if (typeof rules.offside?.enabled !== 'boolean') errors.push('offside.enabled must be a boolean');
  if (!Number.isInteger(rules.seed)) errors.push('seed must be an integer');
  if (!rules.director?.model) errors.push('director.model is required');
  if (typeof rules.director?.notes !== 'string') errors.push('director.notes must be a string');
  if (!Array.isArray(rules.goals?.types) ||
      rules.goals.types.some((type) => typeof type !== 'string')) {
    errors.push('goals.types must be an array of strings');
  }
  ['attackers', 'defenders'].forEach((key) => {
    const range = rules.goals?.[key];
    if (!Array.isArray(range) || range.length !== 2 ||
        !range.every((value) => Number.isInteger(value) && value >= 0) ||
        range[0] > range[1]) {
      errors.push(`goals.${key} must be an ordered integer range`);
    }
  });
  nonNegative('goals.cameraMargin', rules.goals?.cameraMargin);
  if (rules.quietPhase?.minSeconds > rules.quietPhase?.maxSeconds) {
    errors.push('quietPhase.maxSeconds must be greater than or equal to minSeconds');
  }
  if (rules.reaction?.exitRadius < rules.reaction?.enterRadius) {
    errors.push('reaction.exitRadius must be greater than or equal to reaction.enterRadius');
  }
  if (rules.defending?.compactness > 1) {
    errors.push('defending.compactness must be between zero and one');
  }
  if (rules.attacking?.supportDepthRatio > 1 || rules.goalkeeper?.lineRatio > 1) {
    errors.push('attacking.supportDepthRatio and goalkeeper.lineRatio must be between zero and one');
  }
  const passWeights = rules.attacking?.passWeights;
  if (!passWeights || !['forwardProgress', 'openSpace', 'laneClearance']
    .every((key) => Number.isFinite(passWeights[key]) && passWeights[key] >= 0) ||
      Math.abs(Object.values(passWeights || {}).reduce((sum, weight) => sum + weight, 0) - 1) > 1e-6) {
    errors.push('attacking.passWeights must be non-negative values summing to one');
  }
  Object.entries(rules.leash || {}).forEach(([role, value]) => {
    nonNegative(`leash.${role}`, value);
  });
  const validateOverrides = (group, validate) => {
    if (group == null) return;
    if (typeof group !== 'object' || Array.isArray(group)) {
      errors.push('roleOverrides groups must be objects');
      return;
    }
    Object.entries(group).forEach(([role, values]) => {
      if (!values || typeof values !== 'object' || Array.isArray(values)) {
        errors.push(`roleOverrides.${role} must be an object`);
        return;
      }
      validate(role, values);
    });
  };
  validateOverrides(rules.roleOverrides?.reaction, (role, values) => {
    ['enterRadius', 'exitRadius', 'delaySeconds'].forEach((key) => {
      if (key in values) nonNegative(`roleOverrides.reaction.${role}.${key}`, values[key]);
    });
    if (values.exitRadius < values.enterRadius) {
      errors.push(`roleOverrides.reaction.${role}.exitRadius must be greater than or equal to enterRadius`);
    }
  });
  validateOverrides(rules.roleOverrides?.speed, (role, values) => {
    ['value', 'acceleration'].forEach((key) => {
      if (key in values) nonNegative(`roleOverrides.speed.${role}.${key}`, values[key]);
    });
  });
  validateOverrides(rules.roleOverrides?.idle, (role, values) => {
    if ('radius' in values) nonNegative(`roleOverrides.idle.${role}.radius`, values.radius);
    if ('periodSeconds' in values &&
        (!Number.isFinite(values.periodSeconds) || values.periodSeconds <= 0)) {
      errors.push(`roleOverrides.idle.${role}.periodSeconds must be a positive number`);
    }
  });
  if (!rules.zones || typeof rules.zones !== 'object') errors.push('zones must be an object');
  Object.entries(rules.zones || {}).forEach(([role, zone]) => {
    [['d', zone?.d], ['u', zone?.u], ['uGlobal', zone?.uGlobal]].forEach(([name, range]) => {
      if (!Array.isArray(range)) return;
      if (range.length !== 2 || !range.every(Number.isFinite) || range[0] > range[1]) {
        errors.push(`zones.${role}.${name} must be an ordered pair of numbers`);
      }
    });
  });

  nonNegative('celebration.cornerInset', rules.celebration?.cornerInset);
  nonNegative('celebration.ringRadius', rules.celebration?.ringRadius);
  nonNegative('celebration.stepSeconds', rules.celebration?.stepSeconds);
  if (!Number.isInteger(rules.celebration?.moveFrames) || rules.celebration.moveFrames < 1) {
    errors.push('celebration.moveFrames must be a positive integer');
  }
  if (!Number.isInteger(rules.celebration?.teammates) || rules.celebration.teammates < 0) {
    errors.push('celebration.teammates must be a non-negative integer');
  }
  if (!Number.isInteger(rules.celebration?.holdFrames) || rules.celebration.holdFrames < 0) {
    errors.push('celebration.holdFrames must be a non-negative integer');
  }
  if (!(rules.celebration?.speedFactor > 0 && rules.celebration.speedFactor <= 1)) {
    errors.push('celebration.speedFactor must be between 0 and 1');
  }
  if (rules.celebration?.stepSeconds > rules.timeline?.maxKeyframeGapSeconds) {
    errors.push('celebration.stepSeconds must not exceed timeline.maxKeyframeGapSeconds');
  }
  if (rules.celebration?.ringRadius * 0.5 < rules.spacing?.minDistance) {
    errors.push('celebration.ringRadius is too small to keep spacing.minDistance between players');
  }
  if (errors.length) throw new Error(`Invalid match rules:\n- ${errors.join('\n- ')}`);
  return rules;
}

export function roleReactionRadius(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.reaction[key]?.enterRadius
    ?? matchRules.reaction.enterRadius;
}

export function roleReactionExitRadius(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.reaction[key]?.exitRadius
    ?? matchRules.reaction.exitRadius;
}

export function roleReactionDelay(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.reaction[key]?.delaySeconds
    ?? matchRules.reaction.delaySeconds;
}

export function roleSpeed(role) {
  const key = String(role || '').toUpperCase();
  return key === 'GK'
    ? matchRules.roleOverrides.speed[key]?.value ?? matchRules.speed.goalkeeper
    : matchRules.roleOverrides.speed[key]?.value ?? matchRules.speed.outfield;
}

export function roleAcceleration(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.speed[key]?.acceleration
    ?? matchRules.speed.acceleration;
}

export function roleIdleRadius(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.idle[key]?.radius ?? matchRules.idle.radius;
}

export function roleIdlePeriodSeconds(role) {
  const key = String(role || '').toUpperCase();
  return matchRules.roleOverrides.idle[key]?.periodSeconds ?? matchRules.idle.periodSeconds;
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
  const trace = kf.engineTargets?.[id];
  if (kf.engineTurnover?.defenderId === id) {
    return {
      rule: kf.engineTurnover.kind === 'success' ? 'turnover' : 'challenging',
      reason: kf.engineTurnover.kind === 'success'
        ? 'turnover success; possession transferred to this defender'
        : `challenging ${kf.hold || 'the ball'}: near-miss recovery active`,
      target: kf.engineTurnover.target || point
    };
  }
  if (trace) return { rule: trace.rule, reason: trace.reason, target: trace.target };
  if (kf.hidden?.includes(id) || kf.manual?.players?.includes(id)) {
    return { rule: 'fixed', reason: kf.hidden?.includes(id) ? 'hidden or off pitch' : 'locked by a manual edit' };
  }
  if (kf.actor === id) return { rule: 'scripted', reason: 'this player is carrying a director or preset action' };
  if (kf.hold === id) return { rule: 'carry', reason: 'this player has the ball and is moving toward goal' };
  if (kf.hold) {
    const holderTeam = kf.hold[0];
    const holderIndex = Number(kf.hold.slice(1));
    const holderPoint = kf[holderTeam]?.[holderIndex];
    if (holderTeam === team && holderPoint && point) {
      const distance = Math.hypot(point[0] - holderPoint[0], point[1] - holderPoint[1]);
      if (distance <= roleLeash(role)) {
        return { rule: 'support', reason: `supporting ${kf.hold}; ${distance.toFixed(1)} m away` };
      }
    }
    if (holderTeam !== team && point) {
      const holderPoint = kf[holderTeam]?.[holderIndex];
      if (holderPoint) {
        const distance = Math.hypot(point[0] - holderPoint[0], point[1] - holderPoint[1]);
        if (distance <= roleReactionExitRadius(role)) {
          return { rule: 'defending', reason: `within ${distance.toFixed(1)} m of ${kf.hold}` };
        }
      }
    }
  } else if (Array.isArray(kf.ball) && point) {
    const distance = Math.hypot(point[0] - kf.ball[0], point[1] - kf.ball[1]);
    if (distance <= roleReactionRadius(role)) {
      return { rule: 'pressing', reason: `closing on loose ball; ${distance.toFixed(1)} m away` };
    }
  }
  return { rule: 'idle', reason: `holding shape within the ${role} role zone` };
}

validateMatchRules(matchRules);
export default matchRules;