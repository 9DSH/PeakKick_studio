export const RESET_EVENT_KEYS = [
  'goalFor', 'og', 'pen', 'ev', 'evId', 'subs', 'htSubs', 'subAfter',
  'subDuration', 'isolation', 'outcome', 'preset', 'narrated', 'initial',
  'apiFact', 'popup', 'xg', 'scorer', 'assister', 'ownGoal'
];

export function stripEventKeys(frame) {
  const cloned = structuredClone(frame);
  RESET_EVENT_KEYS.forEach((key) => delete cloned[key]);
  return cloned;
}

export function attachApiFact(frame, event, momentKey = null) {
  if (!frame || !event) return frame;
  frame.evId = event.id;
  frame.ev = event.kind;
  frame.apiFact = true;
  frame.minute = event.m ?? frame.minute;
  frame.half = event.h ?? frame.half;
  frame.sw = frame.half === 2;
  frame.sl = frame.half === 1 ? '1H' : '2H';
  if (frame.preset?.tactical && frame.comment?.type !== 'goal') {
    frame.comment = {
      ...frame.comment,
      text: frame.comment?.text || event.text || `${event.kind} at ${event.m}'`
    };
  } else {
    frame.comment = {
      type: event.kind === 'goal' ? 'goal'
        : event.kind === 'card' ? (event.red ? 'red' : 'yellow')
          : event.kind === 'sub' ? 'sub' : 'info',
      text: event.text || frame.comment?.text || `${event.kind} at ${event.m}'`
    };
  }
  if (event.kind === 'goal') {
    frame.goalFor = event.ownGoal
      ? (event.team === 'A' ? 'B' : 'A')
      : (event.team || event.k || 'A');
    frame.scorer = event.ownGoal
      ? event.player
      : (event.scorer || event.player || null);
    frame.assister = event.assister || null;
    frame.ownGoal = !!event.ownGoal;
    frame.pen = !!event.penalty;
    frame.og = !!event.ownGoal;
    frame.outcome = event.outcome || 'goal';
    frame.score = Array.isArray(event.score) ? [...event.score] : frame.score;
    frame.xg = event.xg;
  }
  if (momentKey) {
    frame.momentId = momentKey;
    frame.preset = frame.preset ? { ...frame.preset, momentKey } : frame.preset;
  }
  return frame;
}
