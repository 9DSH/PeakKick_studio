import config from './behaviorConfig.js';
import { DEFAULT_MOTION_SETTINGS, normalizeMotionSettings } from './motion.js';
import { DEFAULT_INITIAL_SEQUENCE_SECONDS, MAX_PLAYER_SPEED, MAX_SECONDS, PASS_DEFAULTS, PRESS_DISTANCE, REPLAY_LIMIT } from './importer.js';

const source = (file) => `src/${file}`;

export const USED_BY = Object.freeze({
  'defenderFollow.eligibleRoles': [source('movementEngine.js'), source('motion.js')],
  'defenderFollow.triggerDistance': [source('movementEngine.js'), source('motion.js')],
  'defenderFollow.maxFollowersPerCarrier': [source('movementEngine.js'), source('motion.js')],
  'defenderFollow.reactionDelay': [source('motion.js')],
  'defenderFollow.followDuration': [source('motion.js')],
  'defenderFollow.releaseDistance': [source('motion.js')],
  'defenderFollow.cooldown': [source('motion.js')],
  'defenderFollow.followFraction': [source('motion.js')],
  'defenderFollow.handoff': [source('motion.js')],
  'cover.delay': [source('motion.js')],
  'cover.lanePosition': [source('motion.js')],
  'compact.lineShiftFactor': [source('motion.js')],
  'compact.lineSpacing': [source('motion.js')],
  'compact.widthCompression': [source('motion.js')],
  'recovery.returnTimeConstant': [source('motion.js')],
  'recovery.returnSpeedFraction': [source('motion.js')],
  'offsideLine.enabled': [source('motion.js')],
  'offsideLine.depthTolerance': [source('motion.js')],
  'setPiece.allowExtendedZone': [source('motion.js')],
  'setPiece.maxDefenders': [source('motion.js')],
  'setPiece.cornerDepth': [source('motion.js')],
  'reactionDelayByRole': [source('motion.js')],
  'supportRun.maxRunners': [source('movementEngine.js'), source('motion.js')],
  'supportRun.onlyZoneTarget': [source('movementEngine.js'), source('motion.js')],
  'supportRun.leadTime': [source('motion.js')],
  'motion.defenderFollowSeconds': [source('motion.js')],
  'motion.attackerCarrySeconds': [source('motion.js')],
  'motion.attackerReactionSeconds': [source('motion.js')],
  'motion.defenderAttractRadius': [source('motion.js')],
  'motion.attackerThreatRadius': [source('motion.js')],
  'motion.passMaxDistance': [source('motion.js')],
  'motion.maxSpeed': [source('motion.js')],
  'motion.idleWanderRadius': [source('motion.js')],
  'motion.roamRadius': [source('motion.js')],
  'motion.spinEnabled': [source('motion.js')],
  'motion.spinProbability': [source('motion.js')],
  'motion.spinMinDuration': [source('motion.js')],
  'motion.spinMaxDuration': [source('motion.js')],
  'motion.spinVfxIntensity': [source('motion.js')],
  'motion.spinSound': [source('motion.js')],
  'budget.idleSequenceSeconds': [source('importer.js'), source('App.jsx'), source('SidePanel.jsx')],
  'budget.idleMinimumShareSeconds': [source('importer.js'), source('App.jsx'), source('SidePanel.jsx')],
  'budget.initialPassCount': [source('importer.js'), source('App.jsx'), source('SidePanel.jsx')],
  'budget.idleForwardBlend': [source('importer.js'), source('App.jsx'), source('SidePanel.jsx')],
  'budget.idlePasses': [source('importer.js')],
  'budget.idleGap': [source('importer.js')],
  'budget.goalPasses': [source('importer.js')],
  'budget.dt': [source('importer.js')],
  'budget.MAX_SECONDS': [source('importer.js')]
});

const behavior = (key) => config[key];
const motion = (D) => normalizeMotionSettings(D?.meta || {});

function rule(id, area, title, description, getParams, implementedIn, status, parameterKeys = []) {
  const consumedBy = [...new Set(parameterKeys.flatMap((key) => USED_BY[key] || []))];
  return { id, area, title, description, params: getParams, implementedIn, status, consumedBy };
}

export const RULES = [
  rule('O1', 'Orientation', 'Attack direction', 'Team attack direction is derived from the keyframe half orientation.', () => ({ source: 'keyframe.sw', helper: 'attackDir' }), ['orientation.js'], 'active'),
  rule('O2', 'Orientation', 'Camera half semantics', 'The camera field names a physical half; full-pitch moments use field="full".', () => ({ fields: ['home', 'away', 'full'] }), ['orientation.js', 'engine.js'], 'active'),
  rule('O3', 'Orientation', 'Half-time switch', 'Second-half orientation is normalized at the half-time transition.', () => ({ transition: 'H2', source: 'frame.sw' }), ['orientation.js', 'importer.js'], 'active'),
  rule('Z1', 'Zones', 'Role envelopes', 'Each role is assigned an own-half depth and width envelope.', () => ({ roles: config.roleZones }), ['behaviorConfig.js', 'roleZones.js'], 'active'),
  rule('Z2', 'Zones', 'Formation anchors', 'Formation slots define the default role anchor for each player.', () => ({ formations: 'D.teams[team].formation' }), ['simulation.js', 'roleZones.js'], 'active'),
  rule('Z3', 'Zones', 'Projection', 'Non-manual simulation targets are projected into their role envelope.', () => ({ operation: 'projectIntoZone' }), ['roleZones.js', 'movementEngine.js', 'motion.js'], 'active'),
  rule('Z4', 'Zones', 'Manual exemption', 'Manual player positions remain authoritative and are excluded from zone projection.', () => ({ manualField: 'keyframe.manual.players' }), ['engine.js', 'motion.js', 'movementEngine.js'], 'active'),
  rule('G1', 'Generation', 'Lineup import', 'Imported roster roles and formation rows seed the replay.', () => ({ positionFacts: 'PitchAPI lineup' }), ['importer.js', 'lineupLayout.js'], 'active'),
  rule('G2', 'Generation', 'Event choreography', 'Importer frames describe movement around API events.', () => ({ pressDistance: PRESS_DISTANCE }), ['importer.js'], 'partial'),
  rule('G3', 'Generation', 'Preset choreography', 'Narration and event presets supply participant positions.', () => ({ available: 'PRESETS' }), ['presets.js', 'narrationMerge.js'], 'active'),
  rule('G4', 'Generation', 'Movement pass', 'Keyframe positions are passed through the movement engine once.', () => ({ maxSpeed: config.maxSpeed }), ['movementEngine.js', 'importer.js'], 'partial'),
  rule('G5', 'Generation', 'Ball possession', 'Possession and ball flight are baked between keyframes.', () => ({ interpolation: '30 Hz' }), ['motion.js', 'engine.js'], 'active'),
  rule('G6', 'Generation', 'Official match events', 'Goals, cards, substitutions, minutes and score remain sourced from import data.', () => ({ facts: ['goals', 'cards', 'subs', 'minutes', 'score'] }), ['importer.js'], 'active'),
  rule('G7', 'Generation', 'Formation reset', 'Reset keyframes place players on their formation slots.', () => ({ instant: true }), ['simulation.js', 'movementEngine.js'], 'partial'),
  rule('G8', 'Generation', 'Replay budget', 'Generated frames are fitted under the configured replay cap.', () => ({ maxSeconds: MAX_SECONDS, replayLimit: REPLAY_LIMIT, passes: PASS_DEFAULTS }), ['importer.js', 'narrationMerge.js'], 'partial', ['budget.MAX_SECONDS', 'budget.goalPasses', 'budget.dt']),
  rule('M1', 'Engine', 'Free-player movement', 'Baked free-player tracks follow scripted positions and ball-side zone anchors.', () => ({ sampleRate: 30, maxSpeed: motion(null).maxSpeed }), ['motion.js'], 'partial', ['motion.maxSpeed']),
  rule('M2', 'Engine', 'Pinned targets', 'Actors, holders, preset participants and substitution players retain scripted targets.', () => ({ pinnedBy: ['actor', 'hold', 'preset', 'substitution'] }), ['motion.js'], 'partial'),
  rule('M3', 'Engine', 'Speed bounds', 'Outfield and goalkeeper movement use separate speed limits.', () => ({ outfield: config.maxSpeed.outfield, GK: config.maxSpeed.GK }), ['behaviorConfig.js', 'movementEngine.js', 'motion.js'], 'active'),
  rule('M4', 'Engine', 'Defender follow', 'Nearest eligible defenders can follow the ball carrier.', () => ({ settings: behavior('defenderFollow') }), ['movementEngine.js'], 'partial', Object.keys(config.defenderFollow).map((key) => `defenderFollow.${key}`)),
  rule('M5', 'Engine', 'Cover and compact', 'Cover and compact line movement use the configured lane and line-shape values.', () => ({ cover: behavior('cover'), compact: behavior('compact') }), ['motion.js', 'behaviorConfig.js'], 'active', ['cover.delay', 'cover.lanePosition', 'compact.lineShiftFactor', 'compact.lineSpacing', 'compact.widthCompression']),
  rule('M6', 'Engine', 'Support runs', 'Pass-frame support runners use configured limits and lead time.', () => ({ settings: behavior('supportRun') }), ['motion.js', 'movementEngine.js'], 'active', ['supportRun.maxRunners', 'supportRun.onlyZoneTarget', 'supportRun.leadTime']),
  rule('M7', 'Engine', 'Recovery', 'Recovery speed and time constant shape return-to-role movement.', () => ({ settings: behavior('recovery') }), ['motion.js', 'behaviorConfig.js'], 'active', ['recovery.returnTimeConstant', 'recovery.returnSpeedFraction']),
  rule('M8', 'Engine', 'Determinism', 'Motion tracks use seeded generation and content-aware segment caches.', () => ({ random: 'mulberry32', cache: 'segment content hash' }), ['motion.js'], 'active'),
  rule('P1', 'Playback', 'Baked sampling', 'Playback samples deterministic 30 Hz player and ball tracks.', () => ({ hz: 30 }), ['motion.js', 'engine.js'], 'active'),
  rule('P2', 'Playback', 'Track interpolation', 'Positions are interpolated between adjacent baked samples.', () => ({ interpolation: 'linear' }), ['motion.js'], 'active'),
  rule('P3', 'Playback', 'Editor keyframe view', 'Edit mode renders stored positions rather than baked positions.', () => ({ mode: 'kf' }), ['engine.js', 'Board.jsx'], 'active'),
  rule('P4', 'Playback', 'Ball attachment', 'The ball follows the baked holder with camera-aware offsets.', () => ({ holdOffset: true }), ['engine.js', 'motion.js'], 'active'),
  rule('P5', 'Playback', 'Camera visibility', 'Players are culled against the selected camera view.', () => ({ visibility: 'camera half or full' }), ['engine.js', 'orientation.js'], 'partial'),
  rule('P6', 'Playback', 'Substitution rendering', 'Substitution runners and goalkeeper changes use separate render paths.', () => ({ duration: 2.4 }), ['engine.js'], 'active'),
  rule('P7', 'Playback', 'Track tail', 'The final track is held after the last keyframe.', () => ({ tail: 'hold final sample' }), ['motion.js', 'engine.js'], 'active'),
  rule('P8', 'Playback', 'Render recovery', 'Canvas errors are reported and the animation frame is rescheduled.', () => ({ throttleMs: 2000 }), ['Board.jsx', 'engine.js'], 'active'),
  rule('B1', 'Behaviours', 'Press', 'Defender press reads role-specific reaction delay and trigger limits.', () => ({ triggerDistance: behavior('defenderFollow').triggerDistance, reactionDelayByRole: behavior('reactionDelayByRole') }), ['movementEngine.js', 'motion.js', 'behaviorConfig.js'], 'active', ['defenderFollow.triggerDistance', 'defenderFollow.reactionDelay', 'reactionDelayByRole']),
  rule('B2', 'Behaviours', 'Cover', 'The second defender covers the receiver lane using the configured delay and lane position.', () => ({ settings: behavior('cover') }), ['motion.js', 'behaviorConfig.js'], 'active', ['cover.delay', 'cover.lanePosition']),
  rule('B3', 'Behaviours', 'Compact', 'Unassigned defenders shift and compress toward the ball side.', () => ({ settings: behavior('compact') }), ['motion.js', 'behaviorConfig.js'], 'active', ['compact.lineShiftFactor', 'compact.lineSpacing', 'compact.widthCompression']),
  rule('B4', 'Behaviours', 'Recovery', 'Non-scripted players recover to role anchors at configured speed.', () => ({ settings: behavior('recovery') }), ['motion.js', 'behaviorConfig.js'], 'active', ['recovery.returnTimeConstant', 'recovery.returnSpeedFraction']),
  rule('B5', 'Behaviours', 'Follow', 'Defender follow consumes role, delay, duration, release, cooldown, fraction and handoff settings.', () => ({ settings: behavior('defenderFollow') }), ['motion.js', 'movementEngine.js', 'behaviorConfig.js'], 'active', Object.keys(config.defenderFollow).map((key) => `defenderFollow.${key}`)),
  rule('B6', 'Behaviours', 'Support run', 'Pass support runs are limited and led into the zone using the configured lead time.', () => ({ settings: behavior('supportRun') }), ['motion.js', 'movementEngine.js', 'behaviorConfig.js'], 'active', ['supportRun.maxRunners', 'supportRun.onlyZoneTarget', 'supportRun.leadTime']),
  rule('B7', 'Behaviours', 'Dribble', 'A threatened carrier advances through a deterministic carry window before scripted pass/spin resolution.', () => ({ carrySeconds: motion({}).attackerCarrySeconds, threatRadius: motion({}).attackerThreatRadius }), ['motion.js'], 'partial', ['motion.attackerCarrySeconds', 'motion.attackerThreatRadius']),
  rule('B8', 'Behaviours', 'Spin', 'Spin timing and probability are read from live motion settings.', (D) => ({ enabled: motion(D).spinEnabled, probability: motion(D).spinProbability, minSeconds: motion(D).spinMinDuration, maxSeconds: motion(D).spinMaxDuration }), ['motion.js'], 'active', ['motion.spinEnabled', 'motion.spinProbability', 'motion.spinMinDuration', 'motion.spinMaxDuration', 'motion.spinSound']),
  rule('B9', 'Behaviours', 'Offside', 'When enabled, attacking targets are held behind the configured defensive line.', () => ({ settings: behavior('offsideLine') }), ['motion.js', 'behaviorConfig.js'], 'active', ['offsideLine.enabled', 'offsideLine.depthTolerance']),
  rule('S1', 'Budget', 'Opening and idle sequences', 'Each half starts with a full-view lineup frame and a configurable multi-pass sequence; full-view idle frames blend both forward lines toward opposing defenders.', (D) => ({ initialPassCount: D?.meta?.initialPassCount ?? 3, idlePasses: PASS_DEFAULTS.idlePasses, idleGap: PASS_DEFAULTS.idleGap, sequenceSeconds: D?.meta?.idleSequenceSeconds ?? DEFAULT_INITIAL_SEQUENCE_SECONDS, minimumShareSeconds: D?.meta?.idleMinimumShareSeconds ?? 0.5, forwardBlend: D?.meta?.idleForwardBlend ?? 0.65 }), ['importer.js', 'App.jsx', 'SidePanel.jsx'], 'active', ['budget.idlePasses', 'budget.idleGap', 'budget.idleSequenceSeconds', 'budget.idleMinimumShareSeconds', 'budget.initialPassCount', 'budget.idleForwardBlend'])
];

export function liveRuleParams(ruleEntry, D) {
  return typeof ruleEntry.params === 'function' ? ruleEntry.params(D) : ruleEntry.params;
}

export function getSettingAudit(D) {
  const motionSettings = normalizeMotionSettings(D?.meta || {});
  const getValue = (key) => {
    const [group, ...path] = key.split('.');
    if (group === 'budget') {
      const values = {
        idleSequenceSeconds: D?.meta?.idleSequenceSeconds ?? DEFAULT_INITIAL_SEQUENCE_SECONDS,
        idleMinimumShareSeconds: D?.meta?.idleMinimumShareSeconds ?? 0.5,
        initialPassCount: D?.meta?.initialPassCount ?? 3,
        idleForwardBlend: D?.meta?.idleForwardBlend ?? 0.65,
        idlePasses: PASS_DEFAULTS.idlePasses,
        idleGap: PASS_DEFAULTS.idleGap,
        goalPasses: PASS_DEFAULTS.goalPasses,
        dt: PASS_DEFAULTS.dt,
        MAX_SECONDS
      };
      return values[path[0]];
    }
    let value = group === 'motion' ? motionSettings : config;
    for (const part of group === 'motion' ? path : [group, ...path]) value = value?.[part];
    return value;
  };
  return Object.entries(USED_BY)
    .filter(([, consumers]) => consumers.length === 0)
    .map(([key]) => ({ key, value: getValue(key), consumedBy: [] }));
}

export { DEFAULT_MOTION_SETTINGS, DEFAULT_INITIAL_SEQUENCE_SECONDS, MAX_PLAYER_SPEED, MAX_SECONDS, PASS_DEFAULTS, REPLAY_LIMIT };
