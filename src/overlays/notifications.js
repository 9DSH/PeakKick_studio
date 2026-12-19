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
        const first = swaps[0];
        items.push({
          id: `${event.id || 'sub'}-0`,
          evId: event.id,
          type: 'sub',
          minute, half, duration: D.meta?.overlays?.notifications?.duration || 2.5, visible: true,
          team: first.k || event.team,
          incoming: resolvePlayerId(D, first.i, first.k || event.team),
          outgoing: resolvePlayerId(D, first.o, first.k || event.team),
          swaps: swaps.map((swap) => ({
            team: swap.k || event.team,
            incoming: resolvePlayerId(D, swap.i, swap.k || event.team),
            outgoing: resolvePlayerId(D, swap.o, swap.k || event.team)
          }))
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
        swapKey: `${sub.k}:${sub.o}:${sub.i}`,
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
  return reconcileNotifications(D);
}

export function reconcileNotifications(D) {
  const built = buildNotifications(D);
  const saved = D?.meta?.overlays?.notifications?.items;
  if (!Array.isArray(saved)) return built;
  return built.map((item) => {
    const edit = saved.find((savedItem) =>
      (item.evId && savedItem.evId === item.evId) ||
      (item.swapKey && savedItem.swapKey === item.swapKey)
    );
    return edit ? { ...item, ...edit, evId: item.evId, swapKey: item.swapKey } : item;
  });
}

export function minuteLabel(minute) {
  const whole = Math.floor(minute);
  const extraTenths = Math.round((minute - whole) * 100);
  return extraTenths > 0 ? `${whole}+${extraTenths}` : `${whole}`;
}

export function cardIconSpec(item, settings) {
  if (item?.type !== 'yellow' && item?.type !== 'red') return null;
  return {
    color: item.type === 'red'
      ? settings.accent.red
      : settings.accent.yellow,
    width: 22,
    height: 30
  };
}

export function drawNotification(ctx, D, item, index, presentationTime, edit = false) {
  const settings = D.meta?.overlays?.notifications;
  if (!settings?.enabled || item.visible === false) return;
  const width = settings.width;
  const swapCount = item.type === 'sub'
    ? Math.min(4, item.swaps?.length || (item.incoming || item.outgoing ? 1 : 0))
    : 0;
  const height = item.type === 'sub'
    ? Math.max(Number(settings.height) || 60, Math.min(180, 48 + swapCount * 28))
    : settings.height;
  const x = (1080 - width) / 2;
  const y = settings.y;
  const start = Number(item._presentationStart ?? item.presentationStart ?? 0);
  const elapsed = presentationTime - start;
  const duration = Number(item.duration || settings.duration);
  if (elapsed < 0 || elapsed > duration) return;
  const fadeIn = edit ? 1 : clamp(elapsed / 0.35, 0, 1);
  const fadeOut = edit ? 1 : clamp((duration - elapsed) / 0.35, 0, 1);
  const alpha = edit ? 1 : Math.min(fadeIn, fadeOut);
  const slide = !edit && settings.animation?.includes('slide') ? (1 - fadeIn) * 60 : 0;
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
    const swaps = item.swaps?.length ? item.swaps : [{
      incoming: item.incoming,
      outgoing: item.outgoing
    }];
    const visibleSwaps = swaps.slice(0, 4);
    const stackHeight = Math.min(height - 14, visibleSwaps.length * 34);
    visibleSwaps.forEach((swap, index) => {
      const incoming = playerFor(swap.incoming);
      const outgoing = playerFor(swap.outgoing);
      const lineY = y + (height - stackHeight) / 2 + (index + 0.5) * (stackHeight / swaps.slice(0, 4).length);
      const avatarRadius = Math.max(16, Math.min(24, (stackHeight / visibleSwaps.length) * 0.42));
      const leftAvatarX = x + 28 + avatarRadius;
      const rightAvatarX = x + width - 62 - avatarRadius;
      const textBaseSize = Math.max(12, Math.min(fontSize, settings.fontSize));
      const nameBoxLeft = 92;
      const nameBoxRight = 92;
      const fitName = (text, maxWidth, weight = 800) => {
        let textSize = textBaseSize;
        ctx.font = `${weight} ${textSize}px Verdana, Tahoma, Arial, sans-serif`;
        while (textSize > 12 && ctx.measureText(text).width > maxWidth) {
          textSize -= 1;
          ctx.font = `${weight} ${textSize}px Verdana, Tahoma, Arial, sans-serif`;
        }
        let fitted = text;
        if (ctx.measureText(fitted).width > maxWidth) {
          while (fitted.length > 1 && ctx.measureText(`${fitted}…`).width > maxWidth) fitted = fitted.slice(0, -1);
          fitted += '…';
        }
        return { text: fitted, size: textSize };
      };
      if (fields.avatar) {
        drawAvatar(ctx, outgoing, '#ff5d5d', leftAvatarX, lineY, avatarRadius);
        drawAvatar(ctx, incoming, '#3ddc84', rightAvatarX, lineY, avatarRadius);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      const outgoingName = `${outgoing.surname || outgoing.name || 'Player'}${fields.number && outgoing.n != null ? `  #${outgoing.n}` : ''}`;
      const outgoingFit = fitName(outgoingName, width * 0.28);
      ctx.font = `800 ${outgoingFit.size}px Verdana, Tahoma, Arial, sans-serif`;
      ctx.fillText(outgoingFit.text, x + nameBoxLeft, lineY);
      ctx.textAlign = 'right';
      const incomingName = `${incoming.surname || incoming.name || 'Player'}${fields.number && incoming.n != null ? `  #${incoming.n}` : ''}`;
      const incomingFit = fitName(incomingName, width * 0.28);
      ctx.font = `800 ${incomingFit.size}px Verdana, Tahoma, Arial, sans-serif`;
      ctx.fillText(incomingFit.text, x + width - nameBoxRight, lineY);

      const arrowY = lineY;
      const arrowCenter = x + width * 0.5;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff5d5d';
      ctx.beginPath();
      ctx.moveTo(arrowCenter - 34, arrowY - 7);
      ctx.lineTo(arrowCenter - 10, arrowY - 7);
      ctx.lineTo(arrowCenter - 10, arrowY - 15);
      ctx.lineTo(arrowCenter + 28, arrowY);
      ctx.lineTo(arrowCenter - 10, arrowY + 15);
      ctx.lineTo(arrowCenter - 10, arrowY + 7);
      ctx.lineTo(arrowCenter - 34, arrowY + 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.textAlign = 'center';
    });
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
    ctx.fillText(`${minuteLabel(item.minute)}'`, x + width - 22,
      (item.type === 'yellow' || item.type === 'red') ? y + 18 : y + 22);
  }
  if (item.type === 'yellow' || item.type === 'red') {
    const cardWidth = Math.max(12, Math.min(22, width * 0.031));
    const cardHeight = Math.max(18, Math.min(30, height * 0.30));
    const cardX = x + width - 22 - cardWidth / 2;
    const cardY = y + 34;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardWidth, cardHeight, Math.min(4, cardWidth * 0.18));
    ctx.fill();
  }
  ctx.restore();
}

export function drawNotifications(ctx, D, matchTime, edit = false, selectedFrame = null) {
  const items = getNotifications(D);
  const frames = D.kfs || [];
  frames.forEach((frame) => {
    if (!frame.banner?.type) return;
    const alreadyLinked = items.some((item) =>
      (frame.evId != null && item.evId === frame.evId) ||
      item.swapKey && (frame.htSubs || frame.subs || []).some((sub) =>
        `${sub.k}:${sub.o}:${sub.i}` === item.swapKey
      )
    );
    if (alreadyLinked) return;
    items.push({
      id: `frame-${frame.id || frame.t}`,
      evId: null,
      swapKey: null,
      type: frame.banner.type,
      minute: frame.banner.minute ?? frame.minute ?? 0,
      duration: frame.banner.duration ?? D.meta?.overlays?.notifications?.duration ?? 2.5,
      visible: frame.banner.visible !== false,
      text: frame.banner.text,
      team: frame.banner.team,
      player: frame.banner.player,
      incoming: frame.banner.incoming,
      outgoing: frame.banner.outgoing,
      swaps: frame.banner.swaps,
      frame
    });
  });
  items.forEach((item) => {
    if (item.visible === false) return;
    let frame = item.frame || (item.evId != null
      ? frames.find((kf) => kf.evId === item.evId)
      : item.swapKey
        ? frames.find((kf) =>
          (kf.htSubs || []).some((sub) =>
            `${sub.k}:${sub.o}:${sub.i}` === item.swapKey
          ) || (kf.subs || []).some((sub) =>
            `${sub.k}:${sub.o}:${sub.i}` === item.swapKey
          ))
        : null);
    if (!frame) return;
    const override = frame.banner || {};
    const linked = {
      ...item,
      ...override,
      duration: override.duration ?? item.duration,
      text: override.text ?? item.text,
      visible: override.visible ?? item.visible
    };
    drawNotification(ctx, D, linked, 0,
      edit && selectedFrame && frame.id === selectedFrame.id ? 0 : matchTime - frame.t,
      edit && selectedFrame && frame.id === selectedFrame.id);
  });
}
