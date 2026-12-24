import { getVideo } from '../videoStore.js';
import { clipId, getTvWindows } from './tvWindows.js';
import { matchTimeToPresentationTime, presetCuts } from './presentationClock.js';
import { scorerTagState, drawScorerTag, scorerHoldEnd } from './scorerTag.js';

const RECT = { x: 40, y: 6, w: 1000, h: 285, r: 34 };
const TRANSITION = 0.8; // seconds to resize
const ease = (v) => v * v * (3 - 2 * v);
const loaded = new Map();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function load(videoId) {
  let entry = loaded.get(videoId);
  if (entry) return entry;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  entry = { video, url: null, failed: false };
  loaded.set(videoId, entry);
  entry.ready = new Promise((resolve) => {
    const fail = (error) => {
      entry.failed = true;
      console.warn('TV video could not be loaded:', videoId, error);
      resolve();
    };
    video.onloadeddata = () => resolve();
    video.onerror = () => fail(video.error);
    getVideo(videoId).then((blob) => {
      if (!blob) return fail('file not found');
      entry.url = URL.createObjectURL(blob);
      video.src = entry.url;
    }).catch(fail);
  });
  return entry;
}

// Waits for all enabled clips (max 8 s) so playback and recording start with a picture.
export function loadClips(D) {
  const waits = Object.values(D.meta?.tvClips || {})
    .filter((clip) => clip.enabled !== false)
    .map((clip) => load(clip.videoId).ready);
  return Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, 8000))]);
}

export function forgetClip(videoId) {
  const entry = loaded.get(videoId);
  if (!entry) return;
  entry.video.pause();
  if (entry.url) URL.revokeObjectURL(entry.url);
  loaded.delete(videoId);
}

export function pauseTv(except) {
  loaded.forEach((entry) => {
    if (entry.video !== except && !entry.video.paused) entry.video.pause();
  });
}

function sync(video, clip, elapsed, length, playing) {
  const duration = video.duration || clip.duration || 1;
  const from = clamp(clip.trimStart || 0, 0, Math.max(0, duration - 0.1));
  const to = clamp(clip.trimEnd || duration, from + 0.1, duration);
  const span = to - from;
  const rate = clip.timing === 'fit' ? clamp(span / Math.max(0.1, length), 0.5, 2) : 1;
  let local = elapsed * rate;
  const done = clip.timing !== 'loop' && local >= span - 0.05;
  local = clip.timing === 'loop' ? local % span : Math.min(local, span - 0.05);
  const target = from + local;
  video.playbackRate = rate;
  const drift = Math.abs(video.currentTime - target);
  if (playing && !done) {
    if (drift > 0.15 && !video.seeking) video.currentTime = target;
    if (video.paused) video.play().catch(() => {});
  } else {
    if (!video.paused) video.pause();
    if (drift > 0.04 && !video.seeking) video.currentTime = target;
  }
}

// Returns what to show on the scoreboard right now, or null for the normal scoreboard.
export function tvState(D, options, edit) {
  const now = options.presentationTime;
  if (now == null || !D.meta?.tvClips) return null;
  for (const win of getTvWindows(D)) {
    const clip = D.meta.tvClips[clipId(D, win.key)];
    if (!clip || clip.enabled === false) continue;
    const start = matchTimeToPresentationTime(D, win.startT);
    const cut = edit ? null : presetCuts(D).find((c) => c.key === win.key);
    // With a stinger, the TV closes while the screen is fully covered.
    const screenEnd = matchTimeToPresentationTime(D, win.endT) + (cut ? cut.wait + cut.stinger / 2 : 0);
    const end = cut ? screenEnd : scorerHoldEnd(D, win, clip, screenEnd);
    if (now < start - 1e-3 || now >= end + (edit || cut ? 0 : TRANSITION)) continue;
    const entry = load(clip.videoId);
    if (entry.failed || entry.video.readyState < 1) break;
    pauseTv(entry.video);
    sync(entry.video, clip, clamp(now - start, 0, end - start), screenEnd - start, !!options.playing && now < end);
    const rise = (Math.min(now, end) - start) / TRANSITION;
    const fall = 1 - Math.max(0, now - end) / TRANSITION;
    const open = edit ? 1 : clamp(Math.min(rise, fall), 0, 1);
    const target = clamp(D.meta.tvHeight ?? 570, RECT.h, 900);
    const height = RECT.h + (target - RECT.h) * ease(clamp((open - 0.3) / 0.7, 0, 1));
    return { clip, video: entry.video, open, height, tag: scorerTagState(D, win, clip, now, edit) };
  }
  pauseTv();
  return null;
}

export function drawTvScreen(ctx, tv) {
  const { clip, video, open } = tv;
  const grow = ease(clamp((open - 0.3) / 0.4, 0, 1));
  if (grow <= 0) return;
  const size = clamp(clip.size ?? 1, 0.5, 1);
  const w = (RECT.w - 20) * size;
  const fullH = (tv.height - 20) * size;
  const h = fullH * grow;
  const cx = RECT.x + RECT.w / 2;
  const cy = RECT.y + tv.height / 2;
  const x = cx - w / 2;
  const y = cy - h / 2;

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#05080a';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(RECT.r - 10, h / 2));
  ctx.fill();
  ctx.clip();
  if (video.videoWidth) {
    const pick = clip.fit === 'contain' ? Math.min : Math.max;
    const scale = pick(w / video.videoWidth, fullH / video.videoHeight) * clamp(clip.zoom ?? 1, 1, 3);
    const dw = video.videoWidth * scale;
    const dh = video.videoHeight * scale;
    const dx = cx - dw / 2 + (clip.offsetX || 0) * Math.max(0, dw - w) / 2;
    const dy = cy - dh / 2 + (clip.offsetY || 0) * Math.max(0, dh - fullH) / 2;
    ctx.drawImage(video, dx, dy, dw, dh);
  }
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#1f2d36';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(RECT.r - 10, h / 2));
  ctx.stroke();
  ctx.restore();
  drawScorerTag(ctx, tv.tag, { x, y, w, h }, grow);
}
