// Replaces the preset rebuild with a players-only update. Run once, after preset-players.mjs.
// Usage (from the project root):  node fix-preset-players.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

function fail(message) {
  console.error(`${message}\nNothing was changed.`);
  process.exit(1);
}

const root = ['./', '../'].map((path) => new URL(path, import.meta.url))
  .find((url) => existsSync(new URL('src/PresetCast.jsx', url)));
if (!root) fail('src/PresetCast.jsx was not found. Run preset-players.mjs first.');
const logicFile = new URL('src/presetPlayers.js', root);
if (existsSync(logicFile)) fail('This fix is already applied.');

const files = {};
for (const name of ['presets.js', 'App.jsx', 'PresetCast.jsx']) {
  const url = new URL(`src/${name}`, root);
  const raw = readFileSync(url, 'utf8');
  files[name] = { url, crlf: raw.includes('\r\n'), text: raw.replace(/\r\n/g, '\n') };
}

function swap(name, find, replacement) {
  const source = find.trim().split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const found = files[name].text.match(new RegExp(source, 'g'))?.length ?? 0;
  if (found !== 1) fail(`${name}: expected 1 match for "${find.trim().slice(0, 60)}", found ${found}.`);
  files[name].text = files[name].text.replace(new RegExp(source), () => replacement);
}

// ---------- presets.js: back to the original ----------
const helper = /\/\/ With a chosen cast,[\s\S]*?(?=function builder\()/;
if (!helper.test(files['presets.js'].text)) fail('presets.js: the earlier change was not found.');
files['presets.js'].text = files['presets.js'].text.replace(helper, '');
swap('presets.js', `const cast = ctx?.cast ? { A: [], B: [] } : null;
  if (cast) {
    ctx.cast.forEach((id) => cast[id[0]].push(Number(id.slice(1))));
    ['A', 'B'].forEach((team) => rosters[team].forEach((player) => {
      // The defending goalkeeper always stays in the scene.
      if (!cast[team].includes(player.index) && !(team === other && player.goalkeeper)) player.active = false;
    }));
  }
  const manualPlayers`, 'const manualPlayers');
swap('presets.js', 'cast, side, other, sw,', 'side, other, sw,');
swap('presets.js', 'paramsForCast(definition, ctx, input), warnings);', 'input, warnings);');
swap('presets.js', `params: structuredClone(params),
      ...(state.cast ? { cast: [...ctx.cast] } : {}),`, 'params: structuredClone(params),');
swap('presets.js', `if (state.cast) {
    visible.A = new Set(state.cast.A);
    visible.B = new Set(state.cast.B);
  }
  const defendingSide`, 'const defendingSide');

// ---------- App.jsx: original regenerate function + players-only handler ----------
swap('App.jsx', '(group, editedParams, chosen) => {', '(group, editedParams) => {');
swap('App.jsx', 'const cast = chosen || first.preset?.cast;', '');
swap('App.jsx', 'const side = first.preset.side || first.goalFor ||', 'const side = first.goalFor ||');
swap('App.jsx', `const base = cast ? first : anchor;
    const sourcePositions = frameSw(base) === targetSw
      ? { A: base.A, B: base.B }
      : { A: base.A.map(mirrorPoint), B: base.B.map(mirrorPoint) };`, `const sourcePositions = frameSw(anchor) === targetSw
      ? { A: anchor.A, B: anchor.B }
      : { A: anchor.A.map(mirrorPoint), B: anchor.B.map(mirrorPoint) };`);
swap('App.jsx', `positions: sourcePositions,
      cast,`, 'positions: sourcePositions,');
swap('App.jsx', 'manualPlayers: base.manual?.players || []', 'manualPlayers: anchor.manual?.players || []');
swap('App.jsx', 'if (!cast || cast.includes(apiGoal.actor)) last.actor', 'last.actor');
const opening = /if \(cast\) \{\s*\/\/ Players you placed by hand[\s\S]*?(?=const next = structuredClone\(source\);)/;
if (!opening.test(files['App.jsx'].text)) fail('App.jsx: the earlier change was not found.');
files['App.jsx'].text = files['App.jsx'].text.replace(opening, '');
swap('App.jsx', "if (!cast) ['A', 'B']", "['A', 'B']");
swap('App.jsx', 'onApplyCast={(group, ids) => regeneratePreset(group, undefined, ids)}', 'onApplyCast={applyPresetCast}');
swap('App.jsx', 'const detachPreset = (group) => {', `const applyPresetCast = (group, ids) => {
    const next = structuredClone(D);
    const error = applyPresetPlayers(next, group, ids);
    if (error) return setMsg(error);
    setD(next);
    setMsg(\`Preset updated with \${ids.length} players.\`);
  };

  const detachPreset = (group) => {`);
swap('App.jsx', "import { removePreset } from './presetDelete.js';", `import { removePreset } from './presetDelete.js';
import { applyPresetPlayers } from './presetPlayers.js';`);

// ---------- PresetCast.jsx: the real scorer and assister stay ticked ----------
swap('PresetCast.jsx', "import { isVisibleAt, presence } from './engine.js';", `import { isVisibleAt, presence } from './engine.js';
import { goalPlayers } from './presetPlayers.js';`);
swap('PresetCast.jsx', `const key = shown().join(',');
  const [chosen, setChosen] = useState(shown);
  useEffect(() => setChosen(shown()), [group, key]);`, `const locked = goalPlayers(D, group);
  const initial = () => [...new Set([...shown(), ...locked])];
  const key = initial().join(',');
  const [chosen, setChosen] = useState(initial);
  useEffect(() => setChosen(initial()), [group, key]);`);
swap('PresetCast.jsx', 'checked={chosen.includes(id)}', 'checked={chosen.includes(id)} disabled={locked.includes(id)}');
swap('PresetCast.jsx', 'onClick={() => setChosen([])}', 'onClick={() => setChosen(locked)}');
swap('PresetCast.jsx', 'Only these players (plus the defending goalkeeper) appear until the preset ends.',
  'Only ticked players appear until the preset ends. The match scorer and assister stay ticked.');

// ---------- new logic: changes players only, never score, goal data or timing ----------
const logic = `// Changes who plays a preset. Score, goal data, ball path and timing are left alone.
const framesOf = (D, group) => D.kfs.filter((frame) => frame.preset?.group === group);

const eventOf = (D, frame) => (D.events || []).find((event) => event.id === frame.evId);

// Scorer and assister of a goal that comes from the match events.
export function goalPlayers(D, group) {
  const ids = framesOf(D, group).flatMap((frame) => {
    const event = frame.goalFor && eventOf(D, frame);
    return event ? [event.scorer || event.player, event.assister] : [];
  });
  return [...new Set(ids.filter((id) => /^[AB]\\d+$/.test(id || '')))];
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
`;

for (const { url, crlf, text } of Object.values(files)) {
  writeFileSync(url, crlf ? text.replace(/\n/g, '\r\n') : text);
}
writeFileSync(logicFile, logic);
console.log('Done: preset players now change without rebuilding the preset.');