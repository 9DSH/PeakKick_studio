import assert from 'node:assert/strict';
import { getTvWindows } from '../src/overlays/tvWindows.js';

const preset = { group: 'director-api-g0', side: 'A' };
const D = {
  match: { id: 'm1' }, meta: {},
  kfs: [
    { t: 1, preset, momentId: 'api-g0' },
    { t: 2, preset, momentId: 'api-g0', goalFor: 'A' },
    { t: 2.25, momentId: 'api-g0', celebration: true },
    { t: 2.5, momentId: 'api-g0', celebration: true },
    { t: 3.3, momentId: 'restart-api-g0', kickoffRestart: true }
  ]
};
const before = JSON.stringify(D);
const [win] = getTvWindows(D);
assert.equal(win.startT, 2);
assert.equal(win.endT, 3.3);
assert.equal(JSON.stringify(D), before);
D.meta.tvClips = { 'm1|director-api-g0': { startAt: 'presetStart' } };
assert.equal(getTvWindows(D)[0].startT, 1);
console.log('check:tv passed');
