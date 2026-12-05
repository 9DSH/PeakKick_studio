import assert from 'node:assert/strict';
import { demo, H, insideField, normalize, view, W } from '../src/engine.js';
import {
  buildFlashSchedule,
  getFlashCanvasPoint,
  MAX_FLASH_EVENTS,
  normalizeVisualSettings,
  VISUAL_DEFAULTS
} from '../src/visualEffects.js';

const defaults = normalizeVisualSettings({});
assert.deepEqual(defaults, VISUAL_DEFAULTS);
assert.deepEqual(normalizeVisualSettings({ visual: {
  photographers: { frequency: -4, intensity: 3, size: 9 },
  crowd: { frequency: 99, intensity: -1, size: 0 },
  goalBoost: { multiplier: 20, durationSeconds: 0 }
} }), {
  enabled: true,
  photographers: { enabled: true, frequency: 0, intensity: 1, size: 2 },
  crowd: { enabled: true, frequency: 40, intensity: 0, size: 0.5 },
  goalBoost: { enabled: true, multiplier: 10, durationSeconds: 1 },
  previewInEditor: true
});
assert.equal(normalizeVisualSettings({ visual: { photographers: { frequency: 'invalid' } } })
  .photographers.frequency, VISUAL_DEFAULTS.photographers.frequency);
const legacyProject = demo();
delete legacyProject.meta.visual;
assert.deepEqual(normalize(legacyProject).meta.visual, VISUAL_DEFAULTS,
  'projects created before visual settings are normalized on load');

function replay(goalFrames = [], length = 30) {
  const project = demo();
  project.kfs = [
    { ...project.kfs[0], t: 0, goalFor: undefined, outcome: undefined, comment: { type: 'info', text: '' } },
    ...goalFrames,
    { ...project.kfs.at(-1), t: length, goalFor: undefined, outcome: undefined, comment: { type: 'info', text: '' } }
  ];
  return project;
}

const goalAtTen = { t: 10, goalFor: 'A', comment: { type: 'goal', text: 'Goal' } };
const normalSettings = normalizeVisualSettings({});
const scheduleA = buildFlashSchedule(replay([goalAtTen]), normalSettings);
assert.deepEqual(buildFlashSchedule(replay([goalAtTen]), normalSettings), scheduleA,
  'rebuilding the same project and settings produces identical flash events');
assert.ok(scheduleA.every((event, index) => !index || scheduleA[index - 1].t <= event.t),
  'flash events are sorted by time');

const noFlashes = normalizeVisualSettings({ visual: {
  photographers: { frequency: 0 },
  crowd: { frequency: 0 }
} });
assert.deepEqual(buildFlashSchedule(replay([goalAtTen]), noFlashes), [],
  'zero frequency disables each flash source');
const crowdOnly = buildFlashSchedule(replay([goalAtTen]), normalizeVisualSettings({ visual: {
  photographers: { frequency: 0 }, crowd: { frequency: 8 }
} }));
assert.ok(crowdOnly.length > 0 && crowdOnly.every((event) => event.kind === 'crowd'),
  'photographer frequency can be disabled without disabling crowd flashes');
const photographersOnly = buildFlashSchedule(replay([goalAtTen]), normalizeVisualSettings({ visual: {
  photographers: { frequency: 2.5 }, crowd: { frequency: 0 }
} }));
assert.ok(photographersOnly.length > 0 && photographersOnly.every((event) => event.kind === 'photo'),
  'crowd frequency can be disabled without disabling photographer flashes');

const boostedSettings = normalizeVisualSettings({ visual: {
  photographers: { frequency: 12 },
  crowd: { frequency: 40 },
  goalBoost: { enabled: true, multiplier: 4, durationSeconds: 8 }
} });
const boostedSchedule = buildFlashSchedule(replay([goalAtTen]), boostedSettings);
const count = (schedule, start, end) => schedule.filter((event) => event.t >= start && event.t < end).length;
const baselineCount = count(boostedSchedule, 3, 8);
const afterGoalCount = count(boostedSchedule, 11, 16);
const settledCount = count(boostedSchedule, 20, 25);
assert.ok(afterGoalCount > baselineCount * 2.5,
  `flash density increases after scoring (${afterGoalCount} vs ${baselineCount})`);
assert.ok(Math.abs(settledCount - baselineCount) < baselineCount * 0.3,
  `flash density returns near baseline after the boost (${settledCount} vs ${baselineCount})`);
assert.ok(boostedSchedule.some((event) => event.kind === 'photo'));
assert.ok(boostedSchedule.some((event) => event.kind === 'crowd'));

const goalForAway = replay([{ ...goalAtTen, goalFor: 'B' }]);
assert.deepEqual(buildFlashSchedule(goalForAway, boostedSettings), boostedSchedule,
  'either team scoring produces the same boost schedule');
const missedPenalty = replay([{
  t: 10, outcome: 'missed', preset: { id: 'penalty', params: { outcome: 'missed' } },
  comment: { type: 'goal', text: 'Missed penalty' }
}]);
assert.deepEqual(buildFlashSchedule(missedPenalty, boostedSettings),
  buildFlashSchedule(replay(), boostedSettings),
  'missed penalties do not trigger a goal boost');

const cappedSettings = normalizeVisualSettings({ visual: {
  photographers: { frequency: 12 },
  crowd: { frequency: 40 },
  goalBoost: { multiplier: 10, durationSeconds: 30 }
} });
const capped = buildFlashSchedule(replay([goalAtTen], 90), cappedSettings);
assert.equal(capped.length, MAX_FLASH_EVENTS, 'large schedules respect the total event cap');

const helpers = { W, H, insideField };
const placementSchedule = buildFlashSchedule(replay([goalAtTen]), normalSettings);
for (const field of ['full', 'home', 'away']) {
  for (const fit of ['stretch', 'crop']) {
    const camera = view(field, fit, false);
    const placed = { photo: 0, crowd: 0 };
    for (const event of placementSchedule) {
      const point = getFlashCanvasPoint(event, camera, helpers);
      if (!point) continue;
      assert.equal(insideField(camera, point[0], point[1]), false,
        `${field}/${fit} ${event.kind} flashes stay outside the playing field`);
      assert.ok(point[1] >= 410, `${field}/${fit} flashes stay below the scoreboard area`);
      placed[event.kind]++;
    }
    assert.ok(placed.photo > 0, `${field}/${fit} has visible photographer anchors`);
    assert.ok(placed.crowd > 0, `${field}/${fit} has visible crowd flash zones`);
  }
}

console.log('Visual effects check passed');
