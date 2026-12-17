import assert from 'node:assert/strict';
import { updateManualMovementPaths } from '../src/engine.js';
import { repairFrames } from '../src/ai/repair.js';
import { regenerateDirectorMoment } from '../src/ai/pipeline.js';

const teams = {
  A: { formation: '4-3-3', players: [
    { role: 'GK', row: 1, col: 1, grid: '1:1', bench: false },
    { role: 'CB', row: 2, col: 1, grid: '2:1', bench: false },
    { role: 'CM', row: 3, col: 1, grid: '3:1', bench: false },
    { role: 'ST', row: 4, col: 1, grid: '4:1', bench: false }
  ] },
  B: { formation: '4-3-3', players: [
    { role: 'GK', row: 1, col: 1, grid: '1:1', bench: false },
    { role: 'CB', row: 2, col: 1, grid: '2:1', bench: false },
    { role: 'CM', row: 3, col: 1, grid: '3:1', bench: false },
    { role: 'ST', row: 4, col: 1, grid: '4:1', bench: false }
  ] }
};
const project = {
  teams,
  kfs: [
    { id: 1, t: 0, minute: 0, sw: false, field: 'full', A: [[34,5],[34,20],[34,35],[34,50]], B: [[34,100],[34,85],[34,70],[34,55]], ball: [34,52.5], movements: {}, comment: { type: 'info' }, momentId: 'opening-1' },
    { id: 2, t: 2, minute: 2, sw: false, field: 'full', A: [[34,5],[34,20],[34,35],[34,50]], B: [[34,100],[34,85],[34,70],[34,55]], ball: [34,52.5], movements: {}, comment: { type: 'info' }, momentId: 'opening-1' },
    { id: 3, t: 4, minute: 4, sw: false, field: 'full', A: [[34,25],[34,20],[34,35],[34,50]], B: [[34,100],[34,85],[34,70],[34,55]], ball: [34,52.5], movements: {}, comment: { type: 'info' }, momentId: 'opening-1' }
  ]
};
updateManualMovementPaths(project, 1, 'A0', [40, 30]);
assert.deepEqual(project.kfs[1].A[0], [40, 30]);
assert.deepEqual(project.kfs[1].movements.A0.start, [34, 5]);
assert.deepEqual(project.kfs[1].movements.A0.end, [40, 30]);
assert.deepEqual(project.kfs[2].movements.A0.start, [40, 30]);
assert.deepEqual(project.kfs[2].movements.A0.end, [34, 25]);

const repaired = repairFrames({ teams }, [{ ...project.kfs[1], t: 75 }]);
assert.equal(repaired[0].t, 75, 'repair accepts uncapped replay times');

const cached = structuredClone(project);
cached.source = { id: 'fixture' };
cached.match = { id: 'fixture' };
cached.meta = { replayLimit: { enabled: false, seconds: 60 }, initialPassCount: 3 };
cached.events = [];
cached.narration = [];
cached.directorScripts = {
  cacheKey: 'phase5-test',
  source: 'rule',
  fallbackCount: 1,
  scripts: [{ momentType: 'opening', side: 'A', actions: [], outcome: null }],
  momentKeys: ['opening-1'],
  rosterBaseline: {
    A: teams.A.players.map(() => ({ join: null, leave: null, bench: false })),
    B: teams.B.players.map(() => ({ join: null, leave: null, bench: false }))
  }
};
const regenerated = regenerateDirectorMoment(cached, 'opening-1');
assert.equal(regenerated.directorScripts.source, 'mixed');
assert.equal(regenerated.kfs.length >= 2, true);

console.log('Phase 5 editing, storage-limit, and moment-regeneration checks passed.');
