import { drawAvatar } from './avatar.js';
import { normalizeOverlaySettings } from './overlaySettings.js';
import { overlayDuration } from './presetGate.js';

const FONT = 'Verdana, Tahoma, Arial, sans-serif';
const TOP_LIMIT = 310; // keeps the pop-up clear of the scoreboard
const THEMES = {
  yellow: { title: 'YELLOW CARD', card: '#f7c32e', edge: '#9a8428', bg: 'rgba(36, 40, 24, 0.80)' },
  red: { title: 'RED CARD', card: '#ef3b3b', edge: '#a23a32', bg: 'rgba(46,24,24,.80)' }
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function collectCards(D) {
  const events = new Map((D.events || []).filter((e) => e.kind === 'card').map((e) => [e.id, e]));
  const seen = new Set();
  return (D.kfs || []).flatMap((frame) => {
    const event = frame.ev === 'card' ? events.get(frame.evId) : null;
    if (event && D.evOn?.card === false) return [];
    const type = event ? (event.red ? 'red' : 'yellow') : frame.comment?.type;
    const id = event?.player || frame.actor;
    if (!THEMES[type] || !/^[AB]\d+$/.test(id || '')) return [];
    const key = event ? frame.evId : [id, type, frame.minute].join(':');
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id, type, t: frame.t, minute: frame.minute, half: frame.half, from: frame[id[0]]?.[+id.slice(1)] }];
  });
}

function cardShape(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, w * 0.14);
  ctx.fill();
}

// Small card pinned to the top right of the player circle.
export function drawCardBadge(ctx, list, id, t, x, y, r, alpha = 1) {
  const own = list.filter((card) => card.id === id && t >= card.t - 1e-6);
  if (!own.length) return;
  const type = own.some((card) => card.type === 'red') ? 'red' : 'yellow';
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x + r * 0.82, y - r * 0.72);
  ctx.rotate(0.16);
  ctx.strokeStyle = 'rgba(0,0,0,.75)';
  ctx.lineWidth = Math.max(2, r * 0.14);
  ctx.beginPath();
  ctx.roundRect(-r * 0.3, -r * 0.43, r * 0.6, r * 0.86, r * 0.08);
  ctx.stroke();
  cardShape(ctx, -r * 0.3, -r * 0.43, r * 0.6, r * 0.86, THEMES[type].card);
  ctx.restore();
}

// anchorFor(card) returns { x, y, r, player } in canvas pixels, or null.
export function drawCardPopups(ctx, D, list, t, edit, anchorFor) {
  const settings = normalizeOverlaySettings(D.meta).cardPopup;
  if (!settings.enabled) return;
  list.forEach((card) => {
    const age = t - card.t;
    const duration = overlayDuration(D, card.t, t, settings.duration);
    if (age < -1e-6 || age >= duration) return;
    const anchor = anchorFor(card);
    if (!anchor) return;
    const theme = THEMES[card.type];
    const s = settings.size, w = 390 * s, h = 190 * s, tail = 20 * s, gap = anchor.r + 8;
    const below = anchor.y - gap - tail - h < TOP_LIMIT;
    const x = clamp(anchor.x - w / 2, 16, 1064 - w);
    const y = below ? anchor.y + gap + tail + 24 : anchor.y - gap - tail - h;
    const tipY = below ? anchor.y + gap : anchor.y - gap;
    const baseY = below ? y : y + h;
    const tipX = clamp(anchor.x, x + 30 * s, x + w - 30 * s);

    ctx.save();
    ctx.globalAlpha = edit ? 1 : clamp(Math.min(age / 0.2, (duration - age) / 0.4), 0, 1);
    if (!edit) {
      const pop = 0.85 + 0.15 * clamp(age / 0.25, 0, 1);
      ctx.translate(tipX, tipY);
      ctx.scale(pop, pop);
      ctx.translate(-tipX, -tipY);
    }
    ctx.shadowColor = 'rgba(0,0,0,.55)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = theme.bg;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20 * s);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = theme.edge;
    ctx.lineWidth = 3 * s;
    ctx.stroke();

    ctx.fillStyle = theme.card;
    ctx.beginPath();
    ctx.moveTo(tipX - 18 * s, baseY);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX + 18 * s, baseY);
    ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.card;
    ctx.textAlign = 'left';
    ctx.font = '600 ' + 26 * s + 'px ' + FONT;
    ctx.fillText(theme.title, x + 48 * s, y + 40 * s, 190 * s);
    cardShape(ctx, x + 250 * s, y + 18 * s, 32 * s, 44 * s, theme.card);
    const minute = Math.floor(Number(card.minute) || 0);
    const label = card.half === 1 && minute > 45 ? '45+' + (minute - 45) : String(minute);
    ctx.fillStyle = '#fff';
    ctx.font = '500 ' + 46 * s + 'px ' + FONT;
    ctx.fillText(label + "'", x + 298 * s, y + 41 * s, 82 * s);

    ctx.strokeStyle = 'rgba(255,255,255,.14)';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(x + 14 * s, y + 76 * s);
    ctx.lineTo(x + w - 14 * s, y + 76 * s);
    ctx.stroke();

    drawAvatar(ctx, anchor.player, theme.card, x + 76 * s, y + 133 * s, 46 * s);
    const name = anchor.player.name || '#' + (anchor.player.n ?? '');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.font = '700 ' + 32 * s + 'px ' + FONT;
    ctx.fillText(name, x + 140 * s, y + 134 * s, w - 158 * s);
    ctx.restore();
  });
}
