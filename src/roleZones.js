import { attackDir, depthOf, yAtDepth } from './orientation.js';
import matchRules from './rules/matchRules.js';
import { formationSlots } from './simulation.js';

const ZONES = matchRules.zones;

export function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

export function pointTeamFrame(team, pointWorld, sw = false) {
  return [attackDir(team, sw) > 0 ? pointWorld[0] : 68 - pointWorld[0], depthOf(team, pointWorld, sw)];
}

export function pointWorld(team, pointTeamFrame, sw = false) {
  return [attackDir(team, sw) > 0 ? pointTeamFrame[0] : 68 - pointTeamFrame[0], yAtDepth(team, pointTeamFrame[1], sw)];
}

function parseGrid(player) {
  const grid = String(player?.grid || '').split(':').map(Number);
  if (grid.length === 2 && grid.every(Number.isFinite)) return { row: grid[0], col: grid[1] };
  return {
    row: Number.isFinite(+player?.row) ? +player.row : null,
    col: Number.isFinite(+player?.col) ? +player.col : null
  };
}

function textRole(player) {
  const value = String(player?.role || player?.autoRole || player?.position || '').toUpperCase();
  if (/GOAL.?KEEPER|GK|KEEPER/.test(value)) return 'GK';
  if (/^FWD$|^FW$|^F$/.test(value)) return 'ST';
  if (/^DEF$|^DF$|^D$/.test(value)) return 'CB';
  if (/^MID$|^MF$|^M$/.test(value)) return 'CM';
  if (/LWB|RWB|FB|WB|FULL.?BACK/.test(value)) return 'FB';
  if (/CB|CENTRE.?BACK|CENTER.?BACK/.test(value)) return 'CB';
  if (/DM|DEFENSIVE/.test(value)) return 'DM';
  if (/WM|WING.?MID|LM|RM/.test(value)) return 'WM';
  if (/AM|ATTACKING/.test(value)) return 'AM';
  if (/SS|SECOND/.test(value)) return 'SS';
  if (/ST|CF|STRIKER|FORWARD/.test(value)) return 'ST';
  if (/\bW\b|WINGER/.test(value)) return 'W';
  if (/CM|MIDFIELD/.test(value)) return 'CM';
  return 'CM';
}

export function roleClass(player, rowSize = null, formation = '4-3-3') {
  const named = textRole(player);
  const rawRole = String(player?.role || player?.autoRole || player?.position || '').toUpperCase();
  const genericDef = /^(DEF|DF|D)$/.test(rawRole);
  const genericMid = /^(MID|MF|M)$/.test(rawRole);
  const genericFwd = /^(FWD|FW|F)$/.test(rawRole);
  const grid = parseGrid(player);
  const sizes = String(formation || '').split('-').map(Number);
  const lastRow = sizes.length + 1;
  const outer = grid.col != null && rowSize != null &&
    (grid.col === 1 || grid.col === rowSize);
  if (named === 'GK') return 'GK';
  if (grid.row === 2 && genericDef) return outer ? 'FB' : 'CB';
  if (genericMid && grid.row != null && rowSize) {
    if (rowSize === 4 && outer) return 'WM';
    if (grid.row === 3 && rowSize === 2) return 'DM';
    if (rowSize === 3 && sizes.at(-1) === 1 && grid.row === lastRow - 1) {
      return outer ? 'WM' : 'AM';
    }
    if (rowSize === 5 && outer) return 'WB';
    return 'CM';
  }
  if (genericFwd && grid.row === lastRow && rowSize) {
    if (rowSize === 3) return outer ? 'W' : 'ST';
    if (rowSize === 2) return grid.col === 1 ? 'SS' : 'ST';
    return 'ST';
  }
  if (named === 'FWD') return 'ST';
  if (named === 'DEF') return 'CB';
  if (named === 'MID') return 'CM';
  return named;
}

function slotFor(player, team, formation) {
  const grid = parseGrid(player);
  const sizes = String(formation || '').split('-').map(Number);
  const valid = sizes.length > 0 && sizes.every(Number.isFinite);
  const slots = valid ? formationSlots(formation) : [];
  const formationSlot = grid.row != null && grid.col != null
    ? slots.find((slot) => slot.row === grid.row && slot.col === grid.col)
    : null;
  const rowSize = valid && grid.row != null ? sizes[grid.row - 2] || null : null;
  let col = grid.col;
  if (!col) col = player?.lane === 'left' ? 1 : player?.lane === 'right' ? 2 : null;
  const row = grid.row;
  const slotRows = valid ? [1, ...sizes] : [1, 4, 3, 3];
  const lastRow = slotRows.length;
  const rowIndex = row != null ? row - 1 : null;
  const rawDepth = formationSlot?.ownHalfPos?.[1] ?? (rowIndex == null
    ? ({ GK: 3, CB: 28, FB: 44, WB: 44, DM: 42, CM: 50, WM: 58, AM: 62, W: 72, SS: 78, ST: 88 }[roleClass(player, rowSize, formation)] || 52)
    : rowIndex === 0 ? 3 : 22 + 24 * rowIndex / Math.max(1, lastRow - 1));
  const slotClass = roleClass(player, rowSize, formation);
  const roleDepthFloor = { W: 70, SS: 74, ST: 78 };
  const d = Math.max(rawDepth, roleDepthFloor[slotClass] ?? rawDepth);
  const size = rowSize || slotRows[rowIndex] || 4;
  const u = formationSlot?.ownHalfPos?.[0] ?? (col != null && size > 0
    ? 6 + 56 * (col - 1) / Math.max(1, size - 1)
    : 34);
  return { d, u, row, col, rowSize: size };
}

export function zoneFor(player, team = 'A', formation = '4-3-3', sw = false, ballTeamPoint = null) {
  const slot = slotFor(player, team, formation);
  const cls = roleClass(player, slot.rowSize, formation);
  const cfg = ZONES[cls] || ZONES.CM;
  const formationValid = /^[1-9][0-9]*(?:-[1-9][0-9]*)+$/.test(String(formation || ''));
  let d0 = cfg.d?.[0] ?? 28, d1 = cfg.d?.[1] ?? 72;
  let u0, u1;
  if (cfg.u) [u0, u1] = cfg.u;
  else if (cls === 'CB') {
    if (!formationValid) {
      u0 = 12; u1 = 56;
    } else {
      u0 = clamp(slot.u - (cfg.uSlotOffset ?? 12), cfg.uGlobal[0], cfg.uGlobal[1]);
      u1 = clamp(slot.u + (cfg.uSlotOffset ?? 12), cfg.uGlobal[0], cfg.uGlobal[1]);
    }
  } else if (cls === 'CM') {
    u0 = clamp(slot.u - 16, 12, 56); u1 = clamp(slot.u + 16, 12, 56);
  } else if (cls === 'WM' || cls === 'AM') {
    u0 = clamp(slot.u - 14, 6, 62); u1 = clamp(slot.u + 14, 6, 62);
  } else if (cls === 'W' || cls === 'FB' || cls === 'WB') {
    const offset = cfg.uLaneOffset ?? 10;
    if (slot.col != null && slot.rowSize > 1 && slot.col <= Math.ceil(slot.rowSize / 2)) {
      u0 = 0; u1 = clamp(slot.u + offset, 8, cfg.flank ?? 26);
    } else {
      u0 = clamp(slot.u - offset, cfg.flankRight ?? 42, 60); u1 = 68;
    }
  } else {
    u0 = 12; u1 = 56;
  }
  u0 = clamp(u0, 0, 68); u1 = clamp(u1, 0, 68);
  if (u1 < u0) [u0, u1] = [u1, u0];
  let anchorD = slot.d;
  let anchorU = slot.u;
  if (ballTeamPoint) {
    const kD = cls === 'GK' ? 0 : cls === 'CB' ? 0.14 : cls === 'DM' ? 0.22 : cls === 'ST' ? 0.25 : 0.18;
    const kU = cls === 'W' || cls === 'FB' || cls === 'WB' ? 0.06 : cls === 'CB' ? 0.12 : 0.18;
    const dRange = d1 - d0, clampD = cls === 'CB' ? 8 : cls === 'ST' ? 5 : cls === 'GK' ? 0 : 10;
    anchorD = slot.d + clamp((ballTeamPoint[1] - 52.5) * kD, -clampD, clampD);
    anchorU = slot.u + (ballTeamPoint[0] - 34) * kU;
  }
  const anchor = {
    d: clamp(anchorD, d0, d1),
    u: clamp(anchorU, u0, u1)
  };
  return { cls, role: cls, d: [d0, d1], u: [u0, u1], envelope: { d: [d0, d1], u: [u0, u1] }, slot, anchor };
}

export function projectIntoZone(zone, pointTeamFrame) {
  if (!zone) return [...pointTeamFrame];
  return [
    clamp(pointTeamFrame[0], zone.u[0], zone.u[1]),
    clamp(pointTeamFrame[1], zone.d[0], zone.d[1])
  ];
}

export function isInZone(zone, pointTeamFrame, tolerance = 1e-6) {
  return Number.isFinite(pointTeamFrame?.[0]) && Number.isFinite(pointTeamFrame?.[1]) &&
    pointTeamFrame[0] >= zone.u[0] - tolerance && pointTeamFrame[0] <= zone.u[1] + tolerance &&
    pointTeamFrame[1] >= zone.d[0] - tolerance && pointTeamFrame[1] <= zone.d[1] + tolerance;
}

export function validateFrames(D) {
  const violations = [];
  (D?.kfs || []).forEach((kf) => {
    if (kf.ph === 'HT') return;
    ['A', 'B'].forEach((team) => {
      (D.teams?.[team]?.players || []).forEach((player, index) => {
        if (kf.manual?.players?.includes(`${team}${index}`)) return;
        if (kf.hidden?.includes(`${team}${index}`)) return;
        const joinFrame = player.join != null && player.join !== 'never' && player.join !== ''
          ? Number(player.join) : null;
        const leaveFrame = player.leave != null && player.leave !== ''
          ? Number(player.leave) : null;
        let active = !player.bench && player.join !== 'never';
        if (Number.isFinite(joinFrame)) active = kf.id >= joinFrame;
        if (Number.isFinite(leaveFrame) && kf.id >= leaveFrame) active = false;
        if (!active) return;
        if (kf.preset && (kf.preset.participants?.[`${team}${index}`] != null ||
          !kf.hidden?.includes(`${team}${index}`))) return;
        if (kf.goalFor && (kf.actor === `${team}${index}` || kf.hold === `${team}${index}`)) return;
        if (kf.zoneExempt?.[`${team}${index}`]) return;
        const point = kf[team]?.[index];
        if (!Array.isArray(point)) return;
        const zone = zoneFor(player, team, D.teams[team].formation, !!kf.sw);
        const tf = pointTeamFrame(team, point, !!kf.sw);
        if (!isInZone(zone, tf)) {
          const projected = projectIntoZone(zone, tf);
          violations.push({
            kf: kf.id,
            id: `${team}${index}`,
            role: zone.role,
            excursionMetres: Math.hypot(projected[0] - tf[0], projected[1] - tf[1])
          });
        }
      });
    });
  });
  return violations;
}
