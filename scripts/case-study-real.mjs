import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadMatch } from '../src/importer.js';
import { generateMatch } from '../src/ai/directorPipeline.js';

const root = process.cwd();
const fixture = JSON.parse(await readFile(
  join(root, 'scripts', 'fixtures', 'real-madrid-osasuna-2026-12-13.json'),
  'utf8'
));
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const text = String(url);
  let data;
  if (text.endsWith('/matches/m_0ZUVTx')) data = fixture.match;
  else if (text.endsWith('/lineups')) data = fixture.lineups;
  else if (text.endsWith('/events')) data = fixture.events;
  else if (text.endsWith('/stats')) data = fixture.stats;
  else if (text.endsWith('/shots')) data = fixture.shots;
  else if (text.endsWith('/live')) data = fixture.live;
  else throw new Error(`Unexpected fixture request: ${text}`);
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};
let project;
try {
  const imported = await loadMatch('m_0ZUVTx');
  project = await generateMatch(imported.D, { model: 'gpt-4.1-mini' });
} finally {
  globalThis.fetch = originalFetch;
}

const output = join(root, 'output', 'real-madrid-osasuna');
await mkdir(output, { recursive: true });
const captures = [];
const port = '5175';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
  '--host', '127.0.0.1', '--port', port, '--strictPort'
], { cwd: root, stdio: 'ignore' });

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('Browser screenshots: not run (Playwright unavailable)');
  process.exit(0);
}

let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, 'Vite became ready');
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PEAKKICK_BROWSER_PATH
        ? { executablePath: process.env.PEAKKICK_BROWSER_PATH }
        : {})
    });
  } catch (error) {
    console.log(`Browser screenshots: not run (Chromium unavailable: ${error.message})`);
    server.kill('SIGTERM');
    process.exit(0);
  }
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await page.addInitScript((projectData) => {
    localStorage.setItem('peakkick-studio-v3', JSON.stringify(projectData));
  }, project);
  await page.goto(url, { waitUntil: 'networkidle' });

  const captureFrame = async (frame, name, label) => {
    const index = project.kfs.indexOf(frame);
    assert.ok(index >= 0);
    await page.locator(`[data-i="${index}"]`).dispatchEvent('pointerdown', {
      pointerType: 'mouse', button: 0, buttons: 1, clientX: 1, clientY: 1
    });
    await page.locator('body').dispatchEvent('pointerup', {
      pointerType: 'mouse', button: 0, buttons: 0
    });
    await page.waitForTimeout(100);
    const file = `${name}.png`;
    await page.locator('#c').screenshot({ path: join(output, file) });
    captures.push(`- ${label}: [${file}](./${file})`);
  };

  const firstPreset = project.kfs.find((frame) =>
    frame.preset?.tactical && frame.comment?.type !== 'goal'
  );
  if (firstPreset) await captureFrame(firstPreset, '01-mid-build-up', 'Mid-build-up preset (no GOAL text)');
  const firstGoal = project.kfs.find((frame) =>
    frame.apiFact && frame.ev === 'goal' && frame.comment?.type === 'goal'
  );
  if (firstGoal) await captureFrame(firstGoal, '02-goal-frame', 'Goal frame');
  const firstCard = project.kfs.find((frame) => frame.ev === 'card');
  if (firstCard) await captureFrame(firstCard, '03-card-notification', 'Yellow-card notification');
  const firstSub = project.kfs.find((frame) => frame.ev === 'sub');
  if (firstSub) await captureFrame(firstSub, '04-substitution-notification', 'Substitution notification');
  const ht = project.kfs.find((frame) => frame.ph === 'HT');
  if (ht) await captureFrame(ht, '05-half-time', 'Half-time summary');
  const ft = project.kfs.find((frame) => frame.ph === 'FT');
  if (ft) await captureFrame(ft, '06-full-time', 'Full-time summary');
  const frame65 = project.kfs.reduce((best, frame) =>
    Math.abs((frame.minute || 0) - 65) < Math.abs((best.minute || 0) - 65) ? frame : best,
    project.kfs[0]
  );
  await captureFrame(frame65, '07-scoreboard-65', 'Scoreboard at 65 minutes');

  const report = [
    '# Real Madrid v Osasuna case study',
    '',
    `Match: ${project.match?.id || 'm_0ZUVTx'}, ${project.teams.A.name} v ${project.teams.B.name}, 2026-12-13.`,
    `Replay length: ${project.kfs.at(-1)?.t || 0}s; keyframe count: ${project.kfs.length}.`,
    `Goal fact frames: ${project.kfs.filter((frame) => frame.apiFact && frame.ev === 'goal').length}; API goals: ${fixture.events.events.filter((event) => event.event_type === 'goal').length}.`,
    '',
    ...captures,
    ''
  ].join('\n');
  await writeFile(join(output, 'report.md'), report);
  console.log(`Real case study captured ${captures.length} screenshots in ${output}.`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
