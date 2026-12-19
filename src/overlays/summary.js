import { loadLogo } from './logo.js';
import matchRules from '../rules/matchRules.js';

// PitchAPI key/title matching for the fixed summary card.
const SUMMARY_STAT_ROWS = [
  { name: 'Ball possession', keys: ['ball_possession', 'possession', 'ballposesion'], titles: ['ball possession', 'possession', 'ballposesion'] },
  { name: 'Expected goals (xG)', keys: ['expected_goals', 'expected_goals_xg', 'xg'], titles: ['expected goals', 'expected goals (xg)', 'xg'] },
  { name: 'Shots on target', keys: ['shots_on_target', 'on_target', 'shots_target'], titles: ['shots on target', 'shots on goal'] },
  { name: 'Passes', keys: ['passes', 'total_passes'], titles: ['passes', 'total passes'] },
  { name: 'Accurate passes', keys: ['accurate_passes', 'passes_accurate', 'pass_accuracy'], titles: ['accurate passes', 'passes accurate'] },
  { name: 'Duels won', keys: ['duel_won', 'duels_won', 'duels_won_home', 'duels_won_away'], titles: ['duels won'] },
  { name: 'Keeper saves', keys: ['keeper_saves', 'saves', 'goalkeeper_saves', 'keepersaves'], titles: ['keeper saves', 'goalkeeper saves', 'saves'] },
  { name: 'Yellow cards', keys: ['yellow_cards'], titles: ['yellow cards'] },
  { name: 'Red cards', keys: ['red_cards'], titles: ['red cards'] }
];

function numericValue(value) {
  if (value == null || value === '' || value === '–') return null;
  return Number.isFinite(+String(value).replace(/[^0-9.-]/g, '')) ? +String(value).replace(/[^0-9.-]/g, '') : null;
}

export function periodStats(D, period) {
  const teams = ['A', 'B'];
  const records = D?.source?.fullStats || [];
  const teamRecord = (team) => records.find((record) => record.team.id === D.teams[team].id) || records[teams.indexOf(team)];
  const valuesFor = (team, spec) => {
    const record = teamRecord(team);
    const groups = period === 'h1' ? record?.firstHalf : record?.statistics;
    for (const group of groups || []) {
      for (const item of group.items || []) {
        const key = String(item.key || '').toLowerCase();
        const title = String(item.title || '').trim().toLowerCase();
        if (spec.keys.includes(key) || spec.titles.includes(title)) return item.value ?? null;
      }
    }
    return null;
  };
  return SUMMARY_STAT_ROWS.map((spec) => {
    const values = { A: valuesFor('A', spec), B: valuesFor('B', spec) };
    if (spec.name === 'Yellow cards' || spec.name === 'Red cards') {
      teams.forEach((team) => {
        values[team] = (D?.events || []).filter((event) => {
          if ((event.kind || event.type || '').toString().toLowerCase() !== 'card') return false;
          if (event.team !== team) return false;
          if (period === 'h1') return event.h === 1 || (event.h == null && Number(event.m ?? event.minute ?? 0) <= 45);
          return true;
        }).filter((event) => spec.name === 'Red cards' ? !!event.red : !event.red).length;
      });
    }
    return {
      key: spec.keys[0],
      name: spec.name,
      values
    };
  });
}

export function drawSummary(ctx, D, hold, holdProgress) {
  const settings = D.meta?.overlays?.summary || {};
  if (settings.enabled === false) return;
  const period = hold?.data?.period === 'h1' ? 'h1' : 'full';
  ctx.save();
  ctx.fillStyle = `rgba(5,10,13,${0.35 + 0.35 * Math.min(1, holdProgress * 8)})`;
  ctx.fillRect(0, 0, 1080, 1920);

  const logo = loadLogo(D.meta?.overlays?.channelLogo);
  if (logo) {
    const logoSize = settings.logoSize || 220;
    const phases = matchRules.overlays.popup;
    const logoInEnd = phases.logoIn;
    const logoHoldEnd = logoInEnd + phases.logoHold;
    if (holdProgress <= logoHoldEnd) {
      const x = 540 - logoSize / 2;
      const y = 960 - logoSize / 2;
      ctx.globalAlpha = Math.min(1, holdProgress / Math.max(0.001, logoInEnd));
      ctx.drawImage(logo, x, y, logoSize, logoSize);
    }
  }

  const size = settings.panelSize || 0.78;
  const panelW = 1080 * size;
  const panelH = 1320;
  const x = (1080 - panelW) / 2;
  const y = 330;
  ctx.fillStyle = 'rgba(11,21,26,.97)';
  ctx.beginPath();
  ctx.roundRect(x, y, panelW, panelH, 36);
  ctx.fill();
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = '800 32px Verdana, Tahoma, Arial, sans-serif';
  ctx.fillText(period === 'h1' ? 'HALF-TIME' : 'FULL-TIME', 540, y + 55);
  ctx.font = '800 58px Verdana, Tahoma, Arial, sans-serif';
  ctx.fillText(`${D.kfs.find((frame) => frame.ph === (period === 'h1' ? 'HT' : 'FT'))?.score?.[0] ?? 0}  :  ${D.kfs.find((frame) => frame.ph === (period === 'h1' ? 'HT' : 'FT'))?.score?.[1] ?? 0}`, 540, y + 135);

  const stats = periodStats(D, period);
  const usable = 1120;
  const rowH = usable / Math.max(1, stats.length);

  stats.forEach((row, index) => {
    const yy = y + 210 + index * rowH;
    ctx.fillStyle = '#eaf2f4';
    ctx.font = '700 22px Verdana, Tahoma, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(row.name, 540, yy);
    ctx.textAlign = 'left';
    ctx.fillStyle = D.teams.A.color;
    ctx.fillText(row.values.A ?? '–', x + 40, yy);
    ctx.textAlign = 'right';
    ctx.fillStyle = D.teams.B.color;
    ctx.fillText(row.values.B ?? '–', x + panelW - 40, yy);
    const a = numericValue(row.values.A), b = numericValue(row.values.B);
    if (a != null && b != null) {
      const max = Math.max(a, b, 1);
      ctx.fillStyle = 'rgba(255,255,255,.12)';
      ctx.fillRect(x + 40, yy + 24, panelW - 80, 8);
      ctx.fillStyle = D.teams.A.color;
      ctx.fillRect(x + 40, yy + 24, (panelW - 80) * (a / (a + b || 1)), 8);
      ctx.fillStyle = D.teams.B.color;
      ctx.fillRect(x + panelW - 40 - (panelW - 80) * (b / (a + b || 1)), yy + 24, (panelW - 80) * (b / (a + b || 1)), 8);
    }
  });
  ctx.restore();
}
