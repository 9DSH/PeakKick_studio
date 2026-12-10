import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { demo } from '../src/engine.js';
import { buildMatch, toLineup } from '../src/importer.js';
import { auditProject } from '../src/simulationAudit.js';
import { getSettingAudit, RULES, USED_BY, liveRuleParams } from '../src/simulationRules.js';

const expected = [
  ...['O1', 'O2', 'O3'],
  ...Array.from({ length: 4 }, (_, index) => `Z${index + 1}`),
  ...Array.from({ length: 8 }, (_, index) => `G${index + 1}`),
  ...Array.from({ length: 8 }, (_, index) => `M${index + 1}`),
  ...Array.from({ length: 8 }, (_, index) => `P${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `B${index + 1}`),
  'S1'
];
assert.deepEqual(RULES.map((rule) => rule.id), expected, 'registry includes the documented rule inventory');
assert.ok(RULES.every((rule) => ['active', 'partial', 'dead'].includes(rule.status)));

const behaviorConfigText = await readFile(new URL('../src/behaviorConfig.js', import.meta.url), 'utf8');
const motionText = await readFile(new URL('../src/motion.js', import.meta.url), 'utf8');
const importerText = await readFile(new URL('../src/importer.js', import.meta.url), 'utf8');
const appText = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const panelText = await readFile(new URL('../src/SidePanel.jsx', import.meta.url), 'utf8');
const sourceText = new Map([
  ['src/behaviorConfig.js', behaviorConfigText],
  ['src/motion.js', motionText],
  ['src/importer.js', importerText],
  ['src/App.jsx', appText],
  ['src/SidePanel.jsx', panelText],
  ['src/movementEngine.js', await readFile(new URL('../src/movementEngine.js', import.meta.url), 'utf8')]
]);
for (const [key, consumers] of Object.entries(USED_BY)) {
  const leaf = key.split('.').at(-1);
  assert.ok([behaviorConfigText, motionText, importerText, appText, panelText].some((text) => text.includes(leaf)),
    `${key} remains present in its source configuration`);
  for (const consumer of consumers) {
    assert.ok(sourceText.get(consumer)?.includes(leaf), `${consumer} still reads documented parameter ${key}`);
  }
}

const project = demo();
project.meta.motion = { spinProbability: 0.91 };
const spin = RULES.find((rule) => rule.id === 'B8');
assert.equal(liveRuleParams(spin, project).probability, 0.91, 'rule parameters are read live');
assert.ok(!getSettingAudit(project).some((setting) => setting.key === 'budget.idleSequenceSeconds'),
  'idle sequence settings are wired into import and re-simulation');
assert.deepEqual(getSettingAudit(project), [], 'all current settings have documented consumers');

const manualStart = structuredClone(project.kfs[0]);
const manualEnd = structuredClone(project.kfs[1]);
manualStart.manual = { players: ['A0'] };
manualEnd.manual = { players: ['A0'] };
manualEnd.A[0] = [62, 70];
project.kfs = [manualStart, manualEnd];
const audit = auditProject(project, { hz: 10 });
assert.equal(audit.hz, 10);
assert.ok(audit.rules.some((rule) => rule.id === 'A-SPEED' && Array.isArray(rule.offenders)));
assert.ok(audit.rules.some((rule) => rule.id === 'A-SUBS'));
assert.deepEqual(audit.deadSettings, [], 'live audit reports no unwired settings');
assert.ok(audit.rules.find((rule) => rule.id === 'A-SPEED').offenders.some((offender) => offender.id === 'A0'),
  'audit detects a manual track speed violation from baked samples');

const boundaryProject = structuredClone(project);
const boundaryStart = structuredClone(manualStart);
const boundaryMiddle = structuredClone(manualEnd);
const boundaryEnd = structuredClone(manualEnd);
boundaryStart.t = 0;
boundaryStart.A[0] = [10, 20];
boundaryMiddle.t = 0.05;
boundaryMiddle.A[0] = [60, 70];
boundaryEnd.t = 0.2;
boundaryEnd.A[0] = [60, 70];
boundaryProject.kfs = [boundaryStart, boundaryMiddle, boundaryEnd];
const boundaryAudit = auditProject(boundaryProject, { hz: 10 });
assert.ok(boundaryAudit.rules.find((rule) => rule.id === 'A-SPEED').offenders.some((offender) =>
  offender.id === 'A0' && offender.time === 0.05
), 'audit samples exact keyframe boundaries even when they fall between regular ticks');

const importedLineup = (id, name) => toLineup({ id, name }, {
  formation: '4-4-2',
  starters: Array.from({ length: 11 }, (_, index) => ({
    player_id: `${id}-${index}`, shirt_number: index + 1, name: `${name} ${index + 1}`,
    position: index === 0 ? 'Goalkeeper' : index < 5 ? 'Defender' : index < 9 ? 'Midfielder' : 'Forward',
    position_id: index + 1
  })),
  subs: [1, 2, 3].map((number) => ({
    player_id: `${id}-sub${number}`, shirt_number: 11 + number, name: `${name} Sub ${number}`,
    position: number === 1 ? 'Defender' : number === 2 ? 'Midfielder' : 'Forward',
    position_id: number === 1 ? 2 : number === 2 ? 6 : 9
  }))
});
const importedEvent = (minute, type, team, player, detail = '') => ({
  type, detail, time: { elapsed: minute, extra: 0 }, team: { id: team },
  player: { id: `${team}-${player}` },
  ...(type === 'subst' ? {
    assist: { id: `${team}-sub${minute === 55 ? 1 : minute === 58 ? 2 : 3}` }
  } : {})
});
const importedEvents = [
  importedEvent(12, 'Card', 1, 6, 'Yellow Card'),
  importedEvent(19, 'Card', 2, 5, 'Yellow Card'),
  importedEvent(35, 'Goal', 1, 9, 'Normal Goal'),
  importedEvent(42, 'Card', 1, 10, 'Yellow Card'),
  importedEvent(55, 'subst', 1, 8),
  importedEvent(58, 'subst', 2, 7),
  importedEvent(68, 'Goal', 2, 10, 'Normal Goal'),
  importedEvent(79, 'subst', 1, 9)
];
const importedProject = buildMatch({
  fixture: { id: 'rules-audit-sample', date: '2026-03-01' },
  league: { name: 'Rules audit sample' },
  teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } }
}, [importedLineup(1, 'Home'), importedLineup(2, 'Away')], importedEvents, []);
const importedAudit = auditProject(importedProject, { hz: 10 });
assert.equal(importedEvents.filter((event) => event.type === 'Goal').length, 2);
assert.equal(importedEvents.filter((event) => event.type === 'subst').length, 3);
assert.equal(importedEvents.filter((event) => event.type === 'Card').length, 3);
for (const id of ['A-ZONES', 'A-SPEED', 'A-TELEPORTS', 'A-VISIBILITY', 'A-SUBS', 'A-DEAD']) {
  assert.equal(importedAudit.rules.find((rule) => rule.id === id).pass, true,
    `${id} passes on the imported multi-event audit sample`);
}

console.log(`check-rules: ok (${RULES.length} documented rules, ${getSettingAudit(project).length} unwired settings)`);
