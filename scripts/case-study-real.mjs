import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadMatch } from '../src/importer.js';
import { generateMatch } from '../src/ai/directorPipeline.js';
import { rebuildDirectorTimelineFromCache } from '../src/ai/directorPipeline.js';
import { buildNotifications } from '../src/overlays/notifications.js';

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

const syntheticMultiFrame = project.kfs.find((frame) =>
  frame.ev === 'sub' && Number(frame.minute) === 79
) || project.kfs.find((frame) => frame.ev === 'sub');
if (syntheticMultiFrame) {
  syntheticMultiFrame.evId = 'multi-swap-case';
  project.events.push({
    id: 'multi-swap-case',
    kind: 'sub',
    m: syntheticMultiFrame.minute || 79,
    h: 2,
    team: 'A',
    swaps: [
      { k: 'A', i: 'A1', o: 'A0' },
      { k: 'A', i: 'A3', o: 'A2' }
    ]
  });
}

const firstGoalForResim = project.kfs.find((frame) =>
  frame.apiFact && frame.ev === 'goal' && frame.comment?.type === 'goal'
);
if (firstGoalForResim) {
  const team = firstGoalForResim.goalFor || 'A';
  const assistIndex = project.teams[team]?.players?.findIndex((player) => player) ?? -1;
  firstGoalForResim.popup = {
    ...(firstGoalForResim.popup || {}),
    distance: 21,
    ...(assistIndex >= 0 ? { assist: `${team}${assistIndex}` } : {})
  };
  if (project.directorScripts?.scripts) {
    project = rebuildDirectorTimelineFromCache(project);
  }
}

const output = join(root, 'artifacts', 'stats-cards');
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
  if (firstGoal) {
    await captureFrame(firstGoal, '01-goal-popup-with-distance-assist', 'Goal popup with distance and assist');
    const scoringTeam = firstGoal.goalFor || 'A';
    const assist = project.teams[scoringTeam]?.players?.find((player) => player != null);
    if (assist) {
      const assistIndex = project.teams[scoringTeam].players.indexOf(assist);
      firstGoal.popup = { ...(firstGoal.popup || {}), distance: 21, assist: `${scoringTeam}${assistIndex}` };
      await page.evaluate((projectData) => {
        localStorage.setItem('peakkick-studio-v3', JSON.stringify(projectData));
      }, project);
      await page.reload({ waitUntil: 'networkidle' });
      await captureFrame(firstGoal, '02-goal-popup-after-sidebar-edit', 'Goal popup after sidebar edit');
      await page.getByText('Presets', { exact: true }).click();
      await page.getByText('Goal pop-up stats', { exact: true }).waitFor({ state: 'visible' }).catch(() => {});
      await page.screenshot({ path: join(output, '03-sidebar-presets-goal-stats.png') });
      captures.push('- Presets goal stats: [03-sidebar-presets-goal-stats.png](./03-sidebar-presets-goal-stats.png)');
    }
  }
  const firstCard = project.kfs.find((frame) => frame.ev === 'card');
  if (firstCard) await captureFrame(firstCard, '03-card-notification', 'Yellow-card notification');
  const firstSub = project.kfs.find((frame) => frame.ev === 'sub');
  if (firstSub) await captureFrame(firstSub, '06-sub-notification-avatars-single', 'Single substitution with avatars');
  const multiSubNotification = buildNotifications(project).find((item) =>
    item.type === 'sub' && (item.swaps?.length || 0) >= 2
  );
  const multiSub = multiSubNotification
    ? project.kfs.find((frame) =>
        frame.ev === 'sub' &&
        (frame.evId === multiSubNotification.evId || frame.minute === multiSubNotification.minute)
      )
    : null;
  if (multiSub) await captureFrame(multiSub, '07-sub-notification-avatars-multi', 'Multiple substitutions with avatars');
  if (firstSub) {
    const noPhotoProject = structuredClone(project);
    Object.values(noPhotoProject.teams || {}).forEach((team) => {
      (team.players || []).forEach((player) => { player.photo = null; });
    });
    await page.evaluate((projectData) => {
      localStorage.setItem('peakkick-studio-v3', JSON.stringify(projectData));
    }, noPhotoProject);
    await page.reload({ waitUntil: 'networkidle' });
    await captureFrame(firstSub, '08-sub-notification-no-photo-fallback', 'Substitution avatar fallback');
  }
  const ht = project.kfs.find((frame) => frame.ph === 'HT');
  if (ht) await captureFrame(ht, '04-halftime-card', 'Half-time summary');
  const ft = project.kfs.find((frame) => frame.ph === 'FT');
  if (ft) await captureFrame(ft, '05-fulltime-card', 'Full-time summary');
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
