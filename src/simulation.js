import { fieldForDefender, frameSw, mirrorPoint } from './orientation.js';

export const PITCH = Object.freeze({ width: 68, length: 105, centerX: 34, centerY: 52.5 });

export const FORMATIONS = {
  '4-3-3': [[34,8],[10,24],[25,20],[43,20],[58,24],[34,38],[20,42],[48,42],[34,58],[14,76],[54,76]],
  '4-2-3-1': [[34,8],[10,24],[25,20],[43,20],[58,24],[25,39],[43,39],[34,50],[15,58],[53,58],[34,70]],
  '4-4-2': [[34,8],[10,24],[25,20],[43,20],[58,24],[11,43],[28,43],[40,43],[57,43],[24,68],[44,68]],
  '3-5-2': [[34,8],[17,22],[34,19],[51,22],[34,36],[10,44],[24,48],[44,48],[58,44],[24,68],[44,68]],
  '3-4-3': [[34,8],[17,22],[34,19],[51,22],[12,42],[28,46],[40,46],[56,42],[34,61],[16,76],[52,76]],
  '5-3-2': [[34,8],[8,24],[21,20],[34,18],[47,20],[60,24],[24,42],[34,44],[44,42],[24,68],[44,68]]
};

const DEFAULT_ROW_X = {
  1: [34],
  2: [25, 43],
  3: [15, 34, 53],
  4: [10, 25, 43, 58],
  5: [8, 21, 34, 47, 60]
};

const rowRole = (row, rowCount) =>
  row === 1 ? 'GK' : row === rowCount ? 'FWD' : row === 2 ? 'DEF' : 'MID';

export function formationSlots(formationName) {
  const parsed = String(formationName || '').split('-').map(Number);
  const validPattern = parsed.length > 0 &&
    parsed.every((count) => Number.isInteger(count) && count > 0);
  const rowSizes = validPattern ? [1, ...parsed] : [1, 4, 3, 3];
  const template = FORMATIONS[formationName];
  const hasTemplate = template?.length === rowSizes.reduce((sum, size) => sum + size, 0);
  const rows = [];
  let offset = 0;
  const outfieldRows = Math.max(1, rowSizes.length - 1);

  rowSizes.forEach((size, rowIndex) => {
    const defaultXs = DEFAULT_ROW_X[size] ||
      Array.from({ length: size }, (_, index) => 6 + 56 * index / Math.max(1, size - 1));
    const rowPoints = hasTemplate
      ? template.slice(offset, offset + size).map(([x, y]) => [x, y]).sort((a, b) => a[0] - b[0])
      : defaultXs.map((x) => [x, null]);
    const row = rowIndex + 1;
    rows.push(rowPoints.map(([x, templateDepth], index) => {
      const col = index + 1;
      const role = rowRole(row, rowSizes.length);
      const defaultDepth = rowIndex === 0
        ? 5.5
        : 22 + 56 * (rowIndex - 1) / Math.max(1, outfieldRows - 1);
      let minimumDepth = role === 'GK' ? 5.5 : 0;
      if (role === 'FWD') {
        minimumDepth = size === 3 && (col === 1 || col === size) ? 70
          : size === 2 && col === 1 ? 74
            : 78;
      }
      const depth = role === 'GK' ? 5.5 : Math.max(templateDepth ?? defaultDepth, minimumDepth);
      return {
        row,
        col,
        role,
        ownHalfPos: role === 'GK' ? [34, 5.5] : [x, depth]
      };
    }));
    offset += size;
  });

  return rows.flat();
}

export function positionForFormationSlot(slot, team, swapped = false) {
  let position = [...slot.ownHalfPos];
  if (team === 'B') position = mirrorPoint(position);
  if (swapped) position = mirrorPoint(position);
  return position;
}

export function firstVacantFormationSlot(players, formationName, requestedRole) {
  const slots = formationSlots(formationName);
  const byRole = Object.fromEntries(['GK', 'DEF', 'MID', 'FWD'].map((role) => [
    role,
    slots.filter((slot) => slot.role === role)
  ]));
  const active = (players || []).filter((player) => !player.bench && player.join !== 'never');
  if (active.length >= slots.length) return null;

  const counts = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  const occupied = new Set();
  active.forEach((player) => {
    const role = String(player.role || player.autoRole || 'MID').toUpperCase();
    if (Object.hasOwn(counts, role)) counts[role]++;
    const [row, col] = String(player.grid || '').split(':').map(Number);
    if (Number.isInteger(row) && Number.isInteger(col)) occupied.add(`${row}:${col}`);
  });

  const roles = requestedRole
    ? [String(requestedRole).toUpperCase()]
    : ['GK', 'DEF', 'MID', 'FWD'];
  for (const role of roles) {
    if (!byRole[role] || counts[role] >= byRole[role].length) continue;
    const free = byRole[role].find((slot) => !occupied.has(`${slot.row}:${slot.col}`));
    if (free) return free;
    if (counts[role] < byRole[role].length) return byRole[role][counts[role]];
  }
  return null;
}

const validRole = (role) => ['GK', 'DEF', 'MID', 'FWD'].includes(String(role || '').toUpperCase());
const positionRole = (player) => {
  const position = String(player.position || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  const code = position.replace(/\s+/g, '');
  if (/goal.?keeper|goalie|keeper/.test(position) || /^(gk|g)$/.test(code)) return 'GK';
  if (/midfield/.test(position) || /^(m|mf|mid|cm|dm|am|lm|rm)$/.test(code)) return 'MID';
  if (/defen|back/.test(position) || /^(d|df|def|cb|lb|rb|lwb|rwb)$/.test(code)) return 'DEF';
  if (/forward|strik|winger?|attacker/.test(position) || /^(f|fw|fwd|att|st|cf|ss)$/.test(code)) return 'FWD';
  return null;
};
function inferredRole(D, team, index, player) {
  if (validRole(player.autoRole)) return String(player.autoRole).toUpperCase();
  const named = positionRole(player);
  if (named) return named;
  if (player.bench || player.join === 'never') return 'MID';

  const starters = D.teams[team].players.filter((entry) => !entry.bench && entry.join !== 'never');
  const row = Number(player.row ?? String(player.grid || '').split(':')[0]);
  const rows = starters
    .map((entry) => Number(entry.row ?? String(entry.grid || '').split(':')[0]))
    .filter((value) => Number.isInteger(value) && value > 0);
  if (Number.isInteger(row) && row > 0 && rows.length) {
    const lastRow = Math.max(...rows);
    if (row === 1) return 'GK';
    if (row === 2) return 'DEF';
    if (row === lastRow) return 'FWD';
  }
  return 'MID';
}

export function ensureRoles(D) {
  ['A', 'B'].forEach((team) => {
    (D.teams?.[team]?.players || []).forEach((player, index) => {
      if (player.roleLocked) {
        player.role = validRole(player.role) ? String(player.role).toUpperCase() : 'MID';
      } else if (!validRole(player.role)) {
        player.role = inferredRole(D, team, index, player);
      } else {
        player.role = String(player.role).toUpperCase();
      }
    });
  });
  return D;
}

export const clampPitch = ([x,y]) => [Math.max(3,Math.min(65,x)),Math.max(3,Math.min(102,y))];
export const RIGHT_BENCH_POINT = Object.freeze([65.5,52.5]);
export const benchPoint = () => [...RIGHT_BENCH_POINT];
// Home's bench sits below halfway; Away's sits above it in the full-pitch view.
export const benchFor = (team, sw, n = 0) => [RIGHT_BENCH_POINT[0], 52.5 + (team === 'A' ? 1 : -1) * (4 + 3 * n)];
export const subField = (team, sw) => fieldForDefender(team, sw);
export const mirrorPitch = mirrorPoint;

export function halfKey(t, minute) {
  return minute >= 45 || t >= 45 ? 'second' : 'first';
}

function isSecondHalfFrame(frame) {
  return frameSw(frame);
}

function preservedFormationPlayer(kf, teamKey, index, options) {
  const id = `${teamKey}${index}`;
  if (kf.generated?.formationPinnedPlayers?.includes(id)) return true;
  if (options.preserveManualPlayers !== false && kf.manual?.players?.includes(id)) return true;
  if (options.preserveEventPlayers === false) return false;
  if (kf.actor === id || kf.hold === id) return true;
  const movement = kf.movements?.[id];
  if (!movement || movement.automatic) return false;
  return !['run', 'support', 'attack'].includes(movement.type) || !!kf.preset;
}

export function setTeamFormation(D, teamKey, half, formationName, mirror = false, options = {}) {
  const slots = formationSlots(formationName);
  if (!slots.length) return false;
  const players = D.teams[teamKey].players;
  const roleSlots = Object.fromEntries(['GK', 'DEF', 'MID', 'FWD'].map((role) => [
    role,
    slots.filter((slot) => slot.role === role)
  ]));
  const keyframeIndex = new Map(D.kfs.map((kf, index) => [kf.id, index]));
  const firstFrameIndex = D.kfs.findIndex((kf) => {
    const kfSecond = isSecondHalfFrame(kf);
    return (half === 'second') === kfSecond;
  });
  const firstFrame = D.kfs[firstFrameIndex];
  const fromFrameIndex = Math.max(0, options.fromFrameIndex ?? 0);
  const toFrameIndex = Math.min(D.kfs.length - 1, options.toFrameIndex ?? D.kfs.length - 1);
  const parseGrid = (player) => {
    const [row, column] = String(player.grid || '').split(':').map(Number);
    return Number.isFinite(row) && Number.isFinite(column) ? [row, column] : null;
  };
  const fallbackOrder = new Map(players.map((_, index) => [index, index]));
  const activeAt = (player, index) => {
    if (player.join === 'never') return false;
    const joined = keyframeIndex.get(player.join);
    const left = keyframeIndex.get(player.leave);
    return (joined == null || index >= joined) && (left == null || index < left);
  };

  D.kfs.forEach((kf, ki) => {
    if (ki < fromFrameIndex || ki > toFrameIndex) return;
    if (options.skipEngineFrames && kf.generated?.source === 'engine') return;
    const kfSecond = isSecondHalfFrame(kf);
    if ((half === 'second') !== kfSecond) return;

    const byRole = { GK: [], DEF: [], MID: [], FWD: [] };
    players.forEach((player, index) => {
      if (!activeAt(player, ki) || !kf[teamKey]?.[index]) return;
      const role = validRole(player.role)
        ? String(player.role).toUpperCase()
        : inferredRole(D, teamKey, index, player);
      if (byRole[role]) byRole[role].push(index);
    });

    Object.entries(byRole).forEach(([role, playerIndexes]) => {
      const slots = roleSlots[role] || [];
      if (!slots.length || !playerIndexes.length) return;
      const orderedPlayers = playerIndexes
        .sort((a, b) => {
          if (players[a].roleLocked !== players[b].roleLocked) {
            return Number(!!players[b].roleLocked) - Number(!!players[a].roleLocked);
          }
          const gridA = parseGrid(players[a]), gridB = parseGrid(players[b]);
          if (gridA && gridB) return gridA[0] - gridB[0] || gridA[1] - gridB[1];
          if (gridA || gridB) return gridA ? -1 : 1;
          const positionA = firstFrame?.[teamKey]?.[a];
          const positionB = firstFrame?.[teamKey]?.[b];
          const xA = positionA?.[0] >= 0 ? positionA[0] : Number.MAX_SAFE_INTEGER;
          const xB = positionB?.[0] >= 0 ? positionB[0] : Number.MAX_SAFE_INTEGER;
          return xA - xB || fallbackOrder.get(a) - fallbackOrder.get(b);
        })
        .slice(0, slots.length);
      const orderedSlots = [...slots].sort((a, b) =>
        a.row - b.row || a.col - b.col
      );
      orderedPlayers.forEach((playerIndex, index) => {
        const id = `${teamKey}${playerIndex}`;
        if (preservedFormationPlayer(kf, teamKey, playerIndex, options)) return;
        let position = positionForFormationSlot(orderedSlots[index], teamKey, kfSecond);
        if (mirror) position = mirrorPitch(position);
        kf[teamKey][playerIndex] = clampPitch(position);
        if (kf.movements?.[id]) delete kf.movements[id];
      });
    });

    kf.generated = kf.generated || {};
    kf.generated.formation = kf.generated.formation || {};
    kf.generated.formation[teamKey] = formationName;
    if (options.markManual !== false) {
      kf.manual = kf.manual || {};
      kf.manual.modified = true;
    }
  });
  D.teams[teamKey].formation = formationName;
  return true;
}

export function enforceProjectFormations(D, options = {}) {
  ['A', 'B'].forEach((team) => {
    const formation = D.teams?.[team]?.formation || '4-3-3';
    ['first', 'second'].forEach((half) => {
      setTeamFormation(D, team, half, formation, false, {
        ...options,
        skipEngineFrames: true
      });
    });
  });
  D.meta = D.meta || {};
  D.meta.formationLayoutVersion = 1;
  return D;
}

const RESET_EVENT_KEYS = [
  'goalFor', 'og', 'pen', 'ev', 'evId', 'subs', 'htSubs', 'subAfter',
  'subDuration', 'isolation', 'outcome', 'preset', 'narrated', 'initial', 'half'
];

export function createEmptyKeyframe(source, teams, id, t) {
  const frame = structuredClone(source);
  frame.id = id;
  frame.t = t;
  frame.A = teams.A.players.map(() => [34, -6]);
  frame.B = teams.B.players.map(() => [34, -6]);
  frame.ball = [34, 52.5];
  frame.hold = null;
  frame.actor = null;
  frame.movements = {};
  frame.comment = { type: 'info', text: '' };
  frame.manual = { modified: true, source: 'manual' };
  frame.generated = { source: 'manual' };
  frame.hidden = [
    ...teams.A.players.map((_, index) => `A${index}`),
    ...teams.B.players.map((_, index) => `B${index}`)
  ];
  frame.empty = true;
  RESET_EVENT_KEYS.forEach((key) => delete frame[key]);
  ['hidden', 'visiblePlayers', 'ballMovement', 'reset', 'instant', 'ph', 'spotlights'].forEach((key) => delete frame[key]);
  return frame;
}

export function createFormationResetFrame(source, id, t) {
  const frame = structuredClone(source);
  frame.id = id;
  frame.t = t;
  frame.field = 'full';
  frame.ball = [34, 52.5];
  frame.hold = null;
  frame.actor = null;
  frame.movements = {};
  frame.comment = { type: 'info', text: 'Players reset to formation' };
  frame.manual = { modified: false, source: 'reset' };
  frame.generated = { source: 'reset' };
  frame.reset = true;
  RESET_EVENT_KEYS.forEach((key) => delete frame[key]);
  ['hidden', 'visiblePlayers', 'ballMovement', 'empty', 'spotlights'].forEach((key) => delete frame[key]);
  if (frame.ph === 'HT') delete frame.ph;
  frame.instant = true;
  return frame;
}

export function applyFormationReset(D, frameIndex) {
  const frame = D.kfs[frameIndex];
  if (!frame) return false;
  ['A', 'B'].forEach((team) => {
    ['first', 'second'].forEach((half) => {
      setTeamFormation(D, team, half, D.teams[team].formation || '4-3-3', false, {
        fromFrameIndex: frameIndex,
        toFrameIndex: frameIndex,
        markManual: false,
        preserveEventPlayers: false,
        preserveManualPlayers: false
      });
    });
  });
  return true;
}

export function insertFormationResetFrame(D, afterIndex, options = {}) {
  const source = D.kfs[afterIndex];
  if (!source) return null;
  const gap = options.gap ?? 0.8;
  const index = afterIndex + 1;
  const resetTime = options.t ?? source.t + gap;
  const hasRoom = D.kfs[index] && D.kfs[index].t >= resetTime + 0.1;
  if (options.shiftFollowing && D.kfs[index] && !hasRoom) {
    for (let cursor = index; cursor < D.kfs.length; cursor++) {
      D.kfs[cursor].t = +(D.kfs[cursor].t + gap).toFixed(2);
    }
  }
  const id = options.id ?? Math.max(0, ...D.kfs.map((frame) => Number(frame.id) || 0)) + 1;
  const frame = createFormationResetFrame(source, id, resetTime);
  D.kfs.splice(index, 0, frame);
  applyFormationReset(D, index);
  return frame;
}

export function ensureFormationResetKeyframes(D) {
  const presetEnds = new Map();
  D.kfs.forEach((frame, index) => {
    if (frame.preset?.group) presetEnds.set(frame.preset.group, index);
  });
  const targets = new Set(presetEnds.values());
  D.kfs.forEach((frame, index) => {
    const isGoal = !!frame.goalFor || frame.comment?.type === 'goal';
    const groupEnd = frame.preset?.group
      ? presetEnds.get(frame.preset.group)
      : null;
    if (isGoal && (groupEnd == null || groupEnd <= index)) targets.add(index);
  });

  [...targets].sort((a, b) => b - a).forEach((index) => {
    const next = D.kfs[index + 1];
    if (next?.kickoffRestart) return;
    if (next?.reset) {
      const replacement = createFormationResetFrame(D.kfs[index], next.id, next.t);
      D.kfs[index + 1] = replacement;
      applyFormationReset(D, index + 1);
    } else {
      insertFormationResetFrame(D, index, { shiftFollowing: true });
    }
  });
  return D;
}

export function movementStats(start, end, duration = 1) {
  const dx = end[0]-start[0], dy = end[1]-start[1];
  const distance = Math.hypot(dx,dy);
  const angle = (Math.atan2(dy,dx)*180/Math.PI+360)%360;
  return { distance:+distance.toFixed(1), direction:angle, duration:+duration, speed:distance/Math.max(.1,duration) };
}

export function ensureMovementMeta(kf, prev, D) {
  kf.manual = kf.manual || {};
  kf.generated = kf.generated || {};
  kf.movements = kf.movements || {};
  if (!prev) return kf;
  for (const team of ['A','B']) {
    (D.teams[team].players||[]).forEach((p,i) => {
      const id=`${team}${i}`;
      if (!kf.movements[id]) {
        kf.movements[id] = {
          start:[...(prev[team]?.[i] || kf[team]?.[i] || [34,52.5])],
          end:[...(kf[team]?.[i] || [34,52.5])],
          duration:+(kf.t-prev.t).toFixed(1),
          type:kf.comment?.type==='pass'?'support':kf.comment?.type==='goal'?'attack':'run'
        };
      }
    });
  }
  if (kf.subs?.length) {
    kf.subs.forEach((sub) => {
      if (kf.movements[sub.o]?.type === 'benchExit' && kf.movements[sub.i]?.type === 'benchEntry') return; // keep what exists
      const team = sub.o[0], oi = +sub.o.slice(1);
      const bench = benchFor(team, frameSw(kf)), spot = [...(prev[team]?.[oi] || kf[team]?.[oi] || [34, 52.5])], d = +(kf.subDuration || 1.8);
      kf.movements[sub.o] = { start: spot, end: bench, duration: d, type: 'benchExit', benchPoint: bench };
      kf.movements[sub.i] = { start: [...bench], end: [...spot], duration: d, type: 'benchEntry', benchPoint: [...bench] };
    });
  }
  if (!kf.ballMovement) kf.ballMovement={start:[...(prev.ball||[34,52.5])],end:[...(kf.ball||[34,52.5])],type:kf.hold?'dribble':(kf.comment?.type==='pass'?'pass':'free')};
  return kf;
}

export function eventStats(D) {
  const events=D.events||[];
  return ['sub','card','goal'].map(kind=>({kind,count:events.filter(e=>e.kind===kind).length||D.kfs.filter(k=>kind==='goal'?k.comment?.type==='goal':k.ev===kind).length}));
}

// Repairs substitution keyframes saved by the old importer: ON = bench -> spot, OFF = spot -> bench, camera on the substituting team's half.
export function repairSubs(D) {
  ensureRoles(D);
  if (D.subFix === 3) return D;
  D.kfs.forEach((kf, i) => {
    if (!kf.subs?.length || kf.htSubs) return;
    const prv = D.kfs[i - 1], nxt = D.kfs[i + 1];
    kf.movements = kf.movements || {};
    kf.subs.forEach((s, n) => {
      const T = s.o[0], oi = +s.o.slice(1), ni = +s.i.slice(1);
      const bench = benchFor(T, frameSw(kf), kf.subs.slice(0, n).filter((x) => x.o[0] === T).length);
      const spot = [...(prv?.[T]?.[oi] || nxt?.[T]?.[ni] || [34, 52.5])]; // where the player going off really stood
      kf[T][oi] = [...bench]; kf[T][ni] = [...spot];
      const d = +(kf.subDuration || 1.8);
      kf.movements[s.o] = { start: [...spot], end: [...bench], duration: d, type: 'benchExit', benchPoint: [...bench] };
      kf.movements[s.i] = { start: [...bench], end: [...spot], duration: d, type: 'benchEntry', benchPoint: [...bench] };
    });
    kf.field = 'full';
  });
  D.subFix = 3;
  return D;
}
