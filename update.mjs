// Run from the project root:  node update-presets.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const files = new Map();
const created = new Map();
const errors = [];

function load(path) {
  if (!files.has(path)) {
    if (!existsSync(path)) {
      console.error('Missing ' + path + '. Run this script from the project root.');
      process.exit(1);
    }
    const raw = readFileSync(path, 'utf8');
    const text = raw.replace(/\r\n/g, '\n');
    files.set(path, { raw, crlf: raw.includes('\r\n'), before: text, text });
  }
  return files.get(path);
}

function replace(path, from, to) {
  const file = load(path);
  if (file.text.includes(to)) return;
  const found = file.text.split(from).length - 1;
  if (found !== 1) errors.push(path + ': expected 1 match, found ' + found + ': ' + from);
  else file.text = file.text.replace(from, () => to);
}
const before = (path, anchor, code) => replace(path, anchor, code + anchor);
const after = (path, anchor, code) => replace(path, anchor, anchor + code);

// ---------- new modules ----------
created.set('src/presetDelete.js', String.raw`const isGoal = (f) => !!f.goalFor || f.comment?.type === 'goal';

// Removes a preset with its celebration and the reset / kick-off that followed it.
// Changes D. Returns the number of keyframes removed (0 = none, -1 = too few would remain).
export function removePreset(D, group) {
  const kfs = D.kfs;
  const drop = new Set(kfs.flatMap((f, i) => (f.preset?.group === group ? [i] : [])));
  if (!drop.size) return 0;
  const moments = new Set([...drop].map((i) => kfs[i].momentId).filter(Boolean));
  const hadGoal = [...drop].some((i) => isGoal(kfs[i]));
  kfs.forEach((f, i) => {
    if (drop.has(i) || !drop.has(i - 1) || f.lineupStart || f.ph) return;
    if ((f.celebration && moments.has(f.momentId)) ||
        (f.reset && f.generated?.source === 'reset') ||
        (hadGoal && f.kickoffRestart)) drop.add(i);
  });
  if (kfs.length - drop.size < 2) return -1;

  const removedIds = new Set([...drop].map((i) => kfs[i].id));
  const kept = [];
  const goals = [0, 0];
  let shift = 0;
  kfs.forEach((f, i) => {
    if (drop.has(i)) {
      if (i > 0) shift += f.t - kfs[i - 1].t;
      if (f.apiFact && f.ev === 'goal' && f.outcome === 'goal') goals[f.goalFor === 'B' ? 1 : 0]++;
      return;
    }
    f.t = +Math.max(0, f.t - shift).toFixed(3);
    if (Array.isArray(f.score)) f.score = f.score.map((s, side) => Math.max(0, s - goals[side]));
    kept.push(f);
  });

  // Players who joined or left on a removed keyframe move to the next kept one.
  const replacement = (id) => {
    const from = kfs.findIndex((f) => f.id === id);
    const next = kfs.slice(from).find((f) => !removedIds.has(f.id));
    return (next || kept.at(-1)).id;
  };
  ['A', 'B'].forEach((team) => D.teams[team].players.forEach((p) => {
    if (removedIds.has(p.join)) p.join = replacement(p.join);
    if (removedIds.has(p.leave)) p.leave = replacement(p.leave);
  }));

  D.kfs = kept;
  if (D.meta?.presetDurations) delete D.meta.presetDurations[group];
  return drop.size;
}
`);

created.set('src/overlays/presetGate.js', String.raw`// Time spans in which a preset (and its celebration) is playing.
export function presetSpans(D) {
  const kfs = D?.kfs || [];
  const spans = [];
  for (let i = 0; i < kfs.length; i++) {
    const group = kfs[i].preset?.group;
    if (!group) continue;
    const moment = kfs[i].momentId;
    let next = i + 1;
    while (next < kfs.length && (kfs[next].preset?.group === group ||
      (kfs[next].celebration && kfs[next].momentId === moment))) next++;
    spans.push({ start: kfs[i].t, end: kfs[next]?.t ?? kfs.at(-1).t + 1.2 });
    i = next - 1;
  }
  return spans;
}

export const presetAt = (D, t) =>
  presetSpans(D).some((s) => t >= s.start - 1e-6 && t < s.end - 1e-6);

// How long an overlay that starts at "start" may stay. 0 = do not draw it.
export function overlayDuration(D, start, now, duration) {
  if (presetAt(D, now)) return 0;
  const span = presetSpans(D).find((s) => s.end > start + 1e-6);
  if (!span) return duration;
  return Math.max(0, Math.min(duration, span.start - start));
}
`);

// ---------- 1. card and substitution visuals never overlap a preset ----------
const CARDS = 'src/overlays/cards.js';
after(CARDS, "import { normalizeOverlaySettings } from './overlaySettings.js';\n",
  "import { overlayDuration } from './presetGate.js';\n");
replace(CARDS, 'if (age < -1e-6 || age >= settings.duration) return;',
  'const duration = overlayDuration(D, card.t, t, settings.duration);\n    if (age < -1e-6 || age >= duration) return;');
replace(CARDS, '(settings.duration - age) / 0.4', '(duration - age) / 0.4');

const NOTES = 'src/overlays/notifications.js';
after(NOTES, "import { drawAvatar } from './avatar.js';\n",
  "import { overlayDuration } from './presetGate.js';\n");
before(NOTES, '    drawNotification(ctx, D, linked, 0,\n',
  `    linked.duration = overlayDuration(D, frame.t, matchTime,
      Number(linked.duration || D.meta?.overlays?.notifications?.duration || 2.5));
    if (!linked.duration) return;
`);

const ENGINE = 'src/engine.js';
after(ENGINE, "import { drawFieldStats } from './overlays/fieldStats.js';\n",
  "import { presetAt } from './overlays/presetGate.js';\n");
after(ENGINE, 'function subFx(ctx, D, v, t, edit, sel) {\n',
  '  if (presetAt(D, edit ? D.kfs[sel].t : t)) return;\n');
replace(ENGINE, "'hidden', 'visiblePlayers', 'spotlights'].forEach",
  "'hidden', 'visiblePlayers', 'spotlights', 'spawned'].forEach");

// ---------- 2. added players appear in the middle of the view ----------
const APP = 'src/App.jsx';
replace(APP, ", W, H } from './engine.js';", ", W, H, isVisibleAt } from './engine.js';");
after(APP, "import { loadClips } from './overlays/tvScreen.js';\n",
  `import { removePreset } from './presetDelete.js';
import { clipId } from './overlays/tvWindows.js';
import { deleteVideo } from './videoStore.js';
`);

before(APP, 'export default function App() {', String.raw`const viewRange = (field) =>
  field === 'home' ? [0, 52.5] : field === 'away' ? [52.5, 105] : [0, 105];

const inCamera = (frame, q) => {
  const [low, high] = viewRange(frame.field);
  return !!q && q[0] >= 0 && q[0] <= 68 && Math.abs(q[0] - 65.5) > 0.01 && q[1] >= low && q[1] <= high;
};

// A free spot in the middle of what the camera shows, away from players and the ball.
function centreSpot(d, frame, id) {
  const [low, high] = viewRange(frame.field);
  const middle = (low + high) / 2;
  const taken = [bAt(d, frame)];
  ['A', 'B'].forEach((team) => d.teams[team].players.forEach((_, i) => {
    if (team + i !== id && isVisibleAt(d, team + i, frame.t, frame)) taken.push(frame[team][i]);
  }));
  for (const dy of [0, -5, 5, -10, 10]) {
    for (const dx of [0, -5, 5, -10, 10, -15, 15]) {
      const spot = [34 + dx, middle + dy];
      if (taken.every((q) => !q || Math.hypot(q[0] - spot[0], q[1] - spot[1]) >= 4)) return spot;
    }
  }
  return [34, middle];
}

// "spawned" marks a position that still follows the player's earlier placement.
function placeAdded(frame, id, spot) {
  frame[id[0]][Number(id.slice(1))] = [...spot];
  frame.spawned = { ...frame.spawned, [id]: true };
  frame.manual = {
    ...(frame.manual || {}),
    modified: true,
    source: 'manual',
    players: [...new Set([...(frame.manual?.players || []), id])]
  };
}

function followAdded(d, from, id, q) {
  const start = d.kfs[from];
  if (start.spawned) delete start.spawned[id];
  for (let i = from + 1; i < d.kfs.length && d.kfs[i].spawned?.[id]; i++) {
    d.kfs[i][id[0]][Number(id.slice(1))] =
      frameSw(d.kfs[i]) === frameSw(start) ? [...q] : mirrorPoint(q);
  }
}

`);

after(APP, 'updateManualMovementPaths(d, sel, id, q);\n', '        followAdded(d, sel, id, q);\n');

// Preset keyframes: from the selected keyframe to the end of the preset.
after(APP, 'if (!player || !D.kfs[sel]?.preset) return;\n', String.raw`    if (visible) {
      const current = D.kfs[sel];
      setSe(id);
      setMode('kf');
      if (isVisibleAt(D, id, current.t, current) && inCamera(current, current[team][index])) {
        return setMsg('That player is already in view. Click the pitch to move him.');
      }
      upd((d) => {
        const anchor = d.kfs[sel];
        const spot = centreSpot(d, anchor, id);
        d.kfs.forEach((frame, i) => {
          if (i < sel || frame.preset?.group !== anchor.preset.group) return;
          if (i > sel && isVisibleAt(d, id, frame.t, frame) && inCamera(frame, frame[team][index])) return;
          frame.hidden = (frame.hidden || []).filter((other) => other !== id);
          if (presence(d, d.teams[team].players[index], frame.t, true) <= 0) {
            frame.visiblePlayers = [...new Set([...(frame.visiblePlayers || []), id])];
          }
          placeAdded(frame, id, frameSw(frame) === frameSw(anchor) ? spot : mirrorPoint(spot));
        });
      });
      return setMsg((player.name || '#' + player.n) + ' added at the centre. Click the pitch to position him.');
    }
`);

// Normal keyframes.
before(APP, '      if (presence(D, P[exactIndex], f0.t, true) > 0 && !f0.hidden?.includes(id)) {',
  String.raw`      if (isVisibleAt(D, id, f0.t, f0) && !inCamera(f0, f0[k][exactIndex])) {
        upd((d) => placeAdded(d.kfs[sel], id, centreSpot(d, d.kfs[sel], id)));
        setSe(id);
        setMode('kf');
        return setMsg(label + ' was outside this view and is now at the centre.');
      }
`);

const joinBlock = String.raw`      upd((d) => {
        const p = d.teams[k].players[exactIndex], f = d.kfs[sel];
        p.join = f.id;
        delete p.leave;
        delete p.bench;
        const spot = centreSpot(d, f, id);
        d.kfs.forEach((frame, frameIndex) => {
          if (frameIndex < sel) return;
          frame.hidden = (frame.hidden || []).filter((other) => other !== id);
          if (!frame.hidden.length) delete frame.hidden;
          placeAdded(frame, id, frameSw(frame) === frameSw(f) ? spot : mirrorPoint(spot));
        });
      });
      setSe(id);
      setMode('kf');
      setPendingPlacement(placement === 'click' ? id : null);
      setMsg(label + ' added at the centre. Click the pitch to position him.');
      return;
    }
`;
const app = load(APP);
if (!app.text.includes(joinBlock)) {
  const old = /[ \t]*const formation = D\.teams\[k\]\.formation \|\| '4-3-3';\n\s*const activePlayers[\s\S]*?(?=\n\s*if \(P\.length >= 26\))/;
  if (!old.test(app.text)) errors.push(APP + ': add-player block not found');
  else app.text = app.text.replace(old, () => joinBlock);
}

// ---------- 3. delete a preset completely ----------
before(APP, '  const setField = (f) => {', String.raw`  const deletePreset = (group) => {
    const next = structuredClone(D);
    const first = next.kfs.findIndex((frame) => frame.preset?.group === group);
    const hasGoal = next.kfs.some((frame) => frame.preset?.group === group && frame.goalFor);
    if (!window.confirm('Delete this preset, all its keyframes and its TV video?' +
      (hasGoal ? ' It contains a goal, which will no longer count on the scoreboard.' : ''))) return;
    const removed = removePreset(next, group);
    if (removed <= 0) return setMsg('Cannot delete: at least two keyframes must remain.');
    next.meta.deletedPresets = [...new Set([...(next.meta.deletedPresets || []), group])];
    const key = clipId(next, group);
    const clip = next.meta.tvClips?.[key];
    if (clip) {
      deleteVideo(clip.videoId).catch(() => {});
      delete next.meta.tvClips[key];
    }
    stop();
    setD(next);
    setSel(Math.max(0, Math.min(first - 1, next.kfs.length - 1)));
    setSe(null);
    setMode('kf');
    setMsg('Preset deleted (' + removed + ' keyframes).');
  };

`);
after(APP, 'onDetachPreset={detachPreset}\n', '        onDeletePreset={deletePreset}\n');

// Keep deleted presets deleted when the timeline is rebuilt (card / substitution switches).
const PIPE = 'src/ai/directorPipeline.js';
after(PIPE, "import { applyPresetDurations } from '../presetTiming.js';\n",
  "import { removePreset } from '../presetDelete.js';\n");
after(PIPE, 'finalizeTimeline(project, moments, scripts, { replayLimit: project.meta?.replayLimit });\n',
  '  (project.meta?.deletedPresets || []).forEach((group) => removePreset(project, group));\n');
before(PIPE, '  project.agents = { budget: budget.snapshot(), bus: agentBus.list() };',
  '  if (project.meta) delete project.meta.deletedPresets;\n');

// ---------- buttons and labels ----------
const SIDE = 'src/SidePanel.jsx';
replace(SIDE, 'onDetachPreset, onKeyframePlayerVisibility,',
  'onDetachPreset, onDeletePreset, onKeyframePlayerVisibility,');
after(SIDE, '<button onClick={() => onDetachPreset?.(kf.preset.group)}>Detach preset</button>',
  '\n            <button className="dng" onClick={() => onDeletePreset?.(kf.preset.group)}>Delete preset</button>');
before(SIDE, '<Section title="Insert an opening passing sequence">', String.raw`<Section title="Presets in this replay">
          {!D.kfs.some((f) => f.preset) && <p className="hint">No presets yet.</p>}
          {D.kfs.map((f, i) => (!f.preset?.group ||
            D.kfs.findIndex((x) => x.preset?.group === f.preset.group) !== i) ? null :
            <div className="r" key={f.preset.group}>
              <button onClick={() => onSelectKeyframe?.(i)}>
                {Math.floor(f.minute || 0)}' {PRESETS[f.preset.id]?.label || f.preset.id} · {f.t.toFixed(1)} s
              </button>
              <button className="dng" onClick={() => onDeletePreset?.(f.preset.group)}>Delete</button>
            </div>)}
        </Section>
        `);
replace(SIDE, 'Changes apply only to this keyframe, not the rest of the preset group.',
  'Add places the player at the centre from this keyframe to the end of the preset. Remove applies to this keyframe only.');
replace(SIDE, "'Preset group changes affect only this keyframe.'",
  "'Add applies to the rest of this preset. Remove applies to this keyframe only.'");
replace(SIDE, '>Add in formation</button>', '>Add at centre</button>');
replace('src/Timeline.jsx', '>+ Add in formation</button>', '>+ Add at centre</button>');

// ---------- write only if everything matched ----------
if (errors.length) {
  console.error('Nothing was changed:\n- ' + errors.join('\n- '));
  process.exit(1);
}
for (const [path, text] of created) {
  writeFileSync(path, text);
  console.log('Wrote ' + path);
}
for (const [path, file] of files) {
  if (file.text === file.before) continue;
  const backup = path + '.bak-presets';
  if (!existsSync(backup)) writeFileSync(backup, file.raw);
  writeFileSync(path, file.crlf ? file.text.replace(/\n/g, '\r\n') : file.text);
  console.log('Updated ' + path);
}
console.log('Done. Now run: npm run build');