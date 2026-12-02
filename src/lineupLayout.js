import { formationSlots } from './simulation.js';

const PITCH_WIDTH = 68;
const PITCH_LENGTH = 105;
const ROW_TOLERANCE = 0.05;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function formationPattern(formation, starterCount, warnings) {
  const rows = String(formation || '').split('-').map(Number);
  if (rows.length && rows.every((count) => Number.isInteger(count) && count > 0) &&
      rows.reduce((sum, count) => sum + count, 0) + 1 === starterCount) {
    return [1, ...rows];
  }

  warnings.push(`Formation "${formation || 'unknown'}" does not fit ${starterCount} starters; using a fallback row pattern.`);
  return starterCount === 11 ? [1, 4, 3, 3] : [1, Math.max(1, starterCount - 1)];
}

function coordinate(value) {
  if (value == null || String(value).trim() === '') return { value: null, reason: 'null' };
  const number = Number(value);
  if (!Number.isFinite(number)) return { value: null, reason: 'not numeric' };
  const normalized = number > 1.5 ? number / 100 : number;
  if (normalized < 0 || normalized > 1) return { value: null, reason: 'out of range' };
  return { value: normalized, reason: null };
}

function clusterByY(players) {
  const sorted = players
    .filter((player) => player.y != null)
    .sort((a, b) => a.y - b.y || a.index - b.index);
  const rows = [];

  sorted.forEach((player) => {
    let row = rows.at(-1);
    if (!row || Math.abs(player.y - row.center) > ROW_TOLERANCE) {
      row = { center: player.y, players: [] };
      rows.push(row);
    }
    row.players.push(player);
    row.center = row.players.reduce((sum, entry) => sum + entry.y, 0) / row.players.length;
  });

  return rows;
}

function rowsMatch(rows, sizes) {
  return rows.length === sizes.length &&
    rows.every((row, index) => row.players.length === sizes[index]);
}

function orientRows(rows, sizes, players, warnings, source) {
  const reverseSizes = [...sizes].reverse();
  const forwardMatches = rowsMatch(rows, sizes);
  const reverseMatches = rowsMatch(rows, reverseSizes);
  if (!forwardMatches && !reverseMatches) return null;

  if (forwardMatches && reverseMatches) {
    const shirtOne = players.find((player) => String(player.number).trim() === '1');
    const shirtOneRow = shirtOne && rows.findIndex((row) =>
      row.players.some((player) => player.index === shirtOne.index)
    );
    if (shirtOneRow === rows.length - 1) {
      warnings.push(`${source} row direction is ambiguous; shirt #1 was used only as a tiebreaker.`);
      return [...rows].reverse();
    }
    if (shirtOneRow === 0) {
      warnings.push(`${source} row direction is ambiguous; shirt #1 was used only as a tiebreaker.`);
      return rows;
    }
    warnings.push(`${source} row direction is ambiguous; using the lowest coordinate as the goalkeeper end.`);
    return rows;
  }

  return forwardMatches ? rows : [...rows].reverse();
}

function rowRole(index, rowCount) {
  if (index === 0) return 'GK';
  if (index === rowCount - 1) return 'FWD';
  if (index === 1) return 'DEF';
  return 'MID';
}

function gridRows(players) {
  const rows = new Map();
  let valid = 0;
  players.forEach((player) => {
    const [row, col] = String(player.grid || '').split(':').map(Number);
    if (!Number.isInteger(row) || row < 1 || !Number.isInteger(col) || col < 1) return;
    valid++;
    const group = rows.get(row) || { center: row, players: [] };
    group.players.push({ ...player, gridCol: col });
    rows.set(row, group);
  });
  return valid === players.length ? [...rows.values()].sort((a, b) => a.center - b.center) : null;
}

function distribute(ordered, sizes) {
  const rows = [];
  let offset = 0;
  sizes.forEach((size, row) => {
    rows.push({
      center: row + 1,
      players: ordered.slice(offset, offset + size)
    });
    offset += size;
  });
  return rows;
}

function orderRow(row) {
  return [...row.players].sort((a, b) => {
    if (a.x != null && b.x != null && a.x !== b.x) return a.x - b.x;
    if (a.gridCol != null && b.gridCol != null && a.gridCol !== b.gridCol) return a.gridCol - b.gridCol;
    if (a.positionId != null && b.positionId != null && a.positionId !== b.positionId) return a.positionId - b.positionId;
    if (a.positionId != null && b.positionId == null) return -1;
    if (a.positionId == null && b.positionId != null) return 1;
    return a.index - b.index;
  });
}

function buildPositions(rows, formation) {
  const layout = [];
  const slots = formationSlots(formation);
  rows.forEach((row, rowIndex) => {
    const players = orderRow(row);
    const rowSlots = slots.filter((slot) => slot.row === rowIndex + 1);
    const positions = rowSlots.length === players.length
      ? rowSlots.map((slot) => slot.ownHalfPos)
      : players.map((_, index) => [
          players.length === 1 ? 34 : 6 + 56 * index / (players.length - 1),
          rowIndex === 0 ? 5.5 : 22 + 24 * (rowIndex - 1) / Math.max(1, rows.length - 2)
        ]);
    players.forEach((player, colIndex) => {
      layout.push({
        index: player.index,
        role: rowRole(rowIndex, rows.length),
        row: rowIndex + 1,
        col: colIndex + 1,
        ownHalfPos: rowIndex === 0
          ? [34, 5.5]
          : [clamp(positions[colIndex][0], 6, 62), positions[colIndex][1]]
      });
    });
  });
  return layout.sort((a, b) => a.index - b.index);
}

function fallbackRows(players, sizes, warnings) {
  const fromGrid = gridRows(players);
  if (fromGrid) {
    const oriented = orientRows(fromGrid, sizes, players, warnings, 'Lineup grid');
    if (oriented) {
      warnings.push('Pitch coordinates did not define the formation rows; used the lineup grid fallback.');
      return { rows: oriented, source: 'lineup grid' };
    }
    warnings.push(`Lineup grid row sizes [${fromGrid.map((row) => row.players.length).join(', ')}] do not match [${sizes.join(', ')}].`);
  }

  const withPositionIds = players.some((player) => player.positionId != null && Number.isFinite(player.positionId));
  if (withPositionIds) {
    const ordered = [...players].sort((a, b) => {
      const aValid = Number.isFinite(a.positionId), bValid = Number.isFinite(b.positionId);
      if (aValid && bValid && a.positionId !== b.positionId) return a.positionId - b.positionId;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.index - b.index;
    });
    warnings.push('Pitch coordinates and lineup grid did not define the formation; sorted position_id values as slot order (not as role IDs).');
    return { rows: distribute(ordered, sizes), source: 'position_id' };
  }

  warnings.push('Pitch coordinates, lineup grid, and position_id did not define the formation; used starter array order.');
  return { rows: distribute(players, sizes), source: 'array order' };
}

export function buildStarterLayout(lineup) {
  const warnings = [];
  const starters = (lineup?.startXI || []).map(({ player = {} }, index) => {
    const x = coordinate(player.pitchX ?? player.pitch_x);
    const y = coordinate(player.pitchY ?? player.pitch_y);
    const zeroPlaceholder = x.value === 0 && y.value === 0;
    const rawPositionId = player.positionId ?? player.position_id;
    const positionId = rawPositionId == null || String(rawPositionId).trim() === ''
      ? null
      : Number(rawPositionId);
    return {
      index,
      id: player.id,
      name: player.name,
      number: player.number ?? player.shirt_number,
      rawPositionId,
      positionId: Number.isFinite(positionId) ? positionId : null,
      grid: player.grid,
      x: zeroPlaceholder ? null : x.value,
      y: zeroPlaceholder ? null : y.value,
      coordinateReason: zeroPlaceholder ? 'both coordinates are zero' :
        [x.reason && `pitch_x ${x.reason}`, y.reason && `pitch_y ${y.reason}`].filter(Boolean).join('; ') || null
    };
  });
  const sizes = formationPattern(lineup?.formation, starters.length, warnings);
  const coordinateRows = clusterByY(starters);
  const missingY = starters.filter((player) => player.y == null);
  if (missingY.length) {
    warnings.push(`${missingY.length} starter(s) had unusable pitch_y; row sizes do not account for the full lineup.`);
  }
  const orientedCoordinateRows = orientRows(coordinateRows, sizes, starters, warnings, 'Coordinate');
  let rows = orientedCoordinateRows;
  let source = 'coordinates';

  if (rows) {
    if (missingY.length) rows = null;
  } else {
    warnings.push(`Coordinate row sizes [${coordinateRows.map((row) => row.players.length).join(', ')}] do not match formation rows [${sizes.join(', ')}].`);
  }

  if (!rows) {
    const fallback = fallbackRows(starters, sizes, warnings);
    rows = fallback.rows;
    source = fallback.source;
  }

  const missingX = starters.filter((player) => player.x == null);
  if (missingX.length) {
    warnings.push(`${missingX.length} starter(s) had unusable pitch_x; horizontal positions were evenly spread within their row.`);
  }
  if (starters.some((player) => player.coordinateReason)) {
    warnings.push(`Unusable coordinate details: ${starters.filter((player) => player.coordinateReason)
      .map((player) => `#${player.number ?? player.index + 1} ${player.coordinateReason}`).join(', ')}.`);
  }

  const layout = buildPositions(rows, lineup?.formation);
  const detectedRows = rows.map((row, index) => ({
    row: index + 1,
    size: row.players.length,
    pitchY: row.center,
    players: orderRow(row).map((player) => player.name || `#${player.number ?? player.index + 1}`).join(', ')
  }));
  const rawStarters = starters.map((player) => {
    const entry = layout[player.index];
    const raw = lineup.startXI[player.index]?.player || {};
    return {
      shirt_number: player.number,
      name: player.name,
      position_id: player.rawPositionId,
      pitch_x: Object.hasOwn(raw, 'pitchX') ? raw.pitchX : raw.pitch_x,
      pitch_y: Object.hasOwn(raw, 'pitchY') ? raw.pitchY : raw.pitch_y,
      detected_row: entry?.row,
      detected_col: entry?.col,
      role: entry?.role,
      coordinate_fallback: player.coordinateReason
    };
  });
  const keeper = layout.find((entry) => entry.role === 'GK');
  const keeperSourceRow = rows.find((row) => row.players.some((player) => player.index === keeper?.index));
  const gkEnd = source === 'coordinates'
    ? (keeperSourceRow?.center === coordinateRows[0]?.center ? 'lowest' : 'highest')
    : 'fallback';

  return {
    layout,
    warnings,
    repaired: source !== 'coordinates' || missingX.length > 0 || starters.some((player) => player.coordinateReason),
    diagnostics: {
      formation: lineup?.formation || 'unknown',
      expectedRowSizes: sizes,
      detectedRowSizes: rows.map((row) => row.players.length),
      detectedRows,
      rawStarters,
      keeperPitchYEnd: gkEnd,
      fallbackSource: source
    }
  };
}
