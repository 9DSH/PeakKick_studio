import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { demo } from '../src/engine.js';

const port = '5176';
const url = `http://127.0.0.1:${port}`;
const project = demo();
project.kfs[3].preset = { id: 'counter', group: 'timeline-move-check', participants: {} };
project.kfs[4].preset = { id: 'counter', group: 'timeline-move-check', participants: {} };
const incomingId = 'A5';
project.teams.A.players.push({ n: 12, name: 'Substitute', role: 'MID', join: 3 });
project.kfs.forEach((frame) => frame.A.push([65.5, 56.5]));
const substitution = project.kfs[2];
substitution.subs = [{ o: 'A1', i: incomingId, k: 'A' }];
substitution.isolation = 'substitution';
substitution.subDuration = 2.4;
substitution.movements = {
  A1: { start: [...substitution.A[1]], end: [65.5, 56.5], duration: 2.4 },
  [incomingId]: { start: [65.5, 56.5], end: [...substitution.A[5]], duration: 2.4 }
};

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch (error) {
  throw new Error('Playwright is required. Install Chromium with `npx playwright install chromium`.', { cause: error });
}

const server = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', port, '--strictPort'
], { cwd: process.cwd(), stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(url)).ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, `Vite did not become ready at ${url}.`);

  const systemBrowser = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ].find((path) => existsSync(path));
  browser = await chromium.launch({ headless: true, ...(systemBrowser ? { executablePath: systemBrowser } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.addInitScript((data) => {
    const request = indexedDB.open('PeakKickReplayStudio', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('projects')) {
        request.result.createObjectStore('projects');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('projects', 'readwrite');
      transaction.objectStore('projects').put(structuredClone(data), 'current-project');
      transaction.oncomplete = () => db.close();
    };
  }, project);
  await page.goto(url, { waitUntil: 'networkidle' });

  const marker = (index) => page.locator(`[data-i="${index}"]`);
  const readTime = async (index) => Number(await marker(index).getAttribute('data-time'));
  const first = await marker(1).boundingBox();
  const second = await marker(2).boundingBox();
  const firstTime = await readTime(1);
  const secondTime = await readTime(2);
  const pxPerSecond = (second.x - first.x) / (secondTime - firstTime);

  await marker(1).click({ modifiers: ['Control'] });
  await marker(2).click({ modifiers: ['Control'] });
  assert.ok(await marker(1).evaluate((element) => element.classList.contains('multi-selected')),
    'Ctrl-click selects multiple keyframes');
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2 + pxPerSecond * 0.2,
    first.y + first.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.ok(Math.abs((await readTime(1)) - firstTime - 0.2) <= 0.1,
    'dragging a selected marker moves the first selected keyframe');
  assert.ok(Math.abs((await readTime(2)) - secondTime - 0.2) <= 0.1,
    'dragging a selected marker moves the other selected keyframe by the same amount');

  const groupFirstTime = await readTime(3);
  const groupLastTime = await readTime(4);
  const groupBracket = page.locator('[data-preset-group="timeline-move-check"]');
  const bracket = await groupBracket.boundingBox();
  assert.ok(bracket, 'preset group has a draggable timeline bracket');
  await page.mouse.move(bracket.x + bracket.width / 2, bracket.y + bracket.height / 2);
  await page.mouse.down();
  await page.mouse.move(bracket.x + bracket.width / 2 + pxPerSecond * 0.2,
    bracket.y + bracket.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.ok(Math.abs((await readTime(3)) - groupFirstTime - 0.2) <= 0.1,
    'dragging the preset bracket moves its first keyframe');
  assert.ok(Math.abs((await readTime(4)) - groupLastTime - 0.2) <= 0.1,
    'dragging the preset bracket moves the whole group');
  assert.ok(Math.abs(
    ((await readTime(4)) - (await readTime(3))) - (groupLastTime - groupFirstTime)
  ) <= 0.01, 'preset group spacing is preserved while moving');
  const firstAfterGroupMove = await readTime(3);
  const lastAfterGroupMove = await readTime(4);
  const nextUnselectedTime = await readTime(5);
  const movedBracket = await groupBracket.boundingBox();
  await page.mouse.move(movedBracket.x + movedBracket.width / 2, movedBracket.y + movedBracket.height / 2);
  await page.mouse.down();
  await page.mouse.move(movedBracket.x + movedBracket.width / 2 + pxPerSecond * 0.7,
    movedBracket.y + movedBracket.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.ok(Math.abs((await readTime(4)) - (nextUnselectedTime - 0.1)) <= 0.01,
    'group dragging clamps before the next unselected keyframe');
  assert.ok(Math.abs(
    ((await readTime(4)) - (await readTime(3))) - (lastAfterGroupMove - firstAfterGroupMove)
  ) <= 0.01, 'clamped group movement preserves internal spacing');

  await marker(1).click();
  await marker(3).click({ modifiers: ['Shift'] });
  assert.ok(await marker(2).evaluate((element) => element.classList.contains('multi-selected')),
    'Shift-click selects the keyframe range between endpoints');

  for (let index = 0; index < project.kfs.length; index++) {
    const marker = page.locator(`[data-i="${index}"]`);
    await marker.waitFor();
    await marker.dispatchEvent('pointerdown', {
      pointerType: 'mouse', button: 0, buttons: 1, clientX: 1, clientY: 1
    });
    await page.locator('body').dispatchEvent('pointerup', {
      pointerType: 'mouse', button: 0, buttons: 0
    });
    await page.locator('body').dispatchEvent('pointerup', {
      pointerType: 'mouse', button: 0, buttons: 0
    });
  }

  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.waitForTimeout((project.kfs.at(-1).t + 1.8) * 1000);
  assert.deepEqual(pageErrors, [], 'selecting all keyframes and playing a substitution replay must not throw');
  console.log('check-render: ok');
} finally {
  await browser?.close();
  server.kill();
}
