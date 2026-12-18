import { loadLogo } from './logo.js';
import matchRules from '../rules/matchRules.js';

function numericValue(value) {
  if (value == null || value === '' || value === '–') return null;
  return Number.isFinite(+String(value).replace(/[^0-9.-]/g, '')) ? +String(value).replace(/[^0-9.-]/g, '') : null;
}

export function periodStats(D, period) {
  const result = [];
  const teams = ['A', 'B'];
  const records = D?.source?.fullStats || [];
  const teamRecord = (team) => records.find((record) => record.team.id === D.teams[team].id) || records[teams.indexOf(team)];
  for (let ti = 0; ti < teams.length; ti++) {
    const team = teams[ti];
    const record = teamRecord(team);
    const groups = period === 'h1' ? record?.firstHalf : period === 'full' ? record?.statistics : record?.secondHalf;
    (groups || []).forEach((group) => {
      (group.items || []).forEach((item) => {
        if (/^top stats$/i.test(group.name || '')) return;
        const key = `${group.name}:${item.key || item.title}`;
        let row = result.find((entry) => entry.key === key);
        if (!row) row = { key, name: item.title || item.key, values: { A: null, B: null } }, result.push(row);
        row.values[team] = item.value;
      });
    });
  }
  if (!result.length) {
    const periodKey = period === 'h1' ? 'h1' : period === 'full' ? 'full' : 'h2';
    const core = [
      ['Possession', 'poss'],
      ['Shots', 'shots'],
      ['Shots on target', 'sot'],
      ['Expected goals (xG)', 'xg'],
      ['Corners', 'big']
    ];
    core.forEach(([name, key]) => {
      const values = { A: null, B: null };
      teams.forEach((team) => {
        const stats = D?.teams?.[team]?.stats?.[periodKey];
        if (stats && stats[key] != null) values[team] = stats[key];
      });
      result.push({ key: `fallback:${key}`, name, values });
    });
  }
  return result;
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
  const rowsPerPage = 11;
  const pageCount = Math.max(1, Math.ceil(stats.length / rowsPerPage));
  const page = Math.min(pageCount - 1, Math.floor(holdProgress * pageCount));
  const pageStats = stats.slice(page * rowsPerPage, (page + 1) * rowsPerPage);
  const rowH = usable / Math.max(1, pageStats.length);

  pageStats.forEach((row, index) => {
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
