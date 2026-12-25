
import { useEffect, useRef, useState } from 'react';
import { normalizeProjectMeta } from './projectMeta.js';
import Board from './Board.jsx';
import Timeline from './Timeline.jsx';
import SidePanel from './SidePanel.jsx';
import { demo, mk, bAt, cl, copyKeyframeState, presence, updateManualMovementPaths, W, H, isVisibleAt } from './engine.js';
import {
  createEmptyKeyframe,
  enforceProjectFormations,
  ensureFormationResetKeyframes,
  ensureMovementMeta,
  ensureRoles,
  firstVacantFormationSlot,
  insertFormationResetFrame,
  positionForFormationSlot,
  repairSubs,
  setTeamFormation
} from './simulation.js';
import { buildPreset } from './presets.js';
import {
  fieldForAttacker,
  frameSw,
  goalBallPoint,
  mirrorPoint,
  normalizeSecondHalfFrames,
  setFrameOrientation,
  sideDefendingHalf,
  yAtDepth
} from './orientation.js';
import { createCuePlayer, getAudio, normalizeSoundSettings } from './sound.js';
import { normalizeVisualSettings } from './visualEffects.js';
import { normalizeOverlaySettings } from './overlays/overlaySettings.js';
import { generateMatch, regenerateDirectorMoment } from './ai/pipeline.js';
import { buildMatchContext } from './ai/context.js';
import { callOpenAI } from './ai/openaiClient.js';
import { PresetSwapSchema } from './ai/schemas.js';
import { chunkPrompt, SYSTEM_PROMPT } from './ai/prompts.js';
import { swapPreset } from './ai/presetSwap.js';
import { applyMovementEngine } from './movementEngine.js';
import { auditProject } from './simulationAudit.js';
import matchRules, { describePlayerRule } from './rules/matchRules.js';
import { deleteProject, loadProject, saveProject } from './projectStorage.js';
import { fitProjectTo60 } from './timelineEngine.js';
import { getPresentationDuration, matchTimeToPresentationTime } from './overlays/presentationClock.js';
import { buildManualOpeningSequence } from './openingSequence.js';
import {loadLogo} from './overlays/logo.js';
import { applyPresetDurations, setPresetDuration } from './presetTiming.js';
import { loadClips } from './overlays/tvScreen.js';
import { removePreset } from './presetDelete.js';
import { applyPresetPlayers } from './presetPlayers.js';
import { clipId } from './overlays/tvWindows.js';
import { deleteVideo } from './videoStore.js';
import { applyCelebration, applyAllCelebrations, removeCelebration } from './presetCelebration.js';

const newId = (d) => Math.max(0, ...d.kfs.map((k) => k.id ?? 0)) + 1;

const viewRange = (field) =>
  field === 'home' ? [0, 52.5] : field === 'away' ? [52.5, 105] : [0, 105];

const inCamera = (frame, q) => {
  const [low, high] = viewRange(frame.field);
  return !!q && q[0] >= 0 && q[0] <= 68 && Math.abs(q[0] - 65.5) > 0.01 && q[1] >= low && q[1] <= high;
};

// A free spot in the middle of what the camera shows, away from players and the ball.
function centreSpot(d, frame, id) {
  const [low, high] = viewRange(frame.field);
  const middle = (low + high) / 2;
  const taken = [bAt(d, frame)];
  ['A', 'B'].forEach((team) => d.teams[team].players.forEach((_, i) => {
    if (team + i !== id && isVisibleAt(d, team + i, frame.t, frame)) taken.push(frame[team][i]);
  }));
  for (const dy of [0, -5, 5, -10, 10]) {
    for (const dx of [0, -5, 5, -10, 10, -15, 15]) {
      const spot = [34 + dx, middle + dy];
      if (taken.every((q) => !q || Math.hypot(q[0] - spot[0], q[1] - spot[1]) >= 4)) return spot;
    }
  }
  return [34, middle];
}

// "spawned" marks a position that still follows the player's earlier placement.
function placeAdded(frame, id, spot) {
  frame[id[0]][Number(id.slice(1))] = [...spot];
  frame.spawned = { ...frame.spawned, [id]: true };
  frame.manual = {
    ...(frame.manual || {}),
    modified: true,
    source: 'manual',
    players: [...new Set([...(frame.manual?.players || []), id])]
  };
}

function followAdded(d, from, id, q) {
  const start = d.kfs[from];
  if (start.spawned) delete start.spawned[id];
  for (let i = from + 1; i < d.kfs.length && d.kfs[i].spawned?.[id]; i++) {
    d.kfs[i][id[0]][Number(id.slice(1))] =
      frameSw(d.kfs[i]) === frameSw(start) ? [...q] : mirrorPoint(q);
  }
}

export default function App() {
  const [storageReady, setStorageReady] = useState(false);
  const [D, setD] = useState(() => {
    const d = ensureRoles(demo());
    d.schemaVersion = 4;
    d.meta = normalizeProjectMeta(d.meta);
    d.meta.fieldSemantics = 2;
    d.narration = [];
    d.pendingNarration = null;
    d.meta.sound = normalizeSoundSettings(d.meta);
    d.meta.visual = normalizeVisualSettings(d.meta);
    d.meta.overlays = normalizeOverlaySettings(d.meta);
    d.meta.initialPassCount = d.meta.initialPassCount ?? 3;
    d.meta.initialSequenceSeconds = cl(d.meta.initialSequenceSeconds ?? 3, d.meta.initialPassCount * 0.6, 15);
    d.meta.idleSequenceSeconds = d.meta.idleSequenceSeconds ?? 3;
    d.meta.idleForwardBlend = d.meta.idleForwardBlend ?? 0.65;
    delete d.meta.motion;
    delete d.meta.idleMinimumShareSeconds;
    delete d.meta.autoFitOnSimulate;
    return d;
  });

  const [sel, setSel] = useState(0);
  const [se, setSe] = useState('ball');
  const [mode, setMode] = useState('kf');
  const [scrubT, setScrubT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [presetPickSlot, setPresetPickSlot] = useState(null);
  const [presetPicked, setPresetPicked] = useState(null);
  const [pendingPlacement, setPendingPlacement] = useState(null);
  const [swapOnlyThis, setSwapOnlyThis] = useState(false);

  const [msg, setMsg] = useState(
    'Click a dot, then click the pitch to move it. To give the ball to a player: click the ball, then click the player. Right-click or Esc deselects.'
  );
  const [aiProgress, setAiProgress] = useState(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [previousRun, setPreviousRun] = useState(null);
  const [fitUndo, setFitUndo] = useState(null);
  const aiAbort = useRef(null);

  const cv = useRef();
  const ph = useRef();
  const pb = useRef({ on: false, t0: 0, hold: 0, cb: null });
  const playGeneration = useRef(0);

  const tot = getPresentationDuration(D);

  useEffect(() => {
    let active = true;
    loadProject().then(({ project, migrated, warning }) => {
      if (!active) return;
      if (project) {
        project.schemaVersion = project.schemaVersion || 4;
        if (project.meta?.fieldSemantics !== 2) {
          project.kfs = (project.kfs || []).map((frame) => {
            if (frame.sw !== true || !['home', 'away'].includes(frame.field)) return frame;
            return { ...frame, field: frame.field === 'home' ? 'away' : 'home' };
          });
        }
        project.kfs = normalizeSecondHalfFrames(project.kfs || []);
        project.kfs = (project.kfs || []).map((frame) => {
          const clean = { ...frame };
          delete clean.showBallTrail;
          return clean;
        });
        project.narration = project.narration || [];
        project.pendingNarration = project.pendingNarration || null;
        project.meta = normalizeProjectMeta(project.meta);
        project.meta.fieldSemantics = 2;
        project.meta.sound = normalizeSoundSettings(project.meta);
        project.meta.visual = normalizeVisualSettings(project.meta);
        project.meta.overlays = normalizeOverlaySettings(project.meta);
        project.meta.replayLimit = project.meta.replayLimit || { enabled: false, seconds: 60 };
        project.meta.initialPassCount = cl(Math.round(Number.isFinite(+project.meta.initialPassCount)
          ? project.meta.initialPassCount : 3), 3, 7);
        project.meta.initialSequenceSeconds = cl(
          Number.isFinite(+project.meta.initialSequenceSeconds) ? project.meta.initialSequenceSeconds : 3,
          project.meta.initialPassCount * 0.6, 15
        );
        if (project.source?.lineups && project.meta.formationLayoutVersion !== 1) {
          enforceProjectFormations(project, {
            markManual: false,
            preserveEventPlayers: true,
            preserveManualPlayers: true
          });
        }
        if (project.narrationDocument?.version === 2) project.narrationDocument.version = 3;
        repairSubs(project);
        if (project.meta.celebrationVersion !== 2) {
          applyAllCelebrations(project);
          project.meta.celebrationVersion = 2;
        }
        setD(project);
      }
      if (migrated) setMsg('Project migrated from localStorage to IndexedDB.');
      else if (warning) setMsg(`IndexedDB unavailable: ${warning}`);
    }).catch((error) => {
      if (active) setMsg(`Could not load saved project: ${error.message}`);
    }).finally(() => {
      if (active) setStorageReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setPendingPlacement(null);
  }, [sel]);

  useEffect(() => {
    // Esc = deselect, Delete = remove the selected player
    const h = (e) => {
      if (e.target.matches('input,textarea,select')) return;

      if (e.key === 'Escape') {
        setSe(null);
        setPendingPlacement(null);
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
    if (!storageReady) return undefined;
    let cancelled = false;
    saveProject(D).catch((error) => {
      if (!cancelled) setMsg(`Project save failed: ${error.message}`);
    });
    return () => { cancelled = true; };
  }, [D, storageReady]);

  useEffect(() => { loadLogo(D.meta.overlays.channelLogo); }, [D.meta.overlays.channelLogo]);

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

  const play = async (cb) => {
    const generation = ++playGeneration.current;
    pb.current.sfx?.stop();
    const sfx = D.meta.sound.enabled
      ? createCuePlayer(D, D.meta.sound)
      : null;
    pb.current = { on: false, t0: 0, hold: 0, cb: cb || null, sfx };
    try {
      await loadClips(D);
      if (sfx) await sfx.start();
    } catch (error) {
      setMsg(`Sound could not start: ${error.message}`);
    }
    if (generation !== playGeneration.current) {
      sfx?.stop();
      return;
    }
    pb.current = {
      on: true,
      t0: performance.now(),
      hold: 0,
      cb: cb || null,
      sfx
    };

    setPlaying(true);
  };

  const stop = () => {
    playGeneration.current++;
    pb.current.sfx?.stop();
    pb.current.on = false;
    pb.current.cb = null;
    setPlaying(false);
  };

  const onEnd = () => {
    pb.current.sfx?.stop();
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
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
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
    if (D.meta.sound.enabled) {
      try {
        getAudio().recDest.stream.getAudioTracks().forEach((audioTrack) => stream.addTrack(audioTrack));
      } catch (error) {
        setMsg(`Recording video only; audio unavailable: ${error.message}`);
      }
    }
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
    loadClips(D).then(() => {
      r.start();
      setMode('kf');
      play(() => setTimeout(() => r.stop(), 400));
    });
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
        i < k.length - 1 ? k[i + 1].t - 0.1 : Infinity
      );
      k[i].manual = { ...(k[i].manual || {}), modified: true, source: 'manual' };
    });

  const setTimes = (updates) => {
    if (!updates?.length) return;
    upd((d) => {
      const k = d.kfs;
      const indices = [...new Set(updates.map(({ i }) => i))]
        .filter((index) => index > 0 && index < k.length)
        .sort((left, right) => left - right);
      if (!indices.length) return;

      const movable = new Set(indices);
      const firstUpdate = updates.find(({ i }) => i === indices[0]);
      const requestedDelta = Math.round((firstUpdate.t - k[indices[0]].t) * 10) / 10;
      let minimumDelta = -Infinity;
      let maximumDelta = Infinity;
      indices.forEach((index) => {
        if (!movable.has(index - 1)) {
          minimumDelta = Math.max(minimumDelta, k[index - 1].t + 0.1 - k[index].t);
        }
        if (!movable.has(index + 1)) {
          maximumDelta = Math.min(maximumDelta,
            index + 1 < k.length ? k[index + 1].t - 0.1 - k[index].t : Infinity);
        }
      });
      if (minimumDelta > maximumDelta) return;

      const delta = cl(requestedDelta, minimumDelta, maximumDelta);
      indices.forEach((index) => {
        k[index].t = +(k[index].t + delta).toFixed(2);
        k[index].manual = { ...(k[index].manual || {}), modified: true, source: 'manual' };
      });
    });
  };

  const resizePreset = (group, seconds) => {
    const result = setPresetDuration(structuredClone(D), group, seconds);
    if (!result) return;
    upd((d) => { setPresetDuration(d, group, seconds); });
    setMsg(`Preset length is now ${result.duration.toFixed(1)} s.${result.tooFast
      ? ` ${result.tooFast} player(s) now move faster than their top speed.` : ''}`);
  };

  const add = (kind = 'empty') => {
    const c = D.kfs[sel];
    const n = D.kfs[sel + 1];

    const t =
      Math.round((n ? (c.t + n.t) / 2 : c.t + 1) * 10) / 10;

    if (n && (t <= c.t || t >= n.t)) {
      return setMsg('No room here. Drag markers apart first.');
    }
    upd((d) => {
      if (kind === 'reset') {
        insertFormationResetFrame(d, sel, { id: newId(d), t });
      } else {
        const empty = createEmptyKeyframe(d.kfs[sel], d.teams, newId(d), t);
        d.kfs.splice(sel + 1, 0, empty);
      }
    });

    setSel(sel + 1);
    setMode('kf');
  };

  const copyToNext = () => {
    if (sel >= D.kfs.length - 1) return setMsg('There is no next keyframe to copy into.');
    upd((d) => {
      const destination = d.kfs[sel + 1];
      const isPlaceholder = destination.empty || destination.reset;
      const copied = copyKeyframeState(d.kfs[sel], destination);
      delete copied.empty;
      delete copied.reset;
      if (isPlaceholder) {
        copied.comment = { type: 'info', text: '' };
        copied.generated = { source: 'manual' };
      }
      d.kfs[sel + 1] = copied;
    });
    setSel(sel + 1);
    setMode('kf');
    setMsg('Player and ball positions copied to the next keyframe. Its time and event details were preserved.');
  };

  const copyPrevious = () => {
    if (sel === 0) return setMsg('There is no previous keyframe to copy.');
    upd((d) => {
      const destination = d.kfs[sel];
      const isPlaceholder = destination.empty || destination.reset;
      const copied = copyKeyframeState(d.kfs[sel - 1], destination);
      delete copied.empty;
      delete copied.reset;
      if (isPlaceholder) {
        copied.comment = { type: 'info', text: '' };
        copied.generated = { source: 'manual' };
      }
      d.kfs[sel] = copied;
    });
    setMode('kf');
    setMsg('Previous player and ball positions copied into this keyframe.');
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
        'Reset all? This will permanently clear both teams and all players, team names and colors, badges and photos, every keyframe, events, match and narration data, preset groups, imported stats, and the saved local project. Sound and visual settings and uploaded sound files will be kept.'
      )
    ) {
      return;
    }
    const resetMeta = normalizeProjectMeta({
      showNames: true,
      fit: 'stretch',
      bigLabel: 'Corners',
      fieldSemantics: 2,
      initialSequenceSeconds: 3,
      initialPassCount: 3,
      idleSequenceSeconds: 3,
      idleForwardBlend: 0.65,
      simulationFrameVisibility: { firstHalfOpening: true, secondHalfOpening: true, goals: true, fittingIdle: true, eventIdle: true },
      sound: structuredClone(D.meta?.sound || normalizeSoundSettings({}))
    });
    resetMeta.visual = structuredClone(D.meta?.visual || normalizeVisualSettings(resetMeta));
    const empty = {
      schemaVersion: 4,
      meta: resetMeta,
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
    setD(empty);
    deleteProject().catch((error) => setMsg(`Reset storage failed: ${error.message}`));
    setSel(0);
    setSe('ball');
    setMode('kf');
    setMsg('Reset complete. The pitch is empty.');
  };

  const loadDemo = () => {
    if (confirm('Replace everything with the demo goal?')) {
      const next = demo();
      next.meta.visual = structuredClone(D.meta.visual || normalizeVisualSettings(next.meta));
      setD(next);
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
        updateManualMovementPaths(d, sel, id, q);
        followAdded(d, sel, id, q);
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
        if (f.spotlights) {
          const remappedSpotlights = {};
          Object.entries(f.spotlights).forEach(([playerId, setting]) => {
            if (playerId === id) return;
            const playerIndex = Number(playerId.slice(1));
            const nextId = playerId[0] === k
              ? playerIndex > i ? `${k}${playerIndex - 1}` : playerId
              : playerId;
            remappedSpotlights[nextId] = setting;
          });
          f.spotlights = remappedSpotlights;
          if (!Object.keys(f.spotlights).length) delete f.spotlights;
        }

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

  const join = (k, exactIndex, placement = 'formation') => {
    const P = D.teams[k].players;

    if (Number.isInteger(exactIndex) && P[exactIndex]) {
      const id = k + exactIndex, f0 = D.kfs[sel], label = P[exactIndex].name || '#' + P[exactIndex].n;
      if (isVisibleAt(D, id, f0.t, f0) && !inCamera(f0, f0[k][exactIndex])) {
        upd((d) => placeAdded(d.kfs[sel], id, centreSpot(d, d.kfs[sel], id)));
        setSe(id);
        setMode('kf');
        return setMsg(label + ' was outside this view and is now at the centre.');
      }
      if (presence(D, P[exactIndex], f0.t, true) > 0 && !f0.hidden?.includes(id)) {
        setSe(id);
        return setMsg(`${label} is already on the pitch in this keyframe. Click the pitch to move him.`);
      }
      upd((d) => {
        const p = d.teams[k].players[exactIndex], f = d.kfs[sel];
        p.join = f.id;
        delete p.leave;
        delete p.bench;
        const spot = centreSpot(d, f, id);
        d.kfs.forEach((frame, frameIndex) => {
          if (frameIndex < sel) return;
          frame.hidden = (frame.hidden || []).filter((other) => other !== id);
          if (!frame.hidden.length) delete frame.hidden;
          placeAdded(frame, id, frameSw(frame) === frameSw(f) ? spot : mirrorPoint(spot));
        });
      });
      setSe(id);
      setMode('kf');
      setPendingPlacement(placement === 'click' ? id : null);
      setMsg(label + ' added at the centre. Click the pitch to position him.');
      return;
    }


    if (P.length >= 26) {
      return setMsg('Max 26 players per team.');
    }

    upd((d) => {
      const n =
        Math.max(
          0,
          ...d.teams[k].players.map((p) => +p.n || 0)
        ) + 1;

      const formation = d.teams[k].formation || '4-3-3';
      const slot = firstVacantFormationSlot(d.teams[k].players, formation);
      d.teams[k].players.push({
        n,
        name: '',
        role: slot?.role || 'MID',
        autoRole: slot?.role || 'MID',
        ...(slot
          ? { row: slot.row, col: slot.col, grid: `${slot.row}:${slot.col}`, join: d.kfs[sel].id }
          : { bench: true, join: 'never' })
      });

      d.kfs.forEach((f) => f[k].push(
        slot ? positionForFormationSlot(slot, k, frameSw(f)) : [34, -6]
      ));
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
    if (visible) {
      const current = D.kfs[sel];
      setSe(id);
      setMode('kf');
      if (isVisibleAt(D, id, current.t, current) && inCamera(current, current[team][index])) {
        return setMsg('That player is already in view. Click the pitch to move him.');
      }
      upd((d) => {
        const anchor = d.kfs[sel];
        const spot = centreSpot(d, anchor, id);
        d.kfs.forEach((frame, i) => {
          if (i < sel || frame.preset?.group !== anchor.preset.group) return;
          if (i > sel && isVisibleAt(d, id, frame.t, frame) && inCamera(frame, frame[team][index])) return;
          frame.hidden = (frame.hidden || []).filter((other) => other !== id);
          if (presence(d, d.teams[team].players[index], frame.t, true) <= 0) {
            frame.visiblePlayers = [...new Set([...(frame.visiblePlayers || []), id])];
          }
          placeAdded(frame, id, frameSw(frame) === frameSw(anchor) ? spot : mirrorPoint(spot));
        });
      });
      return setMsg((player.name || '#' + player.n) + ' added at the centre. Click the pitch to position him.');
    }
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
            const attacksUp = frame.field === 'away';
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
      const depth = role === 'GK' ? 5.5 : role === 'DEF' ? 28 : role === 'FWD' ? 76 : 52.5;
      if (role === 'GK') position[0] = 34;
      position[1] = yAtDepth(team, depth, frameSw(frame));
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
    nd.schemaVersion = 4;
    nd.meta = nd.meta || {};
    nd.meta.sound = normalizeSoundSettings(D.meta);
    nd.meta.visual = normalizeVisualSettings(D.meta);
    nd.meta.initialPassCount = D.meta.initialPassCount ?? 3;
    nd.meta.initialSequenceSeconds = cl(D.meta.initialSequenceSeconds ?? 3, nd.meta.initialPassCount * 0.6, 15);
    nd.meta.idleSequenceSeconds = D.meta.idleSequenceSeconds ?? 3;
    nd.meta.idleForwardBlend = D.meta.idleForwardBlend ?? 0.65;
    nd.narration = D.pendingNarration?.narration || D.narration || [];
    nd.narrationDocument = D.pendingNarration || D.narrationDocument || { version: 3, narration: [] };
    nd.pendingNarration = null;
    nd.meta.tvClips = D.meta.tvClips || {};
    nd.meta.tvHeight = D.meta.tvHeight;
    setD(nd);
    setSel(0);
    setSe(null);
    setMode('kf');

    setMsg(
      `Imported ${nd.teams.A.name} v ${nd.teams.B.name}: lineups, events and stats are ready. Generate with AI to create the replay.`
    );
  };

  const mergeCurrentNarration = (narration) => {
    if (!D.match) return setMsg('Import a match before merging narration.');
    upd((d) => {
      d.narration = narration?.narration || [];
      d.narrationDocument = structuredClone(narration);
    });
    setMsg(`Narration saved as generation context (${narration?.narration?.length || 0} event(s)).`);
  };

  const generateWithAI = async () => {
    if (!D.source) return setMsg('Import a PitchAPI match before generating with AI.');
    const controller = new AbortController();
    aiAbort.current = controller;
    setAiGenerating(true);
    setAiProgress({ stage: 'preparing', current: 0, total: 3, phase: 'preparing' });
    setMsg('Generating match keyframes with AI…');
    try {
      const generated = await generateMatch(D, {
        ...D.meta?.ai,
        initialPassCount: D.meta?.initialPassCount,
        replayLimit: D.meta?.replayLimit,
        signal: controller.signal
      }, setAiProgress);
      setD(generated);
      setSel(0);
      setMode('kf');
      const source = generated.directorScripts?.source;
      const generationLabel = source === 'ai'
        ? 'AI match generated and cached locally.'
        : `${generated.directorScripts?.fallbackCount || 'Some'} moment(s) used the rule-based director.`;
      setMsg(`${generationLabel} ${generated.validationReport.length} validation issue(s) remain; see Behaviours & validation.`);
    } catch (error) {
      setMsg(error.name === 'AbortError' ? 'AI generation cancelled.' : error.message);
    } finally {
      aiAbort.current = null;
      setAiGenerating(false);
      setAiProgress(null);
    }
  };

  const cancelAIGeneration = () => aiAbort.current?.abort();

  const copyAIContext = () => {
    navigator.clipboard.writeText(JSON.stringify(buildMatchContext(D), null, 2))
      .then(() => setMsg('AI context copied.'))
      .catch((error) => setMsg(`Could not copy AI context: ${error.message}`));
  };

  const switchPresetType = async (group, presetId) => {
    try {
      const next = await swapPreset(removeCelebration(structuredClone(D), group), group, presetId, {
        generate: async ({ core, presetId: requestedPreset, frames }) => {
          const response = await callOpenAI({
            model: D.meta?.ai?.model || 'gpt-4.1-mini',
            maxRetries: D.meta?.ai?.maxRetries ?? 1,
            timeoutSec: D.meta?.ai?.timeoutSec ?? 90,
            schema: PresetSwapSchema,
            system: SYSTEM_PROMPT,
            prompt: chunkPrompt({
              kind: 'presetSwap',
              context: buildMatchContext(D),
              previousPositions: frames,
              detail: {
                core,
                presetId: requestedPreset,
                preserveEveryFrameIdAndTime: true,
                preserveMinuteSideGroupScorerOutcomeScoreAndApiFacts: true
              }
            })
          });
          return response.data;
        }
      });
      setD(applyCelebration(next, group));
      setMsg(`Preset group switched to ${presetId}; its timing and API facts were preserved.`);
    } catch (error) {
      try {
        const fallback = await swapPreset(removeCelebration(structuredClone(D), group), group, presetId);
        setD(applyCelebration(fallback, group));
        setMsg(`AI preset swap failed (${error.message}); switched with the offline preset builder. Preserved core and API facts remain unchanged.`);
      } catch (fallbackError) {
        setMsg(`Could not switch preset: ${fallbackError.message}`);
      }
    }
  };

  const insertPreset = (presetId, side, params) => {
    const anchor = D.kfs[sel];
    const sw = frameSw(anchor);
    const field = fieldForAttacker(side, sw);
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
    ['A', 'B'].forEach((team) => ['first', 'second'].forEach((half) => {
      setTeamFormation(
        next,
        team,
        half,
        next.teams[team].formation || '4-3-3',
        false,
        {
          fromFrameIndex: sel + 1,
          toFrameIndex: sel + added.length,
          markManual: false,
          preserveEventPlayers: true,
          preserveManualPlayers: true
        }
      );
    }));
    applyCelebration(next, group);
    ensureFormationResetKeyframes(next);
    const resetIndex = next.kfs.reduce(
      (last, frame, index) => frame.preset?.group === group ? index + 1 : last,
      -1
    );
    setD(next);
    setSel(resetIndex);
    setMode('kf');
    setMsg(`Inserted ${presetId} preset and a formation reset keyframe.${built.warnings.length ? ` ${built.warnings.join(' ')}` : ''}`);
  };

  const insertOpeningSequence = (options) => {
    try {
      const { frames, duration, participants } = buildManualOpeningSequence(D, {
        ...options,
        anchorIndex: sel,
        firstId: newId(D)
      });
      const next = structuredClone(D);
      next.kfs.splice(sel + 1, 0, ...frames);
      for (let index = sel + 1 + frames.length; index < next.kfs.length; index++) {
        next.kfs[index].t = +(next.kfs[index].t + duration).toFixed(3);
        const previous = next.kfs[index - 1];
        Object.entries(next.kfs[index].movements || {}).forEach(([id, movement]) => {
          if (movement.type === 'benchEntry' || movement.type === 'benchExit') return;
          movement.duration = +Math.max(0.05, next.kfs[index].t - previous.t).toFixed(3);
        });
      }
      applyMovementEngine(next, {
        dt: next.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
        seed: next.meta?.rules?.seed ?? matchRules.seed,
        trace: true
      });
      setD(next);
      setSel(sel + frames.length);
      setMode('kf');
      setMsg(`Inserted ${options.passCount} manual passes for ${participants.join(', ')} after keyframe ${sel + 1}.`);
    } catch (error) {
      setMsg(`Could not insert opening sequence: ${error.message}`);
    }
  };

  const regeneratePreset = (group, editedParams) => {
    const source = removeCelebration(structuredClone(D), group);
    const oldFrames = source.kfs.filter((frame) => frame.preset?.group === group);
    if (!oldFrames.length) return setMsg('The selected preset group no longer exists.');
    if (oldFrames.some((frame) => frame.manual?.modified) &&
      !window.confirm('This preset group contains manual edits. Regenerate and replace those edits?')) return;
    const firstIndex = source.kfs.findIndex((frame) => frame.preset?.group === group);
    const anchor = source.kfs[Math.max(0, firstIndex - 1)];
    const first = oldFrames[0];
    
    const target = source.kfs[sel]?.preset?.group === group ? source.kfs[sel] : first;
    const side = first.goalFor || first.actor?.[0] || first.hold?.[0] || 'A';
    const apiGoal = oldFrames.find((frame) => frame.goalFor);
    const params = { ...(editedParams || first.preset.params || {}) };
    if (apiGoal) params.outcome = 'goal';
    const targetSw = frameSw(target);
    const sourcePositions = frameSw(anchor) === targetSw
      ? { A: anchor.A, B: anchor.B }
      : { A: anchor.A.map(mirrorPoint), B: anchor.B.map(mirrorPoint) };
    const built = buildPreset(first.preset.id, {
      side, sw: targetSw, field: fieldForAttacker(side, targetSw), minute: target.minute,
      startT: anchor.t, nextId: newId(source), group, teams: source.teams,
      positions: sourcePositions,
      score: anchor.score,
      stats: anchor.stats,
      manualPlayers: anchor.manual?.players || []
    }, params);
    if (!built.length) return setMsg(built.warnings.join(' '));
    const oldDuration = oldFrames.at(-1).t - anchor.t;
    const added = built.map((frame, index) => ({
      ...frame,
      id: oldFrames[index]?.id ?? newId(source) + index,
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
      last.sw = targetSw;
      last.ball = goalBallPoint(apiGoal.goalFor, targetSw, apiGoal.ball?.[0] ?? 34);
    }
    const next = structuredClone(source);
    const indexes = next.kfs.map((frame, index) => frame.preset?.group === group ? index : -1).filter((index) => index >= 0);
    const start = indexes[0], count = indexes.length;
    next.kfs.splice(start, count, ...added);
    const delta = added.at(-1).t - anchor.t - oldDuration;
    for (let i = start + added.length; i < next.kfs.length; i++) next.kfs[i].t = +(next.kfs[i].t + delta).toFixed(2);
    ['A', 'B'].forEach((team) => ['first', 'second'].forEach((half) => {
      setTeamFormation(
        next,
        team,
        half,
        next.teams[team].formation || '4-3-3',
        false,
        {
          fromFrameIndex: start,
          toFrameIndex: start + added.length - 1,
          markManual: false,
          preserveEventPlayers: true,
          preserveManualPlayers: true
        }
      );
    }));
    applyCelebration(next, group);
    ensureFormationResetKeyframes(next);
    applyPresetDurations(next);
    setD(next);
    setMsg(`Regenerated preset group.${built.warnings.length ? ` ${built.warnings.join(' ')}` : ''}`);
  };

  const applyPresetCast = (group, ids) => {
    const next = structuredClone(D);
    const error = applyPresetPlayers(next, group, ids);
    if (error) return setMsg(error);
    setD(next);
    setMsg(`Preset updated with ${ids.length} players.`);
  };

  const detachPreset = (group) => {
    upd((d) => d.kfs.forEach((frame) => {
      if (frame.preset?.group === group) delete frame.preset;
    }));
    setMsg('Preset detached; keyframes are now independent.');
  };

  const deletePreset = (group) => {
    const next = structuredClone(D);
    const first = next.kfs.findIndex((frame) => frame.preset?.group === group);
    const hasGoal = next.kfs.some((frame) => frame.preset?.group === group && frame.goalFor);
    if (!window.confirm('Delete this preset, all its keyframes and its TV video?' +
      (hasGoal ? ' It contains a goal, which will no longer count on the scoreboard.' : ''))) return;
    const removed = removePreset(next, group);
    if (removed <= 0) return setMsg('Cannot delete: at least two keyframes must remain.');
    next.meta.deletedPresets = [...new Set([...(next.meta.deletedPresets || []), group])];
    const key = clipId(next, group);
    const clip = next.meta.tvClips?.[key];
    if (clip) {
      deleteVideo(clip.videoId).catch(() => {});
      delete next.meta.tvClips[key];
    }
    stop();
    setD(next);
    setSel(Math.max(0, Math.min(first - 1, next.kfs.length - 1)));
    setSe(null);
    setMode('kf');
    setMsg('Preset deleted (' + removed + ' keyframes).');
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
        ? 'Home field shows the physical bottom half of the pitch (Home background). It does not depend on which team defends there.'
        : f === 'away'
          ? 'Away field shows the physical top half of the pitch (Away background). It does not depend on which team defends there.'
          : 'Full pitch shown.'
    );
  };

  const swapSides = (index, onlyThis = false) => {
    const next = structuredClone(D);
    if (!next.kfs[index]) return;
    const start = index;
    let secondHalfStart = next.kfs.findIndex((frame) =>
      frame.ph === 'H2' || frame.half === 2 || frame.sl === '2H'
    );
    if (secondHalfStart < 0) {
      secondHalfStart = next.kfs.findIndex((frame) =>
        frame.ph !== 'HT' && Number(frame.minute) > 45
      );
    }
    const inSecondHalf = secondHalfStart >= 0 && index >= secondHalfStart;
    const isBoundary = (frame) => !inSecondHalf &&
      (frame.ph === 'HT' || frame.ph === 'H2');
    const end = onlyThis ? index + 1 : next.kfs.findIndex((frame, frameIndex) =>
      frameIndex > start && isBoundary(frame)
    );
    const stop = end < 0 ? next.kfs.length : end;
    const targetSw = !frameSw(next.kfs[index]);
    for (let frameIndex = start; frameIndex < stop; frameIndex++) {
      next.kfs[frameIndex] = setFrameOrientation(
        next.kfs[frameIndex],
        targetSw,
        true,
        onlyThis
      );
    }
    setD(next);
    const defending = sideDefendingHalf('A', targetSw);
    setMsg(`Home now defends the ${defending} goal. Sides swapped from keyframe ${index + 1}.`);
  };

  const resimulate = () => {
    const before = structuredClone(D);
    const beforeAudit = auditProject(before, { hz: 10 });
    const next = applyMovementEngine(structuredClone(D), {
      dt: D.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
      seed: D.meta?.rules?.seed ?? matchRules.seed,
      trace: true
    });
    const afterAudit = auditProject(next, { hz: 10 });
    const averageDistance = (project) => {
      let distance = 0, samples = 0;
      (project.kfs || []).slice(1).forEach((frame, index) => {
        const previous = project.kfs[index];
        ['A', 'B'].forEach((team) => {
          (project.teams[team]?.players || []).forEach((player, playerIndex) => {
            const a = previous[team]?.[playerIndex], b = frame[team]?.[playerIndex];
            if (Array.isArray(a) && Array.isArray(b)) {
              distance += Math.hypot(b[0] - a[0], b[1] - a[1]);
              samples++;
            }
          });
        });
      });
      return samples ? distance / samples : 0;
    };
    const snapshot = (project, audit) => ({
      replayLength: project.kfs.at(-1)?.t || 0,
      passes: project.kfs.filter((frame) => frame.comment?.type === 'pass' || frame.pass).length,
      averageDistance: averageDistance(project),
      pressingSeconds: audit.metrics.pressingSeconds,
      leashBreaks: audit.metrics.leashBreaks,
      overlaps: audit.metrics.overlaps,
      turnovers: project.kfs.filter((frame) => frame.engineTurnover?.kind === 'success').length,
      nearMisses: project.kfs.filter((frame) => frame.engineTurnover?.kind === 'near-miss').length
    });
    next.meta = next.meta || {};
    next.meta.resimulation = {
      before: snapshot(before, beforeAudit),
      after: snapshot(next, afterAudit),
      rules: afterAudit.rules
    };
    setPreviousRun(before);
    setD(next);
    setMsg(`Re-simulated with current rules. ${afterAudit.rules.filter((rule) => !rule.pass).length} audit issue(s).`);
  };

  const fitTo60 = () => {
    const before = structuredClone(D);
    const next = fitProjectTo60(structuredClone(D));
    applyMovementEngine(next, {
      dt: next.meta?.rules?.tickSeconds ?? matchRules.tickSeconds,
      seed: next.meta?.rules?.seed ?? matchRules.seed,
      trace: true
    });
    setFitUndo(before);
    setD(next);
    const report = next.meta?.replayLimit || {};
    const oldLength = Number(report.oldLength ?? before.kfs.at(-1)?.t ?? 0).toFixed(1);
    const newLength = Number(report.newLength ?? next.kfs.at(-1)?.t ?? 0).toFixed(1);
    const dropped = report.dropped?.length
      ? `Dropped: ${report.dropped.map((item) => item.id).join(', ')}.`
      : 'Nothing dropped.';
    setMsg(`Fit to 60 s: ${oldLength}s -> ${newLength}s. ${dropped} ${
      report.overLimit ? 'Required moments could not fit under 60 s.' : 'Undo is available.'
    }`);
  };

  const undoFitTo60 = () => {
    if (!fitUndo) return;
    setD(structuredClone(fitUndo));
    setFitUndo(null);
    setMsg('Fit to 60 s undone.');
  };

  const regenerateMoment = () => {
    const frame = D.kfs[sel];
    if (!frame) return;
    try {
      const next = regenerateDirectorMoment(D, frame.momentId || frame.preset?.group);
      setPreviousRun(structuredClone(D));
      setD(next);
      setMsg('Selected moment regenerated from cached scripts. Existing keyframe, player, and moment locks were preserved.');
    } catch (error) {
      setMsg(`Could not regenerate this moment: ${error.message}`);
    }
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

          <button onClick={resimulate}>Re-simulate</button>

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
            previousRun,
            sel,
            se,
            mode,
            placeOnClick: pendingPlacement,
            scrubT,
            pb,
            ph,
            cv,
            onEnd
          }}
          onSelect={(id) => {
            setSe(id);
            if (id && id !== 'ball') {
              const active = describePlayerRule(D, D.kfs[sel], id);
              setMsg(`${id}: ${active.rule} — ${active.reason}`);
            }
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
          onPlaced={() => setPendingPlacement(null)}
          onSpotlightPlace={(id,x,y)=>upd(d=>{d.kfs[sel].spotlights=d.kfs[sel].spotlights||{};d.kfs[sel].spotlights[id]={...(d.kfs[sel].spotlights[id]||{visible:true,size:220}),x:Math.round(x),y:Math.round(y)}})}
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
        onSwapSides={swapSides}
        swapOnlyThis={swapOnlyThis}
        onSwapOnlyThisChange={setSwapOnlyThis}
        onImport={importMatch}
        onNarration={(n) => {
          upd((d) => {
            d.pendingNarration = structuredClone(n);
            d.narration = n.narration || [];
            d.narrationDocument = structuredClone(n);
            d.schemaVersion = 3;
          });
        }}
        onMergeNarration={mergeCurrentNarration}
        onGenerateAI={generateWithAI}
        onCancelAI={cancelAIGeneration}
        onCopyAIContext={copyAIContext}
        aiGenerating={aiGenerating}
        aiProgress={aiProgress}
        onSwapPreset={switchPresetType}
        onInsertPreset={insertPreset}
        onInsertOpening={insertOpeningSequence}
        onRegeneratePreset={regeneratePreset}
        onPresetDuration={resizePreset}
        onRegenerateMoment={regenerateMoment}
        onApplyCast={applyPresetCast}
        onDetachPreset={detachPreset}
        onDeletePreset={deletePreset}
        onKeyframePlayerVisibility={setPresetPlayerVisibility}
        onAttach={attach}
        onPresetPickMode={setPresetPickSlot}
        presetPickMode={presetPickSlot}
        presetPicked={presetPicked}
        onSelectKeyframe={pick}
        onPreviewPopup={(presentationTime)=>{
          pb.current.on=false;
          setMode('scrub');
          setScrubT(presentationTime);
        }}
        onJoin={join}
        onLeave={leavePitch}
        onRoleChange={setPlayerRole}
        onPlaceSpotlight={(id)=>setPendingPlacement({ type:'spotlight', id })}
      />

      <Timeline
        D={D}
        sel={sel}
        se={se}
        mode={mode}
        tot={tot}
        maxSeconds={D.meta.replayLimit?.enabled ? 60 : tot}
        phRef={ph}
        onSel={pick}
        onPresetDuration={resizePreset}
        onTime={setTime}
        onTimes={setTimes}
        onField={setField}
        onSwapSides={swapSides}
        swapOnlyThis={swapOnlyThis}
        onSwapOnlyThisChange={setSwapOnlyThis}
        onScrub={(t) => {
          if (!pb.current.on) {
            setMode('scrub');
            setScrubT(t);
          }
        }}
        onAdd={add}
        onCopyPrevious={copyPrevious}
        onCopyToNext={copyToNext}
        onDel={del}
        onAttach={attach}
        onJoin={join}
        onLeave={leavePitch}
        onKeyframePlayerVisibility={setPresetPlayerVisibility}
        onFitTo60={fitTo60}
        onUndoFit={undoFitTo60}
        canUndoFit={!!fitUndo}
      />
    </div>
  );
}
