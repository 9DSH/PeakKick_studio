
import { useEffect, useRef, useState } from 'react';
import Board from './Board.jsx';
import Timeline from './Timeline.jsx';
import SidePanel from './SidePanel.jsx';
import { demo, mk, bAt, cl, copyKeyframeState, presence, W, H } from './engine.js';
import { ensureMovementMeta, ensureRoles, repairSubs } from './simulation.js';
import { MAX_SECONDS, buildMatch } from './importer.js';
import { buildPreset } from './presets.js';
import { GOALKEEPER_DEPTH_M, yAtDepth } from './presetUtils.js';
import { allocateReplayBudget, mergeNarration } from './narrationMerge.js';

const LS = 'peakkick-studio-v3';
const newId = (d) => Math.max(0, ...d.kfs.map((k) => k.id ?? 0)) + 1;

export default function App() {
  const [D, setD] = useState(() => {
    try {
      const s = JSON.parse(localStorage.getItem(LS));
      if (s?.kfs?.[0]?.field) {
        s.schemaVersion = s.schemaVersion || 2;
        s.narration = s.narration || [];
        s.pendingNarration = s.pendingNarration || null;
        return repairSubs(s);
      }
      const d = ensureRoles(demo());
      d.schemaVersion = 2;
      d.narration = [];
      d.pendingNarration = null;
      return d;
    } catch {
      return demo();
    }
  });

  const [sel, setSel] = useState(0);
  const [se, setSe] = useState('ball');
  const [mode, setMode] = useState('kf');
  const [scrubT, setScrubT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [presetPickSlot, setPresetPickSlot] = useState(null);
  const [presetPicked, setPresetPicked] = useState(null);

  const [msg, setMsg] = useState(
    'Click a dot, then click the pitch to move it. To give the ball to a player: click the ball, then click the player. Right-click or Esc deselects.'
  );

  const cv = useRef();
  const ph = useRef();
  const pb = useRef({ on: false, t0: 0, hold: 0, cb: null });

  const tot = D.kfs.at(-1).t + 1.2;

  useEffect(() => {
    // Esc = deselect, Delete = remove the selected player
    const h = (e) => {
      if (e.target.matches('input,textarea,select')) return;

      if (e.key === 'Escape') {
        setSe(null);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        se &&
        se !== 'ball'
      ) {
        e.preventDefault();
        delPlayer(se);
      }
    };

    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [se, D]);

  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify(D));
    } catch {
      // Photos too big: ignore.
    }
  }, [D]);

  const upd = (fn) =>
    setD((d) => {
      const n = structuredClone(d);
      fn(n);

      ensureRoles(n);
      n.kfs.forEach((kf, i) => {
        ensureMovementMeta(kf, i ? n.kfs[i - 1] : null, n);
      });

      return n;
    });

  const play = (cb) => {
    pb.current = {
      on: true,
      t0: performance.now(),
      hold: 0,
      cb: cb || null
    };

    setPlaying(true);
  };

  const stop = () => {
    pb.current.on = false;
    pb.current.cb = null;
    setPlaying(false);
  };

  const onEnd = () => {
    setPlaying(false);

    const f = pb.current.cb;
    pb.current.cb = null;

    if (f) f();
  };

  const record = () => {
    if (!window.MediaRecorder) {
      return alert('Use Chrome or Edge to record.');
    }

    const mt = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mt) {
      return setMsg('This browser does not support WebM recording. Use Chrome or Edge.');
    }

    const canvas = cv.current;
    if (!canvas || canvas.width !== W || canvas.height !== H) {
      return setMsg(`Recording requires a ${W}x${H} canvas.`);
    }

    const stream = canvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings();
    if (!track || settings?.width !== W || settings?.height !== H) {
      stream.getTracks().forEach((t) => t.stop());
      return setMsg(`Recording requires a ${W}x${H} capture stream.`);
    }

    const ch = [];

    const r = new MediaRecorder(stream, {
      mimeType: mt,
      videoBitsPerSecond: 10e6
    });

    r.ondataavailable = (e) => e.data.size && ch.push(e.data);

    r.onstop = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob(ch, { type: r.mimeType || 'video/webm' })
      );
      a.download = `goal_replay_${W}x${H}.webm`;
      a.click();
      stream.getTracks().forEach((t) => t.stop());

      setMsg(`Saved ${W}x${H} YouTube Shorts video.`);
    };

    setMsg(`Recording ${W}x${H} at 30 fps… please wait`);
    r.start();
    setMode('kf');
    play(() => setTimeout(() => r.stop(), 400));
  };

  const pick = (i) => {
    setSel(i);
    setMode('kf');
  };

  const setTime = (i, t) =>
    i > 0 &&
    upd((d) => {
      const k = d.kfs;

      k[i].t = cl(
        t,
        k[i - 1].t + 0.1,
        i < k.length - 1 ? k[i + 1].t - 0.1 : 30
      );
      k[i].manual = { ...(k[i].manual || {}), modified: true, source: 'manual' };
    });

  const add = () => {
    const c = D.kfs[sel];
    const n = D.kfs[sel + 1];

    const t =
      Math.round((n ? (c.t + n.t) / 2 : c.t + 1) * 10) / 10;

    if (n && (t <= c.t || t >= n.t)) {
      return setMsg('No room here. Drag markers apart first.');
    }
    if (!n && t + 1.2 > MAX_SECONDS &&
      !window.confirm(`This keyframe will make the replay ${ (t + 1.2).toFixed(1) } s, above the ${MAX_SECONDS} s limit. Add it anyway?`)) {
      return;
    }

    upd((d) => {
      const nk = {
        ...structuredClone(d.kfs[sel]),
        t,
        id: newId(d),
        manual: {
          modified: true,
          source: 'manual'
        },
        movements: {},
        generated: {
          source: 'manual'
        }
      };

      // A duplicated keyframe must not repeat half-time notifications.
      delete nk.htSubs;
      delete nk.instant;

      d.kfs.splice(sel + 1, 0, nk);
    });

    setSel(sel + 1);
    setMode('kf');
    if (!n && t + 1.2 > MAX_SECONDS) setMsg(`Warning: replay is now ${(t + 1.2).toFixed(1)} s. Use “Fit to ${MAX_SECONDS} s”.`);
  };

  const copyToNext = () => {
    if (sel >= D.kfs.length - 1) return setMsg('There is no next keyframe to copy into.');
    upd((d) => {
      d.kfs[sel + 1] = copyKeyframeState(d.kfs[sel], d.kfs[sel + 1]);
    });
    setSel(sel + 1);
    setMode('kf');
    setMsg('Player and ball positions copied to the next keyframe. Its time and event details were preserved.');
  };

  const fitToLimit = () => {
    const last = D.kfs.at(-1).t;
    if (last + 1.2 <= MAX_SECONDS) return setMsg(`Replay already fits within ${MAX_SECONDS} s.`);
    const gaps = D.kfs.slice(1).map((kf, i) => kf.t - D.kfs[i].t);
    const minimum = gaps.length * 0.1;
    const target = MAX_SECONDS - 1.2;
    if (minimum > target) {
      return setMsg(`Cannot fit ${D.kfs.length} keyframes within ${MAX_SECONDS} s while keeping 0.1 s minimum gaps.`);
    }
    const flexible = Math.max(0, gaps.reduce((sum, gap) => sum + Math.max(0, gap - 0.1), 0));
    const factor = flexible ? (target - minimum) / flexible : 0;
    upd((d) => {
      let t = 0;
      d.kfs[0].t = 0;
      gaps.forEach((gap, i) => {
        const nextGap = Math.max(0.1, Math.floor((0.1 + Math.max(0, gap - 0.1) * factor) * 10 + 1e-7) / 10);
        t += nextGap;
        d.kfs[i + 1].t = +t.toFixed(1);
      });
    });
    setMsg(`Keyframe times fitted to ${MAX_SECONDS} s. Half-time and full-time markers remain in sequence.`);
  };

  const del = () => {
    if (D.kfs.length <= 2) {
      return setMsg('Keep at least two keyframes.');
    }

    const gone = D.kfs[sel].id;
    const next = (D.kfs[sel + 1] || D.kfs[sel - 1]).id;

    upd((d) => {
      ['A', 'B'].forEach((k) =>
        d.teams[k].players.forEach((p) => {
          if (p.join === gone) p.join = next;
          if (p.leave === gone) p.leave = next;
        })
      );

      d.kfs.splice(sel, 1);
    });

    setSel(Math.max(0, sel - 1));
  };

  const reset = () => {
    if (
      !confirm(
        'Reset all? This will permanently clear both teams and all players, team names and colors, badges and photos, every keyframe, events, match and narration data, preset groups, imported stats, and the saved local project.'
      )
    ) {
      return;
    }
    const empty = {
      schemaVersion: 2,
      meta: { showNames: true, fit: 'stretch', bigLabel: 'Corners' },
      teams: {
        A: { name: 'HOME', color: '#00e5ff', players: [] },
        B: { name: 'AWAY', color: '#f5c542', players: [] }
      },
      kfs: [
        { ...mk(0, 0, 0, 1, 'full'), ball: [34, 52.5], comment: { type: 'info', text: '' } },
        { ...mk(3, 0, 0, 2, 'full'), ball: [34, 52.5], comment: { type: 'info', text: '' } }
      ],
      evOn: { sub: true, card: true },
      events: [],
      match: null,
      stats: null,
      narration: [],
      pendingNarration: null,
      narrationDocument: null,
      presetGroups: [],
      importedStats: null
    };
    localStorage.removeItem(LS);
    setD(empty);
    localStorage.setItem(LS, JSON.stringify(empty));
    setSel(0);
    setSe('ball');
    setMode('kf');
    setMsg('Reset complete. The pitch is empty.');
  };

  const loadDemo = () => {
    if (confirm('Replace everything with the demo goal?')) {
      setD(demo());
      setSel(0);
      setSe('ball');
      setMode('kf');
    }
  };

  const move = (id, q) =>
    upd((d) => {
      const k = d.kfs[sel];

      if (id === 'ball') {
        k.ball = q;
        k.hold = null;
      } else {
        k[id[0]][+id.slice(1)] = q;
        k.manual = {
          ...(k.manual || {}),
          players: [...new Set([...(k.manual?.players || []), id])]
        };
      }
      k.manual = { ...(k.manual || {}), modified: true, source: 'manual' };
    });

  const delPlayer = (id) => {
    const k = id[0];
    const i = +id.slice(1);

    upd((d) => {
      d.kfs.forEach((f) => {
        if (f.hold === id) {
          f.ball = bAt(d, f);
          f.hold = null;
        }
      });

      d.teams[k].players.splice(i, 1);

      d.kfs.forEach((f) => {
        f[k].splice(i, 1);
        const remapPlayerIds = (ids) => (ids || []).flatMap((playerId) => {
          if (typeof playerId !== 'string' || playerId[0] !== k) return [playerId];
          const playerIndex = Number(playerId.slice(1));
          if (playerIndex === i) return [];
          return [playerIndex > i ? `${k}${playerIndex - 1}` : playerId];
        });
        f.hidden = remapPlayerIds(f.hidden);
        f.visiblePlayers = remapPlayerIds(f.visiblePlayers);
        if (!f.hidden.length) delete f.hidden;
        if (!f.visiblePlayers.length) delete f.visiblePlayers;

        if (f.hold && f.hold[0] === k) {
          const j = +f.hold.slice(1);

          if (j > i) {
            f.hold = k + (j - 1);
          }
        }

        if (f.actor && f.actor[0] === k) {
          const j = +f.actor.slice(1);

          f.actor =
            j === i
              ? null
              : j > i
                ? k + (j - 1)
                : f.actor;
        }
      });
    });

    setSe(null);
    setMsg('Player deleted.');
  };

  const join = (k, exactIndex) => {
    const P = D.teams[k].players;

    if (Number.isInteger(exactIndex) && P[exactIndex]) {
      const id = k + exactIndex, f0 = D.kfs[sel], label = P[exactIndex].name || '#' + P[exactIndex].n;
      if (presence(D, P[exactIndex], f0.t, true) > 0 && !f0.hidden?.includes(id)) {
        setSe(id);
        return setMsg(`${label} is already on the pitch in this keyframe. Click the pitch to move him.`);
      }
      upd((d) => {
        const p = d.teams[k].players[exactIndex], f = d.kfs[sel], b = bAt(d, f);
        const half = f.field !== 'full', up = (f.field === 'away') !== !!f.sw;
        let y = b[1] + (b[1] > 52.5 ? -6 : 6);
        if (half) y = up ? Math.max(y, 56) : Math.min(y, 49);   // inside the visible half
        const spot = [+cl(b[0] + 7, 6, 62).toFixed(1), +cl(y, 4, 101).toFixed(1)];
        const off = (q) => !q || q[1] < 0 || q[1] > 105;        // still parked outside the pitch
        p.join = f.id; delete p.leave;
        d.kfs.forEach((x, j) => {
          x.hidden = (x.hidden || []).filter((h) => h !== id); if (!x.hidden.length) delete x.hidden;
          if (j > sel && off(x[k][exactIndex])) x[k][exactIndex] = [...spot];
        });
        f[k][exactIndex] = spot;
        f.manual = { modified: true, source: 'manual' };
      });
      setSe(id); setMode('kf');
      setMsg(`${label} joins from this keyframe. Click the pitch to place him, then move him in the next keyframes.`);
      return;
    }

    if (P.length >= 26) {
      return setMsg('Max 26 players per team.');
    }

    upd((d) => {
      const fld = d.kfs[sel].field;
      const up = (fld === 'away') !== !!d.kfs[sel].sw;

      const n =
        Math.max(
          0,
          ...d.teams[k].players.map((p) => +p.n || 0)
        ) + 1;

      const q = [
        10 + ((d.teams[k].players.length * 13) % 48),
        fld === 'full' ? 6 : up ? 55 : 50
      ];

      d.teams[k].players.push({
        n,
        name: '',
        role: 'MID',
        join: d.kfs[sel].id
      });

      d.kfs.forEach((f) => f[k].push([...q]));
    });

    setSe(k + P.length);
    setMode('kf');

    setMsg(
      `New ${k} player joins at keyframe ${sel + 1}. Click the pitch to place him, then move him in the next keyframes.`
    );
  };

  const leavePitch = (id) => {
    const k = id[0], i = +id.slice(1), p0 = D.teams[k].players[i], f0 = D.kfs[sel];
    if (!p0) return;
    if (!(presence(D, p0, f0.t, true) > 0)) return setMsg('He is not on the pitch in this keyframe.');
    if (sel === 0 && p0.join == null) return setMsg('He is on the pitch from the start. Pick a later keyframe to remove him from there, or use Delete player to remove him completely.');
    upd((d) => {
      const p = d.teams[k].players[i], f = d.kfs[sel];
      if (p.join === f.id) p.join = 'never'; else p.leave = f.id;   // added here -> back to the bench; otherwise he leaves from here
      d.kfs.forEach((x, j) => { if (j >= sel && x.hold === id) { x.ball = bAt(d, x); x.hold = null; } }); // the ball is let go
    });
    setSe(null);
    setMsg(`${p0.name || '#' + p0.n} is removed from the pitch from this keyframe.`);
  };

  const setPresetPlayerVisibility = (id, visible) => {
    const team = id?.[0], index = Number(id?.slice(1)), player = D.teams[team]?.players[index];
    if (!player || !D.kfs[sel]?.preset) return;
    upd((d) => {
      const frame = d.kfs[sel];
      const hidden = new Set(frame.hidden || []);
      const visiblePlayers = new Set(frame.visiblePlayers || []);
      if (visible) {
        hidden.delete(id);
        const inactive = presence(D, player, frame.t, true) <= 0;
        if (inactive) visiblePlayers.add(id);
        const position = frame[team][index];
        if (inactive || !position || position[0] < 0 || position[0] > 68 || position[1] < 0 || position[1] > 105) {
          const ball = bAt(d, frame);
          let y = ball[1] + (ball[1] > 52.5 ? -6 : 6);
          if (frame.field !== 'full') {
            const attacksUp = (frame.field === 'away') !== !!frame.sw;
            y = attacksUp ? Math.max(y, 56) : Math.min(y, 49);
          }
          frame[team][index] = [cl(ball[0] + 7, 6, 62), cl(y, 4, 101)];
        }
      } else {
        hidden.add(id);
        visiblePlayers.delete(id);
        if (frame.hold === id) {
          frame.ball = bAt(d, frame);
          frame.hold = null;
        }
      }
      frame.hidden = [...hidden];
      if (visiblePlayers.size) frame.visiblePlayers = [...visiblePlayers];
      else delete frame.visiblePlayers;
      frame.manual = { ...(frame.manual || {}), modified: true, source: 'manual' };
    });
    setMsg(`${player.name || `#${player.n}`} ${visible ? 'added to' : 'removed from'} this preset keyframe only.`);
  };

  const setPlayerRole = (team, index, selection) => {
    const current = D.teams[team]?.players[index];
    if (!current) return;
    const nextRole = selection === 'auto' ? current.autoRole || current.role || 'MID' : selection;
    const wasGoalkeeper = current.role === 'GK';
    const isOnPitch = presence(D, current, D.kfs[sel]?.t || 0, true) > 0;
    const moveToRoleDepth = (frame, playerIndex, role) => {
      const position = frame[team]?.[playerIndex];
      if (!position || position[0] < 0 || position[0] > 68 || position[1] < 0 || position[1] > 105) return;
      const depth = role === 'GK' ? GOALKEEPER_DEPTH_M : role === 'DEF' ? 28 : role === 'FWD' ? 76 : 52.5;
      if (role === 'GK') position[0] = 34;
      position[1] = yAtDepth(team, depth, !!frame.sw);
    };
    upd((d) => {
      const player = d.teams[team].players[index];
      if (!player.autoRole) player.autoRole = player.role || 'MID';
      if (nextRole === 'GK' && selection !== 'auto' && isOnPitch) {
        d.teams[team].players.forEach((other, otherIndex) => {
          if (otherIndex === index || other.role !== 'GK' ||
            presence(D, other, D.kfs[sel]?.t || 0, true) <= 0) return;
          other.role = 'DEF';
          other.roleLocked = false;
          d.kfs.forEach((frame) => moveToRoleDepth(frame, otherIndex, 'DEF'));
        });
      }
      player.role = nextRole;
      player.roleLocked = selection !== 'auto';
      if (nextRole === 'GK' || wasGoalkeeper) {
        d.kfs.forEach((frame) => moveToRoleDepth(frame, index, nextRole));
      }
      if (selection === 'auto' && wasGoalkeeper && nextRole !== 'GK') {
        const automaticKeeper = d.teams[team].players.findIndex((other, otherIndex) =>
          otherIndex !== index && other.autoRole === 'GK' && !other.roleLocked &&
          presence(D, other, D.kfs[sel]?.t || 0, true) > 0
        );
        if (automaticKeeper >= 0) {
          d.teams[team].players[automaticKeeper].role = 'GK';
          d.kfs.forEach((frame) => moveToRoleDepth(frame, automaticKeeper, 'GK'));
        }
      }
    });
    const label = current.name || `#${current.n}`;
    setMsg(selection === 'auto'
      ? `${label} restored to the automatically inferred ${nextRole} role.`
      : `${label} locked as ${nextRole === 'GK' ? 'goalkeeper' : nextRole === 'DEF' ? 'defender' : nextRole === 'MID' ? 'midfielder' : 'forward'}.`);
  };

  const importMatch = (nd) => {
    if (
      !confirm(
        `Replace the current project with ${nd.teams.A.name} v ${nd.teams.B.name}?`
      )
    ) {
      return;
    }

    nd.subFix = 2;
    nd.schemaVersion = 2;
    const narration = D.pendingNarration;
    const merged = mergeNarration(nd, narration || { version: 2, narration: [] });
    merged.pendingNarration = null;
    setD(merged);
    setSel(0);
    setSe(null);
    setMode('kf');

    setMsg(
      `Imported ${merged.teams.A.name} v ${merged.teams.B.name}: real lineups, subs, goals and cards. Press Play for the draft, then refine it. In-play stats are estimates; the full-time numbers are real.${merged.narrationWarnings?.length ? ` Narration has ${merged.narrationWarnings.length} warning(s); see Import.` : ''}`
    );
  };

  const mergeCurrentNarration = (narration) => {
    if (!D.match) return setMsg('Import a match before merging narration.');
    const merged = mergeNarration(D, narration);
    setD(merged);
    setSel(0);
    setMode('kf');
    setMsg(`Narration merged: ${merged.narration.length} event(s). Review the Narration check in Import.${merged.narrationWarnings.length ? ` ${merged.narrationWarnings.length} warning(s).` : ''}`);
  };

  const insertPreset = (presetId, side, params) => {
    const anchor = D.kfs[sel];
    const sw = !!anchor.sw;
    const field = side === 'A' ? 'away' : 'home';
    const group = `manual-${presetId}-${Date.now()}`;
    const built = buildPreset(presetId, {
      side, sw, field, minute: anchor.minute, startT: anchor.t, nextId: newId(D),
      group,
      teams: D.teams,
      positions: { A: anchor.A, B: anchor.B },
      score: anchor.score,
      stats: anchor.stats,
      manualPlayers: anchor.manual?.players || []
    }, params);
    if (!built.length) return setMsg(built.warnings.join(' '));
    const added = built.map((frame, index) => ({
      ...frame,
      id: newId(D) + index,
      manual: { modified: false, source: 'preset' },
      generated: { source: 'preset' }
    }));
    const duration = added.at(-1).t - anchor.t;
    const next = structuredClone(D);
    next.kfs.splice(sel + 1, 0, ...added);
    for (let i = sel + 1 + added.length; i < next.kfs.length; i++) {
      next.kfs[i].t = +(next.kfs[i].t + duration).toFixed(2);
    }
    const budgetWarnings = D.meta?.autoFitPresetInsert !== true
      ? []
      : allocateReplayBudget(next);
    setD(next);
    setSel(sel + added.length);
    setMode('kf');
    const messages = [...built.warnings, ...budgetWarnings];
    setMsg(`Inserted ${presetId} preset (${added.length} keyframes).${messages.length ? ` ${messages.join(' ')}` : ''}`);
  };

  const regeneratePreset = (group, editedParams) => {
    const oldFrames = D.kfs.filter((frame) => frame.preset?.group === group);
    if (!oldFrames.length) return setMsg('The selected preset group no longer exists.');
    if (oldFrames.some((frame) => frame.manual?.modified) &&
      !window.confirm('This preset group contains manual edits. Regenerate and replace those edits?')) return;
    const firstIndex = D.kfs.findIndex((frame) => frame.preset?.group === group);
    const anchor = D.kfs[Math.max(0, firstIndex - 1)];
    const first = oldFrames[0];
    const side = first.goalFor || first.actor?.[0] || first.hold?.[0] || 'A';
    const apiGoal = oldFrames.find((frame) => frame.goalFor);
    const params = { ...(editedParams || first.preset.params || {}) };
    if (apiGoal) params.outcome = 'goal';
    const built = buildPreset(first.preset.id, {
      side, sw: !!first.sw, field: side === 'A' ? 'away' : 'home', minute: first.minute,
      startT: anchor.t, nextId: newId(D), group, teams: D.teams,
      positions: { A: anchor.A, B: anchor.B },
      score: anchor.score,
      stats: anchor.stats,
      manualPlayers: anchor.manual?.players || []
    }, params);
    if (!built.length) return setMsg(built.warnings.join(' '));
    const oldDuration = oldFrames.at(-1).t - anchor.t;
    const added = built.map((frame, index) => ({
      ...frame,
      id: oldFrames[index]?.id ?? newId(D) + index,
      manual: { modified: false, source: 'preset' },
      generated: { source: 'preset' }
    }));
    if (apiGoal) {
      const last = added.at(-1);
      last.goalFor = apiGoal.goalFor;
      last.og = apiGoal.og;
      last.pen = apiGoal.pen;
      last.ev = apiGoal.ev;
      last.evId = apiGoal.evId;
      last.actor = apiGoal.actor;
      last.score = structuredClone(apiGoal.score);
      last.stats = structuredClone(apiGoal.stats);
      last.comment = structuredClone(apiGoal.comment);
      last.ball = structuredClone(apiGoal.ball);
    }
    const next = structuredClone(D);
    const indexes = next.kfs.map((frame, index) => frame.preset?.group === group ? index : -1).filter((index) => index >= 0);
    const start = indexes[0], count = indexes.length;
    next.kfs.splice(start, count, ...added);
    const delta = added.at(-1).t - anchor.t - oldDuration;
    for (let i = start + added.length; i < next.kfs.length; i++) next.kfs[i].t = +(next.kfs[i].t + delta).toFixed(2);
    const budgetWarnings = D.meta?.autoFitPresetInsert === true
      ? allocateReplayBudget(next)
      : [];
    setD(next);
    setMsg(`Regenerated preset group.${[...built.warnings, ...budgetWarnings].length ? ` ${[...built.warnings, ...budgetWarnings].join(' ')}` : ''}`);
  };

  const detachPreset = (group) => {
    upd((d) => d.kfs.forEach((frame) => {
      if (frame.preset?.group === group) delete frame.preset;
    }));
    setMsg('Preset detached; keyframes are now independent.');
  };

  const resimulate = () => {
    if (!D.source) return setMsg('Re-simulation requires an imported match with saved API source data.');
    const manualGroups = [...new Set(D.kfs.filter((frame) => frame.preset && frame.manual?.modified).map((frame) => frame.preset.group))];
    const keepManual = manualGroups.length > 0 &&
      window.confirm(`${manualGroups.length} preset group(s) contain manual edits. Keep those groups? Choose Cancel to regenerate them.`);
    const source = structuredClone(D.source);
    const roleOverrides = { A: {}, B: {} };
    ['A', 'B'].forEach((team) => D.teams[team].players.forEach((player, index) => {
      if (player.roleLocked) roleOverrides[team][index] = player.role;
    }));
    const fresh = buildMatch(source.fx, source.lineups, source.events, source.stats, roleOverrides, {
      initialSequenceSeconds: D.meta?.initialSequenceSeconds ?? 3
    });
    fresh.source = source;
    fresh.meta = { ...fresh.meta, ...D.meta };
    ['A', 'B'].forEach((team) => {
      fresh.teams[team].badge = D.teams[team].badge;
      fresh.teams[team].players.forEach((player, index) => {
        const old = D.teams[team].players[index];
        if (old) ['photo', 'size', 'zoom', 'x', 'y'].forEach((key) => {
          if (old[key] !== undefined) player[key] = old[key];
        });
      });
    });
    let next = mergeNarration(fresh, D.narrationDocument || { version: 2, narration: D.narration || [] });
    if (keepManual) {
      manualGroups.forEach((group) => {
        const oldFrames = D.kfs.filter((frame) => frame.preset?.group === group);
        const existing = next.kfs.map((frame, index) => frame.preset?.group === group ? index : -1).filter((index) => index >= 0);
        if (!existing.length) {
          const minute = Number(oldFrames[0]?.minute || 0);
          const insertion = next.kfs.findIndex((frame) => Number(frame.minute || 0) >= minute);
          const at = insertion < 0 ? next.kfs.length : insertion;
          const previousTime = next.kfs[at - 1]?.t ?? 0;
          const timeShift = previousTime + 0.1 - oldFrames[0].t;
          const restored = oldFrames.map((frame) => ({
            ...structuredClone(frame),
            t: +(frame.t + timeShift).toFixed(2)
          }));
          const usedIds = new Set(next.kfs.map((frame) => frame.id));
          let id = newId(next);
          restored.forEach((frame) => {
            if (usedIds.has(frame.id)) frame.id = id++;
            usedIds.add(frame.id);
          });
          const resumeAt = next.kfs[at]?.t;
          next.kfs.splice(at, 0, ...restored);
          if (resumeAt != null) {
            const delta = Math.max(0, restored.at(-1).t + 0.1 - resumeAt);
            for (let cursor = at + restored.length; cursor < next.kfs.length; cursor++) {
              next.kfs[cursor].t = +(next.kfs[cursor].t + delta).toFixed(2);
            }
          }
          return;
        }
        const start = existing[0], count = existing.length;
        next.kfs.splice(start, count, ...oldFrames.map((frame) => structuredClone(frame)));
      });
      next.kfs.sort((a, b) => a.t - b.t);
      if (D.meta?.autoFitOnResimulate !== false) allocateReplayBudget(next);
    }
    setD(next);
    setSel(0);
    setMode('kf');
    setMsg(`Match re-simulated from API data.${keepManual ? ` Kept ${manualGroups.length} manually edited preset group(s).` : ''}${next.narrationWarnings?.length ? ` ${next.narrationWarnings.length} warning(s); see Import.` : ''}`);
  };

  const setField = (f) => {
    upd((d) => {
      const old = d.kfs[sel].field;

      for (
        let j = sel;
        j < d.kfs.length && d.kfs[j].field === old;
        j++
      ) {
        d.kfs[j].field = f;
        d.kfs[j].manual = { ...(d.kfs[j].manual || {}), modified: true, source: 'manual' };
      }
    });

    setMsg(
      f === 'home'
        ? 'Home field = the half where the Home team defends. Players standing in the other half are hidden: move them into view.'
        : f === 'away'
          ? 'Away field = the half where the Away team defends. Players standing in the other half are hidden: move them into view.'
          : 'Full pitch shown.'
    );
  };

  const attach = (id) => {
    upd((d) => {
      const k = d.kfs[sel];

      if (id) {
        k.hold = id;
      } else {
        k.ball = bAt(d, k);
        k.hold = null;
      }
    });

    if (id) {
      setSe(id);
      setMsg(`Ball is now with ${id}. Click the ball again to detach it.`);
    } else {
      setMsg('Ball detached.');
    }
  };

  return (
    <div id="app">
      <aside className="controls-panel">
        <h1>PeakKick Replay Studio</h1>

        <div className="header-actions">
          <button
            className="pri"
            onClick={playing ? stop : () => play()}
          >
            {playing ? '■ Stop' : '▶ Play'}
          </button>

          <button onClick={record}>● Record .webm</button>

          <button className="dng" onClick={reset}>
            Reset all
          </button>

          <button onClick={loadDemo}>Load demo</button>
        </div>
        <span className="hint status-line">{msg}</span>
      </aside>

      <main className="board-column">
        <Board
          {...{
            D,
            sel,
            se,
            mode,
            scrubT,
            pb,
            ph,
            cv,
            onEnd
          }}
          onSelect={(id) => {
            setSe(id);
            if (presetPickSlot && id && id !== 'ball') {
              if (id[0] !== presetPickSlot.team) {
                setMsg(`Pick a ${presetPickSlot.team === 'A' ? 'Home' : 'Away'} player for this preset slot.`);
              } else {
                setPresetPicked({ slot: presetPickSlot.slot, id, selectedAt: Date.now() });
                setPresetPickSlot(null);
              }
            }
          }}
          onMove={move}
          onAttach={attach}
          onMsg={setMsg}
        />
      </main>

      <SidePanel
        D={D}
        upd={upd}
        sel={sel}
        se={se}
        setSe={setSe}
        setMsg={setMsg}
        delPlayer={delPlayer}
        onField={setField}
        onImport={importMatch}
        onNarration={(n) => {
          upd((d) => {
            d.pendingNarration = structuredClone(n);
            d.narration = n.narration || [];
            d.narrationDocument = structuredClone(n);
            d.schemaVersion = 2;
          });
        }}
        onMergeNarration={mergeCurrentNarration}
        onResimulate={resimulate}
        onInsertPreset={insertPreset}
        onRegeneratePreset={regeneratePreset}
        onDetachPreset={detachPreset}
        onKeyframePlayerVisibility={setPresetPlayerVisibility}
        onAttach={attach}
        onPresetPickMode={setPresetPickSlot}
        presetPickMode={presetPickSlot}
        presetPicked={presetPicked}
        onSelectKeyframe={pick}
        onJoin={join}
        onLeave={leavePitch}
        onRoleChange={setPlayerRole}
      />

      <Timeline
        D={D}
        sel={sel}
        se={se}
        mode={mode}
        tot={tot}
        maxSeconds={MAX_SECONDS}
        phRef={ph}
        onSel={pick}
        onTime={setTime}
        onField={setField}
        onScrub={(t) => {
          if (!pb.current.on) {
            setMode('scrub');
            setScrubT(t);
          }
        }}
        onAdd={add}
        onCopyToNext={copyToNext}
        onFit={fitToLimit}
        onDel={del}
        onAttach={attach}
        onJoin={join}
        onLeave={leavePitch}
        onKeyframePlayerVisibility={setPresetPlayerVisibility}
      />
    </div>
  );
}
