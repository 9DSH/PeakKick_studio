#!/usr/bin/env node
// Run from the project root, after apply-preset-celebration.mjs:
//   node update-celebration-speed.mjs
import fs from 'node:fs';

const files = new Map();
const problems = [];
function swap(file, pattern, next) {
  if (!files.has(file)) {
    if (!fs.existsSync(file)) {
      console.error(file + ' not found. Run apply-preset-celebration.mjs first, from the project root.');
      process.exit(1);
    }
    const raw = fs.readFileSync(file, 'utf8');
    files.set(file, { text: raw.replace(/\r\n/g, '\n'), crlf: raw.includes('\r\n') });
  }
  const entry = files.get(file);
  if (!pattern.test(entry.text)) problems.push(file + ': not found: ' + pattern);
  else entry.text = entry.text.replace(pattern, () => next);
}

const CEL = 'src/presetCelebration.js';
const done = fs.existsSync(CEL) && fs.readFileSync(CEL, 'utf8').includes('RUN_FRAMES');
if (done) {
  console.log('Already updated.');
  process.exit(0);
}

// 3 running keyframes + 1 short hold, about 1.3 to 2.2 s in total.
swap(CEL, /const runSeconds = Math\.max[\s\S]*?const total = moves \+ 2;[^\n]*/,
  `const RUN_FRAMES = 3;
  const HOLD_SECONDS = 0.4;
  const RUN_SPEED = 14; // metres per second: raise for a faster celebration
  const distance = Math.max(...group_.map((e) => {
    const to = targets.get(e.id);
    return Math.hypot(to[0] - e.point[0], to[1] - e.point[1]);
  }));
  const runSeconds = Math.min(1.8, Math.max(0.9, distance / RUN_SPEED));
  const step = runSeconds / RUN_FRAMES;
  const total = RUN_FRAMES + 1;`);
swap(CEL, /const amount = Math\.min\(1, n \/ moves\);/, 'const amount = Math.min(1, n / RUN_FRAMES);');
swap(CEL, /t: round\(goal\.t \+ n \* step\),/,
  't: round(goal.t + Math.min(n, RUN_FRAMES) * step + (n > RUN_FRAMES ? HOLD_SECONDS : 0)),');
swap(CEL, /const shift = total \* step;/, 'const shift = runSeconds + HOLD_SECONDS;');
swap(CEL, /import matchRules, \{ roleSpeed \} from/, 'import matchRules from');

// Rebuild the long celebrations already saved in your project, once.
swap('src/App.jsx', /if \(!project\.meta\.celebrationInPresets\) \{/, 'if (project.meta.celebrationVersion !== 2) {');
swap('src/App.jsx', /project\.meta\.celebrationInPresets = true;/, 'project.meta.celebrationVersion = 2;');
swap('src/ai/directorPipeline.js', /project\.meta\.celebrationInPresets = true;/, 'project.meta.celebrationVersion = 2;');

if (problems.length) {
  console.error('Nothing was changed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
for (const [file, { text, crlf }] of files) {
  fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
  console.log('Updated ' + file);
}