import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditProject } from '../src/simulationAudit.js';

const root = process.cwd();
const output = join(root, 'case-studies', '2026-12-10', 'scoreline-2-2');
const fixturePath = join(root, 'fixtures', 'scoreline-2-2.json');
const scenario = JSON.parse(await readFile(fixturePath, 'utf8'));
await mkdir(output, { recursive: true });
assert.equal(scenario.events.filter((event) => event.type === 'goal').length, 4,
  'the 2-2 demo contains all four goal events');
assert.equal(scenario.kfs.filter((frame) => frame.lineupStart).length, 2,
  'the demo contains both half-opening lineup snapshots');
for (const half of [1, 2]) {
  const passes = scenario.kfs.filter((frame) => frame.initial && frame.half === half);
  assert.equal(passes.length, 3, `half ${half} contains three opening passes`);
  assert.ok(passes.every((frame) => frame.field === 'full'), `half ${half} opening passes use full view`);
}
assert.equal(scenario.kfs.filter((frame) => frame.generated?.source === 'idle-event').length, 4,
  'the demo has one idle frame after each goal preset');
const audit = auditProject(scenario, { hz: 10 });
assert.deepEqual(audit.rules.filter((rule) => !rule.pass).map((rule) => rule.id), [],
  'the 2-2 demo passes the simulation audit');

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch (error) {
  throw new Error('Playwright is required. Install Chromium with `npx playwright install chromium`.', { cause: error });
}

const port = '5174';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
  '--host', '127.0.0.1', '--port', port, '--strictPort'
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

  const executablePath = process.env.PEAKKICK_BROWSER_PATH;
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {})
  });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  scenario.meta.showZoneDebug = true;
  scenario.meta.showLineupDebug = true;
  await page.addInitScript((project) => {
    localStorage.setItem('peakkick-studio-v3', JSON.stringify(project));
  }, scenario);
  await page.goto(url, { waitUntil: 'networkidle' });

  const captures = [];
  const captureFrame = async (frame, name, label, expectedText, allowedFields = ['full']) => {
    assert.ok(allowedFields.includes(frame.field),
      `${label} uses an allowed view (${allowedFields.join(', ')}); got ${frame.field}`);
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

  const firstLineup = scenario.kfs.find((frame) => frame.lineupStart && frame.half === 1);
  const secondLineup = scenario.kfs.find((frame) => frame.lineupStart && frame.half === 2);
  await captureFrame(firstLineup, 'h1-lineup', 'First-half opening lineup', 'First-half starting lineup');
  for (const [half, name] of [[1, 'h1'], [2, 'h2']]) {
    const openingPasses = scenario.kfs.filter((frame) => frame.initial && frame.half === half);
    for (let index = 0; index < openingPasses.length; index++) {
      await captureFrame(openingPasses[index], `${name}-opening-pass-${index + 1}`,
        `Half ${half} opening pass ${index + 1}`, `Opening pass ${index + 1}`);
    }
    if (half === 1) {
      await captureFrame(secondLineup, 'h2-lineup', 'Second-half opening lineup', 'Second-half starting lineup');
    }
  }

  for (let index = 0; index < scenario.events.length; index++) {
    const event = scenario.events[index];
    const frame = scenario.kfs.find((keyframe) =>
      keyframe.evId === event.id && keyframe.goalFor
    );
    if (!frame) throw new Error(`Could not find the goal keyframe for event ${event.id}.`);
    const side = event.side === 'A' ? 'northbridge' : 'riverside';
    await captureFrame(frame, `goal-${index + 1}-${side}-${event.minute}m`,
      `${event.minute}' ${event.side === 'A' ? 'Northbridge' : 'Riverside'} goal (${frame.score.join('-')})`,
      event.text,
      event.side === 'A'
        ? [frame.sw ? 'home' : 'away']
        : [frame.sw ? 'away' : 'home']);
  }

  const idleFrames = scenario.kfs.filter((frame) => frame.generated?.source === 'idle-event');
  for (let index = 0; index < idleFrames.length; index++) {
    await captureFrame(idleFrames[index], `event-idle-${index + 1}`,
      `Full-view event idle ${index + 1}`, 'Players settle into shape before play resumes');
  }

  const halfTime = scenario.kfs.find((frame) => frame.ph === 'HT');
  const fullTime = scenario.kfs.find((frame) => frame.ph === 'FT');
  if (!halfTime || !fullTime) throw new Error('Scenario is missing a half-time or full-time frame.');
  await captureFrame(halfTime, 'half-time-1-1', 'Half-time (1-1)', 'Half-time');
  await captureFrame(fullTime, 'full-time-2-2', 'Full time (2-2)', 'Full time');
  assert.deepEqual(pageErrors, [], `the case study rendered without browser errors: ${pageErrors.join('; ')}`);

  const report = [
    '# 2-2 role-zone case study',
    '',
    'Synthetic match: Northbridge 2-2 Riverside, with a 1-1 half-time score.',
    'Lineup, opening-pass, and idle captures show all 22 players in full view; goal captures use the defending-goal camera and show only tactical preset participants.',
    '',
    `Audit: ${audit.rules.map((rule) => `${rule.id}: ${rule.summary}`).join('; ')}.`,
    '',
    ...captures,
    ''
  ].join('\n');
  await writeFile(join(output, 'report.md'), report);
  console.log(`Captured ${captures.length} lineup, opening-pass, event-idle, and scoreline screenshots in ${output}.`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
