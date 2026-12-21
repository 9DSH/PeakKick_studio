import { bAt } from './engine.js';
import { frameSw } from './orientation.js';
import { getSample } from './soundStore.js';
import { specialMovesInRange } from './motion.js';
import { getPresentationDuration } from './overlays/presentationClock.js';

export const SOUND_DEFAULTS = Object.freeze({
  master: 0.8,
  crowd: 0.6,
  passGap: 0.25,
  blendSeconds: 0.35,
  kickPitch: 190,
  shotPitch: 155,
  whistlePitch: 3000,
  crowdLowpass: 1200,
  previewSeconds: 2
});

const CUE_DEFS = [
  ['pass', 'Pass', 'Ball'], ['shot', 'Shot', 'Ball'], ['dribbleSpin', 'Dribble spin', 'Ball'], ['penaltyKick', 'Penalty kick', 'Ball'],
  ['kickoff1', 'Kick-off whistle', 'Referee'], ['kickoff2', 'Second-half kick-off', 'Referee'],
  ['halftime', 'Half-time whistle', 'Referee'], ['fulltime', 'Full-time whistle', 'Referee'],
  ['goalWhistle', 'Goal whistle', 'Referee'], ['subWhistle', 'Substitution whistle', 'Referee'],
  ['cardWhistle', 'Card whistle', 'Referee'], ['foulWhistle', 'Foul whistle', 'Referee'],
  ['offsideWhistle', 'Offside whistle', 'Referee'], ['penaltyWhistle', 'Penalty whistle', 'Referee'],
  ['crowdAmbient', 'Stadium ambience', 'Crowd'], ['crowdAttack', 'Attacking crowd', 'Crowd'],
  ['crowdBox', 'Penalty-box crowd', 'Crowd'], ['crowdGoal', 'Goal roar', 'Crowd'],
  ['crowdMiss', 'Miss / save reaction', 'Crowd'], ['crowdWhistleReaction', 'Whistle murmur', 'Crowd'],
  ['stadiumSpeaker', 'Stadium speaker', 'Stadium PA']
];

export const SOUND_CUES = Object.freeze(Object.fromEntries(CUE_DEFS.map(([id, label, group]) => [
  id,
  Object.freeze({
    id, label, group,
    defaultVolume: id === 'crowdAmbient' ? 0.5 : id === 'crowdGoal' ? 0.9 : id === 'stadiumSpeaker' ? 0.55 : 1,
    loop: id === 'crowdAmbient',
    oneShot: id !== 'crowdAmbient'
  })
])));

export const MAX_OVERLAPPING_VOICES = 24;

export function normalizeSoundSettings(meta) {
  const source = meta?.sound && typeof meta.sound === 'object' ? meta.sound : {};
  const cues = {};
  for (const [id, def] of Object.entries(SOUND_CUES)) {
    const cue = source.cues?.[id] || {};
    const rawSamples = Array.isArray(cue.samples)
      ? cue.samples
      : cue.sample && typeof cue.sample === 'object' ? [cue.sample] : [];
    cues[id] = {
      enabled: cue.enabled !== false,
      volume: Number.isFinite(+cue.volume) ? clamped(+cue.volume, 0, 2) : def.defaultVolume,
      samples: rawSamples.filter((sample) => sample && typeof sample === 'object' && sample.id).map((sample) => ({
        id: sample.id,
        name: sample.name || 'Custom sample',
        mime: sample.mime || '',
        size: sample.size || 0,
        duration: sample.duration || 0,
        volume: Number.isFinite(+sample.volume) ? clamped(+sample.volume, 0, 2) : 1
      }))
    };
  }
  return {
    enabled: source.enabled !== false,
    master: Number.isFinite(+source.master) ? clamped(+source.master, 0, 1) : SOUND_DEFAULTS.master,
    crowd: Number.isFinite(+source.crowd) ? clamped(+source.crowd, 0, 1) : SOUND_DEFAULTS.crowd,
    blendSeconds: Number.isFinite(+source.blendSeconds) ? clamped(+source.blendSeconds, 0, 2) : SOUND_DEFAULTS.blendSeconds,
    respectHiddenFrames: source.respectHiddenFrames === true,
    passGap: Number.isFinite(+source.passGap) ? clamped(+source.passGap, 0, 2) : SOUND_DEFAULTS.passGap,
    passMode: source.passMode === 'buildups' ? 'buildups' : 'all',
    cues
  };
}

function clamped(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function hidden(D, frame) {
  if (!D.meta?.sound?.respectHiddenFrames) return false;
  const visibility = D.meta?.simulationFrameVisibility || {};
  if (frame.initial && visibility.firstHalfOpening === false && !frameSw(frame)) return true;
  if (frame.initial && visibility.secondHalfOpening === false && frameSw(frame)) return true;
  if ((frame.goalFor || frame.comment?.type === 'goal' || frame.ev === 'goal') && visibility.goals === false) return true;
  if (frame.fittingIdle && visibility.fittingIdle === false) return true;
  if (frame.generated?.source === 'idle-event' && visibility.eventIdle === false) return true;
  return false;
}

function outcomeOf(frame) {
  return frame.outcome || frame.preset?.params?.outcome || '';
}

function inPenaltyBox(D, frame) {
  const [x, y] = bAt(D, frame);
  const sw = !!frameSw(frame);
  const attacker = frame.goalFor || frame.preset?.side || frame.actor?.[0];
  if (!attacker) return false;
  const attacksUp = attacker === 'A' ? !sw : !!sw;
  const goalY = attacksUp ? 105 : 0;
  const nearGoal = Math.abs(y - goalY) <= 16.5;
  return nearGoal && x >= 13.84 && x <= 54.16;
}

export function getHalfTimeTransition(D) {
  const startIndex = D.kfs?.findIndex((frame) => frame.ph === 'HT') ?? -1;
  if (startIndex < 0) return null;
  const endFrame = D.kfs.slice(startIndex + 1).find((frame) => frame.ph === 'H2');
  if (!endFrame || endFrame.t <= D.kfs[startIndex].t) return null;
  return {
    start: D.kfs[startIndex].t,
    end: endFrame.t
  };
}

function playerName(D, id) {
  const team = id?.[0];
  const index = Number(id?.slice(1));
  const player = D.teams?.[team]?.players?.[index];
  return player?.name || (player?.n ? `number ${player.n}` : `${team || ''} player`);
}

function substitutionAnnouncement(D, frame) {
  const parts = (frame.subs || []).map((sub) =>
    `${playerName(D, sub.i)} on for ${playerName(D, sub.o)}`
  );
  return parts.length ? `Substitution announcement: ${parts.join('; ')}` : 'Substitution announcement';
}

export function buildCues(D) {
  const settings = normalizeSoundSettings(D.meta);
  const cues = [];
  const env = [];
  const frames = D.kfs || [];
  if (!frames.length) return { cues, crowdEnvelope: env };

  const add = (t, type, extra = {}) => cues.push({ t: Math.max(0, +t), type, ...extra });
  let lastPass = -Infinity;
  const seenGoals = new Set();
  const seenPresetGroups = new Set();
  let boxStartCue = null;
  let attackingThirdStartCue = null;
  let boxStart = null;
  let attackingThirdStart = null;

  // The opening lineup frame is instant, so it must not depend on the loop's skip rule.
  add(0.05, 'kickoff1');

  frames.forEach((f, i) => {
    // Half-time, restart and full-time frames always count: skipping H2 leaves the audio muted.
    const phaseStart = ['HT', 'H2', 'FT'].includes(f.ph) &&
      frames.findIndex((frame) => frame.ph === f.ph) === i;
    if (!phaseStart && (f.bridge || f.reset || f.instant || hidden(D, f))) return;
    if (f.ph === 'H2') add(f.t, 'kickoff2');
    if (f.ph === 'HT') {
      add(f.t, 'halftime');
      add(f.t, 'halfTimeFade');
    }
    if (f.ph === 'H2') add(f.t, 'secondHalfRestart');
    if (f.ph === 'FT') add(f.t, 'fulltime');

    if (f.subs?.length && !f.htSubs && D.evOn?.sub !== false) {
      add(f.t, 'subWhistle');
      add(f.t, 'stadiumSpeaker', { text: substitutionAnnouncement(D, f) });
    }
    const commentType = String(f.comment?.type || '').toLowerCase();
    if (commentType === 'yellow' || commentType === 'red' || f.ev === 'card') add(f.t, 'cardWhistle');
    if (commentType === 'foul' || f.ev === 'foul') add(f.t, 'foulWhistle');
    if (commentType === 'offside' || outcomeOf(f) === 'offside') add(f.t, 'offsideWhistle');
    const presetGroup = f.preset?.group || (f.preset?.id ? `${f.preset.id}:${f.t}` : null);
    const presetStart = !!f.preset && !seenPresetGroups.has(presetGroup);
    if (f.preset && presetStart) seenPresetGroups.add(presetGroup);
    if (f.pen || presetStart && f.preset?.id === 'penalty') add(f.t, 'penaltyWhistle');
    if (presetStart && f.preset?.id === 'freeKick') add(f.t, 'foulWhistle');
    if (presetStart && f.preset?.id === 'corner') add(f.t, 'foulWhistle');

    const outcome = outcomeOf(f).toLowerCase();
    if (['saved', 'wide', 'post', 'missed'].includes(outcome)) {
      add(f.t, 'crowdMiss');
    }

    const goal = !!f.goalFor || commentType === 'goal' || f.ev === 'goal';
    const goalKey = f.evId || f.preset?.group || `${f.goalFor || ''}:${f.t}`;
    if (goal && !seenGoals.has(goalKey)) {
      add(f.t, 'goalWhistle');
      add(f.t, 'crowdGoal');
      seenGoals.add(goalKey);
    }

    if (i > 0) {
      const prev = frames[i - 1];
      const passTime = prev.t;
      if (commentType === 'pass' && passTime - lastPass >= settings.passGap) {
        const upcomingGoal = frames.slice(i + 1).some((next) =>
          (next.goalFor || next.comment?.type === 'goal' || next.ev === 'goal') &&
          next.t - f.t <= 12 &&
          !next.reset
        );
        if (settings.passMode !== 'buildups' || upcomingGoal) {
          add(passTime, 'pass');
          lastPass = passTime;
        }
      }
      if (commentType === 'shot' && f.preset?.id !== 'penalty' && !f.penalty) add(prev.t, 'shot');
    }
    if (commentType === 'shot' && (f.preset?.id === 'penalty' || f.penalty || f.pen)) add(i > 0 ? frames[i - 1].t : f.t, 'penaltyKick');

    const box = inPenaltyBox(D, f);
    if (box && boxStart == null) {
      boxStart = f.t;
      boxStartCue = { t: f.t, type: 'crowdBox', duration: 1.5 };
      cues.push(boxStartCue);
    } else if (!box && boxStart != null) {
      boxStartCue.duration = Math.max(0.4, f.t - boxStart);
      boxStart = null;
      boxStartCue = null;
    }

    let level = 0.15;
    if (f.ph === 'HT') level = 0.08;
    const ball = bAt(D, f);
    const sw = !!frameSw(f);
    const attacker = f.goalFor || f.preset?.side || f.actor?.[0] || f.hold?.[0];
    let inThird = false;
    if (attacker) {
      const attacksUp = attacker === 'A' ? !sw : !!sw;
      inThird = attacksUp ? ball[1] > 70 : ball[1] < 35;
      if (inThird) level = 0.55;
      if (box) level = 0.85;
    }
    if (goal) level = 1;
    env.push({ t: f.t, level });

    if (inThird && attackingThirdStart == null) {
      attackingThirdStart = f.t;
      attackingThirdStartCue = { t: f.t, type: 'crowdAttack', duration: 2 };
      cues.push(attackingThirdStartCue);
    } else if (!inThird && attackingThirdStart != null) {
      attackingThirdStartCue.duration = Math.max(0.5, f.t - attackingThirdStart);
      attackingThirdStart = null;
      attackingThirdStartCue = null;
    }
  });

  if (boxStart != null) boxStartCue.duration = Math.max(0.5, frames.at(-1).t - boxStart);
  if (attackingThirdStart != null) attackingThirdStartCue.duration = Math.max(0.5, frames.at(-1).t - attackingThirdStart);

  let lastSpin = -Infinity;
  specialMovesInRange(D, 0, frames.at(-1).t + 1.2).forEach((event) => {
    if (!event.sound) return;
    if (event.t - lastSpin < settings.passGap) return;
    add(event.t, 'dribbleSpin', { duration: event.duration });
    lastSpin = event.t;
  });

  const sorted = cues.sort((a, b) => a.t - b.t || a.type.localeCompare(b.type));
  env.push({ t: getPresentationDuration(D), level: 0 });
  const envelope = env.sort((a, b) => a.t - b.t);
  return { cues: sorted, crowdEnvelope: envelope };
}

export function cueWindow(cues, lastT, t, index = 0, lookahead = 0.15) {
  const due = [];
  let nextIndex = index;
  while (nextIndex < cues.length && cues[nextIndex].t <= t + lookahead) {
    const cue = cues[nextIndex++];
    if (lastT === null || cue.t > lastT) due.push(cue);
  }
  return { due, index: nextIndex };
}

let audioContext = null;
let masterGain = null;
let effectsBus = null;
let compressor = null;
let recDest = null;
let noiseBuffer = null;
const activeSources = new Set();
const effectSources = new Set();
const ambientSources = new Set();
const previewState = { generation: 0, stop: null };

export function getAudio() {
  if (typeof window === 'undefined') throw new Error('Audio is only available in the browser');
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!audioContext) {
    audioContext = new AudioCtor();
    masterGain = audioContext.createGain();
    masterGain.gain.value = 1;
    effectsBus = audioContext.createGain();
    effectsBus.gain.value = 1;
    effectsBus.connect(masterGain);
    compressor = audioContext.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    masterGain.connect(compressor);
    compressor.connect(audioContext.destination);
    recDest = audioContext.createMediaStreamDestination();
    compressor.connect(recDest);
  }
  return { ctx: audioContext, master: masterGain, recDest };
}

async function ensureResumed() {
  const { ctx } = getAudio();
  if (ctx.state === 'suspended') await ctx.resume();
  return ctx;
}

function trackSource(source, layer = 'effect') {
  activeSources.add(source);
  (layer === 'ambient' ? ambientSources : effectSources).add(source);
  source.addEventListener?.('ended', () => activeSources.delete(source));
  source.addEventListener?.('ended', () => effectSources.delete(source));
  source.addEventListener?.('ended', () => ambientSources.delete(source));
  while (activeSources.size > MAX_OVERLAPPING_VOICES) {
    const oldest = activeSources.values().next().value;
    try { oldest.stop(); } catch {}
    activeSources.delete(oldest);
  }
  return source;
}

function stopLayer(sources, when) {
  for (const source of [...sources]) {
    try { source.stop(when); } catch {}
    sources.delete(source);
  }
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer) return noiseBuffer;
  const length = ctx.sampleRate * 3;
  noiseBuffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = noiseBuffer.getChannelData(channel);
    let brown = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.02 * white) / 1.02;
      data[i] = brown * 3.5;
    }
  }
  return noiseBuffer;
}

function gainFor(settings, cueId) {
  const cue = settings.cues[cueId] || { enabled: true, volume: 1 };
  const volume = cue.volume <= 1 ? cue.volume * cue.volume : cue.volume;
  return cue.enabled ? settings.master * volume : 0;
}

function synthKick(ctx, when, strength, level = 1, out = effectsBus || masterGain) {
  if (level <= 0) return;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.35 * strength * level, when + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
  gain.connect(out);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(strength > 1 ? 155 : SOUND_DEFAULTS.kickPitch, when);
  osc.frequency.exponentialRampToValueAtTime(55, when + 0.09);
  osc.connect(gain);
  trackSource(osc).start(when);
  osc.stop(when + 0.14);
  const click = ctx.createBufferSource();
  click.buffer = getNoiseBuffer(ctx);
  const clickFilter = ctx.createBiquadFilter();
  clickFilter.type = 'lowpass';
  clickFilter.frequency.value = 1400;
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(0.0001, when);
  clickGain.gain.exponentialRampToValueAtTime(0.12 * strength * level, when + 0.002);
  clickGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.035);
  click.connect(clickFilter).connect(clickGain).connect(out);
  trackSource(click).start(when, Math.random() * 2);
  click.stop(when + 0.04);
}

function synthDribbleSpin(ctx, when, level = 1, out = effectsBus || masterGain) {
  if (level <= 0) return;
  const duration = 0.55;
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(900, when);
  filter.frequency.exponentialRampToValueAtTime(2600, when + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.18 * level, when + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(filter).connect(gain).connect(out);
  trackSource(source).start(when, Math.random() * 2);
  source.stop(when + duration);
}

function synthWhistle(ctx, when, dur = 0.55, pitch = SOUND_DEFAULTS.whistlePitch, level = 1, out = effectsBus || masterGain) {
  if (level <= 0) return;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.12 * level, when + 0.04);
  gain.gain.setValueAtTime(0.12 * level, when + dur * 0.7);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  gain.connect(out);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitch, when);
  osc.frequency.linearRampToValueAtTime(pitch * 1.08, when + dur);
  osc.connect(gain);
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 28;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.025;
  lfo.connect(lfoGain);
  lfoGain.connect(gain.gain);
  trackSource(osc).start(when);
  trackSource(lfo).start(when);
  osc.stop(when + dur);
  lfo.stop(when + dur);
}

function synthCrowdMiss(ctx, when, level = 1, out = effectsBus || masterGain) {
  if (level <= 0) return;
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(700, when);
  filter.frequency.exponentialRampToValueAtTime(320, when + 0.8);
  filter.Q.value = 4;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.12 * level, when + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.85);
  source.connect(filter).connect(gain).connect(out);
  trackSource(source).start(when, Math.random() * 1.5);
  source.stop(when + 0.9);
}

function synthCrowdGoal(ctx, when, level = 1, out = effectsBus || masterGain) {
  if (level <= 0) return;
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(700, when);
  filter.frequency.linearRampToValueAtTime(1600, when + 0.6);
  filter.Q.value = 1.2;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.38 * level, when + 0.6);
  gain.gain.setValueAtTime(0.38 * level, when + 2.5);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 4);
  source.connect(filter).connect(gain).connect(out);
  trackSource(source).start(when);
  source.stop(when + 4.1);
}

function synthStadiumSpeaker(ctx, when, text, level, out = effectsBus || masterGain) {
  const vowels = String(text || 'substitution announcement')
    .toLowerCase().match(/[aeiouy]/g) || ['a', 'e', 'o', 'a'];
  const vowelFormants = {
    a: [760, 1250, 2650],
    e: [530, 1850, 2500],
    i: [350, 2200, 2800],
    o: [570, 900, 2450],
    u: [400, 950, 2200],
    y: [390, 2050, 2750]
  };
  const filters = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createBiquadFilter()];
  const formantGains = [ctx.createGain(), ctx.createGain(), ctx.createGain()];
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  const highpass = ctx.createBiquadFilter();
  const lowpass = ctx.createBiquadFilter();
  const delay = ctx.createDelay(0.3);
  const echoGain = ctx.createGain();

  oscillator.type = 'sawtooth';
  oscillator.frequency.setValueAtTime(112, when);
  filters.forEach((filter, index) => {
    filter.type = 'bandpass';
    filter.Q.value = [5, 6, 8][index];
    formantGains[index].gain.value = [0.7, 0.45, 0.18][index];
    oscillator.connect(filter).connect(formantGains[index]).connect(envelope);
  });
  highpass.type = 'highpass';
  highpass.frequency.value = 300;
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 3100;
  envelope.connect(highpass).connect(lowpass).connect(out);
  delay.delayTime.value = 0.105;
  echoGain.gain.value = 0.11;
  lowpass.connect(delay).connect(echoGain).connect(out);

  const syllable = 0.2;
  vowels.forEach((vowel, index) => {
    const time = when + index * syllable;
    const [f1, f2, f3] = vowelFormants[vowel];
    filters[0].frequency.setValueAtTime(f1, time);
    filters[1].frequency.setValueAtTime(f2, time);
    filters[2].frequency.setValueAtTime(f3, time);
    oscillator.frequency.setValueAtTime(106 + ((index * 7) % 18), time);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.linearRampToValueAtTime(0.45 * level, time + 0.025);
    envelope.gain.setValueAtTime(0.38 * level, time + syllable * 0.58);
    envelope.gain.linearRampToValueAtTime(0.0001, time + syllable * 0.92);
  });
  const duration = Math.max(0.55, vowels.length * syllable);
  trackSource(oscillator).start(when);
  oscillator.stop(when + duration);
}

const decodedSamples = new Map();
const lastSampleByCue = new Map();

async function resolveSamples(settings) {
  const ctx = await ensureResumed();
  await Promise.all(Object.values(settings.cues).flatMap((cue) => cue.samples.map(async (sample) => {
    if (decodedSamples.has(sample.id)) return;
    const blob = await getSample(sample.id);
    if (!blob) return;
    try {
      const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      decodedSamples.set(sample.id, buffer);
    } catch {
      decodedSamples.delete(sample.id);
    }
  })));
  return ctx;
}

export function chooseCueSample(cueId, cueSettings, preferredId = null) {
  const samples = cueSettings.samples || [];
  if (preferredId) return samples.find((sample) => sample.id === preferredId) || null;
  if (!samples.length) return null;
  if (samples.length === 1) return samples[0];
  const previous = lastSampleByCue.get(cueId);
  const choices = samples.filter((sample) => sample.id !== previous);
  const selected = choices[Math.floor(Math.random() * choices.length)] || samples[0];
  lastSampleByCue.set(cueId, selected.id);
  return selected;
}

function playSample(ctx, when, sample, loop = false, level = 1, out = effectsBus || masterGain, fadeSeconds = 0, layer = 'effect') {
  const buffer = decodedSamples.get(sample?.id);
  if (!buffer) return false;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  const gain = ctx.createGain();
  const fade = Math.max(0, Math.min(fadeSeconds, buffer.duration * 0.3));
  gain.gain.setValueAtTime(fade ? 0.0001 : level, when);
  if (fade) gain.gain.linearRampToValueAtTime(level, when + fade);
  if (!loop && fade) {
    gain.gain.setValueAtTime(level, Math.max(when + fade, when + buffer.duration - fade));
    gain.gain.linearRampToValueAtTime(0.0001, when + buffer.duration);
  }
  source.connect(gain).connect(out);
  trackSource(source, layer).start(when);
  if (!loop) source.stop(when + buffer.duration);
  return true;
}

function cueOutput(ctx, when, duration, blendSeconds) {
  const output = ctx.createGain();
  const fade = Math.max(0, Math.min(blendSeconds, duration * 0.3));
  output.gain.setValueAtTime(fade ? 0.0001 : 1, when);
  if (fade) output.gain.linearRampToValueAtTime(1, when + fade);
  if (fade && Number.isFinite(duration)) {
    output.gain.setValueAtTime(1, Math.max(when + fade, when + duration - fade));
    output.gain.linearRampToValueAtTime(0.0001, when + duration);
  }
  output.connect(effectsBus || masterGain);
  return output;
}

function rampGain(gain, when, value, duration) {
  gain.gain.cancelScheduledValues(when);
  gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), when);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, value), when + duration);
}

function synthCrowdSwell(ctx, when, duration, level = 1, out = effectsBus || masterGain, box = false) {
  if (level <= 0) return;
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = box ? 1.8 : 1.1;
  filter.frequency.setValueAtTime(box ? 850 : 550, when);
  filter.frequency.linearRampToValueAtTime(box ? 1750 : 1250, when + Math.min(1.2, duration * 0.45));
  const modulation = ctx.createGain();
  modulation.gain.value = box ? 0.82 : 1;
  const gain = ctx.createGain();
  const end = when + Math.max(0.5, duration);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime((box ? 0.2 : 0.13) * level, when + 0.35);
  gain.gain.setValueAtTime((box ? 0.2 : 0.13) * level, Math.max(when + 0.36, end - 0.35));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  source.connect(filter).connect(modulation).connect(gain).connect(out);
  let lfo = null;
  if (box) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = 3.2;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.16;
    lfo.connect(lfoGain).connect(modulation.gain);
    trackSource(lfo).start(when);
    lfo.stop(end + 0.02);
  }
  trackSource(source, 'effect').start(when);
  source.stop(end + 0.02);
}

function startCrowdBed(ctx, when, out) {
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 720;
  filter.Q.value = 0.65;
  const breath = ctx.createGain();
  breath.gain.value = 0.78;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.11;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.18;
  lfo.connect(lfoGain).connect(breath.gain);
  const filterLfo = ctx.createOscillator();
  filterLfo.frequency.value = 0.07;
  const filterLfoGain = ctx.createGain();
  filterLfoGain.gain.value = 300;
  filterLfo.connect(filterLfoGain).connect(filter.frequency);
  source.connect(filter).connect(breath).connect(out);
  trackSource(source, 'ambient').start(when);
  trackSource(lfo, 'ambient').start(when);
  trackSource(filterLfo, 'ambient').start(when);

  const highLayer = ctx.createBufferSource();
  highLayer.buffer = getNoiseBuffer(ctx);
  highLayer.loop = true;
  const highFilter = ctx.createBiquadFilter();
  highFilter.type = 'bandpass';
  highFilter.frequency.value = 1850;
  highFilter.Q.value = 0.8;
  const highGain = ctx.createGain();
  highGain.gain.value = 0.12;
  const highLfo = ctx.createOscillator();
  highLfo.frequency.value = 0.17;
  const highLfoGain = ctx.createGain();
  highLfoGain.gain.value = 0.14;
  highLfo.connect(highLfoGain).connect(highFilter.frequency);
  highLayer.connect(highFilter).connect(highGain).connect(out);
  trackSource(highLayer, 'ambient').start(when);
  trackSource(highLfo, 'ambient').start(when);

  const rumble = ctx.createBufferSource();
  rumble.buffer = getNoiseBuffer(ctx);
  rumble.loop = true;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 180;
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.value = 0.22;
  rumble.connect(lowpass).connect(rumbleGain).connect(out);
  trackSource(rumble, 'ambient').start(when);
  return { sources: [source, lfo, filterLfo, highLayer, highLfo, rumble] };
}

export function stopAll() {
  stopPreviewCue();
  if (!audioContext || !masterGain) {
    activeSources.clear();
    return;
  }
  const now = audioContext.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.setValueAtTime(Math.max(masterGain.gain.value, 0.0001), now);
  masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
  for (const source of [...activeSources]) {
    try { source.stop(now + 0.09); } catch {}
  }
  activeSources.clear();
  setTimeout(() => {
    if (masterGain && audioContext) masterGain.gain.setValueAtTime(1, audioContext.currentTime);
  }, 120);
}

export function stopPreviewCue() {
  const stop = previewState.stop;
  previewState.stop = null;
  previewState.generation++;
  stop?.();
}

export async function previewCue(id, seconds = SOUND_DEFAULTS.previewSeconds, settingsArg = null, onDone, sampleId = null) {
  stopPreviewCue();
  const generation = previewState.generation;
  const providedSettings = settingsArg || normalizeSoundSettings({
    sound: { enabled: true, master: SOUND_DEFAULTS.master, crowd: SOUND_DEFAULTS.crowd, cues: { [id]: { enabled: true, volume: 1 } } }
  });
  const settings = {
    ...providedSettings,
    cues: { ...providedSettings.cues, [id]: { ...providedSettings.cues[id], enabled: true } }
  };
  const ctx = await resolveSamples(settings);
  if (generation !== previewState.generation) return () => {};
  const level = gainFor(settings, id);
  if (level <= 0) return () => {};

  const now = ctx.currentTime;
  const sample = chooseCueSample(id, settings.cues[id], sampleId);
  const previewDuration = id.startsWith('crowd')
    ? seconds
    : sample?.duration || (id === 'fulltime' ? 1.8 : id === 'halftime' ? 1.3 : id === 'goalWhistle' ? 0.8 : id === 'stadiumSpeaker' ? 3 : 0.7);
  const output = ctx.createGain();
  const fade = Math.min(settings.blendSeconds, previewDuration * 0.3);
  output.gain.setValueAtTime(fade ? 0.0001 : 1, now);
  if (fade) output.gain.linearRampToValueAtTime(1, now + fade);
  if (fade) {
    output.gain.setValueAtTime(1, Math.max(now + fade, now + previewDuration - fade));
    output.gain.linearRampToValueAtTime(0.0001, now + previewDuration);
  }
  output.connect(masterGain);
  const before = new Set(activeSources);
  const sampleLevel = level * (sample?.volume ?? 1);
  if (sample && playSample(ctx, now, sample, id === 'crowdAmbient', id === 'crowdAmbient' ? 1 : sampleLevel, output, settings.blendSeconds)) {
    if (id === 'crowdAmbient') {
      output.gain.setValueAtTime(0.0001, now);
      output.gain.linearRampToValueAtTime(settings.crowd * sampleLevel, now + 0.25);
      output.gain.setValueAtTime(settings.crowd * sampleLevel, now + seconds - 0.3);
      output.gain.linearRampToValueAtTime(0.0001, now + seconds);
    }
  } else if (id === 'pass') synthKick(ctx, now, 0.7, level, output);
  else if (id === 'shot') synthKick(ctx, now, 1.25, level, output);
  else if (id === 'dribbleSpin') synthDribbleSpin(ctx, now, level, output);
  else if (id === 'penaltyKick') synthKick(ctx, now, 1.7, level, output);
  else if (id === 'crowdMiss') synthCrowdMiss(ctx, now, level, output);
  else if (id === 'crowdGoal') synthCrowdGoal(ctx, now, level, output);
  else if (id === 'crowdAttack' || id === 'crowdBox' || id === 'crowdWhistleReaction') {
    synthCrowdSwell(ctx, now, id === 'crowdWhistleReaction' ? 1.2 : seconds, level, output, id === 'crowdBox');
  } else if (id === 'stadiumSpeaker') {
    synthStadiumSpeaker(ctx, now, 'Substitution announcement', level, output);
  } else if (id === 'crowdAmbient') {
    output.gain.setValueAtTime(0.0001, now);
    output.gain.linearRampToValueAtTime(settings.crowd * level * 0.4, now + 0.25);
    output.gain.setValueAtTime(settings.crowd * level * 0.4, now + seconds - 0.3);
    output.gain.linearRampToValueAtTime(0.0001, now + seconds);
    startCrowdBed(ctx, now, output);
  } else {
    const whistleDuration = id === 'fulltime' ? 1.1 : id === 'halftime' ? 0.9 : 0.55;
    const count = id === 'fulltime' ? 3 : id === 'halftime' ? 2 : 1;
    for (let i = 0; i < count; i++) synthWhistle(ctx, now + i * 0.24, whistleDuration, SOUND_DEFAULTS.whistlePitch, level, output);
  }

  const sources = [...activeSources].filter((source) => !before.has(source));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    const stopAt = ctx.currentTime;
    output.gain.cancelScheduledValues(stopAt);
    output.gain.setValueAtTime(Math.max(output.gain.value, 0.0001), stopAt);
    output.gain.exponentialRampToValueAtTime(0.0001, stopAt + 0.08);
    sources.forEach((source) => {
      try { source.stop(stopAt + 0.09); } catch {}
    });
    if (previewState.stop === stop) {
      previewState.stop = null;
      previewState.generation++;
    }
    onDone?.();
  };
  previewState.stop = stop;
  window.setTimeout(stop, previewDuration * 1000);
  return stop;
}

export function createCuePlayer(D, settings = normalizeSoundSettings(D.meta)) {
  let lastT = null;
  let ambientGain = null;
  let ambientSampleVolume = 1;
  let halfTimeMuted = false;
  const timeline = buildCues(D);
  let scheduledIndex = 0;

  const startAmbient = (ctx, when) => {
    const sample = chooseCueSample('crowdAmbient', settings.cues.crowdAmbient);
    ambientSampleVolume = sample?.volume ?? 1;
    if (!sample || !playSample(ctx, when, sample, true, 1, ambientGain, 0, 'ambient')) {
      startCrowdBed(ctx, when, ambientGain);
    }
  };

  const fadeForHalfTime = (ctx, when) => {
    halfTimeMuted = true;
    rampGain(effectsBus, when, 0.0001, 0.28);
    if (ambientGain) rampGain(ambientGain, when, 0.0001, 0.28);
  };

  const restartSecondHalf = (ctx, when) => {
    stopLayer(effectSources, when);
    stopLayer(ambientSources, when);
    halfTimeMuted = false;
    effectsBus.gain.cancelScheduledValues(when);
    effectsBus.gain.setValueAtTime(0.0001, when);
    effectsBus.gain.linearRampToValueAtTime(1, when + 0.16);
    if (ambientGain && settings.cues.crowdAmbient.enabled) {
      ambientGain.gain.cancelScheduledValues(when);
      ambientGain.gain.setValueAtTime(0.0001, when);
      ambientGain.gain.linearRampToValueAtTime(
        settings.crowd * gainFor(settings, 'crowdAmbient') * ambientSampleVolume * 0.7,
        when + 0.65
      );
      startAmbient(ctx, when);
    }
  };

  const scheduleCue = (cue, ctx, baseWhen) => {
    if (cue.type === 'halfTimeFade') return fadeForHalfTime(ctx, baseWhen);
    if (cue.type === 'secondHalfRestart') return restartSecondHalf(ctx, baseWhen);
    const level = gainFor(settings, cue.type);
    if (level <= 0) return;
    const when = baseWhen;
    const cueSettings = settings.cues[cue.type];
    const sample = chooseCueSample(cue.type, cueSettings);
    const duration = sample?.duration || cue.duration || (
      cue.type === 'crowdGoal' ? 4 :
      cue.type === 'crowdMiss' ? 0.9 :
      cue.type === 'fulltime' ? 1.8 :
      cue.type === 'halftime' ? 1.3 :
      cue.type === 'stadiumSpeaker' ? Math.max(0.55, (String(cue.text || '').toLowerCase().match(/[aeiouy]/g) || []).length * 0.2) :
      cue.type === 'pass' || cue.type === 'shot' || cue.type === 'penaltyKick' ? 0.16 : 0.7
    );
    const cueBlendSeconds = cue.type === 'stadiumSpeaker' ? 0 : settings.blendSeconds;
    if (sample && playSample(ctx, when, sample, false, level * sample.volume, effectsBus, cueBlendSeconds)) return;
    const output = cueOutput(ctx, when, duration, cueBlendSeconds);
    if (cue.type === 'pass') synthKick(ctx, when, 0.75, level, output);
    else if (cue.type === 'shot') synthKick(ctx, when, 1.25, level, output);
    else if (cue.type === 'dribbleSpin') synthDribbleSpin(ctx, when, level, output);
    else if (cue.type === 'penaltyKick') synthKick(ctx, when, 1.7, level, output);
    else if (cue.type === 'crowdMiss') synthCrowdMiss(ctx, when, level, output);
    else if (cue.type === 'crowdGoal') synthCrowdGoal(ctx, when, level, output);
    else if (cue.type === 'crowdAttack' || cue.type === 'crowdBox' || cue.type === 'crowdWhistleReaction') {
      synthCrowdSwell(ctx, when, cue.duration || 1.5, level, output, cue.type === 'crowdBox');
    } else if (cue.type === 'stadiumSpeaker') {
      synthStadiumSpeaker(ctx, when, cue.text, level, output);
    } else {
      const duration = cue.type === 'fulltime' ? 1.1 : cue.type === 'halftime' ? 0.9 : 0.55;
      const count = cue.type === 'fulltime' ? 3 : cue.type === 'halftime' ? 2 : 1;
      for (let i = 0; i < count; i++) synthWhistle(ctx, when + i * 0.24, duration, SOUND_DEFAULTS.whistlePitch, level, output);
    }
  };

  return {
    async start() {
      stopAll();
      const ctx = await resolveSamples(settings);
      masterGain.gain.cancelScheduledValues(ctx.currentTime);
      masterGain.gain.setValueAtTime(1, ctx.currentTime);
      effectsBus.gain.cancelScheduledValues(ctx.currentTime);
      effectsBus.gain.setValueAtTime(1, ctx.currentTime);
      scheduledIndex = 0;
      lastT = null;
      halfTimeMuted = false;
      if (settings.enabled && settings.cues.crowdAmbient.enabled) {
        ambientGain = ctx.createGain();
        const ambientSample = chooseCueSample('crowdAmbient', settings.cues.crowdAmbient);
        ambientSampleVolume = ambientSample?.volume ?? 1;
        const ambientLevel = gainFor(settings, 'crowdAmbient') * ambientSampleVolume;
        ambientGain.gain.value = settings.crowd * ambientLevel * 0.4;
        ambientGain.connect(masterGain);
        if (!ambientSample || !playSample(ctx, ctx.currentTime, ambientSample, true, 1, ambientGain, 0, 'ambient')) {
          startCrowdBed(ctx, ctx.currentTime, ambientGain);
        }
      }
    },
    tick(t) {
      if (!settings.enabled || !audioContext) return;
      if (lastT !== null && t < lastT - 0.05) {
        scheduledIndex = timeline.cues.findIndex((cue) => cue.t >= t);
        if (scheduledIndex < 0) scheduledIndex = timeline.cues.length;
        lastT = null;
      }
      const ctx = audioContext;
      const window = cueWindow(timeline.cues, lastT, t, scheduledIndex);
      scheduledIndex = window.index;
      const whenFor = (cue) => ctx.currentTime + Math.max(0, cue.t - t);
      window.due.filter((cue) => ['halfTimeFade', 'secondHalfRestart'].includes(cue.type))
        .forEach((cue) => scheduleCue(cue, ctx, whenFor(cue)));
      window.due.filter((cue) => !['halfTimeFade', 'secondHalfRestart'].includes(cue.type))
        .forEach((cue) => scheduleCue(cue, ctx, whenFor(cue)));
      if (ambientGain && !halfTimeMuted) {
        let current = timeline.crowdEnvelope[0] || { t: 0, level: 0.15 };
        let next = null;
        for (const point of timeline.crowdEnvelope) {
          if (point.t <= t) current = point;
          else { next = point; break; }
        }
        const progress = next && next.t > current.t ? Math.max(0, Math.min(1, (t - current.t) / (next.t - current.t))) : 0;
        const level = next ? current.level + (next.level - current.level) * progress : current.level;
        const replayEnd = D.kfs.at(-1).t + 1.2;
        const fade = t >= replayEnd - 1.2 ? Math.max(0, (replayEnd - t) / 1.2) : 1;
        const target = settings.crowd * gainFor(settings, 'crowdAmbient') * ambientSampleVolume * (0.4 + level * 0.6) * fade;
        const smoothing = Math.max(0.08, settings.blendSeconds);
        ambientGain.gain.setTargetAtTime(Math.max(0.0001, target), ctx.currentTime, smoothing);
      }
      lastT = t;
    },
    stop() {
      stopAll();
      lastT = null;
      scheduledIndex = 0;
    }
  };
}
