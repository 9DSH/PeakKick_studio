import { drawAvatar } from './avatar.js';

const ease = (value) => value * value * (3 - 2 * value);

export function drawSpotlights(ctx, D, frame, previous, view, proj, positionAt, t) {
  const current = frame?.spotlights || {};
  const previousSpotlights = previous?.spotlights || {};
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 1080, 1920);
  ctx.clip();
  Object.entries({ ...previousSpotlights, ...current }).forEach(([id, setting]) => {
    const visible = !!current[id]?.visible;
    if (!visible && !previousSpotlights[id]?.visible) return;
    setting = visible ? current[id] : (previousSpotlights[id] || setting);
    const player = D.teams?.[id[0]]?.players?.[+id.slice(1)];
    if (!player) return;
    const pitchPosition = positionAt(id);
    const pitchScreen = proj(view, pitchPosition);
    const targetSize = setting.size || 220;
    const targetX = setting.x ?? 540;
    const targetY = setting.y ?? 960;
    const wasVisible = !!previousSpotlights[id]?.visible;
    let progress = 1;
    if (!visible && wasVisible) {
      progress = 1 - ease(Math.max(0, Math.min(1, (t - frame.t) / 0.45)));
    } else if (!wasVisible) {
      progress = ease(Math.max(0, Math.min(1, (t - frame.t) / 0.45)));
    }
    const x = pitchScreen[0] + (targetX - pitchScreen[0]) * progress;
    const y = pitchScreen[1] + (targetY - pitchScreen[1]) * progress;
    const radius = Math.max(12, targetSize * progress / 2);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.shadowColor = 'rgba(0,0,0,.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#10191d';
    ctx.fill();
    ctx.restore();
    drawAvatar(ctx, player, D.teams[id[0]]?.color, x, y, radius);
  });
  ctx.restore();
}
