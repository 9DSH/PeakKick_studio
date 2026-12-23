// Animated scoreboard height in TV mode. Run after apply-scoreboard-tv.mjs, in the project root:
//   node apply-tv-height.mjs          (undo: node apply-tv-height.mjs --undo)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const BACKUP = '.tv-height-backup';
const TV = 'src/overlays/tvScreen.js';

// [file, exact text to find, replacement]
const edits = [
  [TV, 'const FADE = 0.35;',
    "const TRANSITION = 0.8; // seconds to resize\nconst ease = (v) => v * v * (3 - 2 * v);"],
  [TV, 'if (now < start - 1e-3 || now >= end) continue;',
    'if (now < start - 1e-3 || now >= end + (edit ? 0 : TRANSITION)) continue;'],
  [TV, 'sync(entry.video, clip, Math.max(0, now - start), end - start, !!options.playing);',
    'sync(entry.video, clip, clamp(now - start, 0, end - start), end - start, !!options.playing && now < end);'],
  [TV, '    const open = edit ? 1 : clamp(Math.min(now - start, end - now) / FADE, 0, 1);\n    return { clip, video: entry.video, open };',
    [
      '    const rise = (Math.min(now, end) - start) / TRANSITION;',
      '    const fall = 1 - Math.max(0, now - end) / TRANSITION;',
      '    const open = edit ? 1 : clamp(Math.min(rise, fall), 0, 1);',
      '    const target = clamp(D.meta.tvHeight ?? 570, RECT.h, 900);',
      '    const height = RECT.h + (target - RECT.h) * ease(clamp((open - 0.3) / 0.7, 0, 1));',
      '    return { clip, video: entry.video, open, height };'
    ].join('\n')],
  [TV, '  const grow = clamp(open * 2 - 1, 0, 1);',
    '  const grow = ease(clamp((open - 0.3) / 0.4, 0, 1));'],
  [TV, '  const h = (RECT.h - 20) * size * grow;',
    '  const fullH = (tv.height - 20) * size;\n  const h = fullH * grow;'],
  [TV, '  const cy = RECT.y + RECT.h / 2;',
    '  const cy = RECT.y + tv.height / 2;'],
  [TV, '    const fullH = (RECT.h - 20) * size;\n', ''],

  ['src/engine.js',
    '  panel(ctx, 40, 6, 1000, 285);\n  const tv = tvState(D, options, edit);\n  if (!tv || tv.open < 0.5) {\n  ctx.save();\n  if (tv) ctx.globalAlpha = 1 - tv.open * 2;',
    '  const tv = tvState(D, options, edit);\n  panel(ctx, 40, 6, 1000, tv ? tv.height : 285);\n  if (!tv || tv.open < 0.3) {\n  ctx.save();\n  if (tv) ctx.globalAlpha = 1 - tv.open / 0.3;'],
  // Move the notification banner down only as far as the taller board would cover it.
  ['src/engine.js', '  drawNotifications(ctx, D, t, edit, D.kfs[sel]);',
    [
      '  const bannerY = D.meta.overlays?.notifications?.y ?? 298;',
      '  const push = tv ? Math.max(0, Math.min(tv.height - 285, tv.height + 14 - bannerY)) : 0;',
      '  ctx.save();',
      '  ctx.translate(0, push);',
      '  drawNotifications(ctx, D, t, edit, D.kfs[sel]);',
      '  ctx.restore();'
    ].join('\n')],

  ['src/TvPanel.jsx', '      {!windows.length && <p className="hint">Generate the replay first, then upload the goal videos here.</p>}',
    [
      '      <label className="sl">Scoreboard height in TV mode',
      '        <input type="range" min="285" max="900" step="5" value={D.meta.tvHeight ?? 570}',
      '          onChange={(e) => upd((d) => { d.meta.tvHeight = +e.target.value; })} />',
      '        <span>{D.meta.tvHeight ?? 570} px</span>',
      '      </label>',
      '      {!windows.length && <p className="hint">Generate the replay first, then upload the goal videos here.</p>}'
    ].join('\n')],

  ['src/App.jsx', '    nd.meta.tvClips = D.meta.tvClips || {};',
    '    nd.meta.tvClips = D.meta.tvClips || {};\n    nd.meta.tvHeight = D.meta.tvHeight;']
];

const save = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

if (!existsSync(TV)) stop('Run apply-scoreboard-tv.mjs first, from the project root.');
const touched = [...new Set(edits.map((e) => e[0]))];

if (process.argv.includes('--undo')) {
  if (!existsSync(join(BACKUP, TV))) stop('No backup found.');
  touched.forEach((path) => save(path, readFileSync(join(BACKUP, path))));
  console.log('Restored the files from before this change.');
  process.exit(0);
}

if (readFileSync(TV, 'utf8').includes('const TRANSITION')) stop('Already installed. Nothing changed.');

const output = {};
const crlf = {};
const problems = [];
for (const [path, find, replace] of edits) {
  if (output[path] == null) {
    const raw = readFileSync(path, 'utf8');
    crlf[path] = raw.includes('\r\n');
    output[path] = raw.replace(/\r\n/g, '\n');
  }
  const count = output[path].split(find).length - 1;
  if (count !== 1) problems.push(path + ': expected 1 match, found ' + count + ' for: ' + find.split('\n')[0].trim());
  else output[path] = output[path].replace(find, () => replace);
}
if (problems.length) stop('Nothing changed.\n' + problems.join('\n'));

touched.forEach((path) => save(join(BACKUP, path), readFileSync(path)));
touched.forEach((path) => save(path, crlf[path] ? output[path].replace(/\n/g, '\r\n') : output[path]));
console.log('Done. Now run:\n  npm run build\n  npm run dev');