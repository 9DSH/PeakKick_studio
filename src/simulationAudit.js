import { bakeAllTracks } from './motion.js';
import { inView, view } from './engine.js';
import { fieldForAttacker } from './orientation.js';
import { isInZone, pointTeamFrame, roleClass, zoneFor } from './roleZones.js';
import matchRules, { roleLeash, roleReactionRadius, roleSpeed } from './rules/matchRules.js';

const TAIL_SECONDS = 1.2;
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
    frame.zoneExempt?.[id] === 'red-card exit' ||
    frame.htSubs?.some((sub) => sub.o === id || sub.i === id);
}

function isOnPitch(D, team, index, frame, point) {
  const player = D.teams?.[team]?.players?.[index];
  const id = `${team}${index}`;
  if (!player || player.join === 'never' || player.bench || frame?.hidden?.includes(id)) return false;
  const joinFrame = player.join != null && player.join !== '' ? Number(player.join) : null;
  const leaveFrame = player.leave != null && player.leave !== '' ? Number(player.leave) : null;
  if (Number.isFinite(joinFrame) && frame?.id < joinFrame) return false;
  if (Number.isFinite(leaveFrame) && frame?.id >= leaveFrame) return false;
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
    const frameIndex = time >= kfs.at(-1).t ? kfs.length - 1 : index;
    return { index, frameIndex, track: tracks[index] };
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
    const frameIndex = time >= kfs.at(-1).t ? kfs.length - 1 : index;
    const result = {
      position, frame: kfs[frameIndex],
      nextFrame: kfs[Math.min(frameIndex + 1, kfs.length - 1)], index
    };
    sampleCache.set(key, result);
    return result;
  };
  const rules = [
    { id: 'A-ZONES', title: 'Baked role-zone compliance', offenders: [] },
    { id: 'A-SPEED', title: 'Maximum speed', offenders: [] },
    { id: 'A-VISIBILITY', title: 'Actor and holder visibility', offenders: [] },
    { id: 'A-IDLE', title: 'Idle movement coverage', offenders: [] },
    { id: 'A-SUBS', title: 'Substitution render inputs', offenders: [] },
    { id: 'A-GAP', title: 'Timeline keyframe gaps', offenders: [] },
    { id: 'A-HALF', title: 'Half and scoreboard clock integrity', offenders: [] },
    { id: 'A-POSSESSION', title: 'Ball possession and free-ball continuity', offenders: [] },
    { id: 'A-SUB-BALL', title: 'Substitution ball continuity', offenders: [] },
    { id: 'A-TURNOVER', title: 'Turnover legality and cooldown', offenders: [] },
    { id: 'A-CAMERA', title: 'Whole-moment goal camera', offenders: [] }
  ];
  const byId = Object.fromEntries(rules.map((rule) => [rule.id, rule]));
  const previous = new Map();
  const metrics = { pressingSeconds: 0, leashBreaks: 0, overlaps: 0 };
  let previousLeashBreaks = new Set();
  let previousOverlaps = new Set();
  const sampleTimes = new Set();
  for (let time = 0; time <= end + step / 2; time += step) sampleTimes.add(+time.toFixed(6));
  kfs.forEach((frame) => sampleTimes.add(+frame.t.toFixed(6)));
  sampleTimes.add(+end.toFixed(6));
  const orderedTimes = [...sampleTimes].sort((a, b) => a - b);
  for (let timeIndex = 0; timeIndex < orderedTimes.length; timeIndex++) {
    const time = orderedTimes[timeIndex];
    const interval = (orderedTimes[timeIndex + 1] ?? time) - time;
    const state = trackAt(time);
    const frame = state?.track ? kfs[state.frameIndex] : kfs[0];
    const nextFrame = state?.track ? kfs[Math.min(state.frameIndex + 1, kfs.length - 1)] : kfs[0];
    const positions = new Map();
    for (const id of ids) {
      const current = sample(id, time);
      if (!current) continue;
      const team = id[0], index = +id.slice(1), player = D.teams[team].players[index];
      const point = current.position;
      positions.set(id, point);
      const onPitch = isOnPitch(D, team, index, frame, point);
      const manual = framePinned(frame || {}, id) || framePinned(nextFrame || {}, id);
      const goalkeeper = String(player.role || player.autoRole || '').toUpperCase() === 'GK';
      const scriptedFrame = frame?.preset?.tactical ||
        !!frame?.ev || !!frame?.subs?.length || !!frame?.htSubs?.length ||
        !!frame?.redExitPlayer || !!frame?.zoneExempt?.[id] ||
        ['pass', 'run', 'shot', 'goal'].includes(frame?.comment?.type) ||
        frame?.generated?.source === 'director';
      if (onPitch && !manual && !goalkeeper && !scriptedFrame &&
          frame?.ph !== 'HT') {
        const zone = zoneFor(player, team, D.teams[team].formation, !!frame?.sw);
        const teamPoint = pointTeamFrame(team, point, !!frame?.sw);
        if (!isInZone(zone, teamPoint)) {
          addFailure(byId['A-ZONES'], id, time, 'outside role zone', { role: zone.role, frameId: frame?.id, field: frame?.field });
        }
      }
      const old = previous.get(id);
      const atKeyframeBoundary = kfs.some((frame) => Math.abs(frame.t - time) < 1e-6);
      const speedExempt = frame?.reset || frame?.instant || nextFrame?.reset || nextFrame?.instant ||
        frame?.zoneExempt?.[id] || nextFrame?.zoneExempt?.[id] ||
        frame?.redExitPlayer === id || nextFrame?.redExitPlayer === id ||
        frame?.ph === 'H2' || frame?.ph === 'HT' ||
        frame?.subs?.some((sub) => sub.o === id || sub.i === id) ||
        nextFrame?.subs?.some((sub) => sub.o === id || sub.i === id) ||
        ['benchExit', 'benchEntry'].includes(frame?.movements?.[id]?.type) ||
        ['benchExit', 'benchEntry'].includes(nextFrame?.movements?.[id]?.type);
      if (old && !speedExempt && !atKeyframeBoundary) {
        const distance = Math.hypot(point[0] - old.position[0], point[1] - old.position[1]);
        const speed = distance / Math.max(1e-6, time - old.time);
        const limit = roleSpeed(player.role || player.autoRole);
        if (speed > limit + EPSILON) {
          addFailure(byId['A-SPEED'], id, time, 'per-tick speed limit exceeded', { speed: +speed.toFixed(2), limit });
        }
      }
      previous.set(id, { position: point, time });
    }

    const currentLeashBreaks = new Set();
    const currentOverlaps = new Set();
    const ball = sample('ball', time)?.position || frame?.ball || [34, 52.5];
    const active = ids.filter((id) => {
      const point = positions.get(id);
      return point && isOnPitch(D, id[0], +id.slice(1), frame, point);
    });
    active.forEach((id) => {
      const team = id[0], index = +id.slice(1), player = D.teams[team].players[index];
      const zone = zoneFor(player, team, D.teams[team].formation, !!frame?.sw,
        pointTeamFrame(team, ball, !!frame?.sw));
      const role = roleClass(player, zone.slot.rowSize, D.teams[team].formation);
      const point = pointTeamFrame(team, positions.get(id), !!frame?.sw);
      if (Math.hypot(point[0] - zone.anchor.u, point[1] - zone.anchor.d) > roleLeash(role) + EPSILON) {
        currentLeashBreaks.add(id);
        if (!previousLeashBreaks.has(id)) metrics.leashBreaks++;
      }
    });
    for (let left = 0; left < active.length; left++) {
      for (let right = left + 1; right < active.length; right++) {
        const a = active[left], b = active[right];
        const aPoint = positions.get(a), bPoint = positions.get(b);
        if (Math.hypot(aPoint[0] - bPoint[0], aPoint[1] - bPoint[1]) <
            matchRules.spacing.minDistance) {
          const pair = [a, b].sort().join(':');
          currentOverlaps.add(pair);
          if (!previousOverlaps.has(pair)) metrics.overlaps++;
        }
      }
    }
    if (frame?.hold && interval > 0) {
      const holder = positions.get(frame.hold);
      if (holder) {
        const defendingTeam = frame.hold[0] === 'A' ? 'B' : 'A';
        const pressed = (D.teams[defendingTeam]?.players || [])
          .map((player, index) => {
            const id = `${defendingTeam}${index}`;
            const point = positions.get(id);
            if (!point || framePinned(frame, id) ||
                roleClass(player, null, D.teams[defendingTeam].formation) === 'GK') return null;
            const distance = Math.hypot(point[0] - holder[0], point[1] - holder[1]);
            return distance <= roleReactionRadius(player.role || player.autoRole)
              ? { id, distance } : null;
          })
          .filter(Boolean)
          .sort((left, right) => left.distance - right.distance)
          .slice(0, matchRules.defending.pressers);
        const actualPressers = frame.engineTargets
          ? Object.entries(frame.engineTargets)
            .filter(([id, trace]) => trace.rule === 'press' && positions.has(id))
          : pressed;
        if (actualPressers.length) metrics.pressingSeconds += interval;
      }
    }
    previousLeashBreaks = currentLeashBreaks;
    previousOverlaps = currentOverlaps;

    for (const frameAtTime of [frame]) {
      if (!frameAtTime || frameAtTime.field === 'full') continue;
      if (!frameAtTime.goalFor) continue;
      for (const id of new Set([frameAtTime.actor, frameAtTime.hold].filter(Boolean))) {
        const current = sample(id, time);
        if (!current) {
          addFailure(byId['A-VISIBILITY'], id, time, 'actor/holder has no baked position');
          continue;
        }
      }
    }
  }

  for (let index = 1; index < kfs.length; index++) {
    const previous = kfs[index - 1];
    const frame = kfs[index];
    const gap = frame.t - previous.t;
    const exception = frame.ph === 'HT' || frame.ph === 'FT' ||
      previous.ph === 'HT' || previous.ph === 'FT';
    if (!exception && !frame.timeScaled && gap > matchRules.timeline.maxKeyframeGapSeconds + EPSILON) {
      addFailure(byId['A-GAP'], `keyframe:${frame.id}`, frame.t,
        'gap exceeds maximum keyframe gap', { gap: +gap.toFixed(2),
          previousId: previous.id, frameId: frame.id });
    }
  }

  kfs.forEach((frame, index) => {
    const half = Number(frame.half);
    if (half !== 1 && half !== 2) {
      addFailure(byId['A-HALF'], `keyframe:${frame.id}`, frame.t, 'keyframe has no half');
      return;
    }
    const minute = Number(frame.minute) || 0;
    if (half === 2 && minute < 45) {
      addFailure(byId['A-HALF'], `keyframe:${frame.id}`, frame.t,
        'second-half frame minute is below 45');
    }
    if (frame.sl !== (half === 1 ? '1H' : '2H') &&
        frame.sl !== 'HT' && frame.sl !== 'FT') {
      addFailure(byId['A-HALF'], `keyframe:${frame.id}`, frame.t,
        'sl/sw/half orientation mismatch');
    }
    if (frame.sw !== (half === 2)) {
      addFailure(byId['A-HALF'], `keyframe:${frame.id}`, frame.t,
        'sw/half orientation mismatch');
    }
  });

  for (let index = 1; index < kfs.length; index++) {
    const previous = kfs[index - 1];
    const frame = kfs[index];
    if (frame.ph === 'HT' || frame.ph === 'FT' ||
        previous.ph === 'HT' || previous.ph === 'FT') continue;
    if (Number(previous.half) === Number(frame.half) &&
        Number(frame.minute) + 1e-6 < Number(previous.minute)) {
      addFailure(byId['A-HALF'], `keyframe:${frame.id}`, frame.t,
        'match minute decreases inside one half');
    }
  }

  let holder = null, holderStart = 0;
  let freeStart = null, lastFreePoint = null;
  kfs.forEach((frame, index) => {
    if (frame.hold) {
      if (holder === frame.hold) {
        if (frame.t - holderStart > matchRules.attacking.maxHoldSeconds) {
          addFailure(byId['A-POSSESSION'], `keyframe:${frame.id}`, frame.t,
            'holder exceeds maximum hold time', { holder: frame.hold });
        }
      } else {
        holder = frame.hold;
        holderStart = frame.t;
      }
      freeStart = null;
    } else {
      holder = null;
      const freePoint = frame.ball || null;
      if (Array.isArray(freePoint) && Array.isArray(lastFreePoint) &&
          Math.hypot(freePoint[0] - lastFreePoint[0], freePoint[1] - lastFreePoint[1]) > EPSILON) {
        freeStart = null;
      }
      if (Array.isArray(freePoint)) lastFreePoint = [...freePoint];
      if (frame.ballMovement || frame.shot || frame.pass ||
          frame.comment?.type === 'pass' || frame.comment?.type === 'shot') {
        freeStart = null;
      }
      if (freeStart == null) freeStart = frame.t;
      if (frame.t - freeStart > matchRules.ball.freeBallMaxSeconds &&
          frame.ph !== 'HT' && frame.ph !== 'FT' && !frame.celebration &&
          !frame.preset?.id?.includes('penalty') && !frame.lineupStart) {
        addFailure(byId['A-POSSESSION'], `keyframe:${frame.id}`, frame.t,
          'free ball exceeds maximum stationary time');
      }
    }
    const substitutions = frame.subs || frame.htSubs || [];
    if (substitutions.length) {
      const validHolder = frame.hold && isOnPitch(D, frame.hold[0], +frame.hold.slice(1), frame,
        frame[frame.hold[0]]?.[+frame.hold.slice(1)]);
      if (!validHolder) {
        addFailure(byId['A-SUB-BALL'], `keyframe:${frame.id}`, frame.t,
          'substitution frame does not hold ball with valid on-pitch player');
      }
    }
  });

  kfs.filter((frame) => frame.engineTurnover?.kind === 'success').forEach((frame) => {
    const defenderId = frame.engineTurnover.defenderId;
    if (!defenderId || frame.hold !== defenderId) {
      addFailure(byId['A-TURNOVER'], `keyframe:${frame.id}`, frame.t,
        'successful turnover did not attach the ball to defender');
    }
  });
  kfs.filter((frame) => frame.goalFor).forEach((frame) => {
    const expected = fieldForAttacker(frame.goalFor, !!frame.sw);
    if (frame.field !== expected && frame.field !== 'full') {
      addFailure(byId['A-CAMERA'], `keyframe:${frame.id}`, frame.t,
        'goal frame is not on the defender-view camera');
    }
  });

  let idleWindows = 0, activeIdleWindows = 0;
  const windowStep = Math.max(step, 0.5);
  for (let time = 0; time + IDLE_WINDOW_SECONDS <= (kfs.at(-1)?.t || 0); time += windowStep) {
    const frameState = trackAt(time);
    const frame = frameState ? kfs[frameState.frameIndex] : kfs[0];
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
  const idleCoverage = idleWindows ? activeIdleWindows / idleWindows : 0;
  const summaries = {
    'A-ZONES': `${byId['A-ZONES'].offenders.length} zone violation(s)`,
    'A-SPEED': `${byId['A-SPEED'].offenders.length} speed violation(s)`,
    'A-VISIBILITY': `${byId['A-VISIBILITY'].offenders.length} visibility violation(s)`,
    'A-IDLE': `${(idleCoverage * 100).toFixed(1)}% of sampled 2 s windows exceed ${IDLE_DISTANCE_METRES} m displacement`,
    'A-SUBS': `${subs.length} substitution frame(s) structurally checked; browser exceptions are covered by check:render`,
    'A-GAP': `${byId['A-GAP'].offenders.length} gap violation(s)`,
    'A-HALF': `${byId['A-HALF'].offenders.length} half integrity violation(s)`,
    'A-POSSESSION': `${byId['A-POSSESSION'].offenders.length} possession violation(s)`,
    'A-SUB-BALL': `${byId['A-SUB-BALL'].offenders.length} substitution ball violation(s)`,
    'A-TURNOVER': `${byId['A-TURNOVER'].offenders.length} turnover violation(s)`,
    'A-CAMERA': `${byId['A-CAMERA'].offenders.length} camera violation(s)`
  };
  byId['A-IDLE'].metrics = { coverage: idleCoverage, activeWindows: activeIdleWindows, totalWindows: idleWindows };
  byId['A-SUBS'].metrics = { frames: subs.length, structuralOnly: true };

  return {
    hz: safeHz,
    duration: end,
    timeSamples: orderedTimes.length,
    metrics,
    rules: rules.map((rule) => ({
      ...rule,
      pass: rule.offenders.length === 0 && (rule.id !== 'A-IDLE' || idleCoverage >= 0.1),
      summary: summaries[rule.id]
    })),
  };
}
