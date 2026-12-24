// Independent stinger switches: half-time and after presets.
// Run after add-preset-stinger.mjs:  node split-stinger-switches.mjs
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';

const EDITS = {
  'src/overlays/presentationClock.js': [
    ['cfg.enabled === false || cfg.afterPresets === false', 'cfg.afterPresets === false'],
    ["if (hold.type === 'stinger' && !hold.data.preset) return", "if (hold.type === 'stinger') return"]
  ],
  // The presentation clock already decides which stingers play.
  'src/overlays/stinger.js': [['  if (cfg.enabled === false) return;\n', '']],
  'src/SidePanel.jsx': [
    ['<Section title="Half-time logo transition">', '<Section title="Logo stinger">'],
    ['patchStinger({enabled:e.target.checked})}/>Enabled</label>',
      'patchStinger({enabled:e.target.checked})}/>Play at half-time</label>'],
    ['/>Also play after each preset</label>', '/>Play after each preset</label>']
  ]
};

const fail = (message) => { console.error('Stopped, nothing was changed. ' + message); process.exit(1); };

if (!existsSync('src/overlays/presentationClock.js')) fail('Run this from the project root folder.');

const results = {};
for (const [path, edits] of Object.entries(EDITS)) {
  const original = readFileSync(path, 'utf8');
  const crlf = original.includes('\r\n');
  let text = original.replace(/\r\n/g, '\n');
  for (const [find, replacement] of edits) {
    const count = text.split(find).length - 1;
    if (count !== 1) fail(`${path}: expected one match for "${find.trim()}", found ${count}. Is add-preset-stinger.mjs applied, and this one not yet?`);
    text = text.replace(find, () => replacement);
  }
  results[path] = crlf ? text.replace(/\n/g, '\r\n') : text;
}

for (const [path, text] of Object.entries(results)) {
  copyFileSync(path, path + '.bak-switches');
  writeFileSync(path, text);
  console.log('updated', path);
}
console.log('Done. Restart "npm run dev" if the page does not reload.');