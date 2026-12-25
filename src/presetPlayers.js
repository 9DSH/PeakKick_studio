// Changes who plays a preset. Score, goal data, ball path and timing are left alone.
const framesOf = (D, group) => D.kfs.filter((frame) => frame.preset?.group === group);

const eventOf = (D, frame) => (D.events || []).find((event) => event.id === frame.evId);

// Scorer and assister of a goal that comes from the match events.
export function goalPlayers(D, group) {
  const ids = framesOf(D, group).flatMap((frame) => {
    const event = frame.goalFor && eventOf(D, frame);
    return event ? [event.scorer || event.player, event.assister] : [];
  });
  return [...new Set(ids.filter((id) => /^[AB]\d+$/.test(id || '')))];
}

// An earlier update could strip the goal's match data, which stopped it counting.
function restoreGoal(D, frames) {
  frames.forEach((frame) => {
    if (!frame.half) {
      frame.half = frame.sw ? 2 : 1;
      frame.sl = frame.sw ? '2H' : '1H';
    }
    const event = frame.goalFor && !frame.apiFact && eventOf(D, frame);
    if (event?.kind !== 'goal' || event.outcome !== 'goal') return;
    Object.assign(frame, {
      apiFact: true,
      outcome: 'goal',
      scorer: event.scorer || event.player || null,
      assister: event.assister || null,
      ownGoal: !!event.ownGoal
    });
  });
}

// Gives player "to" the part of player "from" (and the other way round).
function exchange(frame, from, to) {
  const team = from[0], a = Number(from.slice(1)), b = Number(to.slice(1));
  [frame[team][a], frame[team][b]] = [frame[team][b], frame[team][a]];
  const rename = (id) => id === from ? to : id === to ? from : id;
  ['hold', 'actor'].forEach((key) => { if (frame[key]) frame[key] = rename(frame[key]); });
  ['movements', 'zoneExempt', 'specials', 'nameVisibility'].forEach((key) => {
    if (frame[key]) frame[key] = Object.fromEntries(
      Object.entries(frame[key]).map(([id, value]) => [rename(id), value]));
  });
}

// Moves chosen players who are outside the Home/Away camera into it.
function keepInView(frame, ids) {
  if (frame.field !== 'home' && frame.field !== 'away') return;
  const [low, high] = frame.field === 'home' ? [0, 52.5] : [52.5, 105];
  const point = (id) => frame[id[0]][Number(id.slice(1))];
  const inside = (q) => q[1] >= low && q[1] <= high;
  const taken = ids.map(point).filter(inside);
  ids.forEach((id) => {
    const q = point(id);
    if (inside(q)) return;
    const y = q[1] < low ? low + 3 : high - 3;
    let x = q[0];
    for (let step = 0; step <= 20; step++) {
      const next = q[0] + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 3.5;
      if (next < 3 || next > 65) continue;
      x = next;
      if (taken.every((other) => Math.hypot(other[0] - x, other[1] - y) >= 3.2)) break;
    }
    frame[id[0]][Number(id.slice(1))] = [x, y];
    taken.push([x, y]);
  });
}

// Mutates D. Returns an error message, or null on success.
export function applyPresetPlayers(D, group, chosen) {
  const frames = framesOf(D, group);
  if (!frames.length) return 'The preset no longer exists.';
  const cast = [...new Set([...chosen, ...goalPlayers(D, group)])];
  const everyone = ['A', 'B'].flatMap((team) => D.teams[team].players.map((_, i) => team + i));
  const shown = (frame, id) => !frame.hidden?.includes(id);
  const before = everyone.filter((id) => shown(frames[0], id));
  const isKeeper = (id) => D.teams[id[0]].players[Number(id.slice(1))].role === 'GK';
  const hasBall = (id) => frames.some((frame) => frame.hold === id || frame.actor === id);

  // A newly ticked player takes over the part of an unticked teammate, ball players first.
  const incoming = cast.filter((id) => !before.includes(id));
  const outgoing = before.filter((id) => !cast.includes(id))
    .sort((a, b) => Number(hasBall(b)) - Number(hasBall(a)));
  const pairs = [];
  for (const out of outgoing) {
    const index = incoming.findIndex((id) => id[0] === out[0] && isKeeper(id) === isKeeper(out));
    if (index >= 0) pairs.push([out, incoming.splice(index, 1)[0]]);
    else if (hasBall(out)) {
      const player = D.teams[out[0]].players[Number(out.slice(1))];
      return (player.name || '#' + player.n) +
        ' plays the ball in this preset. Keep him ticked or tick a teammate to replace him.';
    }
  }

  restoreGoal(D, frames);
  frames.forEach((frame) => {
    pairs.forEach(([out, inside]) => exchange(frame, out, inside));
    frame.hidden = everyone.filter((id) => !cast.includes(id));
    frame.visiblePlayers = [...cast];
    frame.preset = {
      ...frame.preset,
      cast: [...cast],
      participants: Object.fromEntries(cast.map((id) => [id, true]))
    };
    keepInView(frame, cast);
  });
  return null;
}
