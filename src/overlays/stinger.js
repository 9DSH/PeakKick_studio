import { loadLogo } from './logo.js';
import matchRules from '../rules/matchRules.js';

const W = 1080, H = 1920, SLANT = 480;
export const STINGER_SWITCH = 0.5; // the scene changes here, while everything is covered

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const backOut = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const X = (t) => -SLANT + t * (W + 2 * SLANT);

// One slanted panel. Layers enter in order 0,1,2 and leave in order 2,1,0,
// so the earlier layers show as coloured stripes on the edges.
function layer(ctx, p, k, color) {
  const enter = inOut(clamp((p - k * 0.05) / 0.27));
  const exit = inOut(clamp((p - (0.63 + (2 - k) * 0.05)) / 0.27));
  const r = enter >= 1 ? W + 2 * SLANT : X(enter);
  const l = exit <= 0 ? -2 * SLANT : X(exit);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(l, 0); ctx.lineTo(r, 0);
  ctx.lineTo(r - SLANT, H); ctx.lineTo(l - SLANT, H);
  ctx.closePath();
  ctx.fill();
}

let sprite = null;
function drawLogo(ctx, image, size, p, accent) {
  const inT = clamp((p - 0.28) / 0.2), outT = clamp((p - 0.64) / 0.16);
  if (inT <= 0 || outT >= 1) return;
  const aspect = image.naturalWidth / image.naturalHeight;
  const w = Math.round(aspect >= 1 ? size : size * aspect);
  const h = Math.round(aspect >= 1 ? size / aspect : size);
  if (!sprite) sprite = document.createElement('canvas');
  if (sprite.width !== w || sprite.height !== h) { sprite.width = w; sprite.height = h; }
  const s = sprite.getContext('2d');
  s.globalCompositeOperation = 'source-over';
  s.clearRect(0, 0, w, h);
  s.drawImage(image, 0, 0, w, h);
  const shine = clamp((p - 0.4) / 0.25);   // light streak that crosses the logo
  if (shine > 0 && shine < 1) {
    const x = -w * 0.5 + shine * w * 2;
    const g = s.createLinearGradient(x - w * 0.25, 0, x + w * 0.25, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    s.globalCompositeOperation = 'source-atop';
    s.fillStyle = g;
    s.fillRect(0, 0, w, h);
  }
  ctx.save();
  ctx.globalAlpha = clamp(inT * 2) * (1 - outT);
  ctx.translate(W / 2, H / 2);
  const scale = (0.45 + 0.55 * backOut(inT)) * (1 + 0.25 * outT);
  ctx.scale(scale, scale);
  ctx.shadowColor = accent;
  ctx.shadowBlur = 40;
  ctx.drawImage(sprite, -w / 2, -h / 2, w, h);
  ctx.restore();
}

export function drawStinger(ctx, D, hold, progress) {
  const cfg = { ...matchRules.overlays.stinger, ...(D.meta?.overlays?.stinger || {}) };
  if (cfg.enabled === false) return;
  const p = clamp(progress);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  layer(ctx, p, 0, cfg.colorA);
  layer(ctx, p, 1, '#ffffff');
  layer(ctx, p, 2, cfg.colorB);
  const logo = loadLogo(D.meta?.overlays?.channelLogo);
  if (logo) drawLogo(ctx, logo, cfg.logoSize, p, cfg.colorA);
  const flash = Math.max(0, 1 - Math.abs(p - STINGER_SWITCH) / 0.05) * 0.35; // tiny flash at the cut
  if (flash > 0) { ctx.fillStyle = `rgba(255,255,255,${flash})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}