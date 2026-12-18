import assert from 'node:assert/strict';
import { generateMatch } from '../src/ai/pipeline.js';

function makeMatch(initialPassCount, idleSequenceSeconds = 3) {
  return {
    source: { id: 'empty' },
    match: { id: 'empty' },
    meta: {
      initialPassCount,
      initialSequenceSeconds: 3,
      idleSequenceSeconds,
      replayLimit: { enabled: false, seconds: 60 },
      ai: { model: 'test-model', maxRetries: 0, timeoutSec: 10 }
    },
    teams: {
      A: { name: 'Home', formation: '4-3-3', players: Array.from({ length: 11 }, (_, i) => ({
        role: i === 0 ? 'GK' : i < 4 ? 'CB' : i < 8 ? 'CM' : 'ST',
        row: i, col: 0, grid: `${i}:0`, name: `A${i}`, n: i + 1
      })) },
      B: { name: 'Away', formation: '4-3-3', players: Array.from({ length: 11 }, (_, i) => ({
        role: i === 0 ? 'GK' : i < 4 ? 'CB' : i < 8 ? 'CM' : 'ST',
        row: i, col: 0, grid: `${i}:0`, name: `B${i}`, n: i + 1
      })) }
    },
    events: [],
    narration: [],
    kfs: [{
      id: 1, t: 0, minute: 0, sw: false, half: 1, field: 'full', lineupStart: true,
      A: Array.from({ length: 11 }, () => [34, 52.5]),
      B: Array.from({ length: 11 }, () => [34, 52.5]),
      ball: [34, 52.5], score: [0, 0], comment: { type: 'info', text: 'Starting lineups' }
    }]
  };
}

async function countFor(initialPassCount) {
  const project = await generateMatch(makeMatch(initialPassCount));
  for (const half of [1, 2]) {
    const lineup = project.kfs.find((frame) => frame.lineupStart && frame.half === half);
    assert.ok(lineup, `half ${half} has a lineup keyframe`);
    for (const team of ['A', 'B']) {
      const ownsTopHalf = (team === 'A') !== (half === 2);
      project.teams[team].players.forEach((player, index) => {
        if (player.bench || player.join === 'never') return;
        const point = lineup[team][index];
        assert.ok(point && point[1] >= 0 && point[1] <= 105,
          `${team}${index} is on the pitch in half ${half}`);
        assert.equal(ownsTopHalf ? point[1] <= 52.5 : point[1] >= 52.5, true,
          `${team}${index} starts in their own half in half ${half}: ${JSON.stringify(point)}; holder ${lineup.hold}`);
      });
    }
    const expectedSide = half === 1 ? 'A' : 'B';
    const holder = lineup.hold;
    assert.equal(holder?.[0], expectedSide, `half ${half} kickoff belongs to the opening team`);
    assert.deepEqual(lineup[expectedSide][Number(holder.slice(1))], [34, 52.5],
      `half ${half} forward starts at the center circle`);
  }
  const openingPasses = project.kfs.filter((frame) =>
    frame.lineupStart || frame.comment?.type === 'pass'
  );
  assert.equal(project.kfs.filter((frame) =>
    frame.momentType === 'quiet' || frame.generated?.source === 'quiet-moment').length >= 2, true,
    'opening periods use quiet-pass frames rather than static idle frames');
  assert.equal(project.kfs.filter((frame) => frame.generated?.source === 'quiet-phase').length, 0);
  assert.equal(project.kfs.filter((frame) =>
    frame.comment?.type === 'pass' && frame.momentType === 'opening' && frame.half === 1).length,
    initialPassCount);
  assert.equal(project.kfs.filter((frame) =>
    frame.comment?.type === 'pass' && frame.momentType === 'opening' && frame.half === 2).length,
    initialPassCount);
  return project.kfs.length;
}

assert.ok(await countFor(3) >= 12,
  'N=3 produces lineup, opening passes, halftime and fulltime in a sequential timeline');
assert.ok(await countFor(5) >= 16,
  'N=5 produces a sequential timeline with at least the legacy boundary keyframes');

const idleOff = await generateMatch(makeMatch(3, 0));
assert.equal(idleOff.kfs.filter((frame) => frame.idle).length, 0,
  'idleSequenceSeconds=0 adds no idle keyframes');
