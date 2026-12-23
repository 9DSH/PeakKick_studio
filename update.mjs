#!/usr/bin/env node
// Run in the project root AFTER the first two scripts.
//   node update-goal-stats-preset.mjs          (apply)
//   node update-goal-stats-preset.mjs --undo   (restore)
import fs from 'node:fs';
import path from 'node:path';

const BACKUP = '.backup-fieldstats-3';
const fail = (m) => { console.error('STOPPED, nothing was changed: ' + m); process.exit(1); };
if (process.argv.includes('--undo')) {
  if (!fs.existsSync(BACKUP)) fail('no backup found.');
  fs.cpSync(BACKUP, '.', { recursive: true });
  fs.rmSync(BACKUP, { recursive: true });
  console.log('Restored.');
  process.exit(0);
}
if (fs.existsSync(BACKUP)) fail('this update is already applied.');

const output = new Map(), originals = new Map();
function patch(file, edits) {
  if (!fs.existsSync(file)) fail(file + ' not found. Run the first two scripts, from the project root.');
  const raw = fs.readFileSync(file, 'utf8');
  let text = raw.replace(/\r\n/g, '\n');
  for (const [name, pattern, replacement] of edits) {
    if (!pattern.test(text)) fail(file + ': could not find "' + name + '".');
    text = text.replace(pattern, () => replacement);
  }
  originals.set(file, raw);
  output.set(file, raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
}

patch('src/engine.js', [
  ['scorer ring', /[ \t]*ctx\.strokeStyle = `rgba\(255,255,255,\$\{\.5[\s\S]*?ctx\.stroke\(\);\n/, ''],
  ['GOAL text', /\s*ctx\.globalAlpha = Math\.min\(1, \(2\.4 - k\) \/ \.5\);[\s\S]*?ctx\.fillText\('GOAL!', 0, 0\);\s*ctx\.restore\(\);/, '']
]);
patch('src/overlays/fieldStats.js', [
  ['writing setting', /    holdSeconds: clamp\(/, '    writeSeconds: clamp(s.writeSeconds, 0.5, 8, 2),\n    holdSeconds: clamp('],
  ['timing', /\/\/ The goal whose stats[\s\S]*?(?=  const team = frame\.goalFor)/, `// The goal preset running at match time t: from its first keyframe until its
// celebration ends (the kick-off or reset that follows).
export function goalWindowAt(D, t, includeHidden = false) {
  const kfs = D.kfs, seen = new Set();
  for (let i = 0; i < kfs.length; i++) {
    const frame = kfs[i];
    if (!(showsStats(frame) || (includeHidden && isGoalFrame(frame)))) continue;
    const group = frame.preset?.group, moment = frame.momentId;
    const key = group || moment || frame.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const same = (f) => !f.reset && !f.kickoffRestart && (group
      ? f.preset?.group === group
      : !!moment && f.momentId === moment && f.generated?.source !== 'quiet-moment');
    let first = i, next = i + 1;
    while (first > 0 && same(kfs[first - 1])) first--;
    while (next < kfs.length && (same(kfs[next]) ||
      (kfs[next].celebration && kfs[next].momentId === moment))) next++;
    let startT = kfs[first].t;
    let endT = kfs[next]?.t ?? kfs[kfs.length - 1].t + 1.2;
    if (!group && !moment) { // a hand-made goal with no preset
      startT = frame.t - 3;
      endT = frame.t + 3;
    }
    if (t >= startT && t < endT) return { frame, startT, endT };
  }
  return null;
}

export function drawFieldStats(ctx, D, v, { proj, t, frame: editFrame }) {
  const settings = normalizeFieldStats(D.meta?.overlays?.goalPopup);
  if (!settings.enabled || !settings.stats.length) return;
  const time = editFrame ? editFrame.t : t;
  const span = goalWindowAt(D, time);
  if (!span) return;
  const { frame, startT, endT } = span;
  let progress = 1, alpha = 0.94;
  if (!editFrame) {
    progress = Math.min(1, (time - startT) / Math.min(settings.writeSeconds, (endT - startT) * 0.8));
    alpha *= Math.min(1, (endT - time) / 0.3);
  }
`]
]);
patch('src/FieldStatsSettings.jsx', [
  ['import', /import \{ DEFAULT_STATS, STAT_SOURCES, autoValue, showsStats \}/, 'import { DEFAULT_STATS, STAT_SOURCES, autoValue, showsStats, goalWindowAt }'],
  ['sliders', /  \['delay', [^\n]*\n/, "  ['writeSeconds', 'Writing time (s)', 0.5, 8, 0.5],\n"],
  ['selected frame', /const kf = D\.kfs\[sel\];/, 'const kf = goalWindowAt(D, D.kfs[sel].t, true)?.frame || D.kfs[sel];'],
  ['frame edit', /const f = d\.kfs\[sel\];/, 'const f = d.kfs.find((x) => x.id === kf.id);'],
  ['preview', /  const preview = \(\) => \{[\s\S]*?\n  \};\n/, `  const preview = () => {
    const span = goalWindowAt(D, kf.t);
    if (!span) return;
    const at = span.startT + Math.min(settings.writeSeconds, (span.endT - span.startT) * 0.8);
    onPreview?.(matchTimeToPresentationTime(D, at));
  };
`]
]);

for (const [file, raw] of originals) {
  fs.mkdirSync(path.join(BACKUP, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(BACKUP, file), raw);
}
for (const [file, text] of output) fs.writeFileSync(file, text);
console.log('Updated:\n  ' + [...output.keys()].join('\n  ') + '\nNow run: npm run build');