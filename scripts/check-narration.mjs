import assert from 'node:assert/strict';
import { parseNarration, normalizeNarration, resolvePlayer, validateNarration } from '../src/narration.js';

const parsed = parseNarration(`\`\`\`json
{
  // narration v3 accepts comments and trailing commas
  "version": 3,
  "narration": [{
    "minute": 56,
    "side": "home",
    "preset": "counter",
    "text": "Fast break",
    "tempo": "fast",
    "buildUp": "counter",
    "passOrder": ["A0", "A1"],
    "pressure": "high",
    "lane": "right",
    "assistType": "through ball",
    "finishType": "low shot",
    "keeperAction": "dived",
    "notes": "third-man run",
  }],
}
\`\`\``);
assert.equal(parsed.error, null);
assert.equal(parsed.data.version, 3);

const D = {
  teams: {
    A: { players: [{ name: 'Alex Forward', n: 9 }, { name: 'Sam Midfielder', n: 8 }] },
    B: { players: [{ name: 'Keeper', n: 1 }] }
  }
};
assert.equal(resolvePlayer(D, 'A', 'A0').status, 'resolved');
assert.equal(resolvePlayer(D, 'A', '9').id, 'A0');
const normalized = normalizeNarration(parsed.data);
assert.equal(normalized.narration[0].buildUp, 'counter');
assert.deepEqual(normalized.narration[0].passOrder, ['A0', 'A1']);
assert.deepEqual(validateNarration(D, parsed.data).warnings, []);

const invalid = validateNarration(D, {
  version: 3,
  narration: [{ minute: 5, side: 'home', preset: 'counter', passOrder: 'A0' }]
});
assert.ok(invalid.warnings.some((warning) => warning.includes('passOrder')));
const oldVersion = validateNarration(D, { version: 2, narration: [] });
assert.ok(oldVersion.warnings.some((warning) => warning.includes('version 3')));
console.log('Narration v3 parsing, normalization, player resolution, and validation passed.');
