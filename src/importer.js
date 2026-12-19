// Real match import (PitchAPI). Calls go through the Vite dev-server proxy (see vite.config.js).
import { cl, inView, view } from './engine.js';
import {
  benchFor,
  enforceProjectFormations,
  ensureFormationResetKeyframes
} from './simulation.js';
import { GOALKEEPER_DEPTH_M } from './presetUtils.js';
import { normalizeEvents } from './events.js';
import { normalizeProjectMeta } from './projectMeta.js';
import {
  attackDir,
  attackerForField,
  depthOf,
  fieldForAttacker,
  frameSw,
  goalBallPoint,
  mirrorPoint,
  yAtDepth
} from './orientation.js';
import { buildPreset, outcomeBallPoint } from './presets.js';
import { buildStarterLayout } from './lineupLayout.js';
import { applyMovementEngine } from './movementEngine.js';
import { getBakedPosition } from './motion.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from './roleZones.js';
import { linkGoalToShot } from './overlays/stats.js';

// Passing simulation tuning
export const DEFAULT_INITIAL_SEQUENCE_SECONDS = 3;
export const PASS_DEFAULTS = { goalPasses: 5, idlePasses: 4, idleGap: 3, dt: 0.9 };

function blendForwardPositions(teams, positions, sw, amount) {
  if (amount <= 0) return positions;
  const onPitch = (point) => point && point[0] >= 0 && point[0] <= 68 &&
    point[1] >= 0 && point[1] <= 105 && Math.abs(point[0] - 65.5) > 1e-6;
  ['A', 'B'].forEach((team) => {
    const opponent = team === 'A' ? 'B' : 'A';
    const defenderDepths = teams[opponent].players
      .map((player, index) => player.role === 'DEF' && onPitch(positions[opponent][index])
        ? positions[opponent][index] : null)
      .filter(Boolean)
      .map((point) => depthOf(team, point, sw))
      .sort((left, right) => left - right);
    if (!defenderDepths.length) return;
    const defenderLine = defenderDepths[Math.floor(defenderDepths.length / 2)];
    teams[team].players.forEach((player, index) => {
      if (!/^(FWD|FW|ST|CF|W|SS|STRIKER|FORWARD|WINGER)$/.test(String(player.role || '').toUpperCase())) return;
      const point = positions[team][index];
      if (!onPitch(point)) return;
      const current = pointTeamFrame(team, point, sw);
      const startDepth = current[1];
      const targetDepth = Math.max(startDepth, Math.min(98, defenderLine - 3));
      const zone = zoneFor(player, team, teams[team].formation, sw);
      const projected = projectIntoZone(zone, [current[0], startDepth + (targetDepth - startDepth) * amount]);
      const world = pointWorld(team, projected, sw);
      point[0] = world[0];
      point[1] = world[1];
    });
  });
  return positions;
}

export function ensureIdleKeyframes(D, blend = D?.meta?.idleForwardBlend ?? 0.65) {
  if (!Array.isArray(D?.kfs) || !D.teams?.A?.players || !D.teams?.B?.players) return D;
  const normalizeIdlePositions = (idle) => {
    idle.zoneExempt = Object.fromEntries(
      Object.entries(idle.zoneExempt || {}).filter(([, reason]) => reason === 'bench')
    );
    blendForwardPositions(D.teams, idle, !!idle.sw, cl(Number(blend), 0, 1));
    ['A', 'B'].forEach((team) => {
      D.teams[team].players.forEach((player, index) => {
        const id = `${team}${index}`;
        const point = idle[team]?.[index];
        if (!point || idle.hidden?.includes(id) || idle.manual?.players?.includes(id) ||
          idle.zoneExempt[id] === 'bench' || point[1] < 0 || point[1] > 105) return;
        const zone = zoneFor(player, team, D.teams[team].formation, !!idle.sw);
        const projected = projectIntoZone(zone, pointTeamFrame(team, point, !!idle.sw));
        idle[team][index] = pointWorld(team, projected, !!idle.sw);
      });
    });
  };
  D.kfs.filter((frame) => frame.generated?.source === 'idle-event').forEach(normalizeIdlePositions);
  const idleTargets = new Map();
  D.kfs.forEach((frame, index) => {
    const key = frame.preset?.group != null ? `preset:${frame.preset.group}` :
      frame.evId != null ? `event:${frame.evId}` :
        frame.subs?.length ? `sub:${frame.id}` :
          frame.htSubs?.length ? `ht-sub:${frame.id}` :
            frame.goalFor ? `goal:${frame.id}` : null;
    if (key) idleTargets.set(key, index);
  });
  [...new Set(idleTargets.values())].sort((a, b) => b - a).forEach((eventIndex) => {
    const resetIndex = D.kfs[eventIndex + 1]?.reset ? eventIndex + 1 : eventIndex;
    const source = D.kfs[resetIndex];
    if (D.kfs[resetIndex + 1]?.generated?.source === 'idle-event') return;
    const next = D.kfs[resetIndex + 1];
    const idle = structuredClone(source);
    idle.id = Math.max(0, ...D.kfs.map((frame) => Number(frame.id) || 0)) + 1;
    const gap = next ? Math.max(0, next.t - source.t) : 0.6;
    idle.t = +(source.t + Math.min(gap / 2, Math.max(0.15, gap - 0.15))).toFixed(2);
    idle.field = 'full';
    idle.ball = [34, 52.5];
    idle.actor = null;
    idle.hold = null;
    idle.movements = {};
    idle.comment = { type: 'info', text: 'Players settle into shape before play resumes' };
    idle.generated = { source: 'idle-event' };
    idle.manual = {
      modified: false,
      source: 'idle-event',
      ...(source.manual?.players?.length ? { players: [...source.manual.players] } : {})
    };
    idle.zoneExempt = Object.fromEntries(
      Object.entries(source.zoneExempt || {}).filter(([, reason]) => reason === 'bench')
    );
    ['goalFor', 'og', 'pen', 'ev', 'evId', 'subs', 'htSubs', 'subAfter', 'subDuration',
      'isolation', 'outcome', 'preset', 'narrated', 'initial', 'reset', 'instant',
      'specials', 'lineupStart'].forEach((key) => delete idle[key]);
    idle.instant = true;
    normalizeIdlePositions(idle);
    D.kfs.splice(resetIndex + 1, 0, idle);
  });
  return D;
}

function replayBudget(evs, htEvs, lastM, idleSequenceSeconds, minimumIdleShareSeconds) {
  const matchEvents = evs.filter((e) => !htEvs.includes(e));
  const goals = matchEvents.filter((e) => e.type === 'Goal' && e.detail !== 'Missed Penalty').length;
  const missed = matchEvents.filter((e) => e.type === 'Goal' && e.detail === 'Missed Penalty').length;
  const reds = matchEvents.filter((e) => e.type === 'Card' && /red/i.test(e.detail || '')).length;
  const yellows = matchEvents.filter((e) => e.type === 'Card' && !/red/i.test(e.detail || '')).length;
  const subs = matchEvents.filter((e) => e.type === 'subst');
  const fixed = 3.6 + 2.5;
  let plan = { ...PASS_DEFAULTS };
  plan.idlePasses = idleSequenceSeconds > 0
    ? cl(Math.floor(idleSequenceSeconds / plan.dt), 1, PASS_DEFAULTS.idlePasses)
    : 0;
  plan.minimumIdleSeconds = idleSequenceSeconds > 0 ? minimumIdleShareSeconds : 0;

  const idleCost = (enabled, dt) => {
    if (!enabled || plan.idlePasses <= 0) return 0;
    let prev = 0, count = 0, cost = 0;
    matchEvents.forEach((e) => {
      const eventM = e.half === 1 ? Math.min(e.m, 45) : e.m;
      if (eventM - prev >= plan.idleGap) {
        count = Math.min(plan.idlePasses, Math.max(3, Math.round((eventM - prev) / 4) + 2));
        cost += 1.4 + count * dt + plan.minimumIdleSeconds;
      }
      if (e.half === 2 && prev < 45) {
        if (45 - prev >= plan.idleGap) cost += 1.4 + Math.min(plan.idlePasses, Math.max(3, Math.round((45 - prev) / 4) + 2)) * dt + plan.minimumIdleSeconds;
        prev = 45;
      }
      prev = Math.max(prev, eventM);
    });
    const tail = Math.max(0, lastM - 1 - prev);
    if (tail >= plan.idleGap) cost += 1.4 + Math.min(plan.idlePasses, Math.max(3, Math.round(tail / 4) + 2)) * dt + plan.minimumIdleSeconds;
    return cost;
  };

  const groupedSubs = (gap) => {
    let groups = 0, prev = null, prevHalf = null;
    matchEvents.forEach((e) => {
      if (e.type !== 'subst') {
        prev = null;
        prevHalf = null;
        return;
      }
      if (prev == null || e.half !== prevHalf || e.m - prev > gap) groups++;
      prev = e.m;
      prevHalf = e.half;
    });
    return groups;
  };

  const eventCost = (p, dt, gap) =>
    goals * (1.4 + 1.7 + (p + 1) * dt) +
    missed * 3.4 +
    reds * 2.9 +
    yellows * 2.2 +
    groupedSubs(gap) * 3.2;

  const total = (p, dt, gap, idle) =>
    fixed + eventCost(p, dt, gap) + idleCost(idle, dt);

  plan.mergeSubGap = 0;
  return plan;
}

const rnd = (i) => {
  const s = Math.sin(i * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

export async function api(path) {
  const r = await fetch('/pitchapi/v1' + path);
  const j = await r.json().catch(() => ({}));

  if (!r.ok || j.error) {
    throw new Error(
      j.error
        ? `${j.error.code}: ${j.error.message}`
        : `API error ${r.status}. Is PITCHAPI_KEY set in .env and the dev server restarted?`
    );
  }

  return j.data;
}

export async function listFixtures(date) {
  const d = await api('/date/' + date);

  const rows = (d.matches || []).map((m) => ({
    id: m.id,
    date: m.date || (m.time_utc || date).slice(0, 10),
    time: m.time_utc || '',
    league: m.league?.name || '',
    home: m.home_team.name,
    away: m.away_team.name,
    gh: m.score_home,
    ga: m.score_away
  }));

  return { rows };
}

// All played matches of the last `days` days, newest first. The API has no team search,
// so the days are loaded a few at a time and the app filters the list by team name.
export async function listRecent(days, onProgress) {
  const day = (i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
  const dates = Array.from({ length: days }, (_, i) => day(i));
  const all = [];
  let next = 0, done = 0, failed = 0;

  const one = async (d) => {
    for (let a = 0; a < 3; a++) {
      try {
        return (await listFixtures(d)).rows;
      } catch (e) {
        if (!/RATE_LIMIT/.test(e.message)) break;          // too many requests: wait and try again
        await new Promise((r) => setTimeout(r, 1500 * (a + 1)));
      }
    }
    failed++;
    return [];
  };

  const worker = async () => {
    while (next < dates.length) {
      const d = dates[next++];
      all.push(...(await one(d)));
      onProgress?.(++done, dates.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(5, days) }, worker));
  all.sort((a, b) => (b.time || b.date).localeCompare(a.time || a.date));
  return { rows: all, failed };
}

// ---------- PitchAPI -> the shape buildMatch reads ----------

const num = (s) => {
  if (s == null || s === '' || s === '–') return null;
  const number = parseFloat(String(s).replace(',', '.'));
  return Number.isFinite(number) ? number : null;
};

function idxForLineup(lineup, playerId) {
  const roster = [...(lineup?.startXI || []), ...(lineup?.substitutes || [])];
  return roster.findIndex(({ player }) => String(player.id) === String(playerId));
}

export function toLineup(team, ln) {
  const mkP = (p) => ({
    player: {
      id: p.player_id,
      number: p.shirt_number,
      name: p.name,
      position: p.position,
      positionId: p.position_id,
      pitchX: p.pitch_x,
      pitchY: p.pitch_y,
      grid: p.grid ?? p.formation_grid
    }
  });

  return {
    team: { id: team.id },
    formation: ln.formation,
    startXI: (ln.starters || []).map((p) => mkP(p)),
    substitutes: (ln.subs || []).map((p) => mkP(p))
  };
}

function displayValue(value) {
  if (value == null || value === '') return '–';
  return String(value);
}

function toStats(statsData, home, away) {
  const periods = statsData?.periods || [];
  const find = (re) => periods.find((p) => re.test(p.period || p.name || p.label || ''));
  const all = find(/^all$/i) || find(/full/i) || periods[0];
  const p1 = find(/(^|[^a-z])(first|1st|1h)([^a-z]|$)/i) || find(/^firsthal/i);
  const p2 = find(/(^|[^a-z])(second|2nd|2h)([^a-z]|$)/i) || find(/^secondhal/i);

  const pick = (period, side) => {
    const groups = [];
    (period?.groups || []).forEach((group) => {
      if (/^top stats$/i.test(group.name || group.title || '')) return;
      const items = (group.items || []).map((item) => ({
        key: item.key,
        title: item.title,
        formatType: item.format_type,
        value: displayValue(item[side])
      })).filter((item) => item.key || item.title);
      if (items.length) groups.push({
        name: group.name || group.title || 'Statistics',
        items
      });
    });
    return groups;
  };

  return [
    [home, 'home'],
    [away, 'away']
  ].map(([team, side]) => ({
    team: { id: team.id },
    statistics: pick(all, side),
    ...(p1 ? { firstHalf: pick(p1, side) } : {}),
    ...(p2 ? { secondHalf: pick(p2, side) } : {})
  }));
}

function toEvents(evData, lineups, home, away, live) {
  const side = {};

  lineups.forEach((l, k) =>
    [...l.startXI, ...l.substitutes].forEach(({ player }) => {
      side[player.id] = k ? away.id : home.id;
    })
  );

  const assistOf = (e) =>
    live?.events?.find(
      (x) =>
        String(x.type).toLowerCase() === 'goal' &&
        x.minute === e.minute &&
        x.player?.player_id === e.player?.id
    )?.assist?.player_id;

  const out = [];

  (evData.events || []).forEach((e) => {
    const t = String(e.event_type || '').toLowerCase();

    const team = {
      id: side[e.player?.id] ?? e.team_id
    };

    const base = {
      time: {
        elapsed: e.minute,
        extra: e.minute_added || 0
      },
      team,
      player: { id: e.player?.id }
    };

    if (t === 'goal') {
      const liveGoal = live?.events?.find((x) =>
        String(x.type).toLowerCase() === 'goal' &&
        x.minute === e.minute &&
        x.player?.player_id === e.player?.id
      );
      const missed = /missed|saved|out/i.test(`${e.detail || ''} ${liveGoal?.detail || ''} ${liveGoal?.outcome || ''}`);
      out.push({
        ...base,
        type: 'Goal',
        detail: e.is_own_goal
          ? 'Own Goal'
          : e.is_penalty
            ? (missed ? 'Missed Penalty' : 'Penalty')
            : missed
              ? 'Missed Penalty'
            : 'Normal Goal',
        assist: { id: assistOf(e) }
      });
    } else if (t === 'substitution') {
      out.push({
        ...base,
        type: 'subst',
        assist: { id: e.sub_in_player?.id }
      });
    } else if (t === 'yellowcard') {
      out.push({
        ...base,
        type: 'Card',
        detail: 'Yellow Card'
      });
    } else if (t === 'redcard') {
      out.push({
        ...base,
        type: 'Card',
        detail: 'Red Card'
      });
    }
  });

  return out;
}

export async function loadMatch(id, options = {}) {
  const [m, ln, ev, st, sh, live] = await Promise.all([
    api(`/matches/${id}`),
    api(`/matches/${id}/lineups`),
    api(`/matches/${id}/events`),
    api(`/matches/${id}/stats`).catch(() => null),
    api(`/matches/${id}/shots`).catch(() => null),
    api(`/matches/${id}/live`).catch(() => null)
  ]);

  if (
    !ln.home?.starters?.length ||
    !ln.away?.starters?.length
  ) {
    throw new Error('No lineups for this match.');
  }

  if (
    ln.home.confirmed === false ||
    ln.away.confirmed === false
  ) {
    throw new Error(
      'Only a predicted lineup exists: the match has not been played yet.'
    );
  }

  console.info(
    'PitchAPI stat keys:',
    (st?.periods?.[0]?.groups || []).flatMap(
      (g) =>
        (g.items || []).map(
          (i) => `${i.key} = ${i.title}`
        )
    )
  );

  const fx = {
    fixture: {
      id: m.id,
      date: m.time_utc || m.date,
      venue: { name: m.stadium || '' }
    },
    league: {
      name: m.league?.name || ''
    },
    teams: {
      home: {
        id: m.home_team.id,
        name: m.home_team.name
      },
      away: {
        id: m.away_team.id,
        name: m.away_team.name
      }
    }
  };

  const lineups = [
    toLineup(fx.teams.home, ln.home),
    toLineup(fx.teams.away, ln.away)
  ];

  const stats = st
    ? toStats(st, fx.teams.home, fx.teams.away)
    : [];

  const matchEvents = toEvents(ev, lineups, fx.teams.home, fx.teams.away, live);
  const shots = (sh?.periods || []).flatMap((period) => period.shots || []).map((shot) => {
    const team = shot.team_id === fx.teams.home.id ? 'A'
      : shot.team_id === fx.teams.away.id ? 'B' : null;
    const playerIndex = team
      ? idxForLineup(team === 'A' ? lineups[0] : lineups[1], shot.player?.id)
      : null;
    return {
      id: shot.id,
      playerId: playerIndex != null && team ? `${team}${playerIndex}` : null,
      teamId: team,
      minute: shot.minute,
      minuteAdded: shot.minute_added,
      expectedGoals: shot.expected_goals,
      distance: shot.distance ?? shot.distance_from_goal ?? shot.distance_m ?? shot.distance_metres
        ?? shot.distance_to_goal ?? null,
      eventType: shot.event_type,
      situation: shot.situation,
      isOwnGoal: !!shot.is_own_goal
    };
  });
  const D = buildMatch(fx, lineups, matchEvents, stats, {}, { ...options, shellOnly: true });
  D.events = normalizeEvents(D.events);
  D.meta = normalizeProjectMeta(D.meta);
  D.source = {
    fx,
    lineups,
    events: matchEvents,
    stats,
    fullStats: stats,
    shots
  };
  D.match = D.match || {};
  D.match.shotsAvailable = shots.length > 0;
  D.match.fullStatsAvailable = !!st;
  (D.events || []).forEach((event) => {
    if (event.kind !== 'goal') return;
    event.xg = linkGoalToShot(D, {
      minute: event.m,
      minuteAdded: 0,
      playerId: event.ownGoal ? null : event.scorer,
      ownGoal: !!event.ownGoal
    });
  });
  (D.kfs || []).forEach((frame) => {
    if (!frame.goalFor && frame.comment?.type !== 'goal') return;
    frame.xg = linkGoalToShot(D, {
      minute: frame.minute,
      minuteAdded: frame.minuteAdded || 0,
      playerId: frame.actor,
      ownGoal: !!frame.og
    });
  });
  return { D };
}
// ---------- conversion: API data -> app project ----------

const lum = (c) => {
  const n = parseInt(c.slice(1), 16);
  return (
    ((n >> 16) * 299) +
    (((n >> 8) & 255) * 587) +
    ((n & 255) * 114)
  ) / 1000;
};

const kit = (c, fb) =>
  (/^[0-9a-f]{6}$/i.test(c || '') && lum('#' + c) > 70 ? '#' + c : fb);

const surname = (s) => {
  const p = (s || '').trim().split(/\s+/);
  return p.length > 1 && p[0].endsWith('.')
    ? p.slice(1).join(' ')
    : (s || '').trim();
};


function logStarterLayout(teamName, layout) {
  if (typeof import.meta.env === 'undefined' || !import.meta.env.DEV) return;
  const { diagnostics } = layout;
  console.groupCollapsed(`[Lineup debug] ${teamName} · ${diagnostics.formation}`);
  console.info(`Detected row sizes: [${diagnostics.detectedRowSizes.join(', ')}] · goalkeeper pitch_y: ${diagnostics.keeperPitchYEnd}`);
  console.table(diagnostics.rawStarters);
  console.table(diagnostics.detectedRows);
  if (layout.warnings.length) console.warn(layout.warnings.join(' '));
  console.groupEnd();
}

function substituteRole(player, warnings, teamName) {
  const raw = player.positionId ?? player.position_id;
  const id = raw == null || String(raw).trim() === '' ? NaN : Number(raw);
  const roles = { 0: 'GK', 1: 'DEF', 2: 'MID', 3: 'FWD' };
  if (Object.hasOwn(roles, id)) return roles[id];
  if (id === -1) {
    warnings.push(`${teamName} substitute ${player.name || `#${player.number ?? '?'}`} has position_id -1; assigned MID.`);
  } else {
    warnings.push(`${teamName} substitute ${player.name || `#${player.number ?? '?'}`} has no supported position_id; assigned MID.`);
  }
  return 'MID';
}

export function buildMatch(fx, lineups, events, stats, roleOverrides = {}, options = {}) {
  events = normalizeEvents(events).map((event) => event._raw || event);
  const requestedOpeningSeconds = Number(options.initialSequenceSeconds ?? DEFAULT_INITIAL_SEQUENCE_SECONDS);
  const requestedPassCount = options.initialPassCount ??
    Math.max(3, Math.round(Number.isFinite(requestedOpeningSeconds) ? requestedOpeningSeconds : DEFAULT_INITIAL_SEQUENCE_SECONDS));
  const initialPassCount = cl(Math.round(Number(requestedPassCount)), 3, 7);
  const initialSequenceSeconds = cl(Number.isFinite(requestedOpeningSeconds) ? requestedOpeningSeconds : DEFAULT_INITIAL_SEQUENCE_SECONDS, initialPassCount * 0.6, 15);
  const idleSequenceSeconds = cl(Number(options.idleSequenceSeconds ?? 3), 0, 20);
  const minimumIdleShareSeconds = cl(Number(options.idleMinimumShareSeconds ?? 0.5), 0, 5);
  const idleForwardBlend = cl(Number(options.idleForwardBlend ?? 0.65), 0, 1);
  const hid = fx.teams.home.id;

  const L = {
    A: lineups.find((l) => l.team.id === hid) || lineups[0],
    B: lineups.find((l) => l.team.id !== hid) || lineups[1]
  };

  const name = {
    A: fx.teams.home.name,
    B: fx.teams.away.name
  };

  const idx = { A: {}, B: {} };
  const teams = {};
  const base = {}; // Formation spots in FIRST-half orientation.
  const layouts = {
    A: buildStarterLayout(L.A),
    B: buildStarterLayout(L.B)
  };
  ['A', 'B'].forEach((team) => logStarterLayout(name[team], layouts[team]));
  const keeperIndexes = { A: -1, B: -1 };
  const lineupWarnings = {
    A: [...layouts.A.warnings],
    B: [...layouts.B.warnings]
  };

  ['A', 'B'].forEach((k) => {
    const ln = L[k];
    const all = [...ln.startXI, ...ln.substitutes];
    const starterLayout = new Map(layouts[k].layout.map((entry) => [entry.index, entry]));
    const autoKeeper = layouts[k].layout.find((entry) => entry.role === 'GK')?.index ?? -1;
    const requestedKeeper = Object.keys(roleOverrides[k] || {})
      .map(Number)
      .find((index) => index < ln.startXI.length && roleOverrides[k][index] === 'GK');
    keeperIndexes[k] = requestedKeeper ?? autoKeeper;
    if (requestedKeeper != null && requestedKeeper !== autoKeeper) {
      lineupWarnings[k].push(`Manual goalkeeper selection replaced the automatically detected goalkeeper.`);
    }

    teams[k] = {
      name: name[k],
      id: k === 'A' ? fx.teams.home.id : fx.teams.away.id,
      color: kit(
        ln.team.colors?.player?.primary,
        k === 'A' ? '#00e5ff' : '#f5c542'
      ),
      formation: ln.formation,
      starterCount: ln.startXI.length,

      players: all.map(({ player }, i) => {
        idx[k][player.id] = i;
        const starter = i < ln.startXI.length;
        const entry = starter ? starterLayout.get(i) : null;
        const autoRole = entry?.role || substituteRole(player, lineupWarnings[k], name[k]);
        let role = roleOverrides[k]?.[i] && ['GK', 'DEF', 'MID', 'FWD'].includes(roleOverrides[k][i])
          ? roleOverrides[k][i]
          : autoRole;
        if (starter && i === keeperIndexes[k]) role = 'GK';
        else if (starter && role === 'GK') role = autoRole === 'GK' ? 'DEF' : autoRole;

        return {
          n: player.number ?? '',
          name: surname(player.name),
          role,
          autoRole,
          roleLocked: ['GK', 'DEF', 'MID', 'FWD'].includes(roleOverrides[k]?.[i]),
          ...(player.positionId != null ? { apiPositionId: player.positionId } : {}),
          ...(player.pitchX != null ? { apiPitchX: player.pitchX } : {}),
          ...(player.pitchY != null ? { apiPitchY: player.pitchY } : {}),
          ...(entry ? { row: entry.row, col: entry.col, grid: `${entry.row}:${entry.col}` } : {}),
          ...(i >= ln.startXI.length
            ? { bench: true, join: 'never' }
            : {})
        };
      })
    };

    base[k] = all.map((_, i) => {
      if (i >= ln.startXI.length) return [34, -6];
      const entry = starterLayout.get(i);
      if (!entry) return [34, -6];
      const player = teams[k].players[i];
      let own = [...entry.ownHalfPos];
      if (player.role === 'GK') own = [34, 5.5];
      else if (entry.role === 'GK') own = [34, 22];
      else if (player.role !== entry.role) {
        own[1] = player.role === 'DEF' ? 22 : player.role === 'MID' ? 34 : 46;
      }
      if (player.role !== 'GK') {
        own[1] = Math.max(5.5, Math.min(48.5, 5.5 + (own[1] - 5.5) * 0.6));
      }
      return k === 'A' ? own : mirrorPoint(own);
    });
  });

  // ---- Statistics: full match, first half, second half ----
  // First/second-half statistics are taken from API when present.
  // Otherwise, they are estimated from full-match statistics.

  const pick = (arr) => {
    const items = Array.isArray(arr)
      ? arr.flatMap((entry) => Array.isArray(entry.items) ? entry.items : [])
      : [];
    const g = (n) => {
      const item = items.find((entry) =>
        new RegExp(n, 'i').test(entry.key || '') ||
        new RegExp(n, 'i').test(entry.title || '')
      );
      const value = item?.value === '–' ? '' : item?.value;
      return num(value);
    };

    return {
      poss: g('Ball Possession') ?? 50,
      shots: g('Total Shots'),
      sot: g('Shots on (Goal|Target)|ShotsOnTarget'),
      big: g('Corner(s| Kicks)|^Corners?$|corners'),
      xg: g('Expected Goals|expected_goals|xg')
    };
  };

  const halfArr = (t, re) => {
    const key = Object.keys(t || {}).find(
      (x) => x !== 'statistics' && Array.isArray(t[x]) && re.test(x)
    );

    return key ? t[key] : null;
  };

  const fin = { A: {}, B: {} };
  let statsSrc = 'estimated';

  ['A', 'B'].forEach((k) => {
    const t = stats.find((s) => s.team.id === L[k].team.id);
    const full = pick(t?.statistics);

    let h1 = halfArr(t, /1|first/i);
    let h2 = halfArr(t, /2|second/i);

    h1 = h1 && pick(h1);
    h2 = h2 && pick(h2);

    if (h1) {
      statsSrc = 'api';

      if (!h2) {
        h2 = {
          poss: full.poss,
          shots: full.shots - h1.shots,
          sot: full.sot - h1.sot,
          big: full.big - h1.big,
          xg: full.xg - h1.xg
        };
      }
    } else {
      const e = (key) => Math.round(full[key] * 0.45);

      h1 = {
        poss: full.poss,
        shots: e('shots'),
        sot: e('sot'),
        big: e('big'),
        xg: 0
      };

      h2 = {
        poss: full.poss,
        shots: full.shots - h1.shots,
        sot: full.sot - h1.sot,
        big: full.big - h1.big,
        xg: full.xg
      };
    }

    [h1, h2].forEach((h) => {
      if (!h.poss) h.poss = full.poss || 50;
    });

    fin[k] = { full, h1, h2 };
  });

  if (!fin.A.full.poss && !fin.B.full.poss) {
    ['full', 'h1', 'h2'].forEach((s) => {
      fin.A[s].poss = fin.B[s].poss = 50;
    });
  }

  // ---------- Match events and simulation state ----------

  const evs = events
    .map((e) => {
      const elapsed = Number(e.time?.elapsed ?? e.m ?? e.minute ?? 0);
      const extra = Number(e.time?.extra ?? 0);
      const h = Number(e.h ?? e.half);
      return {
        ...e,
        half: h === 1 || h === 2 ? h : elapsed <= 45 ? 1 : 2,
        m: elapsed + extra
      };
    })
    .sort((a, b) => a.half - b.half || a.m - b.m);

  // Half-time substitutions are silent:
  // no bench walk, only a notification at the second-half kick-off.
  const htEvs = evs.filter(
    (e) =>
      (e.type === 'subst' || e.kind === 'sub') &&
      !(e.time?.extra) &&
      (Number(e.time?.elapsed ?? e.m ?? 0) === 45 ||
       Number(e.time?.elapsed ?? e.m ?? 0) === 46)
  );

  if (options.shellOnly) {
    const apiEvents = [];
    const score = [0, 0];
    evs.forEach((event, index) => {
      const team = event.team?.id === L.A.team.id ? 'A'
        : event.team?.id === L.B.team.id ? 'B' : null;
      const playerIndex = team ? idx[team][event.player?.id] : undefined;
      const playerId = team && playerIndex != null ? `${team}${playerIndex}` : null;
      const isGoal = event.type === 'Goal' && event.detail !== 'Missed Penalty';
      const ownGoal = isGoal && /own/i.test(event.detail || '');
      const scoringTeam = ownGoal ? (team === 'A' ? 'B' : 'A') : team;
      if (isGoal && scoringTeam) score[scoringTeam === 'A' ? 0 : 1]++;
      if (event.type === 'Goal') {
        apiEvents.push({
          id: `g${index}`, kind: 'goal', m: event.m, h: event.half,
          team: scoringTeam || team, player: playerId, scorer: playerId,
          assister: event.assist?.id != null && scoringTeam
            ? `${scoringTeam}${idx[scoringTeam][event.assist.id]}` : null,
          ownGoal, penalty: /Penalty/.test(event.detail || ''),
          outcome: event.detail === 'Missed Penalty' ? 'missed' : isGoal ? 'goal' : 'missed',
          score: [...score], text: event.detail || 'Goal event'
        });
      } else if (event.type === 'Card') {
        apiEvents.push({
          id: `c${index}`, kind: 'card', m: event.m, h: event.half,
          team, player: playerId, red: /red/i.test(event.detail || ''),
          text: `${playerId || 'Player'} shown a ${/red/i.test(event.detail || '') ? 'red' : 'yellow'} card`
        });
      } else if (event.type === 'subst') {
        const incomingIndex = team ? idx[team][event.assist?.id] : undefined;
        apiEvents.push({
          id: `s${index}`, kind: 'sub', m: event.m, h: event.half, team,
          player: playerId, incoming: team && incomingIndex != null ? `${team}${incomingIndex}` : null,
          swaps: team && playerId && incomingIndex != null
            ? [{ k: team, o: playerId, i: `${team}${incomingIndex}`, m: event.m }]
            : [],
          text: `${playerId || 'Player'} substituted`
        });
      }
    });
    const opening = {
      id: 1, t: 0, minute: 0, score: [0, 0], field: 'full', sw: false,
      sl: '1H', half: 1, lineupStart: true, instant: true,
      A: base.A.map((point) => [...point]), B: base.B.map((point) => [...point]),
      ball: [34, 52.5], actor: null, hold: null, comment: { type: 'info', text: 'Starting lineups' }
    };
    const shell = {
      meta: {
        showNames: true, fit: 'stretch', bigLabel: 'Corners', fieldSemantics: 2,
        initialSequenceSeconds, initialPassCount, idleForwardBlend,
        idleSequenceSeconds, formationLayoutVersion: 1, lineupWarnings,
        lineupRepaired: { A: layouts.A.repaired, B: layouts.B.repaired },
        lineupDiagnostics: { A: layouts.A.diagnostics, B: layouts.B.diagnostics },
        ai: { model: 'gpt-4.1-mini', maxRetries: 1, timeoutSec: 90 }
      },
      evOn: { sub: true, card: true },
      events: apiEvents,
      match: {
        id: fx.fixture.id, league: fx.league.name, date: fx.fixture.date,
        venue: fx.fixture.venue?.name || '', statsSrc,
        statsKeys: Object.keys(stats[0] || {})
      },
      teams, kfs: [opening]
    };
    ['A', 'B'].forEach((team) => { shell.teams[team].stats = structuredClone(fin[team]); });
    return shell;
  }

  const lastM = Math.max(90, ...evs.filter((e) => e.half === 2).map((e) => e.m));
  const passPlan = replayBudget(evs, htEvs, lastM, idleSequenceSeconds, minimumIdleShareSeconds);

  const score = [0, 0];
  const kfs = [];
  const evList = [];

  let per = '1H';
  let swapped = false;
  let t = 0;
  let ball = [34, 52.5];
  let curField = null;
  let htDone = false;
  let curMin = 0;
  let prevM = 0;

  // Players currently on the pitch.
  const active = {
    A: [...L.A.startXI.keys()],
    B: [...L.B.startXI.keys()]
  };

  // Goalkeeper index.
  const gk = { ...keeperIndexes };

  const stat = (m, p = per) => {
    const s =
      p === 'FT'
        ? 1
        : p === '1H'
          ? cl(Math.min(m, 45) / 45, 0, 1)
          : cl((m - 45) / Math.max(1, lastM - 45), 0, 1);

    const src =
      p === 'FT'
        ? 'full'
        : p === '1H'
          ? 'h1'
          : 'h2';

    const f = (key, k) => {
      const value = fin[k]?.[src]?.[key];
      return value == null ? null : Math.round(value * s);
    };

    return {
      poss: [
        Math.round(fin.A[src].poss),
        Math.round(fin.B[src].poss)
      ],
      shots: [
        f('shots', 'A'),
        f('shots', 'B')
      ],
      sot: [
        f('sot', 'A'),
        f('sot', 'B')
      ],
      big: [
        f('big', 'A'),
        f('big', 'B')
      ]
    };
  };

  const K = (dt, m, field, pos, extra) => {
    t += dt;
    t = Math.max(t, kfs.at(-1)?.t || 0);
    curMin = m;

    const k = {
      id: kfs.length + 1,
      t: +t.toFixed(1),
      minute: m,
      score: [...score],
      field,
      sw: swapped,
      sl: per,
      actor: null,
      hold: null,
      ball: [...ball],
      A: pos.A.map((q) => [...q]),
      B: pos.B.map((q) => [...q]),
      stats: stat(m),
      comment: {
        type: 'info',
        text: ''
      },
      generated: { source: 'engine' },
      ...extra
    };

    kfs.push(k);
    return k;
  };

  const P = (k, i) => `${k}${i}`;

  const pname = (k, i) =>
    teams[k].players[i]?.name || '';

  const nm = (k, i) =>
    pname(k, i) || '#' + (teams[k].players[i]?.n ?? '');

  const copy = () => {
    const p = {
      A: base.A.map((q) => [...q]),
      B: base.B.map((q) => [...q])
    };

    if (swapped) {
      ['A', 'B'].forEach((k) => {
        p[k] = p[k].map(mirrorPoint);
      });
    }

    return p;
  };

  const toBase = (q) => (swapped ? mirrorPoint(q) : q);

  const playerRole = (k, i) => teams[k].players[i]?.role || (i === gk[k] ? 'GK' : 'MID');
  const shapeBase = (k, i) => swapped ? mirrorPoint(base[k][i]) : base[k][i];

  const shift = (pos, atk, dA, dD, ballPos = ball) => {
    const def = atk === 'A' ? 'B' : 'A';
    const attackDepth = depthOf(atk, ballPos, swapped);
    const defendDepth = 105 - attackDepth;
    const attackShift = cl((attackDepth - 52.5) * 0.25, -8, 10) * cl(dA / 14, 0.35, 1);
    const defendShift = cl((defendDepth - 52.5) * 0.15, -7, 4) * cl(dD / 8, 0.35, 1);
    const fullback = active[atk]
      .filter((i) => playerRole(atk, i) === 'DEF' && i !== gk[atk])
      .sort((a, b) => Math.abs(shapeBase(atk, b)[0] - 34) - Math.abs(shapeBase(atk, a)[0] - 34))[0];
    const mids = { A: [], B: [] };
    ['A', 'B'].forEach((k) => {
      mids[k] = active[k].filter((i) => playerRole(k, i) === 'MID')
        .sort((a, b) => depthOf(k, shapeBase(k, a), swapped) - depthOf(k, shapeBase(k, b), swapped));
    });

    ['A', 'B'].forEach((k) => {
      pos[k].forEach((q, i) => {
        if (!active[k].includes(i)) return;
        const role = playerRole(k, i);
        const home = shapeBase(k, i);
        const ownDepth = depthOf(k, home, swapped);
        const towardBall = (ballPos[0] - 34) * (k === atk ? 0.22 : 0.34);
        let depth = ownDepth;

        if (k === atk) {
          if (role === 'GK') depth = GOALKEEPER_DEPTH_M;
          else if (role === 'DEF') {
            const joins = i === fullback && attackDepth > 64;
            depth = cl(ownDepth + attackShift * 0.35 + (joins ? 8 : 0), 8, joins ? 60 : 52);
          } else if (role === 'MID') {
            depth = cl(ownDepth + attackShift + 7, 54, 78);
          } else {
            depth = cl(ownDepth + attackShift + 8, 59, 91);
          }
        } else {
          if (role === 'GK') depth = cl(ownDepth + cl((52.5 - defendDepth) * 0.025, 0, 2), 4, 12);
          else if (role === 'DEF') depth = cl(ownDepth + defendShift, 12, 50.5);
          else if (role === 'MID') {
            const rank = mids[k].indexOf(i);
            const deep = rank >= 0 && rank < Math.ceil(mids[k].length / 2);
            depth = deep
              ? cl(ownDepth + defendShift, 24, 51.5)
              : cl(Math.max(53, ownDepth + defendShift), 53, 68);
          } else depth = cl(Math.max(53.5, ownDepth + defendShift), 53.5, 88);
        }

        const stretch = k === atk ? 1 + cl(dA / 28, 0, 1) * 0.06 : 0.94;
        q[0] = cl(34 + (home[0] - 34) * stretch + towardBall, 4, 64);
        q[1] = yAtDepth(k, depth, swapped);
      });
    });
    return pos;
  };

  const atkOf = (field) => attackerForField(field, swapped);
  const fieldOf = (atk) => fieldForAttacker(atk, swapped);
  const midOf = (k) => {
    let best = 1;
    let bd = 1e9;

    base[k].forEach((q, i) => {
      if (i === gk[k] || i >= L[k].startXI.length) return;

      const d = Math.abs(q[1] - 52.5);

      if (d < bd) {
        bd = d;
        best = i;
      }
    });

    return best;
  };

  const go = (target, m) => {
    // Camera moves to the half where the ball is.
    // A short bridge shows the ball coming forward from halfway.

    if (curField === target) return;

    const atk = atkOf(target);
    const c = midOf(atk);
    const d = attackDir(atk, swapped);
    const bridgeBall = [35.5, d > 0 ? 56.5 : 48.5];
    const pos = shift(copy(), atk, 12, 4, bridgeBall);

    pos[atk][c] = [34, d > 0 ? 55 : 50];
    ball = bridgeBall;

    K(1.4, m, target, pos, {
      bridge: true,
      actor: P(atk, c),
      hold: P(atk, c),
      comment: {
        type: 'info',
        text: `${name[atk]} bring the ball forward`
      }
    });

    curField = target;
    ball = [34, 52.5];
  };

  // ---------- Realistic passing sequences ----------

  const fwd = (atk, i) =>
    atk === 'A'
      ? base.A[i][1]
      : 105 - base.B[i][1];

  const forwardOf = (atk) => active[atk].find((i) => {
    const player = teams[atk].players[i];
    return zoneFor(player, atk, teams[atk].formation).cls === 'ST';
  }) ?? active[atk].find((i) => playerRole(atk, i) === 'FWD') ??
    active[atk].filter((i) => i !== gk[atk]).sort((a, b) => fwd(atk, b) - fwd(atk, a))[0] ??
    active[atk][0] ?? null;

  const pickChain = (atk, n, seed, last, avoid) => {
    // Select players from deeper midfield to the front.
    // Pass between different players.

    const pool = active[atk].filter((x) => x !== gk[atk] && x !== avoid &&
      playerRole(atk, x) !== 'DEF').sort((a, b) => fwd(atk, a) - fwd(atk, b) || base[atk][a][0] - base[atk][b][0]), cand = pool.slice(-7), out = [];

    for (let j = 0; j < n; j++) {
      const r = cl(
        Math.round(
          (cand.length - 1) *
          (n > 1 ? j / (n - 1) : 1) +
          (rnd(seed + j) - 0.5) * 2
        ),
        0,
        cand.length - 1
      );

      let c = cand[r];

      if (c === out.at(-1)) {
        c = cand[(r + 1) % cand.length];
      }

      out.push(c);
    }

    if (last != null) {
      out[out.length - 1] = last;
    } else if (out.at(-1) === avoid) {
      out[out.length - 1] =
        cand.find(
          (c) =>
            c !== avoid &&
            c !== out.at(-2)
        ) ?? out.at(-1);
    }

    if (
      out.length > 1 &&
      out.at(-1) === out.at(-2)
    ) {
      out[out.length - 2] =
        cand.find(
          (c) =>
            c !== out.at(-1) &&
            c !== out.at(-3)
        ) ?? out.at(-2);
    }

    return out;
  };

  const pickGoalChain = (atk, n, seed, last, avoid) => {
    let candidates = active[atk]
      .filter((index) => index !== gk[atk] && index !== avoid)
      .sort((a, b) => fwd(atk, a) - fwd(atk, b) || base[atk][a][0] - base[atk][b][0]);
    const forwardPlayers = candidates.filter((index) =>
      ['MID', 'FWD'].includes(playerRole(atk, index))
    );
    if (forwardPlayers.length >= 3) candidates = forwardPlayers;
    if (!candidates.length) return pickChain(atk, n, seed, last, avoid);

    let finalReceiver = last != null && candidates.includes(last) ? last : null;
    let pool = finalReceiver == null ? candidates : candidates.filter((index) => index !== finalReceiver);
    if (!pool.length) {
      finalReceiver = null;
      pool = candidates;
    }
    const length = Math.max(5, n);
    const prefixLength = length - (finalReceiver == null ? 0 : 1);
    const offset = Math.floor(rnd(seed) * pool.length);
    const ordered = pool.slice(offset).concat(pool.slice(0, offset));
    const chain = [];
    for (let j = 0; j < prefixLength; j++) {
      let next = ordered[j % ordered.length];
      if (next === chain.at(-1) && ordered.length > 1) {
        next = ordered[(j + 1) % ordered.length];
      }
      chain.push(next);
    }
    if (finalReceiver != null) {
      if (chain.at(-1) === finalReceiver && pool.length > 1) {
        chain[chain.length - 1] = pool.find((index) => index !== finalReceiver && index !== chain.at(-2)) ?? chain.at(-1);
      }
      chain.push(finalReceiver);
    } else if (last != null && candidates.includes(last)) {
      if (chain.at(-1) === last && chain.length > 1) {
        chain[chain.length - 1] = candidates.find((index) => index !== last && index !== chain.at(-2)) ?? chain.at(-1);
      }
      chain[chain.length - 1] = last;
    }
    return chain;
  };

  const emitChain = (
    atk,
    ids,
    mA,
    mB,
    dA0,
    dA1,
    first,
    frameDuration = passPlan.dt,
    generatedSource = null,
    fieldOverride = null,
    sourceCarrier = null
  ) => {
    // One keyframe per pass.
    // The ball changes owner with every pass.

    const d = attackDir(atk, swapped);

    ids.forEach((h, j) => {
      const u =
        ids.length > 1
          ? j / (ids.length - 1)
          : 1;

      const pos = shift(
        copy(),
        atk,
        dA0 + (dA1 - dA0) * u,
        4 + 4 * u
      );

      const id = P(atk, h);

      if (j > 0 && kfs.at(-1)?.[atk]?.[h]) pos[atk][h] = [...kfs.at(-1)[atk][h]];
      const progress = ids.length > 1 ? j / (ids.length - 1) : 1;
      const next = ids[j + 1];
      if (next != null) {
        const q = pos[atk][next];
        const depth = cl(depthOf(atk, q, swapped) + 4, 54, 86);
        q[1] = yAtDepth(atk, depth, swapped);
        q[0] = cl(q[0] + (pos[atk][h][0] - q[0]) * 0.12, 4, 64);
      }
      active[atk].filter((i) => i !== gk[atk] && i !== h && i !== next &&
        (playerRole(atk, i) === 'MID' || playerRole(atk, i) === 'FWD'))
        .slice(0, 2).forEach((i) => {
          const q = pos[atk][i];
          q[1] = yAtDepth(atk, cl(depthOf(atk, q, swapped) + 3 + progress * 3, 54, 89), swapped);
        });
      if (generatedSource === 'time-filler') blendForwardPositions(teams, pos, swapped, idleForwardBlend);
      const movements = {};

      ball = [
        pos[atk][h][0] + 1,
        pos[atk][h][1] + d * 1.2
      ];

      K(
        frameDuration,
        Math.max(curMin, mA + (mB - mA) * u),
        fieldOverride || fieldOf(atk),
        pos,
        {
          actor: id,
          hold: id,
          movements,
          ...(generatedSource ? { generated: { source: generatedSource } } : {}),
          comment: {
            type: j || sourceCarrier ? 'pass' : 'info',
            text: j || sourceCarrier
              ? `Pass: ${nm(atk, j ? ids[j - 1] : sourceCarrier)} finds ${nm(atk, h)}`
              : first
          }
        }
      );
    });
  };

  const idleTo = (m1) => {
    // During quiet periods, the team in possession keeps passing.

    const targetM = per === '1H' ? Math.min(m1, 45) : m1;
    const gap = targetM - prevM;

    if (gap >= passPlan.idleGap && passPlan.idlePasses > 0) {
      const m0 = prevM + 0.6;

      const atk = curField
        ? atkOf(curField)
        : (
            rnd(m0 * 13) * 100 <
            (fin.A.full.poss || 50)
              ? 'A'
              : 'B'
          );

      go('full', m0);

      emitChain(
        atk,
        pickChain(
          atk,
          Math.min(passPlan.idlePasses, Math.max(1, Math.round(gap / 4) + 2)),
          Math.floor(m0 * 7)
        ),
        m0,
        Math.max(m0, targetM - passPlan.minimumIdleSeconds),
        6,
        16,
        `${name[atk]} keep the ball and look for an opening`,
        passPlan.dt,
        'time-filler',
        'full'
      );
    }

    prevM = Math.max(prevM, targetM);
  };

  // ---------- goal build-up: several passes, runners join in the opponent half ----------

  const lerp = (a, b, u) => a + (b - a) * u;
  const attackFrame = (atk, o, j, u) => {
    const def = atk === 'A' ? 'B' : 'A';
    const uu = Math.min(1, u);
    const pos = shift(
      copy(),
      atk,
      lerp(10, 28, uu),
      lerp(4, 12, uu)
    );

    const put = (id, p, x) => {
      pos[atk][id] = [cl(x, 6, 62), yAtDepth(atk, cl(p, 3, 98), swapped)];
    };

    // Chain players advance to receiving spots and stay in the attacking half.
    o.chain.forEach((c, q) =>
      put(
        c,
        Math.max(
          lerp(54, 76, uu),
          j < q
            ? o.ph[q] - 9 * (q - j)
            : o.ph[q] + 3 * (j - q)
        ),
        o.xs[q]
      )
    );

    // Two extra attackers join in the opponent half (one each side).
    o.joiners.forEach((x, q) =>
      put(x, lerp(54, 86, uu), q ? 52 : 16)
    );

    // The scorer makes his run into the box.
    if (o.S != null) {
      put(
        o.S,
        j < o.nh - 1
          ? lerp(56, 82, j / Math.max(1, o.nh - 1))
          : [86, 92, 94][Math.min(2, j - (o.nh - 1))],
        o.sx
      );
    } else if (j >= o.nh) {
      put(
        o.chain.at(-1),
        86 + 4 * (j - o.nh),
        o.xs.at(-1)
      );
    }

    // The defending team squeezes toward the ball; keeper follows it.
    const h = j < o.holders.length
      ? o.holders[j]
      : (o.S ?? o.chain.at(-1));

    const bx = pos[atk][h][0];

    pos[def].forEach((q, i) => {
      if (!active[def].includes(i)) return;

      q[0] = i === gk[def]
        ? 34 + cl((bx - 34) * 0.3, -6, 6)
        : cl(q[0] + (bx - q[0]) * 0.25, 3, 65);
    });

    return { pos };
  };

  const who = (e) => {
    const k = e.team.id === hid ? 'A' : 'B';
    return [k, idx[k][e.player?.id]];
  };

  // ---------- Half-time ----------

  const halfTime = () => {
    htDone = true;

    const gather = copy();

    gather.A.forEach((q) => {
      q[0] = 60.5;
      q[1] = 52.5;
    });

    gather.B.forEach((q) => {
      q[0] = 60.5;
      q[1] = 52.5;
    });

    ball = [60.5, 52.5];

    const hk = K(1.8, 45, 'full', gather, {
      ph: 'HT',
      instant: true,
      comment: {
        type: 'info',
        text: `Half-time: ${name.A} ${score[0]} - ${score[1]} ${name.B}`
      }
    });

    per = '2H';
    swapped = true;
    curField = null;
    prevM = 45;

    const made = [];

    // Half-time substitutions:
    // Swap the shirts silently, without bench animations.

    htEvs.forEach((s) => {
      const [sk, oi] = who(s);
      const ni = idx[sk][s.assist?.id];

      if (oi == null || ni == null) return;

      base[sk][ni] = [...base[sk][oi]];
      base[sk][oi] = [34, -6];
      const outgoing = teams[sk].players[oi];
      const incoming = teams[sk].players[ni];
      if (outgoing.role === incoming.role) {
        ['row', 'col', 'grid'].forEach((key) => {
          if (outgoing[key] != null) incoming[key] = outgoing[key];
        });
      }

      made.push({
        k: sk,
        o: oi,
        i: ni
      });

      active[sk] = active[sk].map(
        (x) => (x === oi ? ni : x)
      );

      if (gk[sk] === oi) gk[sk] = ni;
    });

    const awayForward = forwardOf('B');
    const restart = copy();
    if (awayForward != null) restart.B[awayForward] = [34, 52.5];

    ['A', 'B'].forEach((k) => {
      restart[k].forEach((q) => {
        q[0] = cl(q[0], 3, 65);
        q[1] = cl(q[1], 3, 102);
      });
    });

    ball = [34, 52.5];

    const txt = made
      .map((s) => `${nm(s.k, s.i)} for ${nm(s.k, s.o)}`)
      .join(', ')
      .slice(0, 110);

    const lineupStart = K(0.1, 45, 'full', copy(), {
      half: 2,
      lineupStart: true,
      reset: true,
      instant: true,
      ball: [34, 52.5],
      comment: { type: 'info', text: 'Second-half starting formation' }
    });
    const rk = K(1.8, 45, 'full', restart, {
      ph: 'H2',
      kickoff: true,

      instant: true,

      ...(made.length
        ? {
            htSubs: made.map((s) => ({
              o: P(s.k, s.o),
              i: P(s.k, s.i),
              k: s.k
            })),
          }
        : {}),
      actor: awayForward == null ? null : P('B', awayForward),
      hold: awayForward == null ? null : P('B', awayForward),
      ...(awayForward == null ? {} : { zoneExempt: { [P('B', awayForward)]: 'kickoff' } }),

      comment: made.length
        ? {
            type: 'sub',
            text: txt
          }
        : {
            type: 'info',
            text: 'Second half kick-off: teams swap ends'
          },
      half: 2
    });

    const h2Early = evs.find((e) => e.half === 2 && e.m >= 45 && e.m <= 48);
    const h2InitialCount = initialPassCount;
    const h2Chain = pickChain('B', h2InitialCount, 4500 + evs.length, null, awayForward ?? gk.B);
    if (awayForward != null && h2Chain.length === h2InitialCount) {
      emitChain('B', h2Chain, 45, h2Early ? h2Early.m : 45 + initialSequenceSeconds, 6, 14,
        'Away keep the ball from the second-half kick-off', initialSequenceSeconds / h2InitialCount,
        null, 'full', P('B', awayForward));
      kfs.slice(-h2InitialCount).forEach((frame) => {
        frame.initial = true;
        frame.half = 2;
      });
    }

    made.forEach((s) => {
      teams[s.k].players[s.o].leave = hk.id;
      teams[s.k].players[s.i].join = lineupStart.id;
    });
  };

  // ---------- Match simulation ----------

  const homeForward = forwardOf('A');
  ball = [34, 52.5];
  K(0, 0, 'full', copy(), {
    lineupStart: true,
    half: 1,
    reset: true,
    instant: true,
    ball: [34, 52.5],
    comment: { type: 'info', text: 'First-half starting formation' }
  });
  const kickoff = copy();
  if (homeForward != null) kickoff.A[homeForward] = [34, 52.5];
  K(0.1, 0, 'full', kickoff, {
    actor: homeForward == null ? null : P('A', homeForward),
    hold: homeForward == null ? null : P('A', homeForward),
    ball: [34, 52.5],
    instant: true,
    ...(homeForward == null ? {} : { zoneExempt: { [P('A', homeForward)]: 'kickoff' } }),
    comment: {
      type: 'info',
      text: `Kick-off: ${name.A} (${L.A.formation}) v ${name.B} (${L.B.formation})`
    },
    kickoff: true,
    initial: true,
    half: 1
  });
  const firstRealEvent = evs.find((e) => e.m <= 3 && ['Goal', 'Card', 'subst'].includes(e.type));
  const initialCount = initialPassCount;
  const homeKickoff = pickChain('A', initialCount, 17, null, homeForward);
  if (homeForward != null && homeKickoff.length === initialCount) {
    emitChain('A', homeKickoff, 0, firstRealEvent ? firstRealEvent.m : initialSequenceSeconds,
      6, 14, 'Home keep the ball from kick-off', initialSequenceSeconds / initialCount,
      null, 'full', P('A', homeForward));
    kfs.slice(-initialCount).forEach((frame) => {
      frame.initial = true;
      frame.half = 1;
    });
  }

  for (let g = 0; g < evs.length; g++) {
    const e = evs[g];

    if (htEvs.includes(e)) continue;

    if (!htDone && e.half === 2) {
      idleTo(45);
      halfTime();
    }

    idleTo(e.m);

    const [k, i] = who(e);
    const o = k === 'A' ? 'B' : 'A';
    const hh = per === '1H' ? 1 : 2;

    // ---------- GOAL ----------

    if (e.type === 'Goal' && /Penalty/.test(e.detail || '') && /Missed Penalty/.test(e.detail || '') === false) {
      go(fieldOf(k), e.m);
      const penalty = buildPreset('penalty', {
        side: k,
        sw: swapped,
        field: fieldOf(k),
        minute: e.m,
        startT: t + 0.1,
        score,
        teams,
        positions: copy(),
        group: `api-penalty-${e.m}-${evList.length}`,
        presetId: 'penalty'
      }, {
        taker: i == null ? '' : P(k, i),
        keeper: P(o, gk[o]),
        side: 'center',
        outcome: 'goal'
      });
      penalty.warnings?.forEach((warning) => console.warn(`Penalty preset: ${warning}`));
      if (penalty.length >= 3) {
        penalty.forEach((frame) => {
          t = frame.t;
          frame.id = kfs.length + 1;
          frame.minute = e.m;
          frame.score = [...score];
          frame.stats = stat(e.m);
          frame.sw = swapped;
          frame.sl = per;
          frame.generated = { source: 'api', preset: 'penalty' };
          kfs.push(frame);
        });
        score[k === 'A' ? 0 : 1]++;
        const final = kfs.at(-1);
        final.score = [...score];
        final.goalFor = k;
        evList.push({
          id: `g${evList.length}`, kind: 'goal', m: e.m, h: hh, team: k,
          i, scorer: i == null ? '' : nm(k, i),
          assist: e.assist?.id != null ? nm(k, idx[k][e.assist.id]) : '',
          ownGoal: false, penalty: true, text: `GOAL! ${pname(k, i)} scores a penalty`
        });
        final.ev = 'goal';
        final.evId = evList.at(-1).id;
        final.actor = i == null ? null : P(k, i);
        final.pen = true;
        final.ball = goalBallPoint(k, swapped);
      }
      ball = [34, 52.5];

    } else if (e.type === 'Goal' && e.detail !== 'Missed Penalty' && !/Penalty/.test(e.detail || '')) {
      const og = /own/i.test(e.detail || '');
      const atk = og ? o : k;
      const ai = e.assist?.id != null
        ? idx[atk][e.assist.id]
        : undefined;

      go(fieldOf(atk), e.m);
      const d = attackDir(atk, swapped);

      const S = !og && i != null && active[atk].includes(i) && i !== gk[atk]
        ? i
        : null;

      const assister = ai != null &&
        active[atk].includes(ai) &&
        ai !== gk[atk] &&
        ai !== S
          ? ai
          : null;

      const chain = pickGoalChain(
        atk,
        Math.max(5, passPlan.goalPasses),
        Math.floor(e.m * 5),
        assister,
        S
      );

      const nC = chain.length;
      const cp = copy();
      const lane = [30, 20, 46, 54, 36, 26];
      const holders = S != null ? [...chain, S] : chain;

      const o2 = {
        chain,
        S,
        holders,
        nh: holders.length,
        sx: S != null ? 34 + ((S % 3) - 1) * 6 : 34,
        joiners: active[atk]
          .filter((x) => x !== gk[atk] && x !== S && !chain.includes(x) &&
            (playerRole(atk, x) === 'MID' || playerRole(atk, x) === 'FWD'))
          .sort((a, b) => fwd(atk, b) - fwd(atk, a))
          .slice(0, 2),
        ph: chain.map((_, q) =>
          lerp(58, 78, nC > 1 ? q / (nC - 1) : 1)
        ),
        xs: chain.map((c, q) =>
          cl(cp[atk][c][0] * 0.35 + lane[(q + c) % lane.length] * 0.65, 8, 60)
        )
      };
      const formationPinnedPlayers = [
        ...o2.chain,
        ...o2.joiners,
        ...(o2.S != null ? [o2.S] : [])
      ].map((id) => P(atk, id));

      const mA = Math.max(curMin, e.m - 2.4);
      const mB = e.m - 0.5;

      holders.forEach((h, j) => {
        // One keyframe per pass; ball changes owner every time.
        const fr = attackFrame(
          atk,
          o2,
          j,
          j / Math.max(1, o2.nh - 1)
        );
        ball = [...fr.pos[atk][h]];
        const movements = {};

        K(
          passPlan.dt,
          lerp(mA, mB, j / Math.max(1, o2.nh - 1)),
          fieldOf(atk),
          fr.pos,
          {
            generated: { formationPinnedPlayers },
            actor: P(atk, h),
            hold: P(atk, h),
            movements,
            comment: {
              type: j ? 'pass' : 'info',
              text: j
                ? `Pass: ${nm(atk, holders[j - 1])} finds ${nm(atk, h)}${S != null && j === holders.length - 1 ? ' in the box' : ''}`
                : `${name[atk]} build from the back`
            }
          }
        );
      });

      const sId = og
        ? (i != null ? P(k, i) : P(atk, chain.at(-1)))
        : P(atk, S ?? chain.at(-1));

      const stage = (j) => {
        const fr = attackFrame(atk, o2, j, 1);

        if (og && i != null) {
          fr.pos[k][i] = [
            34 + ((i % 3) - 1) * 5,
            d > 0 ? 94 : 11
          ];
        }

        return fr.pos;
      };

      ball = [34, d > 0 ? 94 : 11];

      const shotPos = stage(o2.nh);
      const liveCarrier = sId[0] === atk ? sId : P(atk, chain.at(-1));
      const shotMoves = {};
      K(0.9, e.m - 0.1, fieldOf(atk), shotPos, {
        generated: { formationPinnedPlayers },
        actor: sId,
        hold: sId,
        movements: shotMoves,
        comment: {
          type: 'shot',
          text: 'Shot on goal!'
        }
      });

      score[atk === 'A' ? 0 : 1]++;
      ball = goalBallPoint(atk, swapped, d > 0 ? 37 : 31);

      const goalPos = stage(o2.nh + 1);
      const goalMoves = {};
      const goalId = `g${evList.length}`;
      const scorerIndex = S ?? i;
      const goalText = `GOAL! ${pname(k, i)}${og ? ' (own goal)' : ''} scores for ${name[atk]}` +
        (ai != null ? `. Assist: ${pname(atk, ai)}` : '');
      evList.push({
        id: goalId,
        kind: 'goal',
        m: e.m,
        h: hh,
        team: atk,
        i: og ? null : scorerIndex,
        scorer: og ? (i == null ? 'Own goal' : `Own goal by ${nm(k, i)}`) : scorerIndex == null ? '' : nm(atk, scorerIndex),
        ownGoalPlayer: og && i != null ? { team: k, index: i } : null,
        assist: ai == null ? '' : nm(atk, ai),
        ownGoal: og,
        penalty: /pen/i.test(e.detail || ''),
        text: goalText
      });
      K(0.8, e.m, fieldOf(atk), goalPos, {
        generated: { formationPinnedPlayers },
        actor: sId,
        goalFor: atk,
        ev: 'goal',
        evId: goalId,
        og,
        pen: /pen/i.test(e.detail || ''),
        movements: goalMoves,
        comment: {
          type: 'goal',
          text: goalText
        }
      });

      ball = [34, 52.5];

    // ---------- MISSED PENALTY ----------

    } else if (e.type === 'Goal') {
      if (/Missed Penalty|Penalty/.test(e.detail || '') && /Missed Penalty/.test(e.detail || '')) {
        go(fieldOf(k), e.m);
        const missed = buildPreset('penalty', {
          side: k, sw: swapped, field: fieldOf(k), minute: e.m, startT: t + 0.1,
          score, teams, positions: copy(), group: `api-missed-${e.m}-${evList.length}`, presetId: 'penalty'
        }, {
          taker: i == null ? '' : P(k, i),
          keeper: P(o, gk[o]),
          side: 'center',
          outcome: 'missed'
        });
        missed.warnings?.forEach((warning) => console.warn(`Missed penalty preset: ${warning}`));
        if (missed.length >= 3) {
          missed.forEach((frame) => {
            t = frame.t;
            frame.id = kfs.length + 1;
            frame.minute = e.m;
            frame.score = [...score];
            frame.stats = stat(e.m);
            frame.sw = swapped;
            frame.sl = per;
            frame.generated = { source: 'api', preset: 'penalty' };
            kfs.push(frame);
          });
          const missedId = `g${evList.length}`;
          evList.push({ id: missedId, kind: 'goal', m: e.m, h: hh, team: k, i, scorer: i == null ? '' : nm(k, i),
            missed: true, penalty: true, text: `Missed penalty${i == null ? '' : ` by ${nm(k, i)}`}` });
          const shot = kfs.at(-1);
          shot.ev = 'goal';
          shot.evId = missedId;
          shot.pen = true;
          shot.actor = i == null ? null : P(k, i);
        }
        ball = [34, 52.5];
      } else {
      go(fieldOf(k), e.m);
      const missedId = `g${evList.length}`;
      evList.push({
        id: missedId,
        kind: 'goal',
        m: e.m,
        h: hh,
        team: k,
        i,
        scorer: i == null ? '' : nm(k, i),
        penalty: true,
        missed: true,
        text: `Missed penalty${i == null ? '' : ` by ${nm(k, i)}`}`
      });

      const d = attackDir(k, swapped);
      const pos = shift(copy(), k, 20, 8);

      if (i != null) {
        pos[k][i] = [
          34,
          d > 0 ? 88 : 17
        ];
      }

      ball = outcomeBallPoint({
        side: k,
        sw: swapped
      }, 'missed', 'center-low');

      K(2, e.m, fieldOf(k), pos, {
        actor: i != null ? P(k, i) : null,
        ev: 'goal',
        evId: missedId,
        pen: true,
        comment: {
          type: 'shot',
          text: `Penalty missed by ${pname(k, i)}`
        }
      });

      ball = [34, 52.5];
      }

    // ---------- CARDS ----------

    } else if (e.type === 'Card') {
      go(fieldOf(k), e.m);

      const red = /red/i.test(e.detail || '');
      const up = curField === 'away';

      const pos = shift(
        copy(),
        atkOf(curField),
        14,
        8
      );

      if (i != null) {
        pos[k][i] = [
          34 + ((i % 5) - 2) * 7,
          up ? 58 : 47
        ];
      }

      const id = 'c' + evList.length;

      evList.push({
        id,
        kind: 'card',
        m: e.m,
        h: hh,
        k,
        i,
        red,
        text: `${pname(k, i)} (${name[k]}) is shown a ${red ? 'red' : 'yellow'} card`
      });

      const cardFrame = K(red ? 1.5 : 0.8, e.m, curField, pos, {
        ev: 'card',
        evId: id,
        actor: i != null ? P(k, i) : null,

        comment: {
          type: red ? 'red' : 'yellow',
          text: evList.at(-1).text
        }
      });
      if (red && i != null && active[k].includes(i)) {
        teams[k].players[i].leave = cardFrame.id;
        active[k] = active[k].filter((playerIndex) => playerIndex !== i);
      }

    // ---------- SUBSTITUTIONS ----------

    } else if (e.type === 'subst') {
      const swaps = [e];

      while (
        evs[g + 1] &&
        evs[g + 1].type === 'subst' &&
        (evs[g + 1].m === e.m ||
          (passPlan.mergeSubGap > 0 && evs[g + 1].m - e.m <= passPlan.mergeSubGap)) &&
        !htEvs.includes(evs[g + 1])
      ) {
        swaps.push(evs[++g]);
      }

      const pos = copy();
      const made = [];
      const text = [];
      const mv = [];

      swaps.forEach((s) => {
        const [sk, oi] = who(s);
        const ni = idx[sk][s.assist?.id];

        if (oi == null || ni == null) return;

        const spot = [...pos[sk][oi]];
        const bench = benchFor(
          sk,
          swapped,
          made.filter((m) => m.k === sk).length
        );

        pos[sk][oi] = [...bench];
        pos[sk][ni] = [...spot];

        base[sk][ni] = toBase(spot);
        base[sk][oi] = toBase(bench);

        made.push({ k: sk, o: oi, i: ni, m: s.m });
        mv.push({ spot, bench });

        text.push(`${pname(sk, ni)} for ${pname(sk, oi)}`);
      });

      if (!made.length) continue;

      made.forEach((s) => {
        active[s.k] = active[s.k].map((x) => (x === s.o ? s.i : x));

        if (gk[s.k] === s.o) gk[s.k] = s.i;
        const outgoing = teams[s.k].players[s.o];
        const incoming = teams[s.k].players[s.i];
        incoming.role = outgoing.role;
        incoming.autoRole = outgoing.autoRole;
        if (outgoing.row != null) incoming.row = outgoing.row;
        if (outgoing.col != null) incoming.col = outgoing.col;
        if (outgoing.grid) incoming.grid = outgoing.grid;
      });

      const id = 's' + evList.length;
      const txt = text.join(', ').slice(0, 110);

      evList.push({
        id,
        kind: 'sub',
        m: e.m,
        h: hh,
        swaps: made,
        text: txt
      });

      const kf = K(
        1.8,
        e.m,
        'full',
        pos,
        {
          ev: 'sub',
          evId: id,
          subDuration: 1.8,
          isolation: 'substitution',
          subAfter: {
            incoming: P(made[0].k, made[0].i),
            outgoing: P(made[0].k, made[0].o)
          },
          movements: {},
          subs: made.map((s) => ({
            o: P(s.k, s.o),
            i: P(s.k, s.i),
            m: s.m
          })),
          actor: P(made[0].k, made[0].i),
          comment: {
            type: 'sub',
            text: txt
          }
        }
      );

      made.forEach((s, n) => {
        const { spot, bench } = mv[n];

        kf.movements[P(s.k, s.o)] = {
          start: [...spot],
          end: [...bench],
          duration: 1.8,
          type: 'benchExit',
          benchPoint: [...bench]
        };

        kf.movements[P(s.k, s.i)] = {
          start: [...bench],
          end: [...spot],
          duration: 1.8,
          type: 'benchEntry',
          benchPoint: [...bench]
        };

        teams[s.k].players[s.o].leave = kf.id;
        teams[s.k].players[s.i].join = kf.id;
      });
    }
  }

  // ---------- End of match ----------

  if (!htDone) {
    idleTo(45);
    halfTime();
  }

  idleTo(lastM - 1);

  per = 'FT';

  K(2.5, lastM, 'full', copy(), {
    ph: 'FT',
    comment: {
      type: 'info',
      text: `Full time: ${name.A} ${score[0]} - ${score[1]} ${name.B}`
    }
  });

  ensureFormationResetKeyframes({ teams, kfs });
  ensureIdleKeyframes({ teams, kfs, meta: { idleForwardBlend } }, idleForwardBlend);

  const keyframeIndex = new Map(kfs.map((kf, i) => [kf.id, i]));
  const activeAt = (team, index, frameIndex) => {
    const player = teams[team].players[index];
    if (!player || player.join === 'never') return false;
    const joined = keyframeIndex.get(player.join);
    const left = keyframeIndex.get(player.leave);
    return (joined == null || frameIndex > joined) && (left == null || frameIndex < left);
  };

  const project = {
    meta: {
      showNames: true,
      fit: 'stretch',
      bigLabel: 'Corners',
      fieldSemantics: 2,
      initialSequenceSeconds,
      initialPassCount,
      idleForwardBlend,
      autoFitOnSimulate: false,
      idleSequenceSeconds,
      idleMinimumShareSeconds: minimumIdleShareSeconds,
      simulationFrameVisibility: {
        firstHalfOpening: true,
        secondHalfOpening: true,
        goals: true,
        fittingIdle: true,
        eventIdle: true
      },
      lineupWarnings,
      formationLayoutVersion: 1,
      lineupRepaired: {
        A: layouts.A.repaired,
        B: layouts.B.repaired
      },
      lineupDiagnostics: {
        A: layouts.A.diagnostics,
        B: layouts.B.diagnostics
      }
    },

    evOn: {
      sub: true,
      card: true
    },

    events: evList,

    match: {
      id: fx.fixture.id,
      league: fx.league.name,
      date: fx.fixture.date,
      venue: fx.fixture.venue?.name || '',
      statsSrc,
      statsKeys: Object.keys(stats[0] || {})
    },

    teams,
    kfs
  };
  applyMovementEngine(project, { dt: 0.1, seed: Number(project.match?.id || 0) });
  const visibilityGroups = new Map();
  project.kfs.forEach((kf, kfIndex) => {
    const group = kf.preset?.group || kf.evId || (kf.goalFor ? `goal:${kf.minute}` : null);
    if (group) {
      const state = visibilityGroups.get(group) || { indexes: [], needsFull: false };
      state.indexes.push(kf);
      if (kf.field === 'full') state.needsFull = true;
      visibilityGroups.set(group, state);
    }
    if (kf.field === 'full') return;
    const camera = view(kf.field, project.meta?.fit, !!kf.sw);
    const requiredIds = [...new Set([kf.actor, kf.hold].filter(Boolean))];
    const hiddenFromCamera = requiredIds.some((id) => {
      const endTime = project.kfs[kfIndex + 1]?.t ?? kf.t;
      const sampleCount = Math.ceil(Math.max(0, endTime - kf.t) * 30);
      for (let sample = 0; sample <= sampleCount; sample++) {
        const time = Math.min(endTime, kf.t + sample / 30);
        const point = getBakedPosition(project, id, time) || kf[id[0]]?.[+id.slice(1)];
        if (!point || !inView(camera, point, 2.5)) return true;
      }
      return false;
    });
    if (hiddenFromCamera) {
      const state = group ? visibilityGroups.get(group) : null;
      if (state) state.needsFull = true;
      else kf.field = 'full';
    }
  });
  visibilityGroups.forEach(({ indexes, needsFull }) => {
    if (needsFull) indexes.forEach((kf) => { kf.field = 'full'; });
  });
  enforceProjectFormations(project, {
    markManual: false,
    preserveEventPlayers: true,
    preserveManualPlayers: true
  });
  ensureIdleKeyframes(project);
  return project;
}