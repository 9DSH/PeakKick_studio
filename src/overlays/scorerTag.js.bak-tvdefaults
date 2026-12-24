import { drawAvatar } from './avatar.js';
import { matchTimeToPresentationTime } from './presentationClock.js';
import { clipId, getTvWindows } from './tvWindows.js';

export const SCORER_DEFAULTS = {
  enabled: true, playerId: '', style: 'card', animation: 'left',
  delay: 0, duration: 4, speed: 0.45,
  posX: 0.03, posY: 0.05, scale: 1, width: 520, opacity: 0.88,
  accent: '', showPhoto: true,
  title: 'GOAL!', name: '{name}', detail: "#{number}  {team}  {minute}'"
};

const FONT = 'Verdana, Tahoma, Arial, sans-serif';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const scorerSettings = (clip) => ({ ...SCORER_DEFAULTS, ...(clip?.scorerTag || {}) });

// Delay counts from the moment the TV video starts. The TV stays open until the tag has left,
// but never runs into the next video.
export function scorerTiming(D, win, clip) {
  const cfg = scorerSettings(clip);
  const start = matchTimeToPresentationTime(D, win.startT);
  const next = getTvWindows(D).find((w) => {
    const other = D.meta?.tvClips?.[clipId(D, w.key)];
    return w.startT > win.startT && other && other.enabled !== false;
  });
  const limit = next ? matchTimeToPresentationTime(D, next.startT) : Infinity;
  const from = start + Number(cfg.delay);
  const to = Math.min(limit, from + Number(cfg.duration));
  return { from, to, visible: Math.max(0, to - from) };
}

export function scorerHoldEnd(D, win, clip, screenEnd) {
  const cfg = scorerSettings(clip);
  if (!cfg.enabled || (!win.isGoal && !cfg.playerId)) return screenEnd;
  return Math.max(screenEnd, scorerTiming(D, win, clip).to);
}

export function scorerTagState(D, win, clip, now, edit) {
  const cfg = scorerSettings(clip);
  if (!cfg.enabled || (!win.isGoal && !cfg.playerId)) return null;
  const id = cfg.playerId || win.scorer;
  const team = D.teams[id?.[0]];
  const player = team?.players[Number(id?.slice(1))];
  if (!player) return null;
  const { from, to, visible } = scorerTiming(D, win, clip);
  if (!edit && (visible <= 0 || now < from || now > to)) return null;
  const anim = Math.max(0.01, Math.min(Number(cfg.speed), visible / 2));
  const amount = edit ? 1 : clamp(Math.min(now - from, to - now) / anim, 0, 1);

  const minute = Math.floor(Number(win.minute) || 0);
  const values = {
    name: player.name || 'Player', number: player.n ?? '', team: team.name || '',
    minute: win.half === 1 && minute > 45 ? '45+' + (minute - 45) : minute,
    score: win.score ? win.score[0] + ' - ' + win.score[1] : ''
  };
  const fill = (text) => String(text ?? '').replace(/\{(name|number|team|minute|score)\}/g, (_, k) => values[k]);
  return {
    cfg, player, amount, color: cfg.accent || team.color || '#22d3ee',
    title: fill(cfg.title), name: fill(cfg.name), detail: fill(cfg.detail)
  };
}

export function drawScorerTag(ctx, tag, screen, alpha = 1) {
  if (!tag || tag.amount <= 0 || alpha <= 0) return;
  const { cfg, color } = tag;
  const photo = cfg.showPhoto && cfg.style !== 'minimal';
  const rows = [[tag.title, 22, color], [tag.name, 36, '#ffffff'], [tag.detail, 21, '#c8d6de']]
    .filter((row) => row[0]);
  if (!rows.length) return;
  const baseW = Number(cfg.width);
  const baseH = Math.max(photo ? 124 : 0, rows.reduce((sum, row) => sum + row[1] * 1.3, 24));
  const s = Math.min(
    Number(cfg.scale) * Math.max(0.6, screen.w / 980),
    screen.w / baseW, screen.h / baseH
  );
  const w = baseW * s, h = baseH * s;
  // posX/posY: 0 = left/bottom edge of the TV, 1 = right/top edge.
  const x = screen.x + (screen.w - w) * Number(cfg.posX);
  const y = screen.y + (screen.h - h) * (1 - Number(cfg.posY));
  const eased = 1 - Math.pow(1 - tag.amount, 3);
  const hidden = 1 - eased;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(screen.x, screen.y, screen.w, screen.h, 24);
  ctx.clip();
  ctx.globalAlpha = alpha * (cfg.animation === 'fade' || cfg.animation === 'pop' ? eased : Math.min(1, eased * 2));
  if (cfg.animation === 'left') ctx.translate(-(x - screen.x + w) * hidden, 0);
  if (cfg.animation === 'bottom') ctx.translate(0, (screen.y + screen.h - y) * hidden);
  if (cfg.animation === 'pop') {
    const k = 0.6 + 0.4 * eased;
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(k, k);
    ctx.translate(-x - w / 2, -y - h / 2);
  }
  ctx.translate(x, y);
  ctx.scale(s, s);

  if (cfg.style !== 'minimal') {
    ctx.save();
    ctx.globalAlpha *= Number(cfg.opacity);
    ctx.fillStyle = '#0a1218';
    ctx.beginPath();
    ctx.roundRect(0, 0, baseW, baseH, cfg.style === 'bar' ? 0 : 18);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = color;
    if (cfg.style === 'bar') ctx.fillRect(0, baseH - 8, baseW, 8);
    else ctx.fillRect(0, 16, 8, baseH - 32);
  }

  let left = 26;
  if (photo) {
    drawAvatar(ctx, tag.player, color, 26 + 50, baseH / 2, 50);
    left = 144;
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (cfg.style === 'minimal') {
    ctx.shadowColor = 'rgba(0,0,0,.95)';
    ctx.shadowBlur = 10;
  }
  let rowY = (baseH - rows.reduce((sum, row) => sum + row[1] * 1.3, 0)) / 2;
  rows.forEach(([text, size, fill]) => {
    ctx.font = '800 ' + size + 'px ' + FONT;
    ctx.fillStyle = fill;
    ctx.fillText(text, left, rowY + size * 0.65, baseW - left - 18);
    rowY += size * 1.3;
  });
  ctx.restore();
}
