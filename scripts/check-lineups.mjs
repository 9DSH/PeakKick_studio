import assert from 'node:assert/strict';
import { validateLineup } from '../src/importer.js';

function fixture(formation, positionIds, duplicated = false) {
  const starters = positionIds.map((positionId, index) => ({
    player: {
      id: `p${index}`,
      name: `Player ${index}`,
      number: index + 1,
      positionId,
      position: positionId === 1 ? 'Goalkeeper' : '',
      grid: duplicated && index === 1 ? '1:1' : `${positionId === 1 ? 1 : 2}:${index + 1}`,
      pitchX: (index % 4) + 1,
      pitchY: positionId === 1 ? 1 : positionId === 2 ? 3 : positionId === 3 ? 5 : 7
    }
  }));
  return { formation, startXI: starters, substitutes: [
    { player: { id: 'gk-sub', positionId: 0, position: 'Goalkeeper' } },
    { player: { id: 'mid-sub', positionId: 2, position: 'Midfielder' } }
  ] };
}

for (const formation of ['4-3-3', '4-2-3-1', '3-5-2']) {
  const rows = formation.split('-').map(Number);
  const ids = [1, ...rows.flatMap((count, row) => Array(count).fill(row + 2))];
  const result = validateLineup(fixture(formation, ids));
  assert.equal(result.repaired.startXI.filter(({ player }) => player.positionId === 1).length, 1);
  assert.equal(result.repaired.startXI[0].player.positionId, 1, 'starter position_id 1 remains the goalkeeper slot');
  assert.equal(result.repaired.substitutes[0].player.positionId, 0);
  console.info(`Lineup fixture ${formation}: ${result.warnings.length ? result.warnings.join(' ') : 'passed'}`);
}

const missing = validateLineup(fixture('4-3-3', [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
assert.equal(missing.repaired.startXI.filter(({ player }) => player.positionId === 1).length, 1);
assert.equal(missing.repaired.startXI[0].player.positionId, 1, 'missing keeper is repaired to starter slot 1');
assert.ok(missing.warnings.some((warning) => /goalkeeper|keeper/i.test(warning)));

const duplicate = validateLineup(fixture('4-3-3', [1, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11], true));
assert.equal(duplicate.repaired.startXI.filter(({ player }) => player.positionId === 1).length, 1);
assert.ok(duplicate.repaired.startXI.every(({ player }) => !player.grid || String(player.grid).length > 0));
assert.ok(duplicate.warnings.some((warning) => /Duplicate|formation slot/i.test(warning)));

console.log('Lineup validation fixtures passed.');
