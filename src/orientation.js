const PITCH_LENGTH = 105;
const PITCH_WIDTH = 68;

export function attackDir(team, sw = false) {
  return (team === 'A') !== !!sw ? 1 : -1;
}

export function ownGoalY(team, sw = false) {
  return attackDir(team, sw) > 0 ? 0 : PITCH_LENGTH;
}

export function opponentGoalY(team, sw = false) {
  return attackDir(team, sw) > 0 ? PITCH_LENGTH : 0;
}

export function depthOf(team, q, sw = false) {
  return attackDir(team, sw) > 0 ? q[1] : PITCH_LENGTH - q[1];
}

export function yAtDepth(team, depth, sw = false) {
  const clamped = Math.max(0, Math.min(PITCH_LENGTH, depth));
  return attackDir(team, sw) > 0 ? clamped : PITCH_LENGTH - clamped;
}

export function goalBallPoint(team, sw = false, x = 34) {
  return [x, opponentGoalY(team, sw) + attackDir(team, sw) * 1.2];
}

export function mirrorBallPoint(q) {
  if (!Array.isArray(q) || q.length < 2) return q;
  return [PITCH_WIDTH - q[0], PITCH_LENGTH - q[1]];
}

export function isOffPitch(q) {
  if (!Array.isArray(q) || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) return true;
  return q[0] < 0 || q[0] > PITCH_WIDTH || q[1] < 0 || q[1] > PITCH_LENGTH ||
    Math.abs(q[0] - 65.5) < 1e-6;
}

export function mirrorPoint(q) {
  if (isOffPitch(q)) return [...q];
  return [PITCH_WIDTH - q[0], PITCH_LENGTH - q[1]];
}

function orientFrameGeometry(frame, sw) {
  const oriented = structuredClone(frame);
  if (frameSw(frame) === !!sw) {
    oriented.sw = !!sw;
    return oriented;
  }
  oriented.sw = !!sw;
  if (oriented.field === 'home') oriented.field = 'away';
  else if (oriented.field === 'away') oriented.field = 'home';
  ['A', 'B'].forEach((team) => {
    oriented[team] = (oriented[team] || []).map(mirrorPoint);
  });
  if (Array.isArray(oriented.ball)) {
    oriented.ball = frame.goalFor
      ? goalBallPoint(frame.goalFor, sw, oriented.ball[0])
      : mirrorBallPoint(oriented.ball);
  }
  Object.values(oriented.movements || {}).forEach((movement) => {
    if (Array.isArray(movement.start)) movement.start = mirrorPoint(movement.start);
    if (Array.isArray(movement.end)) movement.end = mirrorPoint(movement.end);
  });
  if (oriented.ballMovement) {
    if (Array.isArray(oriented.ballMovement.start)) oriented.ballMovement.start = mirrorBallPoint(oriented.ballMovement.start);
    if (Array.isArray(oriented.ballMovement.end)) {
      oriented.ballMovement.end = frame.goalFor
        ? goalBallPoint(frame.goalFor, sw, oriented.ballMovement.end[0])
        : mirrorBallPoint(oriented.ballMovement.end);
    }
  }
  return oriented;
}

export function swapFrameOrientation(frame) {
  const swapped = orientFrameGeometry(frame, !frameSw(frame));
  swapped.manual = {
    ...(swapped.manual || {}),
    modified: true,
    source: 'manual',
    orientationOverride: true
  };
  return swapped;
}

export function setFrameOrientation(frame, sw, markManual = true, onlyThis = false) {
  const oriented = orientFrameGeometry(frame, sw);
  if (markManual) {
    oriented.manual = {
      ...(oriented.manual || {}),
      modified: true,
      source: 'manual',
      orientationOverride: true,
      ...(onlyThis ? { orientationOnly: true } : { orientationOnly: false })
    };
  }
  return oriented;
}

export function normalizeSecondHalfFrames(frames) {
  let start = frames.findIndex((frame) =>
    frame.ph === 'H2' || frame.half === 2 || frame.sl === '2H'
  );
  if (start < 0) {
    start = frames.findIndex((frame) =>
      frame.ph !== 'HT' && Number(frame.minute) > 45
    );
  }
  if (start < 0) return frames;
  let sw = true;
  return frames.map((frame, index) => {
    if (index < start) return frame;
    if (frame.manual?.orientationOverride) sw = frameSw(frame);
    const oriented = setFrameOrientation(frame, sw, false);
    if (frame.manual?.orientationOverride && frame.manual.orientationOnly) sw = true;
    return oriented;
  });
}

export function sideDefendingHalf(team, sw = false) {
  return ownGoalY(team, sw) === 0 ? 'bottom' : 'top';
}

export const otherTeam = (team) => (team === 'A' ? 'B' : 'A');

export function fieldForDefender(defTeam, sw = false) {
  return ownGoalY(defTeam, sw) === 0 ? 'home' : 'away';
}

export function fieldForAttacker(atkTeam, sw = false) {
  return fieldForDefender(otherTeam(atkTeam), sw);
}

export function attackerForField(field, sw = false) {
  const wantedGoalY = field === 'home' ? 0 : PITCH_LENGTH;
  const defender = ['A', 'B'].find((team) => ownGoalY(team, sw) === wantedGoalY);
  return otherTeam(defender);
}

export function cameraFieldAtY(y, _sw = false) {
  return Number(y) < PITCH_LENGTH / 2 ? 'home' : 'away';
}

export function frameSw(kf) {
  if (typeof kf?.sw === 'boolean') return kf.sw;
  if (kf?.ph === 'HT' || kf?.ph === '1H') return false;
  if (kf?.ph === 'H2') return true;
  if (kf?.sl === '1H') return false;
  if (kf?.sl === '2H') return true;
  return Number(kf?.minute || 0) >= 45;
}
