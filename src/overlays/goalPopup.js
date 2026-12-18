import { drawAvatar } from './avatar.js';
import { loadLogo } from './logo.js';
import matchRules from '../rules/matchRules.js';

export function drawGoalPopup(ctx, D, hold, holdProgress) {
  const settings = D.meta?.overlays?.goalPopup || {};
  if (settings.enabled === false) return;
  const frame = (D.kfs || []).find((kf) => kf.id === hold?.data?.frameId)
    || (D.kfs || []).find((kf) => kf.goalFor);
  if (!frame) return;
  const playerId = frame.actor;
  const team = frame.og
    ? playerId?.[0] || frame.goalFor || 'A'
    : frame.goalFor || playerId?.[0] || 'A';
  const player = D.teams?.[team]?.players?.[+playerId?.slice(1)] || {};
  const accent = D.teams?.[team]?.color || '#f5c542';

  ctx.save();
  const phases = matchRules.overlays.popup;
  const logoInEnd = phases.logoIn;
  const logoHoldEnd = logoInEnd + phases.logoHold;
  const contentStart = logoHoldEnd;
  const wipe = Math.min(1, holdProgress / Math.max(0.001, logoInEnd));
  const logo = loadLogo(D.meta?.overlays?.channelLogo);
  if (logo && holdProgress <= logoHoldEnd) {
    ctx.globalAlpha = wipe;
    ctx.drawImage(logo, 540 - settings.logoSize / 2, 960 - settings.logoSize / 2,
      settings.logoSize, settings.logoSize);
  }
  ctx.restore();
  ctx.save();
  const reveal = Math.min(1, Math.max(0,
    (holdProgress - contentStart) / Math.max(0.001, phases.contentIn)));
  const popup = frame.popup || {};
  const scale = popup.cardSize ?? settings.cardSize ?? 1;
  const w = 720 * scale, h = 430 * scale;
  const x = (popup.x ?? settings.x ?? 540) - w / 2,
    y = (popup.y ?? settings.y ?? 960) - h / 2;
  ctx.globalAlpha = reveal;
  ctx.fillStyle = 'rgba(10,18,22,.98)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 28);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.stroke();
  drawAvatar(ctx, player, accent, 540, y + 150 * scale, 92 * scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = `800 ${38 * scale}px Verdana, Tahoma, Arial, sans-serif`;
  ctx.fillText(player.name || 'Player', 540, y + 278 * scale);
  ctx.fillStyle = accent;
  ctx.font = `800 ${30 * scale}px Verdana, Tahoma, Arial, sans-serif`;
  const xg = hold?.data?.xg ?? frame.xg;
  const tags = `${Math.floor(frame.minute || 0)}'${frame.pen ? ' · PENALTY' : ''}${frame.og ? ' · OWN GOAL' : ''}`;
  ctx.fillText(`${tags} · xG ${xg == null ? '–' : Number(xg).toFixed(2)}`, 540, y + 338 * scale);
  ctx.restore();
}
