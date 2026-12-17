import assert from 'node:assert/strict';
import { applyReplayLimit, fitProjectTo60 } from '../src/timelineEngine.js';

const project = {
  teams: {
    A: { players: [{ join: null, leave: null }] },
    B: { players: [{ join: null, leave: null }] }
  },
  meta: { replayLimit: { enabled: true, seconds: 60 } },
  kfs: [
    { id: 1, t: 0, minute: 0, momentId: 'opening-1', lineupStart: true, comment: { type: 'info' } },
    { id: 2, t: 30, minute: 30, momentId: 'gap-quiet', idle: true, comment: { type: 'info' } },
    { id: 3, t: 60, minute: 60, momentId: 'gap-event', comment: { type: 'info' } },
    { id: 4, t: 90, minute: 90, momentId: 'fulltime', ph: 'FT', comment: { type: 'info' } }
  ]
};

const oldLength = project.kfs.at(-1).t + 1.2;
fitProjectTo60(project);
const newLength = project.kfs.at(-1).t + 1.2;
assert.equal(project.kfs.some((frame) => frame.ph === 'FT'), true);
assert.equal(project.kfs.some((frame) => frame.lineupStart), true);
assert.ok(newLength <= 60, 'gap-closing fit ends at 60 seconds or less');
assert.ok(project.meta.replayLimit.dropped.length === 0,
  'closing gaps alone drops nothing');
assert.ok(newLength < oldLength);
assert.equal(project.meta.replayLimit.overLimit, false);

const limited = {
  meta: { replayLimit: { enabled: true, seconds: 60 } },
  kfs: [
    { id: 1, t: 0, momentId: 'opening-1', lineupStart: true, comment: { type: 'info' } },
    { id: 2, t: 90, momentId: 'fulltime', ph: 'FT', comment: { type: 'info' } }
  ]
};
applyReplayLimit(limited, { enabled: true, seconds: 60 });
assert.ok(limited.kfs.at(-1).t + 1.2 <= 60,
  'applyReplayLimit always closes gaps and retimes');
