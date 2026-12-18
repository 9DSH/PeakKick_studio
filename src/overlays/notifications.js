import { drawAvatar } from './avatar.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function resolvePlayerId(D, rawId, team, index) {
  if (typeof rawId === 'string' && /^[AB]\d+$/.test(rawId)) return rawId;
  if (rawId != null) return `${team || 'A'}${rawId}`;
  if (index != null) return `${team || 'A'}${index}`;
  return null;
}

export function buildNotifications(D) {
  const items = [];
  (D?.events || []).forEach((event) => {
    const kind = event.type || event.kind;
    const minute = event.m ?? event.minute ?? event.time?.elapsed ?? 0;
    const half = event.h ?? event.half ?? (minute <= 45 ? 1 : 2);
    if (kind === 'subst' || kind === 'sub') {
      const swaps = event.swaps || event.substitutions || [];
      if (swaps.length) {
        swaps.forEach((swap, index) => {
          items.push({
            id: `${event.id || 'sub'}-${index}`,
            evId: event.id,
            type: 'sub',
            minute, half, duration: D.meta?.overlays?.notifications?.duration || 2.5, visible: true,
            team: swap.k || event.team,
            incoming: resolvePlayerId(D, swap.i, swap.k || event.team),
            outgoing: resolvePlayerId(D, swap.o, swap.k || event.team)
          });
        });
      } else if (event.incoming || event.outgoing) {
        items.push({
          id: `${event.id || 'sub'}-0`, type: 'sub', minute, half,
          evId: event.id, type: 'sub', minute, half,
          duration: D.meta?.overlays?.notifications?.duration || 2.5, visible: true,
          team: event.team, incoming: event.incoming, outgoing: event.outgoing
        });
      }
    }
    if (kind === 'Card' || kind === 'card') {
      items.push({
        id: `${event.id || 'card'}-0`,
        evId: event.id,
        type: event.red ? 'red' : 'yellow',
        minute, half,
        duration: D.meta?.overlays?.notifications?.duration || 2.5,
        visible: true,
        team: event.team,
        player: resolvePlayerId(D, event.player, event.team, event.i)
      });
    }
  });

  (D?.kfs || []).forEach((frame) => {
    (frame.htSubs || []).forEach((sub, index) => {
      items.push({
        id: `ht-${frame.id || frame.t}-${index}`,
        evId: null,
        frameId: frame.id,
        type: 'sub',
        minute: frame.minute ?? 45,
        half: 2,
        duration: D.meta?.overlays?.notifications?.duration || 2.5,
        visible: true,
        team: sub.k,
        incoming: resolvePlayerId(D, sub.i, sub.k),
        outgoing: resolvePlayerId(D, sub.o, sub.k)
      });
    });
  });
  return items.sort((a, b) => a.half - b.half || a.minute - b.minute);
}

export function getNotifications(D) {
  const saved = D?.meta?.overlays?.notifications?.items;
  if (Array.isArray(saved)) return saved;
  return buildNotifications(D);
}

export function minuteLabel(minute) {
  const whole = Math.floor(minute);
  const extraTenths = Math.round((minute - whole) * 100);
  return extraTenths > 0 ? `${whole}+${extraTenths}` : `${whole}`;
}

export function drawNotification(ctx, D, item, index, presentationTime) {
  const settings = D.meta?.overlays?.notifications;
  if (!settings?.enabled || item.visible === false) return;
  const width = settings.width;
  const height = settings.height;
  const x = (1080 - width) / 2;
  const y = settings.y;
  const start = Number(item._presentationStart ?? item.presentationStart ?? 0);
  const elapsed = presentationTime - start;
  const duration = Number(item.duration || settings.duration);
  if (elapsed < 0 || elapsed > duration) return;
  const fadeIn = clamp(elapsed / 0.35, 0, 1);
  const fadeOut = clamp((duration - elapsed) / 0.35, 0, 1);
  const alpha = Math.min(fadeIn, fadeOut);
  const slide = settings.animation?.includes('slide') ? (1 - fadeIn) * 60 : 0;
  const accent = item.type === 'red' ? settings.accent.red
    : item.type === 'yellow' ? settings.accent.yellow
      : settings.accent.substitution;

  ctx.save();
  ctx.globalAlpha = settings.animation === 'none' ? 1 : alpha;
  ctx.translate(0, slide);
  ctx.fillStyle = 'rgba(12,20,24,.96)';
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 18);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.stroke();

  if (item.text) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText(item.text, x + width / 2, y + height / 2);
  }
  const playerFor = (id) => D.teams?.[id?.[0]]?.players?.[+id?.slice(1)] || {};
  const fields = settings.fields;
  const fontSize = settings.fontSize;
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${fontSize}px Verdana, Tahoma, Arial, sans-serif`;

  if (item.type === 'sub') {
    const incomingId = item.incoming, outgoingId = item.outgoing;
    const incoming = playerFor(incomingId), outgoing = playerFor(outgoingId);
    const teamColor = D.teams?.[item.team]?.color || '#22d3ee';
    if (fields.avatar) {
      drawAvatar(ctx, incoming, '#3ddc84', x + 58, y + height / 2, 34);
      drawAvatar(ctx, outgoing, '#ff5d5d', x + width - 58, y + height / 2, 34);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#3ddc84';
    ctx.fillText(`IN  ${incoming.name || 'Player'}${fields.number && incoming.n != null ? ` #${incoming.n}` : ''}`, x + width / 2 - 36, y + height / 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ff5d5d';
    ctx.fillText(`OUT  ${outgoing.name || 'Player'}${fields.number && outgoing.n != null ? ` #${outgoing.n}` : ''}`, x + width / 2 + 36, y + height / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText('→', x + width / 2, y + height / 2);
  } else {
    const player = playerFor(item.player);
    const teamColor = D.teams?.[item.team]?.color || accent;
    if (fields.avatar) drawAvatar(ctx, player, teamColor, x + 58, y + height / 2, 34);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    ctx.fillText(`${player.name || 'Player'}${fields.number && player.n != null ? `  #${player.n}` : ''}`, x + 112, y + height / 2);
  }
  if (fields.minute) {
    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.fillText(`${minuteLabel(item.minute)}'`, x + width - 22, y + height - 24);
  }
  ctx.restore();
}

export function drawNotifications(ctx, D, matchTime) {
  const items = getNotifications(D);
  const frames = D.kfs || [];
  items.forEach((item) => {
    if (item.visible === false) return;
    let frame = item.frameId != null
      ? frames.find((kf) => kf.id === item.frameId)
      : item.evId != null
        ? frames.find((kf) => kf.evId === item.evId)
        : null;
    if (!frame) return;
    const override = frame.banner || {};
    const linked = {
      ...item,
      ...override,
      duration: override.duration ?? item.duration,
      text: override.text ?? item.text,
      visible: override.visible ?? item.visible
    };
    drawNotification(ctx, D, linked, 0, matchTime - frame.t);
  });
}
