// Run from the project root:  node update-sub-notification.mjs
// Redesigns the substitution notification in src/overlays/notifications.js.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = 'src/overlays/notifications.js';
const START = 'export function drawNotification(';
const END = 'export function drawNotifications(';

const NEW_CODE = String.raw`export function drawNotification(ctx, D, item, index, presentationTime, edit = false) {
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
      const half = 52 * s, head = 24 * s, shaft = 6 * s, wing = 14 * s;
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

  if (fields.minute) {
    font(800, 27 * fontScale);
    ctx.textAlign = 'right';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6 * s;
    ctx.strokeStyle = '#0a121c';
    const minute = minuteLabel(item.minute) + "'";
    ctx.strokeText(minute, x + width - 12 * s, y + 24 * s);
    ctx.fillStyle = cyan;
    ctx.fillText(minute, x + width - 12 * s, y + 24 * s);
  }
  ctx.restore();
}

`;

if (!existsSync(FILE)) {
  console.error(`Not found: ${FILE}. Put this script in the project root and run it there.`);
  process.exit(1);
}
const source = readFileSync(FILE, 'utf8');
const from = source.indexOf(START);
const to = source.indexOf(END);
if (from < 0 || to <= from) {
  console.error('The notification functions were not found. Nothing was changed.');
  process.exit(1);
}
if (!existsSync(`${FILE}.bak`)) copyFileSync(FILE, `${FILE}.bak`);
const eol = source.includes('\r\n') ? '\r\n' : '\n';
const code = NEW_CODE.replace(/\r?\n/g, eol);
writeFileSync(FILE, source.slice(0, from) + code + source.slice(to));
console.log(`Updated ${FILE} (original saved as ${FILE}.bak).`);