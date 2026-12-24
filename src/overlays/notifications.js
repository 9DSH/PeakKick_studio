import { drawAvatar } from './avatar.js';
import { overlayDuration } from './presetGate.js';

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
    }  });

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

export function drawNotification(ctx, D, item, index, presentationTime, edit = false) {
  const settings = D.meta?.overlays?.notifications;
  if (!settings?.enabled || item.visible === false || item.type !== 'sub') return;
  const start = Number(item._presentationStart ?? item.presentationStart ?? 0);
  const elapsed = presentationTime - start;
  const duration = Number(item.duration || settings.duration);
  if (elapsed < 0 || elapsed > duration) return;

  const swaps = (item.swaps?.length ? item.swaps
    : [{ incoming: item.incoming, outgoing: item.outgoing }]).slice(0, 4);
  const width = settings.width || 720;
  // Design size is 720 x 112 for one swap; the Height and Width sliders scale it.
  const s = Math.min((settings.height || 100) / 100, width / 720);
  const rowH = 96 * s;
  const height = rowH * swaps.length + 16 * s;
  const x = (1080 - width) / 2;
  const y = settings.y;
  const fadeIn = edit ? 1 : clamp(elapsed / 0.35, 0, 1);
  const fadeOut = edit ? 1 : clamp((duration - elapsed) / 0.35, 0, 1);
  const slide = !edit && settings.animation?.includes('slide') ? (1 - fadeIn) * 60 : 0;
  const fields = settings.fields;
  const fontScale = s * (settings.fontSize || 23) / 23;
  const cyan = settings.accent?.substitution || '#22d3ee';
  const RED = '#ff6166';
  const GREEN = '#3ddc84';

  ctx.save();
  ctx.globalAlpha = settings.animation === 'none' || edit ? 1 : Math.min(fadeIn, fadeOut);
  ctx.translate(0, slide);

  const panel = ctx.createLinearGradient(0, y, 0, y + height);
  panel.addColorStop(0, '#111d2b');
  panel.addColorStop(1, '#0a121c');
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 22 * s);
  ctx.fill();
  ctx.strokeStyle = cyan;
  ctx.lineWidth = 4 * s;
  ctx.stroke();
  ctx.textBaseline = 'middle';

  const font = (weight, size) => {
    ctx.font = weight + ' ' + size + 'px Verdana, Tahoma, Arial, sans-serif';
  };

  if (item.text) {
    font(800, 26 * fontScale);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText(item.text, x + width / 2, y + height / 2, width - 60 * s);
  } else {
    const playerFor = (id) => D.teams?.[id?.[0]]?.players?.[+id?.slice(1)] || {};

    const avatar = (player, color, dark, cx, cy) => {
      const r = 38 * s;
      if (typeof (player.photo?.src || player.photo) === 'string') {
        drawAvatar(ctx, player, color, cx, cy, r);
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = dark;
        ctx.fill();
        ctx.clip();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy - r * 0.2, r * 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(cx - r * 0.42, cy + r * 0.12, r * 0.84, r * 0.46,
          [r * 0.3, r * 0.3, r * 0.08, r * 0.08]);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 5 * s;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    };

    const arrow = (cx, cy, dir, color) => {
      const half = 38 * s, head = 36 * s, shaft = 8 * s, wing = 15 * s;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx - half * dir, cy - shaft);
      ctx.lineTo(cx + (half - head) * dir, cy - shaft);
      ctx.lineTo(cx + (half - head) * dir, cy - wing);
      ctx.lineTo(cx + half * dir, cy);
      ctx.lineTo(cx + (half - head) * dir, cy + wing);
      ctx.lineTo(cx + (half - head) * dir, cy + shaft);
      ctx.lineTo(cx - half * dir, cy + shaft);
      ctx.closePath();
      ctx.fill();
    };

    const label = (player, tx, cy, align) => {
      const number = fields.number && player.n != null && player.n !== '' ? '#' + player.n : '';
      const name = fields.name ? player.surname || player.name || 'Player' : '';
      const maxWidth = width / 2 - 190 * s;
      ctx.textAlign = align;
      ctx.fillStyle = '#fff';
      if (number) {
        font(800, 29 * fontScale);
        ctx.fillText(number, tx, name ? cy - 16 * s : cy, maxWidth);
      }
      if (name) {
        font(800, 22 * fontScale);
        ctx.fillText(name, tx, number ? cy + 19 * s : cy, maxWidth);
      }
    };

    swaps.forEach((swap, i) => {
      const cy = y + 8 * s + rowH * (i + 0.5);
      const outgoing = playerFor(swap.outgoing);
      const incoming = playerFor(swap.incoming);
      const inset = 66 * s;
      const textInset = fields.avatar ? 120 * s : 30 * s;
      if (fields.avatar) {
        avatar(outgoing, RED, '#3a1620', x + inset, cy);
        avatar(incoming, GREEN, '#0f3326', x + width - inset, cy);
      }
      label(outgoing, x + textInset, cy, 'left');
      label(incoming, x + width - textInset, cy, 'right');
      arrow(x + width / 2, cy - 17 * s, 1, RED);
      arrow(x + width / 2, cy + 19 * s, -1, GREEN);
    });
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
    linked.duration = overlayDuration(D, frame.t, matchTime,
      Number(linked.duration || D.meta?.overlays?.notifications?.duration || 2.5));
    if (!linked.duration) return;
    drawNotification(ctx, D, linked, 0,
      edit && selectedFrame && frame.id === selectedFrame.id ? 0 : matchTime - frame.t,
      edit && selectedFrame && frame.id === selectedFrame.id);
  });
}
