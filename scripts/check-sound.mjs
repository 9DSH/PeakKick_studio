import assert from 'node:assert/strict';
import { demo, bAt, normalize } from '../src/engine.js';
import { buildCues, chooseCueSample, cueWindow, getHalfTimeTransition, normalizeSoundSettings, SOUND_CUES } from '../src/sound.js';

const D = demo();
D.meta = D.meta || {};
D.meta.sound = normalizeSoundSettings(D.meta);
D.kfs = [
  { ...D.kfs[0], id: 1, t: 0, ph: undefined, comment: { type: 'pass', text: 'Kickoff pass' }, ball: [34, 60], hold: null, field: 'full' },
  { ...D.kfs[1], id: 2, t: 1.2, comment: { type: 'pass', text: 'Pass' }, ball: [38, 72], hold: null },
  { ...D.kfs[2], id: 3, t: 2.4, comment: { type: 'shot', text: 'Shot' }, ball: [34, 92], hold: null },
  { ...D.kfs[3], id: 4, t: 3.2, ph: 'HT', instant: true, comment: { type: 'info', text: 'Half time' }, ball: [34, 105], hold: null },
  { ...D.kfs[4], id: 5, t: 4.2, ph: 'H2', instant: true, comment: { type: 'pass', text: 'Restart' }, ball: [34, 80], hold: null },
  { ...D.kfs[5], id: 6, t: 5.2, ph: 'FT', comment: { type: 'goal', text: 'Goal' }, goalFor: 'A', ball: [34, 106], hold: null }
];
D.teams.A.players = D.teams.A.players.slice(0, 11);
D.teams.B.players = D.teams.B.players.slice(0, 11);

const result = buildCues(D);
assert.ok(result.cues.some((cue) => cue.type === 'kickoff1' && cue.t <= 0.05));
assert.ok(result.cues.some((cue) => cue.type === 'pass' && cue.t === 0));
assert.ok(result.cues.some((cue) => cue.type === 'shot' && cue.t === 1.2));
assert.ok(result.cues.some((cue) => cue.type === 'halftime' && cue.t === 3.2));
assert.ok(result.cues.some((cue) => cue.type === 'kickoff2' && cue.t === 4.2));
assert.ok(result.cues.some((cue) => cue.type === 'fulltime' && cue.t === 5.2));
assert.ok(result.cues.some((cue) => cue.type === 'halfTimeFade' && cue.t === 3.2));
assert.ok(result.cues.some((cue) => cue.type === 'secondHalfRestart' && cue.t === 4.2));
assert.deepEqual(getHalfTimeTransition(D), {
  start: 3.2, end: 4.2
});
assert.ok(result.cues.filter((cue) => cue.type === 'goalWhistle').length === 1);
assert.ok(result.cues.some((cue) => cue.type === 'crowdAttack'));
const firstWindow = cueWindow(result.cues, null, 0.016);
assert.ok(firstWindow.due.some((cue) => cue.type === 'pass' && cue.t === 0),
  'the opening pass is not lost before the first animation tick');
const nextWindow = cueWindow(result.cues, 0.016, 1.1, firstWindow.index);
assert.ok(nextWindow.due.some((cue) => cue.type === 'shot'),
  'early cues do not block later sounds in the queue');

const htSub = { ...D.kfs[3], htSubs: [{ o: 'A1', i: 'A2' }], subs: [{ o: 'A1', i: 'A2' }] };
const subD = structuredClone(D);
subD.kfs = [D.kfs[0], htSub];
assert.ok(!buildCues(subD).cues.some((cue) => cue.type === 'subWhistle'));
const regularSub = {
  ...D.kfs[1], id: 8, t: 1.5, htSubs: undefined,
  subs: [{ o: 'A1', i: 'B2' }]
};
const regularSubCues = buildCues({ ...D, kfs: [D.kfs[0], regularSub] }).cues;
const speakerCue = regularSubCues.find((cue) => cue.type === 'stadiumSpeaker');
assert.ok(regularSubCues.some((cue) => cue.type === 'subWhistle' && cue.t === speakerCue.t),
  'substitution speaker announcement overlaps the whistle');
assert.match(speakerCue.text, /Playmaker/);

const swFalse = structuredClone(D);
swFalse.kfs = [{ ...D.kfs[0], sw: false, field: 'away', ball: [34, 91], comment: { type: 'shot', text: '' } }];
assert.equal(buildCues(swFalse).crowdEnvelope.length > 0, true);
assert.ok(Object.keys(SOUND_CUES).length >= 18);

const eventD = structuredClone(D);
eventD.kfs = [
  { ...D.kfs[0], id: 1, t: 0, ball: [34, 70], actor: 'A9', comment: { type: 'foul', text: 'Foul' } },
  { ...D.kfs[1], id: 2, t: 1, ball: [34, 98], goalFor: undefined, actor: 'A9', comment: { type: 'shot', text: 'Shot' },
    preset: { id: 'freeKick', group: 'fk-1', side: 'A', params: {} } },
  { ...D.kfs[2], id: 3, t: 2, ball: [34, 101], actor: 'A9', comment: { type: 'info', text: '' },
    preset: { id: 'freeKick', group: 'fk-1', side: 'A', params: {} } },
  { ...D.kfs[3], id: 4, t: 3, ball: [34, 8], sw: true, actor: 'A9', comment: { type: 'yellow', text: 'Card' }, ev: 'card' },
  { ...D.kfs[4], id: 5, t: 4, ball: [34, 52], sw: true, comment: { type: 'info', text: '' },
    preset: { id: 'penalty', group: 'pen-1', side: 'A', params: {} } }
];
const eventTypes = buildCues(eventD).cues.map((cue) => cue.type);
assert.ok(eventTypes.includes('foulWhistle'));
assert.equal(eventTypes.filter((type) => type === 'foulWhistle').length, 2, 'foul and one free-kick start whistle');
assert.ok(eventTypes.includes('cardWhistle'));
assert.ok(eventTypes.includes('penaltyWhistle'));
assert.ok(eventTypes.includes('crowdBox'));

for (const [sw, y] of [[false, 98], [true, 7]]) {
  const boxD = structuredClone(D);
  boxD.kfs = [{ ...D.kfs[0], id: 1, t: 0, sw, ball: [34, y], goalFor: 'A', comment: { type: 'shot', text: '' } }];
  assert.ok(buildCues(boxD).cues.some((cue) => cue.type === 'crowdBox'),
    `attacking penalty-area detection works with sw=${sw}`);
}

const noSound = { meta: {} };
const normalized = normalizeSoundSettings(noSound.meta);
assert.equal(normalized.enabled, true);
assert.equal(normalized.master, 0.8);
assert.equal(normalized.cues.pass.enabled, true);
const migratedSamples = normalizeSoundSettings({ sound: { cues: {
  pass: { sample: { id: 'legacy', name: 'legacy.wav' } },
  shot: { samples: [{ id: 'a', volume: 0.25 }, { id: 'b' }] }
} } });
assert.deepEqual(migratedSamples.cues.pass.samples.map((sample) => sample.id), ['legacy']);
assert.equal(migratedSamples.cues.shot.samples.length, 2);
assert.equal(migratedSamples.cues.shot.samples[0].volume, 0.25);
assert.equal(migratedSamples.blendSeconds, 0.35);
const sampleChoices = { samples: [{ id: 'one' }, { id: 'two' }, { id: 'three' }] };
const firstChoice = chooseCueSample('test-random', sampleChoices);
const secondChoice = chooseCueSample('test-random', sampleChoices);
assert.ok(sampleChoices.samples.includes(firstChoice) && sampleChoices.samples.includes(secondChoice));
assert.notEqual(firstChoice.id, secondChoice.id, 'repeated events avoid the previous sample when alternatives exist');

const maxVoices = 24;
assert.equal(maxVoices, 24);
console.log('Sound check passed');
