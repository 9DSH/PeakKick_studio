import { drawAvatar } from './avatar.js';
import { loadLogo } from './logo.js';
import matchRules from '../rules/matchRules.js';
import { classifyGoal } from '../engine/goalTypes.js';

export function buildGoalPopupData(D, frame) {
  const event = (D.events || []).find((item) => item.id === frame?.evId) || null;
  const scorerId = frame?.scorer || event?.scorer || event?.player || frame?.actor || null;
  const scorerTeam = scorerId?.[0] || frame?.goalFor || 'A';
  const player = D.teams?.[scorerTeam]?.players?.[Number(scorerId?.slice(1))] || {};
  const assisterId = frame?.assister || event?.assister || null;
  const assisterTeam = assisterId?.[0] || frame?.goalFor || 'A';
  const assister = D.teams?.[assisterTeam]?.players?.[Number(assisterId?.slice(1))] || null;
  const minute = event?.m ?? frame?.minute ?? null;
  const minuteAdded = typeof minute === 'string' && minute.includes('+')
    ? Number(String(minute).split('+')[1]) || null
    : null;
  const score = Array.isArray(frame?.score) ? frame.score
    : Array.isArray(event?.score) ? event.score : null;
  const xg = frame?.xg ?? event?.xg ?? null;
  const stats = [];
  if (minute != null) stats.push({ label: 'Minute', value: minuteAdded
    ? `${String(minute).replace('+', '+')}'` : `${String(minute)}'` });
  if (score) stats.push({ label: 'Score', value: `${score[0]} : ${score[1]}` });
  if (xg != null || D?.match?.shotsAvailable) stats.push({
    label: 'xG',
    value: xg == null ? '–' : Number(xg).toFixed(2)
  });
  if (assister) stats.push({
    label: 'Assist',
    value: assister.name || assister.surname || `#${assister.n || ''}`
  });
  const goalType = classifyGoal(event || {}, null);
  stats.push({
    label: 'Goal type',
    value: goalType === 'ownGoal' ? 'Own goal'
      : goalType === 'penalty' ? 'Penalty'
        : goalType === 'freeKick' ? 'Free kick'
          : goalType === 'corner' ? 'Corner'
            : goalType === 'header' ? 'Header'
              : 'Open play'
  });
  if (event?.outcome) stats.push({ label: 'Shot outcome', value: event.outcome });
  return { player, scorerTeam, accent: D.teams?.[scorerTeam]?.color || '#f5c542',
    stats };
}

export function drawGoalPopup(ctx, D, hold, holdProgress) {
  const settings = D.meta?.overlays?.goalPopup || {};
  if (settings.enabled === false) return;
  const frame = (D.kfs || []).find((kf) => kf.id === hold?.data?.frameId)
    || (D.kfs || []).find((kf) => kf.goalFor);
  if (!frame) return;
  const popupData = buildGoalPopupData(D, frame);
  const { player, accent } = popupData;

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
  const w = 720 * scale, h = 260 * scale;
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
  ctx.fillStyle = accent;
  ctx.globalAlpha = reveal * 0.15;
  ctx.fillRect(x, y, w, 86 * scale);
  ctx.globalAlpha = reveal;
  drawAvatar(ctx, player, accent, x + 70 * scale, y + 43 * scale, 38 * scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  const name = player.name || 'Player';
  let nameSize = 34 * scale;
  ctx.font = `800 ${nameSize}px Verdana, Tahoma, Arial, sans-serif`;
  while (nameSize > 18 * scale && ctx.measureText(name).width > w * 0.72) {
    nameSize -= 2 * scale;
    ctx.font = `800 ${nameSize}px Verdana, Tahoma, Arial, sans-serif`;
  }
  ctx.fillText(name, x + w * 0.62, y + 43 * scale);

  const stats = popupData.stats;
  const columnW = w / Math.max(1, stats.length);
  stats.forEach((stat, index) => {
    const cx = x + columnW * (index + 0.5);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a9bbc2';
    ctx.font = `700 ${18 * scale}px Verdana, Tahoma, Arial, sans-serif`;
    ctx.fillText(stat.label, cx, y + 125 * scale);
    ctx.fillStyle = '#fff';
    let valueSize = 26 * scale;
    ctx.font = `800 ${valueSize}px Verdana, Tahoma, Arial, sans-serif`;
    while (valueSize > 14 * scale && ctx.measureText(stat.value).width > columnW * 0.86) {
      valueSize -= 2 * scale;
      ctx.font = `800 ${valueSize}px Verdana, Tahoma, Arial, sans-serif`;
    }
    ctx.fillText(stat.value, cx, y + 175 * scale);
  });
  ctx.restore();
}
