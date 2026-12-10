import { bakeAllTracks } from './motion.js';
import { inView, view } from './engine.js';
import { isInZone, pointTeamFrame, zoneFor } from './roleZones.js';
import { getSettingAudit } from './simulationRules.js';

const TAIL_SECONDS = 1.2;
const MAX_SPEED = { outfield: 8, GK: 5 };
const EPSILON = 0.02;
const IDLE_DISTANCE_METRES = 2;
const IDLE_WINDOW_SECONDS = 2;

const addFailure = (rule, id, time, reason, extra = {}) => {
  rule.offenders.push({ id, time: +time.toFixed(2), reason, ...extra });
};

function framePinned(frame, id) {
  return frame.manual?.players?.includes(id) ||
    frame.actor === id || frame.hold === id ||
    frame.generated?.formationPinnedPlayers?.includes(id) ||
    frame.zoneExempt?.[id] === 'kickoff' ||
    frame.preset && (frame.preset.participants?.[id] != null || !frame.hidden?.includes(id)) ||
    frame.subs?.some((sub) => sub.o === id || sub.i === id) ||
    frame.htSubs?.some((sub) => sub.o === id || sub.i === id);
}

function isOnPitch(D, team, index, frame, point) {
  const player = D.teams?.[team]?.players?.[index];
  const id = `${team}${index}`;
  if (!player || player.join === 'never' || player.bench || frame?.hidden?.includes(id)) return false;
  return point?.[1] >= 0 && point?.[1] <= 105 && point?.[0] >= 0 && point?.[0] <= 68;
}

export function auditProject(D, { hz = 10 } = {}) {
  const safeHz = Number.isFinite(+hz) ? Math.max(1, Math.min(30, +hz)) : 10;
  const step = 1 / safeHz;
  const kfs = D?.kfs || [];
  const end = (kfs.at(-1)?.t || 0) + TAIL_SECONDS;
  const tracks = bakeAllTracks(D);
  const ids = ['A', 'B'].flatMap((team) =>
    (D.teams?.[team]?.players || []).map((_, index) => `${team}${index}`)
  );
  const sampleCache = new Map();
  const trackAt = (time) => {
    if (!tracks.length) return null;
    let index = 0;
    while (index < kfs.length - 2 && time >= kfs[index + 1].t) index++;
    return { index, track: tracks[index] };
  };
  const sample = (id, time) => {
    const key = `${id}:${time.toFixed(4)}`;
    if (sampleCache.has(key)) return sampleCache.get(key);
    const selection = trackAt(time);
    if (!selection?.track) return null;
    const { index, track } = selection;
    const t = Math.max(track.start, Math.min(track.end, time));
    const samples = id === 'ball' ? track.ball : track.players[id]?.samples;
    if (!samples?.length) return null;
    const elapsed = Math.max(0, t - track.start);
    let low = 0;
    while (low < track.sampleTimes.length - 2 && track.sampleTimes[low + 1] <= elapsed) low++;
    const high = Math.min(samples.length - 1, low + 1);
    const blend = (elapsed - track.sampleTimes[low]) /
      Math.max(1e-9, track.sampleTimes[Math.min(low + 1, track.sampleTimes.length - 1)] - track.sampleTimes[low]);
    const position = [
      samples[low][0] + (samples[high][0] - samples[low][0]) * blend,
      samples[low][1] + (samples[high][1] - samples[low][1]) * blend
    ];
    const result = { position, frame: kfs[index], nextFrame: kfs[index + 1], index };
    sampleCache.set(key, result);
    return result;
  };
  const rules = [
    { id: 'A-ZONES', title: 'Baked role-zone compliance', offenders: [] },
    { id: 'A-SPEED', title: 'Maximum speed', offenders: [] },
    { id: 'A-TELEPORTS', title: 'Track continuity / teleports', offenders: [] },
    { id: 'A-VISIBILITY', title: 'Actor and holder visibility', offenders: [] },
    { id: 'A-IDLE', title: 'Idle movement coverage', offenders: [] },
    { id: 'A-SUBS', title: 'Substitution render inputs', offenders: [] },
    { id: 'A-DEAD', title: 'Unwired settings', offenders: [] }
  ];
  const byId = Object.fromEntries(rules.map((rule) => [rule.id, rule]));
  const previous = new Map();
  const sampleTimes = new Set();
  for (let time = 0; time <= end + step / 2; time += step) sampleTimes.add(+time.toFixed(6));
  kfs.forEach((frame) => sampleTimes.add(+frame.t.toFixed(6)));
  sampleTimes.add(+end.toFixed(6));
  const orderedTimes = [...sampleTimes].sort((a, b) => a - b);
  for (const time of orderedTimes) {
    const state = trackAt(time);
    const frame = state?.track ? state.track.frame || kfs[state.index] : kfs[0];
    const nextFrame = state?.track ? kfs[state.index + 1] : kfs[0];
    for (const id of ids) {
      const current = sample(id, time);
      if (!current) continue;
      const team = id[0], index = +id.slice(1), player = D.teams[team].players[index];
      const point = current.position;
      const onPitch = isOnPitch(D, team, index, frame, point);
      const manual = framePinned(frame || {}, id) || framePinned(nextFrame || {}, id);
      if (onPitch && !manual && frame?.ph !== 'HT' && !frame?.zoneExempt?.[id]) {
        const zone = zoneFor(player, team, D.teams[team].formation, !!frame?.sw);
        const teamPoint = pointTeamFrame(team, point, !!frame?.sw);
        if (!isInZone(zone, teamPoint)) {
          addFailure(byId['A-ZONES'], id, time, 'outside role zone', { role: zone.role });
        }
      }
      const old = previous.get(id);
      const speedExempt = frame?.reset || frame?.instant || nextFrame?.reset || nextFrame?.instant ||
        frame?.ph === 'H2' || frame?.ph === 'HT';
      if (old && !speedExempt) {
        const distance = Math.hypot(point[0] - old.position[0], point[1] - old.position[1]);
        const speed = distance / Math.max(1e-6, time - old.time);
        const limit = String(player.role || '').toUpperCase() === 'GK' ? MAX_SPEED.GK : MAX_SPEED.outfield;
        if (speed > limit + EPSILON) {
          addFailure(byId['A-SPEED'], id, time, 'per-tick speed limit exceeded', { speed: +speed.toFixed(2), limit });
          addFailure(byId['A-TELEPORTS'], id, time, 'sample discontinuity exceeds speed bound', { speed: +speed.toFixed(2), limit });
        }
      }
      previous.set(id, { position: point, time });
    }

    for (const frameAtTime of [frame]) {
      if (!frameAtTime || frameAtTime.field === 'full') continue;
      for (const id of new Set([frameAtTime.actor, frameAtTime.hold].filter(Boolean))) {
        const current = sample(id, time);
        if (!current) {
          addFailure(byId['A-VISIBILITY'], id, time, 'actor/holder has no baked position');
          continue;
        }
        const camera = view(frameAtTime.field, D.meta?.fit, !!frameAtTime.sw);
        if (!inView(camera, current.position, 2.5)) {
          addFailure(byId['A-VISIBILITY'], id, time, 'actor/holder outside camera half');
        }
      }
    }
  }

  let idleWindows = 0, activeIdleWindows = 0;
  const windowStep = Math.max(step, 0.5);
  for (let time = 0; time + IDLE_WINDOW_SECONDS <= (kfs.at(-1)?.t || 0); time += windowStep) {
    const frameState = trackAt(time);
    const frame = frameState ? kfs[frameState.index] : kfs[0];
    for (const id of ids) {
      const player = D.teams[id[0]]?.players?.[+id.slice(1)];
      if (!player || String(player.role || '').toUpperCase() === 'GK' || framePinned(frame || {}, id)) continue;
      const first = sample(id, time), later = sample(id, time + IDLE_WINDOW_SECONDS);
      if (!first || !later || !isOnPitch(D, id[0], +id.slice(1), frame, first.position)) continue;
      idleWindows++;
      if (Math.hypot(later.position[0] - first.position[0], later.position[1] - first.position[1]) > IDLE_DISTANCE_METRES) activeIdleWindows++;
    }
  }

  const subs = kfs.filter((frame) => frame.subs?.length || frame.htSubs?.length);
  const validSubFrame = (frame) => (frame.subs || frame.htSubs || []).every((sub) => {
    const idsForSub = [sub.o, sub.i];
    return idsForSub.every((id) =>
      /^[AB]\d+$/.test(id || '') &&
      !!D.teams[id[0]]?.players?.[+id.slice(1)]
    );
  });
  subs.forEach((frame) => {
    if (!validSubFrame(frame)) {
      addFailure(byId['A-SUBS'], `keyframe:${frame.id}`, frame.t, 'invalid substitution player references');
    }
  });
  const deadSettings = getSettingAudit(D);
  deadSettings.forEach((setting) => {
    addFailure(byId['A-DEAD'], setting.key, 0, 'not wired', { value: setting.value });
  });

  const idleCoverage = idleWindows ? activeIdleWindows / idleWindows : 0;
  const summaries = {
    'A-ZONES': `${byId['A-ZONES'].offenders.length} zone violation(s)`,
    'A-SPEED': `${byId['A-SPEED'].offenders.length} speed violation(s)`,
    'A-TELEPORTS': `${byId['A-TELEPORTS'].offenders.length} discontinuity(ies)`,
    'A-VISIBILITY': `${byId['A-VISIBILITY'].offenders.length} visibility violation(s)`,
    'A-IDLE': `${(idleCoverage * 100).toFixed(1)}% of sampled 2 s windows exceed ${IDLE_DISTANCE_METRES} m displacement`,
    'A-SUBS': `${subs.length} substitution frame(s) structurally checked; browser exceptions are covered by check:render`,
    'A-DEAD': `${deadSettings.length} setting(s) not wired`
  };
  byId['A-IDLE'].metrics = { coverage: idleCoverage, activeWindows: activeIdleWindows, totalWindows: idleWindows };
  byId['A-SUBS'].metrics = { frames: subs.length, structuralOnly: true };
  byId['A-DEAD'].metrics = { settings: deadSettings };

  return {
    hz: safeHz,
    duration: end,
    timeSamples: orderedTimes.length,
    rules: rules.map((rule) => ({
      ...rule,
      pass: rule.offenders.length === 0 && (rule.id !== 'A-IDLE' || idleCoverage >= 0.1),
      summary: summaries[rule.id]
    })),
    deadSettings
  };
}
