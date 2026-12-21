// Run from the project root: node card-overlay.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MODULE = 'src/overlays/cards.js';
if (existsSync(MODULE)) { console.log('Already applied.'); process.exit(0); }

const cards = `import { drawAvatar } from './avatar.js';
import { normalizeOverlaySettings } from './overlaySettings.js';

const FONT = 'Verdana, Tahoma, Arial, sans-serif';
const TOP_LIMIT = 310; // keeps the pop-up clear of the scoreboard
const THEMES = {
  yellow: { title: 'YELLOW CARD', card: '#f7c32e', edge: '#9a8428', bg: 'rgba(36,40,24,.95)' },
  red: { title: 'RED CARD', card: '#ef3b3b', edge: '#a23a32', bg: 'rgba(46,24,24,.95)' }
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
    if (!THEMES[type] || !/^[AB]\\d+$/.test(id || '')) return [];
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
    if (age < -1e-6 || age >= settings.duration) return;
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
    ctx.globalAlpha = edit ? 1 : clamp(Math.min(age / 0.2, (settings.duration - age) / 0.4), 0, 1);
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
    ctx.fillStyle = '#fff';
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
`;

const out = { [MODULE]: cards };
function patch(file, edits) {
  const raw = readFileSync(file, 'utf8');
  let text = raw.replace(/\r\n/g, '\n');
  for (const [from, to] of edits) {
    if (!(typeof from === 'string' ? text.includes(from) : from.test(text))) {
      throw new Error(`Nothing was changed. Not found in ${file}: ${from}`);
    }
    text = text.replace(from, typeof to === 'function' ? to : () => to);
  }
  out[file] = raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
}
const before = (anchor, code) => [anchor, code + anchor];
const after = (anchor, code) => [anchor, anchor + code];

patch('src/engine.js', [
  after("import { statsAt } from './overlays/matchStats.js';\n", "import { collectCards, drawCardBadge, drawCardPopups } from './overlays/cards.js';\n"),
  after('  drawStadiumFlashes(ctx, D, v, t, edit, visualDrawHelpers);\n', '  const cards = collectCards(D);\n'),
  after('        special, t);\n', `      const badgeAt = proj(v, position);
      drawCardBadge(ctx, cards, id, t, badgeAt[0], badgeAt[1], 27 * (p.size || 1) * depthScale(v, position), al);
`),
  before('  if (!options.hideScoreboard) ui(ctx, D, t, edit, sel);', `  if (!options.hideScoreboard) drawCardPopups(ctx, D, cards, t, edit, (card) => {
    const player = D.teams[card.id[0]]?.players[+card.id.slice(1)];
    if (!player) return null;
    // A sent-off player has left, so the pop-up stays where the card was shown.
    const here = presence(D, player, t, edit) > 0 && !s0.hidden?.includes(card.id);
    const world = here ? (edit ? gp(cur, card.id) : pos(D, card.id, t)) : card.from;
    if (!world || !inView(v, world, 2.5)) return null;
    const at = renderPlayerPosition(v, world, player);
    const [x, y] = proj(v, at);
    return { x, y, r: 27 * (player.size || 1) * depthScale(v, at), player };
  });

`)
]);

// Remove card notifications; substitution notifications stay.
patch('src/overlays/notifications.js', [
  [/\n    if \(kind === 'Card' \|\| kind === 'card'\) \{[\s\S]*?\n    \}\n(?=  \}\);)/, ''],
  [/export function cardIconSpec[\s\S]*?\n\}\n\n/, ''],
  ["if (!settings?.enabled || item.visible === false) return;", "if (!settings?.enabled || item.visible === false || item.type !== 'sub') return;"],
  [/const accent = item\.type === 'red'[\s\S]*?settings\.accent\.substitution;/, 'const accent = settings.accent.substitution;'],
  [/  \} else \{\n    const player = playerFor\(item\.player\);[\s\S]*?\n  \}\n(?=  if \(fields\.minute\))/, '  }\n'],
  ["(item.type === 'yellow' || item.type === 'red') ? y + 18 : y + 22);", 'y + 22);'],
  [/  if \(item\.type === 'yellow' \|\| item\.type === 'red'\) \{\n    const cardWidth[\s\S]*?\n  \}\n(?=  ctx\.restore)/, '']
]);

patch('src/overlays/overlaySettings.js', [
  [/\n\s*yellow: notifications\.accent\?\.yellow.*\n\s*red: notifications\.accent\?\.red.*/, ''],
  before('    goalPopup: {\n      enabled', `    cardPopup: {
      enabled: source.cardPopup?.enabled !== false,
      duration: clamp(source.cardPopup?.duration, 1, 15, defaults.cardPopup.duration),
      size: clamp(source.cardPopup?.size, 0.6, 1.5, defaults.cardPopup.size)
    },
`)
]);

patch('src/rules/matchRules.js', [
  [", yellow: '#f5c542', red: '#ff4d4d' },", ' },'],
  before("    channelLogo: '/PeakKick_logo.png'", '    cardPopup: { enabled: true, duration: 4, size: 1 }, // Card pop-up attached to the booked player.\n')
]);

const set = (patchText) => `upd(d=>{d.meta.overlays.cardPopup={...normalizeOverlaySettings(d.meta).cardPopup,${patchText}}})`;
const value = (key) => `normalizeOverlaySettings(D.meta).cardPopup.${key}`;
const range = (label, key, min, max, step, unit) => `                  <label className="sl">${label}<input type="range" min="${min}" max="${max}" step="${step}" value={${value(key)}} onChange={(e)=>${set(`${key}:+e.target.value`)}}/><span>{${value(key)}}${unit}</span></label>\n`;

patch('src/SidePanel.jsx', [
  before('<Section title="Goal pop-up">', `<Section title="Card pop-up">
                  <label className="hint toggle-row"><input type="checkbox" checked={${value('enabled')}} onChange={(e)=>${set('enabled:e.target.checked')}}/>Enabled</label>
${range('Duration', 'duration', 1, 15, 0.5, ' s')}${range('Size', 'size', 0.6, 1.5, 0.05, '×')}                </Section>
                `),
  ['<Section title="Notification">', '<Section title="Substitution notification">'],
  ['{kf.banner && <>', "{kf.banner?.type === 'sub' && <>"],
  [/^.*<option value="yellow">Yellow card<\/option>.*\n/m, ''],
  [/\{\(kf\.banner\.type==='yellow'\|\|kf\.banner\.type==='red'\) \? <>[\s\S]*?<\/> : <>([\s\S]*?Remove swap<\/button><\/div>\s*<\/>)\}/, (_, subs) => '<>' + subs]
]);

for (const [file, text] of Object.entries(out)) writeFileSync(file, text);
console.log(`Updated ${Object.keys(out).length} files.`);