export const roleZones = Object.freeze({
  GK: Object.freeze({ d: [0.5, 5.5], u: [24.84, 43.16] }),
  CB: Object.freeze({ d: [8, 48], uSlotOffset: 12, uGlobal: [12, 56] }),
  FB: Object.freeze({ d: [12, 75], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 }),
  WB: Object.freeze({ d: [12, 75], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 }),
  DM: Object.freeze({ d: [20, 62], u: [14, 54] }),
  CM: Object.freeze({ d: [28, 72], uSlotOffset: 16 }),
  WM: Object.freeze({ d: [36, 82], uSlotOffset: 14 }),
  AM: Object.freeze({ d: [36, 82], uSlotOffset: 14 }),
  W: Object.freeze({ d: [42, 100], uLaneOffset: 10, uGlobal: [0, 68], flank: 26, flankRight: 42 }),
  SS: Object.freeze({ d: [48, 100], u: [16, 52] }),
  ST: Object.freeze({ d: [52, 103], u: [18, 50] })
});

export const maxSpeed = Object.freeze({ outfield: 8, GK: 5 });

export const defenderFollow = Object.freeze({
  eligibleRoles: Object.freeze(['CB', 'FB', 'WB', 'DM', 'CM', 'WM']),
  triggerDistance: 10,
  reactionDelay: 0.35,
  followDuration: 2.5,
  releaseDistance: 5,
  maxFollowersPerCarrier: 2,
  cooldown: 1.2,
  followFraction: 0.65,
  handoff: true
});

export const cover = Object.freeze({ delay: 0.2, lanePosition: 0.55 });
export const compact = Object.freeze({ lineShiftFactor: 0.35, lineSpacing: [8, 18], widthCompression: 0.08 });
export const supportRun = Object.freeze({ leadTime: 1, maxRunners: 2, onlyZoneTarget: true });
export const recovery = Object.freeze({ returnTimeConstant: 1.2, returnSpeedFraction: 0.75 });
export const offsideLine = Object.freeze({ enabled: false, depthTolerance: 2 });
export const reactionDelayByRole = Object.freeze({
  GK: 0.15, CB: 0.45, FB: 0.4, WB: 0.4, DM: 0.35, CM: 0.32, WM: 0.38, AM: 0.3, W: 0.42, SS: 0.3, ST: 0.35
});
export const setPiece = Object.freeze({ allowExtendedZone: false, maxDefenders: 2, cornerDepth: 100 });

export default Object.freeze({
  roleZones, maxSpeed, defenderFollow, cover, compact, supportRun, recovery,
  offsideLine, reactionDelayByRole, setPiece
});
