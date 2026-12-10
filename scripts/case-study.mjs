import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const output = join(root, 'case-studies', '2026-12-10', 'scoreline-2-2');
const fixturePath = join(root, 'fixtures', 'scoreline-2-2.json');
const scenario = JSON.parse(await readFile(fixturePath, 'utf8'));
await mkdir(output, { recursive: true });

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch (error) {
  throw new Error('Playwright is required. Install Chromium with `npx playwright install chromium`.', { cause: error });
}

const port = '5174';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', [
  'run', 'dev', '--', '--host', '127.0.0.1', '--port', port, '--strictPort'
], { cwd: root, stdio: 'ignore' });
let browser;

try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error(`Vite did not become ready at ${url}.`);

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  scenario.meta.showZoneDebug = true;
  scenario.meta.showLineupDebug = true;
  await page.addInitScript((project) => {
    localStorage.setItem('peakkick-studio-v3', JSON.stringify(project));
  }, scenario);
  await page.goto(url, { waitUntil: 'networkidle' });

  const captures = [];
  const captureFrame = async (frame, name, label, expectedText) => {
    const index = scenario.kfs.indexOf(frame);
    await page.locator(`[data-i="${index}"]`).dispatchEvent('pointerdown', {
      pointerType: 'mouse', button: 0, buttons: 1, clientX: 1, clientY: 1
    });
    await page.locator('body').dispatchEvent('pointerup', {
      pointerType: 'mouse', button: 0, buttons: 0
    });
    await page.waitForTimeout(100);
    const description = await page.getByLabel('Description').inputValue();
    if (!description.includes(expectedText)) {
      throw new Error(`Selected the wrong keyframe for ${label}: "${description}".`);
    }
    const file = `${name}.png`;
    await page.locator('#c').screenshot({ path: join(output, file) });
    captures.push(`- ${label}: [${file}](./${file})`);
  };

  for (let index = 0; index < scenario.events.length; index++) {
    const event = scenario.events[index];
    const frame = scenario.kfs.find((keyframe) =>
      keyframe.evId === event.id && keyframe.goalFor
    );
    if (!frame) throw new Error(`Could not find the goal keyframe for event ${event.id}.`);
    const side = event.side === 'A' ? 'northbridge' : 'riverside';
    await captureFrame(frame, `goal-${index + 1}-${side}-${event.minute}m`,
      `${event.minute}' ${event.side === 'A' ? 'Northbridge' : 'Riverside'} goal (${frame.score.join('-')})`,
      event.text);
  }

  const halfTime = scenario.kfs.find((frame) => frame.ph === 'HT');
  const fullTime = scenario.kfs.find((frame) => frame.ph === 'FT');
  if (!halfTime || !fullTime) throw new Error('Scenario is missing a half-time or full-time frame.');
  await captureFrame(halfTime, 'half-time-1-1', 'Half-time (1-1)', 'Half-time');
  await captureFrame(fullTime, 'full-time-2-2', 'Full time (2-2)', 'Full time');

  const report = [
    '# 2-2 role-zone case study',
    '',
    'Synthetic match: Northbridge 2-2 Riverside, with a 1-1 half-time score.',
    'Each capture shows the complete pitch, all 22 players, role-zone envelopes, and lineup role labels.',
    '',
    ...captures,
    ''
  ].join('\n');
  await writeFile(join(output, 'report.md'), report);
  console.log(`Captured ${captures.length} event/scoreline screenshots in ${output}.`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
