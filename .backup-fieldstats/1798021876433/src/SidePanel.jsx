import { useEffect, useState } from 'react';
import { cl, isVisibleAt, mustShowNames, normalize, EVENT_TYPES, presence, TEAM_LAYOUT_DEFAULTS } from './engine.js';
import { listFixtures, listRecent, loadMatch } from './importer.js';
import { setEvents } from './events.js';
import { FORMATIONS, firstVacantFormationSlot, positionForFormationSlot, setTeamFormation, mirrorPitch, movementStats, ensureMovementMeta, benchFor } from './simulation.js';
import { parseNarration, validateNarration } from './narration.js';
import { PRESET_LIST, PRESETS, presetPromptSchema } from './presets.js';
import { frameSw, sideDefendingHalf } from './orientation.js';
import PresetLength from './PresetLength.jsx';
import SoundPanel from './SoundPanel.jsx';
import VisualPanel from './VisualPanel.jsx';
import TvPanel from './TvPanel.jsx';
import { normalizeVisualSettings } from './visualEffects.js';
import { BEHAVIOURS } from './behaviours.js';
import { validateProject } from './ai/validate.js';
import { describePlayerRule } from './rules/matchRules.js';
import { buildNotifications } from './overlays/notifications.js';
import { matchTimeToPresentationTime, stingerWindow } from './overlays/presentationClock.js';
import {normalizeOverlaySettings} from './overlays/overlaySettings.js';

// Resize an uploaded photo to max 256px and return a small data URL.
const readPhoto = (file, png) => new Promise((res) => {
  const im = new Image(), u = URL.createObjectURL(file);
  im.onload = () => { const s = Math.min(1, 256 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * s; c.height = im.height * s; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL(png ? 'image/png' : 'image/jpeg', .88)); };
  im.src = u;
});

function PhotoControls({ obj, onChange }) {
  const set = (patch) => onChange({ ...obj, ...patch });
  const up = async (e) => { const f = e.target.files[0]; if (f) set({ src: await readPhoto(f), size: obj?.size || 1, zoom: obj?.zoom || 0.8, x: obj?.x || 0, y: obj?.y || 0 }); e.target.value = ''; };
  const sl = (label, key, a, b, st, def) => <label className="sl">{label}<input type="range" min={a} max={b} step={st} value={obj?.[key] ?? def} onChange={(e) => set({ [key]: +e.target.value })} /></label>;
  return (
    <div className="photo">
      <div className="r" style={{ justifyContent: 'flex-start' }}>
        <label className="up">📷 {obj?.src ? 'Change photo' : 'Upload photo'}<input type="file" accept="image/*" hidden onChange={up} /></label>
        {obj?.src && <button onClick={() => onChange(null)}>Remove</button>}
      </div>
      {obj?.src && <>{sl('Size', 'size', .6, 2.2, .05, 1)}{sl('Zoom', 'zoom', .3, 3, .05, 1)}{sl('Move left/right', 'x', -100, 100, 1, 0)}{sl('Move up/down', 'y', -100, 100, 1, 0)}</>}
    </div>
  );
}

const STATS = [['poss', 'Possession %'], ['sot', 'Shots on target'], ['xg', 'xG']];
const AI_GENERATION_STEPS = [
  ['preparing', 'Preparing match data'],
  ['match-director', 'Generating action scripts'],
  ['finalizing', 'Assembling replay']
];

function AIGenerationProgress({ progress }) {
  const activeIndex = AI_GENERATION_STEPS.findIndex(([stage]) => stage === progress.stage);
  const completed = progress.stage === 'finalizing' ? 2
    : progress.stage === 'match-director' ? 1 : 0;
  const status = progress.message || (progress.phase === 'preparing'
    ? 'Preparing match data and instructions…'
    : progress.phase === 'validating'
      ? 'Checking the action scripts against match rules…'
      : progress.phase === 'retrying'
        ? 'A script needs correction. Retrying with validation feedback…'
        : progress.phase === 'finalizing'
          ? 'Assembling the replay and running final checks…'
          : 'Generating action scripts. This can take a little while…');

  return <div className="ai-generation-status">
    <div className="ai-generation-heading">
      <span className="ai-spinner" aria-hidden="true" />
      <b>Generating replay</b>
      <span>{progress.stage === 'match-director'
        ? `Batch ${progress.current} of ${progress.total - 1}`
        : `Step ${completed + 1} of 3`}</span>
    </div>
    <div
      className="ai-progress-track"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={3}
      aria-valuenow={completed}
      aria-valuetext={status}
    >
      {AI_GENERATION_STEPS.map(([stage], index) => <span
        key={stage}
        className={`ai-progress-step${index < completed ? ' complete' : ''}${index === activeIndex ? ' active' : ''}`}
      />)}
    </div>
    <ol className="ai-generation-steps" aria-label="AI generation steps">
      {AI_GENERATION_STEPS.map(([stage, label], index) => <li
        key={stage}
        className={index < completed ? 'complete' : index === activeIndex ? 'active' : ''}
      >
        <span aria-hidden="true">{index < completed ? '✓' : index + 1}</span>{label}
      </li>)}
    </ol>
    <p className="ai-generation-message" aria-live="polite" aria-atomic="true">{status}</p>
  </div>;
}

function Section({ title, children }) {
  return <section className="editor-section"><div className="section-title">{title}</div><div className="section-body">{children}</div></section>;
}

function SubTabs({ items, value, onChange }) {
  return <div className="subtabs">{items.map(([key,label]) => <button key={key} className={value===key?'on':''} onClick={()=>onChange(key)}>{label}</button>)}</div>;
}

function RulesPanel({ D, upd, selectedId, frameIndex, onSelectKeyframe, onOpenKeyframes }) {
  const [report, setReport] = useState(D.validationReport || null);
  const inspectedPlayer = selectedId && selectedId !== 'ball'
    ? D.teams[selectedId[0]]?.players?.[Number(selectedId.slice(1))]
    : null;
  const inspectedRule = inspectedPlayer
    ? describePlayerRule(D, D.kfs[frameIndex], selectedId)
    : null;
  const seek = (error) => {
    const index = error.frameId == null
      ? D.kfs.reduce((best, frame, i) =>
        Math.abs(frame.t - (error.t || 0)) < Math.abs(D.kfs[best].t - (error.t || 0)) ? i : best, 0)
      : Math.max(0, D.kfs.findIndex((frame) => frame.id === error.frameId));
    onSelectKeyframe?.(index);
    onOpenKeyframes?.();
  };
  return <>
    <Section title="Player inspector">
      {inspectedPlayer && inspectedRule ? <div className="mrow player-inspector">
        <b>{selectedId} · {inspectedPlayer.name || inspectedPlayer.role || 'Player'}</b>
        <small>{inspectedRule.rule}: {inspectedRule.reason}</small>
        {inspectedRule.target && <small>
          Target: {inspectedRule.target[0].toFixed(1)}, {inspectedRule.target[1].toFixed(1)} m
        </small>}
      </div> : <small className="hint">Select a player on the pitch to inspect the active rule.</small>}
    </Section>
    <Section title="Before / after">
      {D.meta?.resimulation ? <>
        {['before','after'].map((phase) => {
          const metrics = D.meta.resimulation[phase];
          return <div className="mrow comparison-metrics" key={phase}>
            <b>{phase === 'before' ? 'Before' : 'After'}</b>
            <small>Replay: {metrics.replayLength.toFixed(1)} s</small>
            <small>Passes: {metrics.passes}</small>
            <small>Average movement between keyframes: {metrics.averageDistance.toFixed(2)} m</small>
            <small>Pressing: {Number(metrics.pressingSeconds || 0).toFixed(1)} s</small>
            <small>Leash breaks: {metrics.leashBreaks || 0}</small>
            <small>Overlap events: {metrics.overlaps || 0}</small>
            <small>Turnovers: {metrics.turnovers || 0} success / {metrics.nearMisses || 0} near-miss</small>
          </div>;
        })}
        <small className="hint">Current audit: {D.meta.resimulation.rules.filter((rule) => !rule.pass).length} issue(s).</small>
      </> : <small className="hint">Use Re-simulate to compare the current rules with the previous run.</small>}
      <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showGhost} onChange={(e)=>upd(d=>{d.meta.showGhost=e.target.checked})}/>Show previous run as ghost players</label>
    </Section>
    <Section title="Behaviours">
      <p className="hint">AI build-up is guided by these triggers and constrained by role zones and the validator.</p>
      {BEHAVIOURS.map((behaviour) => <details className="mrow" key={behaviour.id}>
        <summary><b>{behaviour.label}</b><small> · priority {behaviour.priority}</small></summary>
        <small>Trigger: {behaviour.trigger}</small>
        <small>Who: {behaviour.who}</small>
        <small>Effect: {behaviour.effect}</small>
        <small>Limits: {behaviour.limits}</small>
      </details>)}
    </Section>
    <Section title={`Validation report · ${report?.length ?? 'not run'}`}>
      <div className="r"><button className="pri" onClick={() => setReport(validateProject(D))}>Run validation</button></div>
      {report === null && <small className="hint">Run validation to inspect keyframe violations. Click an issue to seek.</small>}
      {report?.length === 0 && <small className="hint">No validation issues.</small>}
      {report?.map((error, index) => <button
          className="mrow"
          key={`${error.code}-${error.frameId}-${index}`}
          onClick={() => seek(error)}
        >
          <b>{error.code}</b><small>{error.message} · {error.t ?? 0}s</small>
        </button>)}
    </Section>
  </>;
}

export default function SidePanel({ D, upd, sel, se, setSe, setMsg, delPlayer, onField, onSwapSides, swapOnlyThis, onSwapOnlyThisChange, onImport, onNarration, onMergeNarration, onGenerateAI, onCancelAI, onCopyAIContext, aiGenerating, aiProgress, onSwapPreset, onInsertPreset, onInsertOpening, onRegeneratePreset, onRegenerateMoment, onDetachPreset, onKeyframePlayerVisibility, onAttach, onPresetPickMode, presetPickMode, presetPicked, onSelectKeyframe, onJoin, onLeave, onRoleChange, onPlaceSpotlight, onPreviewPopup, onPreviewBanner, onPresetDuration }) {
  const [tab, setTab] = useState('kf'), [json, setJson] = useState(null), [formationHalf, setFormationHalf] = useState('first'), [bulk, setBulk] = useState([]), [kfSub, setKfSub] = useState('moment'), [formationSub, setFormationSub] = useState('team'), [playerSub, setPlayerSub] = useState('check'), [eventSub, setEventSub] = useState('types'), [matchSub, setMatchSub] = useState('teams'), [importSub, setImportSub] = useState('match'), [subTeam, setSubTeam] = useState('A'), [subOut, setSubOut] = useState(0), [subIn, setSubIn] = useState(0), kf = D.kfs[sel];
  const [presetId, setPresetId] = useState('counter'), [presetSide, setPresetSide] = useState('A');
  const [openingSide, setOpeningSide] = useState('A');
  const [openingCount, setOpeningCount] = useState(4);
  const [openingPassCount, setOpeningPassCount] = useState(3);
  const [openingStarterId, setOpeningStarterId] = useState('');
  const [openingPositionStyle, setOpeningPositionStyle] = useState('keep-current');
  const [swapPresetId, setSwapPresetId] = useState(kf.preset?.id || 'counter');
  const [presetInputError, setPresetInputError] = useState('');
  const [groupInputError, setGroupInputError] = useState('');
  const [presetObjectText, setPresetObjectText] = useState('{}');
  const [groupObjectText, setGroupObjectText] = useState('{}');
  const [presetParams, setPresetParams] = useState(() => Object.fromEntries(
    Object.entries(PRESETS.counter.params).map(([key, spec]) => [key, structuredClone(spec.default)])
  ));
  const [groupParams, setGroupParams] = useState(kf.preset?.params || {});
  const openingCandidates = (D.teams[openingSide]?.players || [])
    .map((player, index) => ({ player, id: `${openingSide}${index}`, point: kf[openingSide]?.[index] }))
    .filter(({ player, id, point }) =>
      isVisibleAt(D, id, kf.t, kf) &&
      Array.isArray(point) && point.length === 2 &&
      point[0] >= 0 && point[0] <= 68 && point[1] >= 0 && point[1] <= 105 &&
      !/^(GK|G)$/i.test(String(player.role || player.autoRole || ''))
    );
  const defaultOpeningStarter = openingCandidates.find(({ player }) =>
    /^(FWD|ST|CF|SS|W|LW|RW)$/i.test(String(player.role || player.autoRole || ''))
  ) || openingCandidates[0];
  const activeOpeningStarter = openingCandidates.find(({ id }) => id === openingStarterId)
    || defaultOpeningStarter;
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10)), [useDate, setUseDate] = useState(false), [days, setDays] = useState(30), [q, setQ] = useState(''), [rows, setRows] = useState([]), [fid, setFid] = useState(''), [ist, setIst] = useState('');
  // A manual substitution must take one player currently on the pitch and
  // one player currently off it. Resolve safe defaults if the selected team
  // or keyframe changes while this panel is open.
  const subRoster = D.teams[subTeam].players.map((p, i) => ({ p, i, id: subTeam + i }));
  const subOutgoing = subRoster.filter(({ p, id }) =>
    presence(D, p, kf.t, true) > 0 && !kf.hidden?.includes(id)
  );
  const subIncoming = subRoster.filter(({ p, id }) =>
    !(presence(D, p, kf.t, true) > 0 && !kf.hidden?.includes(id))
  );
  const subOutIndex = subOutgoing.some(x => x.i === subOut) ? subOut : (subOutgoing[0]?.i ?? -1);
  const subInIndex = subIncoming.some(x => x.i === subIn) ? subIn : (subIncoming[0]?.i ?? -1);
  useEffect(() => {
    setPresetParams(Object.fromEntries(
      Object.entries(PRESETS[presetId].params).map(([key, spec]) => [key, structuredClone(spec.default)])
    ));
    setPresetObjectText(JSON.stringify(PRESETS[presetId].params.lanes?.default || {}));
    setPresetInputError('');
    onPresetPickMode?.(null);
  }, [presetId]);
  useEffect(() => {
    if (presetPicked) setPresetParams((params) => ({ ...params, [presetPicked.slot]: presetPicked.id }));
  }, [presetPicked]);
  useEffect(() => {
    setGroupParams(structuredClone(kf.preset?.params || {}));
    setGroupObjectText(JSON.stringify(kf.preset?.params?.lanes || {}));
    setGroupInputError('');
    if (kf.preset?.id) setSwapPresetId(kf.preset.id);
  }, [kf.preset?.group]);

  const find = async () => {
    setIst('Searching…');
    try {
      if (useDate) { const r = await listFixtures(date); setRows(r.rows); setIst(`${r.rows.length} matches on ${date}. Type a team name in the filter to narrow them down.`); }
      else { const r = await listRecent(days, (n, tot) => setIst(`Scanning… ${n}/${tot} days`)); setRows(r.rows); setIst(`${r.rows.length} matches in the last ${days} days${r.failed ? ` (${r.failed} days could not be loaded, press Find again)` : ''}. Type a team name in the filter to see only its matches.`); }
    } catch (e) { setIst(e.message); }
  };
  const load = async (id) => { if (!id) return; setIst('Loading match…'); try { const r = await loadMatch(id); setIst(r.D.match.statsSrc === 'api' ? 'Loaded. First-half and second-half stats came from the API.' : 'Loaded. No half-by-half stats were found, so the halves are estimated from the full-match totals.'); onImport(r.D); } catch (e) { setIst(e.message); } };
  const setN = (k, n) => upd((d) => {
    const T = d.teams[k], P = T.players; n = cl(n, 0, 26);
    while (P.length < n) {
      const slot = firstVacantFormationSlot(P, T.formation || '4-3-3');
      const added = {
        n: Math.max(0, ...P.map((p) => +p.n || 0)) + 1,
        name: '',
        role: slot?.role || 'MID',
        autoRole: slot?.role || 'MID',
        ...(slot ? { row: slot.row, col: slot.col, grid: `${slot.row}:${slot.col}` } : { bench: true, join: 'never' })
      };
      P.push(added);
      d.kfs.forEach((frame) => frame[k].push(
        slot ? positionForFormationSlot(slot, k, frameSw(frame)) : [34, -6]
      ));
      if (slot && Number.isInteger(T.starterCount)) T.starterCount++;
    }
    while (P.length > n) {
      P.pop();
      d.kfs.forEach((frame) => {
        frame[k].pop();
        if (frame.hold && frame.hold[0] === k && +frame.hold.slice(1) >= P.length) frame.hold = null;
        if (frame.actor && frame.actor[0] === k && +frame.actor.slice(1) >= P.length) frame.actor = null;
      });
    }
    if (Number.isInteger(T.starterCount)) T.starterCount = Math.min(T.starterCount, n);
  });
  const player = (k, i, patch) => upd((d) => Object.assign(d.teams[k].players[i], patch));
  const K = (fn) => upd((d) => {
    const frame = d.kfs[sel];
    fn(frame);
    frame.manual = { ...(frame.manual || {}), modified: true, source: 'manual' };
  });
  const noPhotos = (d) => JSON.stringify(d, (key, v) => (key === 'photo' || key === 'badge' || key === 'sample' || key === 'samples' ? undefined : v));
  const pendingCheck = D.pendingNarration
    ? validateNarration(D, D.pendingNarration)
    : null;
  const copy = (txt, m) => navigator.clipboard.writeText(txt).then(() => setMsg(m));
  const apply = () => { try {
    const parsed = parseNarration(json);
    if (parsed.error) throw new Error(parsed.error);
    const n = parsed.data;
    if (Array.isArray(n.narration)) {
      if (D.match && window.confirm(`Narration found (${n.narration.length} events). Apply it to the currently imported match?`)) {
        onMergeNarration?.(n);
        setTab('im');
        setJson(null);
        setMsg('Narration merged with the imported match. Review the Narration check in Import.');
        return;
      }
      onNarration?.(n);
      setJson(null);
      const searchNow = window.confirm(`Narration found (${n.narration.length} events). Search and import match data now?`);
      if (searchNow) setTab('im');
      setMsg(searchNow ? 'Narration saved. Search for the match in Import, then merge it.' : 'Narration saved as pending. Import the match when ready.');
      return;
    }
    if (!n.kfs?.length) throw 0;
    n.teams = n.teams || {}; ['A', 'B'].forEach((k) => { if (!n.teams[k]?.players?.length) n.teams[k] = { ...(n.teams[k] || {}), players: D.teams[k].players, name: n.teams[k]?.name || D.teams[k].name, color: n.teams[k]?.color || D.teams[k].color }; });
    const visualSettings = n.meta?.visual && typeof n.meta.visual === 'object'
      ? normalizeVisualSettings(n.meta)
      : normalizeVisualSettings(D.meta);
    normalize(n);
    n.meta.visual = visualSettings;
    ['A', 'B'].forEach((k) => { if (!n.teams[k].badge) n.teams[k].badge = D.teams[k].badge; });
    ['A', 'B'].forEach((k) => n.teams[k].players.forEach((p, i) => { const o = D.teams[k].players[i]; if (o && !p.photo) { p.photo = o.photo; p.size = o.size; p.zoom = o.zoom; p.x = o.x; p.y = o.y; } })); // keep faces
    upd((d) => {
      d.meta = { ...(d.meta || {}), ...(n.meta || {}) };
      d.teams = n.teams;
      d.kfs = n.kfs;
      d.events = n.events || d.events;
      d.match = n.match || d.match;
      d.schemaVersion = 3;
      d.narration = n.narration || d.narration || [];
    });
    setJson(null); setMsg('JSON merged into the current project. Press Play to watch it.');
  } catch (e) { alert(`Could not apply JSON: ${e?.message || 'invalid JSON'}`); } };
  const narrationPrompt = () => {
    const lineup = ['A', 'B'].map((team) =>
      `${team} (${team === 'A' ? 'home' : 'away'}): ${D.teams[team].players.map((p, i) =>
        `${team}${i} ${p.name || 'Unnamed'} (#${p.n || '?'})${p.role ? ` ${p.role}` : ''}${p.bench || p.join === 'never' ? ' [bench]' : ''}`
      ).join('; ')}`
    ).join('\n');
    const matchEvents = (D.events || []).filter((event) => ['goal', 'sub', 'card'].includes(event.kind))
      .map((event) => `${event.m}' ${event.team || event.k || ''} ${event.kind}: ${event.text || event.scorer || ''}`)
      .join('\n') || 'No API goal, substitution, or card events are available.';
    return `You convert a user's account of a real football match into narration JSON for PeakKick Replay Studio. Return ONLY JSON, with no markdown.

Use API-imported data as truth for team names, shirt numbers, lineups, score, goal scorers/minutes, substitutions, and cards. Narration describes HOW the action happened. Do not invent player references.

SCREEN COORDINATES: x=0 is the left edge as seen on screen; x=68 is right. Presets place players automatically. Side is "home" or "away". Player ids are exact list ids such as A0 or B7; names, surnames, shirt numbers, and ids are accepted.

AVAILABLE PRESETS AND THEIR PARAMETER SCHEMAS:
${JSON.stringify(presetPromptSchema(), null, 2)}

IMPORTED LINEUP:
${lineup}

REAL API EVENTS:
${matchEvents}

Include only described key moments; it is fine to omit quiet periods. Use version 3. Include optional tempo, buildUp, passOrder, pressure, lane, assistType, finishType, keeperAction, and notes only when supported by the account. A narrated goal should use outcome "goal"; the API still controls the official scorer and score. Unknown details should be omitted rather than guessed. Use an actual player id/name or omit a player field; never use placeholders such as "null" or "FILL_ME_*". Examples:
${JSON.stringify({
  version: 3,
  narration: [
    { minute: 56, side: 'home', preset: 'counter', text: 'Fast break finished by the striker', tempo: 'fast', buildUp: 'counter', passOrder: ['A7', 'A8', 'A9'], pressure: 'high', lane: 'right', assistType: 'through ball', finishType: 'low shot', keeperAction: 'dived', notes: 'Third-man run' },
    { minute: 72, side: 'away', preset: 'corner', text: 'Inswinging corner headed wide', tempo: 'measured', buildUp: 'cross', lane: 'left', finishType: 'header' }
  ]
}, null, 2)}

Return this shape (add your described narration events):
{"version":3,"match":{"home":"${D.teams.A.name}","away":"${D.teams.B.name}"},"narration":[{"minute":56,"side":"home","preset":"counter","text":"Describe the action","tempo":"fast","buildUp":"counter","passOrder":["A7","A8"],"pressure":"high","lane":"right","assistType":"through ball","finishType":"low shot","keeperAction":"dived","notes":"Only details known from the account"}],"kfs":[]}`;
  };
  const tabs = [['kf', 'Keyframe'], ['fo', 'Formation'], ['pl', 'Players'], ['ev', 'Events'], ['im', 'Import'], ['pr', 'Presets'], ['ma', 'Match']];
  const updatePresetParam = (key, value) => setPresetParams((params) => ({ ...params, [key]: value }));
  const presetPlayerOptions = D.teams[presetSide].players.map((player, index) => ({ player, index, id: `${presetSide}${index}` }))
    .filter(({ id }) => isVisibleAt(D, id, kf.t, kf));
  const renderPresetParam = ([key, spec]) => {
    if (spec.ui === false) return null;
    if (spec.type === 'player') return <label key={key}>{key}
      <select value={presetParams[key] || ''} onChange={(e) => updatePresetParam(key, e.target.value)}>
        <option value="">Auto-select</option>
        {presetPlayerOptions.map(({ player, id, index }) => <option key={id} value={id}>{id} · #{player.n || index + 1} {player.name || 'Unnamed'}</option>)}
      </select>
      <button type="button" onClick={() => onPresetPickMode?.(presetPickMode?.slot === key ? null : { slot: key, team: presetSide })}>
        {presetPickMode?.slot === key ? 'Click a player on pitch…' : 'Pick on pitch'}
      </button>
    </label>;
    if (spec.type === 'enum') return <label key={key}>{key}
      <select value={presetParams[key]} onChange={(e) => updatePresetParam(key, e.target.value)}>
        {spec.enum.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>;
    if (spec.type === 'number') return <label key={key}>{key}
      <input type="number" min={spec.min} max={spec.max} step="1" value={presetParams[key]} onChange={(e) => updatePresetParam(key, +e.target.value)} />
    </label>;
    if (spec.type === 'boolean') return <label className="toggle-row" key={key}>
      <input type="checkbox" checked={!!presetParams[key]} onChange={(e) => updatePresetParam(key, e.target.checked)} />{key}
    </label>;
    if (spec.type === 'text') return <label key={key}>{key}
      <input value={presetParams[key] || ''} onChange={(e) => updatePresetParam(key, e.target.value)} />
    </label>;
    if (spec.type === 'array') return <label key={key}>{key} (comma-separated player names/ids)
      <input value={(presetParams[key] || []).join(', ')} onChange={(e) => updatePresetParam(key, e.target.value.split(',').map((item) => item.trim()).filter(Boolean))} />
    </label>;
    if (spec.type === 'object') return <label key={key}>{key} (JSON object)
      <textarea className="cm" value={presetObjectText} onChange={(e) => {
        setPresetObjectText(e.target.value);
        try { updatePresetParam(key, JSON.parse(e.target.value)); setPresetInputError(''); }
        catch (error) { setPresetInputError(`Invalid ${key} JSON: ${error.message}`); }
      }} />
    </label>;
    return null;
  };
  const groupSide = kf.actor?.[0] || kf.hold?.[0] || 'A';
  const groupPlayers = D.teams[groupSide].players.map((player, index) => ({ player, index, id: `${groupSide}${index}` }))
    .filter(({ id }) => isVisibleAt(D, id, kf.t, kf));
  const renderGroupParam = ([key, spec]) => {
    if (spec.ui === false) return null;
    if (spec.type === 'player') return <label key={key}>{key}
      <select value={groupParams[key] || ''} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: e.target.value }))}>
        <option value="">Auto-select</option>
        {groupPlayers.map(({ player, index, id }) => <option key={id} value={id}>{id} · #{player.n || index + 1} {player.name || 'Unnamed'}</option>)}
      </select>
    </label>;
    if (spec.type === 'enum') return <label key={key}>{key}
      <select value={groupParams[key] ?? spec.default} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: e.target.value }))}>
        {spec.enum.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>;
    if (spec.type === 'number') return <label key={key}>{key}
      <input type="number" min={spec.min} max={spec.max} step="1" value={groupParams[key] ?? spec.default} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: +e.target.value }))} />
    </label>;
    if (spec.type === 'boolean') return <label className="toggle-row" key={key}>
      <input type="checkbox" checked={!!groupParams[key]} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: e.target.checked }))} />{key}
    </label>;
    if (spec.type === 'text') return <label key={key}>{key}
      <input value={groupParams[key] || ''} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: e.target.value }))} />
    </label>;
    if (spec.type === 'array') return <label key={key}>{key} (comma-separated)
      <input value={(groupParams[key] || []).join(', ')} onChange={(e) => setGroupParams((value) => ({ ...value, [key]: e.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))} />
    </label>;
    if (spec.type === 'object') return <label key={key}>{key} (JSON object)
      <textarea className="cm" value={groupObjectText} onChange={(e) => {
        setGroupObjectText(e.target.value);
        try { setGroupParams((value) => ({ ...value, [key]: JSON.parse(e.target.value) })); setGroupInputError(''); }
        catch (error) { setGroupInputError(`Invalid ${key} JSON: ${error.message}`); }
      }} />
    </label>;
    return null;
  };
  const setSimulationFrameVisibility = (key, visible) => upd((d) => {
    d.meta = d.meta || {};
    d.meta.simulationFrameVisibility = {
      ...(d.meta.simulationFrameVisibility || {}),
      [key]: visible
    };
  });
    const stingerSettings = normalizeOverlaySettings(D.meta).stinger;
    const patchStinger = (patch) => upd((d) => {
      d.meta.overlays.stinger = { ...normalizeOverlaySettings(d.meta).stinger, ...patch };
    });
  
  const editCommentary = (index, value, substitution) => upd((d) => {
    const frame = d.kfs[index];
    frame.comment = frame.comment || { type: 'info', text: '' };
    if (substitution) {
      if (value) frame.comment.displayText = value;
      else delete frame.comment.displayText;
    } else {
      frame.comment.text = value;
    }
  });
  const commentaryFrames = D.kfs
    .map((frame, index) => ({ frame, index }))
    .filter(({ frame }) => frame.comment);
  return (
    <aside className="side">
      <nav>{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</nav>
      {tab === 'im' && <>
        <p className="hint">Needs a free PitchAPI key in the .env file (see README). No request limit. Importing replaces the current project.</p>
        <SubTabs items={[['match','Match import'],['simulation','Simulation']]} value={importSub} onChange={setImportSub}/>
        {importSub === 'simulation' && <>
          <Section title="AI generation">
            <label>OpenAI model
              <input value={D.meta.ai?.model || 'gpt-4.1-mini'} onChange={(e) => upd(d => {
                d.meta.ai = { ...(d.meta.ai || {}), model: e.target.value };
              })} />
            </label>
            <div className="f">
              <label>Retries (0–2)<input type="number" min="0" max="2" step="1" value={D.meta.ai?.maxRetries ?? 1} onChange={(e) => upd(d => {
                d.meta.ai = { ...(d.meta.ai || {}), maxRetries: cl(Math.round(+e.target.value), 0, 2) };
              })} /></label>
              <label>Timeout seconds<input type="number" min="5" max="300" step="5" value={D.meta.ai?.timeoutSec ?? 90} onChange={(e) => upd(d => {
                d.meta.ai = { ...(d.meta.ai || {}), timeoutSec: cl(+e.target.value, 5, 300) };
              })} /></label>
            </div>
            <div className="r">
              <button className="pri" disabled={!D.source || aiGenerating} onClick={onGenerateAI}>
                {aiGenerating ? 'Generating…' : 'Generate with AI'}
              </button>
              <label className="hint toggle-row">
                <input type="checkbox" checked={!!D.meta.replayLimit?.enabled} onChange={(e)=>upd(d=>{d.meta.replayLimit={...(d.meta.replayLimit||{}),enabled:e.target.checked,seconds:60}})}/>
                Limit to 60 seconds
              </label>
              {D.meta.replayLimit?.enabled && D.meta.replayLimit?.goalsAloneDoNotFit &&
                <small className="hint">The goals alone exceed 60 seconds; required match moments are preserved.</small>}
              {D.meta.replayLimit?.enabled && D.meta.replayLimit?.overLimit &&
                <small className="hint">The replay remains over 60 seconds because required moments were preserved.</small>}
              {D.meta.replayLimit?.enabled && D.meta.replayLimit?.dropped?.length > 0 &&
                <small className="hint">
                  Dropped moments: {D.meta.replayLimit.dropped.map((item) =>
                    `${item.type} ${item.minute == null ? '' : `at ${item.minute}′`}${item.text ? ` — ${item.text}` : ''}`
                  ).join('; ')}
                </small>}
              {aiGenerating && <button className="dng" onClick={onCancelAI}>Cancel</button>}
              <button onClick={onCopyAIContext}>Copy AI context (debug)</button>
            </div>
            {aiGenerating && aiProgress && <AIGenerationProgress progress={aiProgress} />}
            {!D.source && <small className="hint">Import a match before generation. Cached keyframes play without an API key.</small>}
          </Section>
          <Section title="Opening and idle sequences">
            <div className="f">
              <label>Opening sequence seconds<input type="number" min={Math.max(1.8,(D.meta.initialPassCount ?? 3)*0.6)} max="15" step="0.5" value={D.meta.initialSequenceSeconds ?? 3} onChange={(e)=>upd(d=>{d.meta.initialSequenceSeconds=cl(+e.target.value,(d.meta.initialPassCount ?? 3)*0.6,15)})}/></label>
              <label>Initial pass keyframes per half<input type="number" min="3" max="7" step="1" value={D.meta.initialPassCount ?? 3} onChange={(e)=>upd(d=>{d.meta.initialPassCount=cl(Math.round(+e.target.value),3,7);d.meta.initialSequenceSeconds=Math.max(d.meta.initialSequenceSeconds ?? 3,d.meta.initialPassCount*0.6)})}/></label>
              <label>Idle sequence seconds<input type="number" min="0" max="20" step="0.5" value={D.meta.idleSequenceSeconds ?? 3} onChange={(e)=>upd(d=>{d.meta.idleSequenceSeconds=+e.target.value})}/></label>
            </div>
            <label>Forward-to-opponent-line blend
              <input type="range" min="0" max="1" step="0.05" value={D.meta.idleForwardBlend ?? 0.65} onChange={(e)=>upd(d=>{d.meta.idleForwardBlend=+e.target.value})}/>
              <small>{Math.round((D.meta.idleForwardBlend ?? 0.65) * 100)}%</small>
            </label>
          </Section>
        </>}
        {D.pendingNarration && <Section title={`Pending narration · ${D.pendingNarration.narration?.length || 0} event(s)`}>
          <p className="hint">Narration is saved locally. Import a match to merge it, or use the current match.</p>
          {D.match && <button className="pri" onClick={() => onMergeNarration?.(D.pendingNarration)}>Merge narration into this match</button>}
        </Section>}
        {pendingCheck && <Section title="Narration check">
          {pendingCheck.events.map((event) => <div className="mrow" key={event.index}>
            <b>{event.minute}' · {event.side || 'unknown side'} · {event.preset || 'unknown preset'} · {event.status}</b>
            <small>{event.text || 'No description'}{event.players.map((player) => ` · ${player.field}: ${player.ref} ${player.status}`).join('')}</small>
            {event.warnings.map((warning) => <small className="narration-warning" key={warning}>{warning}</small>)}
          </div>)}
          {pendingCheck.warnings.filter((warning) => !/^Event \d+:/.test(warning)).map((warning) => <small className="narration-warning" key={warning}>{warning}</small>)}
        </Section>}
        {(D.narrationCheck?.length > 0 || D.narrationWarnings?.length > 0) && <Section title="Applied narration / simulation check">
          {D.narrationCheck.map((event) => <div className="mrow" key={event.index}>
            <b>{event.minute}' · {event.side || 'unknown side'} · {event.preset} · {event.status}</b>
            <small>{event.text || 'No description'}{event.players.map((player) => ` · ${player.field}: ${player.ref} ${player.status}`).join('')}</small>
            {event.warnings.map((warning) => <small className="narration-warning" key={warning}>{warning}</small>)}
          </div>)}
          {(D.narrationWarnings || []).filter((warning) => !/^Event \d+:/.test(warning)).map((warning, index) => <small className="narration-warning" key={index}>{warning}</small>)}
        </Section>}
        <div className="f">
          <label className="toggle-row"><input type="checkbox" checked={useDate} onChange={(e) => setUseDate(e.target.checked)} />Only one date</label>
          {useDate
            ? <label>Match date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            : <label>Recent matches<select value={days} onChange={(e) => setDays(+e.target.value)}>{[[7, 'Last 7 days'], [14, 'Last 14 days'], [30, 'Last 30 days'], [60, 'Last 60 days'], [90, 'Last 90 days']].map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></label>}
        </div>
        <label className="hint">Search team or league (filters the list instantly)<input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} placeholder="e.g. Monza" /></label>
        <button className="pri" onClick={find}>{useDate ? 'Find matches on this date' : `Find matches of the last ${days} days`}</button>
        {(() => {
          const shown = rows.filter((r) => (r.home + ' ' + r.away + ' ' + r.league).toLowerCase().includes(q.trim().toLowerCase()));
          return <>
            <div className="mlist">{shown.slice(0, 150).map((r) => <button key={r.id} className="mrow" onClick={() => load(r.id)}><small>{r.date} · {r.league}</small><br />{r.home} {r.gh}-{r.ga} {r.away}</button>)}</div>
            {rows.length > 0 && <p className="hint">{shown.length} match{shown.length === 1 ? '' : 'es'} shown{shown.length > 150 ? ' (first 150, type more of the name to narrow it down)' : ''}.</p>}
          </>;
        })()}
        <div className="r"><input placeholder="or match ID" value={fid} onChange={(e) => setFid(e.target.value)} style={{ width: 130 }} /><button onClick={() => load(fid)}>Load</button></div>
        <p className="hint">{ist}</p>
        {D.match && D.match.shotsAvailable !== true && <p className="hint">Re-import match to get xG.</p>}
        <Section title="JSON">
          <textarea value={json ?? noPhotos(D)} onChange={(e) => setJson(e.target.value)} />
          <div className="r">
            <button className="pri" onClick={apply} disabled={json === null}>Apply JSON</button>
            <button onClick={() => copy(noPhotos(D), 'JSON copied.')}>Copy JSON</button>
            <button onClick={() => copy(narrationPrompt(), 'Narration prompt copied.')}>Copy narration prompt</button>
          </div>
          <p className="hint">Pasting narration JSON uses the import-match merge flow. Plain keyframe JSON uses merge-aware apply. Photos stay in the app.</p>
        </Section>
      </>}
      {tab === 'pr' && <>
        <TvPanel D={D} upd={upd} setMsg={setMsg} onPreview={onPreviewPopup} />
        <Section title="Insert an opening passing sequence">
          <label>Possession team
            <select value={openingSide} onChange={(event) => {
              setOpeningSide(event.target.value);
              setOpeningStarterId('');
            }}>
              <option value="A">Home · {D.teams.A.name}</option>
              <option value="B">Away · {D.teams.B.name}</option>
            </select>
          </label>
          <div className="f">
            <label>Players in the passing group
              <input type="number" min="2" max={Math.max(2, openingCandidates.length)}
                value={Math.min(openingCount, Math.max(2, openingCandidates.length))}
                onChange={(event) => setOpeningCount(Math.max(2, Math.min(
                  openingCandidates.length || 2, Math.round(Number(event.target.value) || 2
                ))))} />
            </label>
            <label>Number of passes
              <input type="number" min="1" max="12" value={openingPassCount}
                onChange={(event) => setOpeningPassCount(Math.max(1,
                  Math.min(12, Math.round(Number(event.target.value) || 1))))} />
            </label>
          </div>
          <label>Starting passer
            <select value={activeOpeningStarter?.id || ''} onChange={(event) => setOpeningStarterId(event.target.value)}>
              {openingCandidates.map(({ player, id, index }) => (
                <option key={id} value={id}>{player.name || `Player ${index + 1}`} · {id} · {player.role || player.autoRole}</option>
              ))}
            </select>
          </label>
          <label>Participant positions
            <select value={openingPositionStyle} onChange={(event) => setOpeningPositionStyle(event.target.value)}>
              <option value="keep-current">Keep current positions</option>
              <option value="role-blend">Random blend toward role positions</option>
              <option value="half-opening">Use half-opening role positions</option>
            </select>
          </label>
          <button className="pri" disabled={openingCandidates.length < 2 || !activeOpeningStarter}
            onClick={() => onInsertOpening?.({
              side: openingSide,
              participantCount: openingCount,
              passCount: openingPassCount,
              starterId: activeOpeningStarter?.id,
              positionStyle: openingPositionStyle
            })}>
            Insert after selected keyframe
          </button>
          <p className="hint">The selected team keeps possession. The chosen number of active teammates exchange the passes. Inserted after keyframe {sel + 1}; the current half and match minute are retained.</p>
        </Section>
        <Section title="Insert a preset">
          <label>Preset
            <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {PRESET_LIST.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
            </select>
          </label>
          <label>Attacking team
            <select value={presetSide} onChange={(e) => setPresetSide(e.target.value)}>
              <option value="A">Home · {D.teams.A.name}</option>
              <option value="B">Away · {D.teams.B.name}</option>
            </select>
          </label>
          <div className="f">{Object.entries(PRESETS[presetId].params).map(renderPresetParam)}</div>
          {presetInputError && <small className="narration-warning">{presetInputError}</small>}
          <div className="r">
            <button className="pri" disabled={!!presetInputError} onClick={() => onInsertPreset?.(presetId, presetSide, presetParams)}>Insert after selected keyframe</button>
          </div>
          <p className="hint">Player dropdowns show players on the pitch at the selected keyframe. Presets start from the current positions and keep their group metadata.</p>
        </Section>
        {kf.preset &&         <Section title={`Selected group · ${PRESETS[kf.preset.id]?.label || kf.preset.id}`}>
          <p className="hint">{kf.preset.group} · {kf.preset.role}{kf.manual?.modified ? ' · contains a manual edit' : ''}</p>
          <button className="pri" onClick={() => {
            const participant = Object.keys(kf.preset.participants || {})[0];
            setTab('kf');
            setKfSub('players');
            setSe(kf.actor || kf.hold || participant || null);
          }}>Edit this keyframe manually</button>
          <p className="hint">Drag a player on the pitch or edit their X/Y coordinates. Manual player positions are preserved when movement is re-simulated.</p>
          <PresetLength D={D} group={kf.preset.group} onResize={onPresetDuration} />
          <label>Change preset type
            <select value={swapPresetId} onChange={(e) => setSwapPresetId(e.target.value)}>
              {PRESET_LIST.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
            </select>
          </label>
          <button className="pri" disabled={swapPresetId === kf.preset.id}
            onClick={() => onSwapPreset?.(kf.preset.group, swapPresetId)}>Switch preset type</button>
          <Section title="Players in this keyframe">
            {['A', 'B'].map((team) => <div key={team}>
              <small className="hint">{D.teams[team].name}</small>
              {D.teams[team].players.map((player, index) => {
                const id = `${team}${index}`, shown = isVisibleAt(D, id, kf.t, kf);
                return <div className="prow row" key={id}>
                  <i style={{ background: D.teams[team].color, opacity: shown ? 1 : 0.3 }} />
                  <b>#{player.n || index + 1}</b>
                  <span className="nm">{player.name || `Player ${index + 1}`}</span>
                  <button className={shown ? 'dng' : 'pri'} onClick={() => onKeyframePlayerVisibility?.(id, !shown)}>
                    {shown ? 'Remove' : 'Add'}
                  </button>
                </div>;
              })}
            </div>)}
            <p className="hint">Changes apply only to this keyframe, not the rest of the preset group.</p>
          </Section>
          <div className="f">{Object.entries(PRESETS[kf.preset.id]?.params || {}).map(renderGroupParam)}</div>
          {groupInputError && <small className="narration-warning">{groupInputError}</small>}
          <div className="r">
            <button className="pri" disabled={!!groupInputError} onClick={() => onRegeneratePreset?.(kf.preset.group, groupParams)}>Regenerate group</button>
            <button onClick={() => onDetachPreset?.(kf.preset.group)}>Detach preset</button>
          </div>
        </Section>}
      </>}
      {tab === 'kf' && <>
        <div className="panel-heading"><div><small>Selected keyframe</small><b>{sel + 1} · {kf.t.toFixed(1)} s</b></div><span className="source-badge">{kf.manual?.modified?'Modified':'Generated'}</span></div>
        <div className="r">
          <button onClick={()=>onRegenerateMoment?.()}>Regenerate this moment</button>
          <label className="hint toggle-row">
            <input type="checkbox" checked={!!kf.manual?.keyframeLocked} onChange={(e)=>K(f=>{f.manual={...(f.manual||{}),keyframeLocked:e.target.checked,modified:true,source:'manual'}})} />
            Lock keyframe
          </label>
          <label className="hint toggle-row">
            <input type="checkbox" checked={!!kf.manual?.momentLocked} onChange={(e)=>K(f=>{f.manual={...(f.manual||{}),momentLocked:e.target.checked,modified:true,source:'manual'}})} />
            Lock moment
          </label>
        </div>
        <div className="r">
          <span className="hint">Ball: {kf.hold ? `with ${kf.hold}` : 'free'}</span>
          {kf.hold
            ? <button onClick={() => onAttach?.(null)}>Detach ball</button>
            : se && se !== 'ball' && isVisibleAt(D, se, kf.t, kf)
              ? <button onClick={() => onAttach?.(se)}>Attach ball to selected player</button>
              : null}
        </div>
        {kf.preset && <PresetLength D={D} group={kf.preset.group} onResize={onPresetDuration} />}
        <SubTabs items={[['moment','Moment'],['movements','Movements'],['players','Players'],['stats','Stats']]} value={kfSub} onChange={setKfSub}/>
        {kfSub==='moment'&&<><Section title="Timing & view"><div className="f"><label>Match minute<input type="number" step="0.1" value={kf.minute??0} onChange={(e)=>K(f=>{f.minute=+e.target.value;f.manual.modified=true})}/></label><label>View<select title="Home bg shows the physical bottom half; Away bg shows the physical top half." value={kf.field} onChange={(e)=>onField(e.target.value)}><option value="full">Full pitch</option><option value="away">Away bg (top)</option><option value="home">Home bg (bottom)</option></select></label></div>
          <p className="hint">Home defends: {sideDefendingHalf('A', frameSw(kf))} {sideDefendingHalf('A', frameSw(kf)) === 'bottom' ? '▼' : '▲'} / Away defends: {sideDefendingHalf('B', frameSw(kf))} {sideDefendingHalf('B', frameSw(kf)) === 'bottom' ? '▼' : '▲'}</p>
          <div className="r"><button onClick={()=>onSwapSides?.(sel, swapOnlyThis)}>⇄ Swap sides</button><label className="hint toggle-row"><input type="checkbox" checked={swapOnlyThis} onChange={(e)=>onSwapOnlyThisChange(e.target.checked)}/>This keyframe only</label></div>
        </Section>
        <Section title="Keyframe display">
          <label className="hint toggle-row">
            <input type="checkbox" checked={mustShowNames(D, kf) || (kf.showNames ?? D.meta.showNames ?? true)} disabled={mustShowNames(D, kf)}
              onChange={(e)=>K(f=>{f.showNames=e.target.checked;f.manual.modified=true})}/>
            Show player names{mustShowNames(D, kf) ? ' (required for opening full view)' : ''}
          </label>
          {se && se !== 'ball' && !mustShowNames(D, kf) && (
            <label>Selected player name
              <select value={kf.nameVisibility?.[se] === true ? 'true' : kf.nameVisibility?.[se] === false ? 'false' : 'inherit'} onChange={(e)=>K(f=>{f.nameVisibility={...(f.nameVisibility||{})};if(e.target.value==='inherit')delete f.nameVisibility[se];else f.nameVisibility[se]=e.target.value==='true';f.manual={...(f.manual||{}),modified:true,source:'manual'}})}>
                <option value="inherit">Inherit frame</option>
                <option value="true">Show</option>
                <option value="false">Hide</option>
              </select>
            </label>
          )}
        </Section>
        <Section title="Event"><label className="hint">Type<select value={kf.comment?.type||'info'} onChange={(e)=>K(f=>{f.comment={...f.comment,type:e.target.value};f.manual.modified=true})}>{EVENT_TYPES.map(t=> <option key={t}>{t}</option>)}</select></label><label className="hint">Description<textarea className="cm" value={kf.comment?.text||''} onChange={(e)=>K(f=>{f.comment={...f.comment,text:e.target.value};f.manual.modified=true})}/></label><label className="hint">Player involved<select value={kf.actor||''} onChange={(e)=>K(f=>{f.actor=e.target.value||null;f.manual.modified=true})}><option value="">None</option>{['A','B'].flatMap(k=>D.teams[k].players.map((p,i)=> <option key={k+i} value={k+i}>{D.teams[k].name} #{p.n} {p.name}</option>))}</select></label></Section>
        <Section title="Centre pop-up">
          <small className="hint">Editing keyframe {sel + 1}</small>
          <div className="r">
            <button className="pri" onClick={()=>K(f=>{
              f.popup={...(f.popup||{}),enabled:true,kind:'goal'};
            })}>Add pop-up</button>
            <button className="dng" onClick={()=>K(f=>{
              const apiGoal=!!f.goalFor || f.comment?.type==='goal' || f.ev==='goal';
              if(apiGoal) f.popup={...(f.popup||{}),enabled:false,kind:'goal'};
              else delete f.popup;
            })}>Remove pop-up</button>
          </div>
          {kf.popup?.enabled !== false && kf.popup && <>
            <div className="f">
              <label>Home score<input type="number" min="0" value={kf.popup.score?.[0]??''}
                onChange={(e)=>K(f=>{f.popup={...(f.popup||{})};f.popup.score=[e.target.value===''?null:Number(e.target.value),f.popup.score?.[1]??null];})}/></label>
              <label>Away score<input type="number" min="0" value={kf.popup.score?.[1]??''}
                onChange={(e)=>K(f=>{f.popup={...(f.popup||{})};f.popup.score=[f.popup.score?.[0]??null,e.target.value===''?null:Number(e.target.value)];})}/></label>
            </div>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.score})}>Reset score to automatic</button></div>
            <label>Minute<input type="number" step="0.1" value={kf.popup.minute??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),minute:e.target.value===''?null:+e.target.value};})}/></label>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.minute})}>Reset minute to automatic</button></div>
            <label>xG<input type="number" min="0" step="0.01" value={kf.popup.xg??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),xg:e.target.value===''?null:+e.target.value};})}/></label>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.xg})}>Reset xG to automatic</button></div>
            <label>Distance (m)<input type="number" min="0" step="1" value={kf.popup.distance??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),distance:e.target.value===''?null:+e.target.value};})}/></label>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.distance})}>Reset distance to automatic</button></div>
            <label>Assist by<select value={kf.popup.assist??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),assist:e.target.value||null};})}>
              <option value="">None</option>
              {['A','B'].flatMap(team=>D.teams[team].players.map((p,i)=>{const id=`${team}${i}`;return <option key={id} value={id}>#{p.n||i+1} {p.surname||p.name||'Player'} · {D.teams[team].name}</option>}))}
            </select></label>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.assist})}>Reset assist to automatic</button></div>
            <label>Scorer<select value={kf.popup.scorer??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),scorer:e.target.value||null};})}>
              <option value="">Automatic</option>
              {['A','B'].flatMap(team=>D.teams[team].players.map((p,i)=>{const id=`${team}${i}`;return <option key={id} value={id}>#{p.n||i+1} {p.surname||p.name||'Player'} · {D.teams[team].name}</option>}))}
            </select></label>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.scorer})}>Reset scorer to automatic</button></div>
            <div className="f">
              <label>Duration (s)<input type="number" min="1" max="6" step="0.1" value={kf.popup.duration??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),duration:e.target.value===''?null:+e.target.value};})}/></label>
              <label>Size<input type="number" min=".5" max="1.5" step=".05" value={kf.popup.cardSize??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),cardSize:e.target.value===''?null:+e.target.value};})}/></label>
            </div>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.duration;delete f.popup.cardSize})}>Reset duration and size to automatic</button></div>
            <div className="f">
              <label>x<input type="number" min="0" max="1080" value={kf.popup.x??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),x:e.target.value===''?null:+e.target.value};})}/></label>
              <label>y<input type="number" min="0" max="1920" value={kf.popup.y??''} onChange={(e)=>K(f=>{f.popup={...(f.popup||{}),y:e.target.value===''?null:+e.target.value};})}/></label>
            </div>
            <div className="r"><button onClick={()=>K(f=>{delete f.popup.x;delete f.popup.y})}>Reset position to automatic</button></div>
            <button onClick={()=>{
              if(kf.popup.enabled!==true) K(f=>{f.popup={...(f.popup||{}),enabled:true,kind:'goal'}});
              const hold=(D.kfs||[]).find(f=>f.id===kf.id);
              onPreviewPopup?.(matchTimeToPresentationTime(D, hold?.t??kf.t));
            }}>Preview pop-up</button>
          </>}
        </Section>
        <Section title="Substitution notification">
          <small className="hint">Editing keyframe {sel + 1}</small>
          <div className="r">
            <button className="pri" onClick={()=>K(f=>{f.banner={...(f.banner||{}),type:'sub',visible:true,duration:2.5,team:'A',swaps:[{team:'A'}]};})}>Add</button>
            <button className="dng" onClick={()=>K(f=>{delete f.banner})}>Remove</button>
          </div>
          {kf.banner?.type === 'sub' && <>
            <>
              {(kf.banner.swaps?.length?kf.banner.swaps:[{team:kf.banner.team||'A',incoming:kf.banner.incoming,outgoing:kf.banner.outgoing}]).map((swap,index)=><div className="f" key={index}>
                <label>Team<select value={swap.team||kf.banner.team||'A'} onChange={(e)=>K(f=>{f.banner={...(f.banner||{})};const swaps=[...(f.banner.swaps?.length?f.banner.swaps:[{team:f.banner.team||'A',incoming:f.banner.incoming,outgoing:f.banner.outgoing}])];swaps[index]={...(swaps[index]||{}),team:e.target.value};f.banner.swaps=swaps.slice(0,4);})}><option value="A">{D.teams.A.name}</option><option value="B">{D.teams.B.name}</option></select></label>
                <label>Outgoing<select value={swap.outgoing||''} onChange={(e)=>K(f=>{f.banner={...(f.banner||{})};const swaps=[...(f.banner.swaps?.length?f.banner.swaps:[{}])];swaps[index]={...(swaps[index]||{}),outgoing:e.target.value||null};f.banner.swaps=swaps.slice(0,4);})}><option value="">Select player</option>{['A','B'].flatMap(team=>D.teams[team].players.map((p,i)=><option key={`${team}${i}`} value={`${team}${i}`}>#{p.n||i+1} {p.surname||p.name||'Player'}</option>))}</select></label>
                <label>Incoming<select value={swap.incoming||''} onChange={(e)=>K(f=>{f.banner={...(f.banner||{})};const swaps=[...(f.banner.swaps?.length?f.banner.swaps:[{}])];swaps[index]={...(swaps[index]||{}),incoming:e.target.value||null};f.banner.swaps=swaps.slice(0,4);})}><option value="">Select player</option>{['A','B'].flatMap(team=>D.teams[team].players.map((p,i)=><option key={`${team}${i}`} value={`${team}${i}`}>#{p.n||i+1} {p.surname||p.name||'Player'}</option>))}</select></label>
              </div>)}
              <div className="r"><button onClick={()=>K(f=>{f.banner={...(f.banner||{})};const swaps=f.banner.swaps?.length?[...f.banner.swaps]:[{}];if(swaps.length<4){swaps.push({team:swaps[0]?.team||'A'});f.banner.swaps=swaps;}})}>Add swap</button><button onClick={()=>K(f=>{f.banner={...(f.banner||{})};const swaps=[...(f.banner.swaps||[])];swaps.pop();if(swaps.length)f.banner.swaps=swaps;else delete f.banner.swaps;})}>Remove swap</button></div>
            </>
            <div className="f">
              <label>Minute<input type="number" step="0.1" value={kf.banner.minute??kf.minute??0} onChange={(e)=>K(f=>{f.banner={...(f.banner||{}),minute:e.target.value===''?null:+e.target.value};})}/></label>
              <label>Duration (s)<input type="number" min="1" max="8" step="0.1" value={kf.banner.duration??2.5} onChange={(e)=>K(f=>{f.banner={...(f.banner||{}),duration:+e.target.value};})}/></label>
            </div>
            <label className="hint toggle-row"><input type="checkbox" checked={kf.banner.visible!==false} onChange={(e)=>K(f=>{f.banner={...(f.banner||{}),visible:e.target.checked};})}/>Visible</label>
            <label>Text override<input value={kf.banner.text||''} onChange={(e)=>K(f=>{f.banner={...(f.banner||{}),text:e.target.value||undefined};})}/></label>
          </>}
        </Section></>}
        {kfSub==='movements'&&<><Section title="Movement inspector"><small className="hint">{kf.generated?'API / generated':'Manual keyframe'}{kf.manual?.modified?' · manually modified':''}</small>{kf.movements?Object.entries(kf.movements).map(([id,m])=>{const p=D.teams[id[0]]?.players[+id.slice(1)];if(!p)return null;const s=movementStats(m.start,m.end,m.duration);return <button className={'mrow '+(se===id?'on':'')} key={id} onClick={()=>setSe(id)}><b>{p.name||`#${p.n}`}</b><small>{id} · {s.distance} m · {s.duration}s · {m.type}</small></button>}):<p className="hint">Movement metadata will appear after editing or playback.</p>}<div className="r"><button onClick={()=>upd(d=>d.kfs.forEach((f,i)=>ensureMovementMeta(f,i?d.kfs[i-1]:null,d)))}>Refresh</button><button onClick={()=>K(f=>{delete f.manual;f.generated={source:'api'}})}>Reset edits</button></div></Section>
          {se && se !== 'ball' && <Section title="Special movements">
            {!kf.hold || kf.hold !== se ? <p className="hint">Only the ball carrier can use a spin. {se} is not the holder.</p> : null}
            <label>Type<select value={kf.specials?.[se]?.type || 'none'} disabled={kf.hold !== se} onChange={(e)=>K(f=>{f.specials={...(f.specials||{})};if(e.target.value==='none')delete f.specials[se];else f.specials[se]={type:e.target.value,start:0,duration:1.2,dir:'forward',vfx:true,sound:true};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}><option value="none">None</option><option value="spin">Spin</option><option value="auto">Auto</option></select></label>
            {kf.specials?.[se] && kf.hold === se && <><div className="f"><label>Start offset (s)<input type="number" min="0" step="0.1" value={kf.specials[se].start||0} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],start:+e.target.value};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/></label><label>Duration (s)<input type="number" min="0.2" step="0.1" value={kf.specials[se].duration||1.2} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],duration:+e.target.value};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/></label></div><div className="f"><label>Number of spins<input type="number" min="1" max="12" step="1" value={kf.specials[se].revolutions||2} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],revolutions:Math.max(1,+e.target.value||1)};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/></label><label>Direction<input value={kf.specials[se].dir||'forward'} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],dir:e.target.value};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/></label></div><label className="hint toggle-row"><input type="checkbox" checked={kf.specials[se].vfx!==false} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],vfx:e.target.checked};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/>VFX</label><label className="hint toggle-row"><input type="checkbox" checked={kf.specials[se].sound!==false} onChange={(e)=>K(f=>{f.specials[se]={...f.specials[se],sound:e.target.checked};f.manual={...(f.manual||{}),modified:true,source:'manual',players:[...(f.manual?.players||[]),se]}})}/>Sound</label></>}
          </Section>}
        </>}

{kfSub === 'players' && <>
  <Section title="Manual substitution">
    <div className="f">
      <label>Team
        <select value={subTeam} onChange={(e) => {
          setSubTeam(e.target.value);
          setSubOut(0);
          setSubIn(0);
        }}>
          <option value="A">Home</option>
          <option value="B">Away</option>
        </select>
      </label>

      <label>Outgoing player
        <select value={subOutIndex} onChange={(e) => setSubOut(+e.target.value)}>
          {subOutgoing.map(({ p, i }) =>
            <option key={i} value={i}>
              OUT · #{p.n || i + 1} {p.name || `Player ${i + 1}`}
            </option>
          )}
        </select>
      </label>

      <label>Incoming player
        <select value={subInIndex} onChange={(e) => setSubIn(+e.target.value)}>
          {subIncoming.map(({ p, i }) =>
            <option key={i} value={i}>
              IN · #{p.n || i + 1} {p.name || `Player ${i + 1}`}
            </option>
          )}
        </select>
      </label>
    </div>

    <label className="hint">
      Substitution duration (seconds)
      <input
        type="range"
        min="0.6"
        max="5"
        step="0.1"
        value={kf.subDuration || 2.4}
        onChange={(e) => K(f => {
          const duration = +e.target.value;
          f.subDuration = duration;
          if (f.movements) {
            Object.values(f.movements).forEach(m => m.duration = duration);
          }
        })}
      />
      <small>{(kf.subDuration || 2.4).toFixed(1)} s</small>
    </label>

    <button
      className="pri"
      disabled={subOutIndex < 0 || subInIndex < 0 || subOutIndex === subInIndex}
      onClick={() => {
        if (subOutIndex < 0 || subInIndex < 0 || subOutIndex === subInIndex) return;
        K(f => {
          const out = subTeam + subOutIndex;
          const inPlayer = subTeam + subInIndex;
          const prev = D.kfs[sel - 1];
          const bench = benchFor(subTeam, frameSw(f));
          const spot = [...(prev?.[subTeam]?.[subOutIndex] || f[subTeam][subOutIndex])];

          f.subs = [{ o: out, i: inPlayer, k: subTeam }];
          f.ev = 'sub';
          f.isolation = 'substitution';
          f.actor = inPlayer;
          f.subDuration = f.subDuration || 2.4;
          f.field = 'full';
          f.hold = null;
          delete f.ballMovement;

          f[subTeam][subOutIndex] = [...bench];
          f[subTeam][subInIndex] = [...spot];

          f.movements = {
            [out]: {
              start: [...spot],
              end: [...bench],
              duration: f.subDuration,
              type: 'benchExit',
              benchPoint: [...bench]
            },
            [inPlayer]: {
              start: [...bench],
              end: [...spot],
              duration: f.subDuration,
              type: 'benchEntry',
              benchPoint: [...bench]
            }
          };

          f.comment = {
            type: 'sub',
            text: `Substitution: ${D.teams[subTeam].players[subInIndex]?.name || '#' + D.teams[subTeam].players[subInIndex]?.n || 'Player'} enters for ${D.teams[subTeam].players[subOutIndex]?.name || '#' + D.teams[subTeam].players[subOutIndex]?.n || 'Player'}`
          };

          f.hidden = [
            ...new Set([
              ...(f.hidden || []).filter(id => id !== inPlayer && id !== out),
              out
            ])
          ];

          f.subAfter = { incoming: inPlayer, outgoing: out };
          f.manual = { modified: true, source: 'manual' };
        });
      }}
    >
      Generate substitution paths
    </button>
  </Section>

  <Section title="Players on the pitch in this keyframe">
    {['A', 'B'].map(team => (
      <div key={team}>
        <small className="hint">{D.teams[team].name}</small>

        {D.teams[team].players.map((p, i) => {
          const id = team + i;
          const on = isVisibleAt(D, id, kf.t, kf);

          return (
            <div className={'prow row' + (se === id ? ' on' : '')} key={id}>
              <i style={{
                background: D.teams[team].color,
                opacity: on ? 1 : 0.3
              }} />

              <b>#{p.n}</b>
              <span className="nm">{p.name || `Player ${i + 1}`}</span>

              <button onClick={() => setSe(id)} disabled={!on}>
                Move
              </button>

              {on ? (
                <button className="dng" onClick={() => kf.preset
                  ? onKeyframePlayerVisibility?.(id, false)
                  : onLeave(id)}>
                  Remove
                </button>
              ) : (
                kf.preset
                  ? <button className="pri" onClick={() => onKeyframePlayerVisibility?.(id, true)}>Add</button>
                  : <>
                    <button className="pri" onClick={() => onJoin(team, i, 'formation')}>Add in formation</button>
                    <button onClick={() => onJoin(team, i, 'click')}>Place on pitch</button>
                  </>
              )}
            </div>
          );
        })}
      </div>
    ))}

    <p className="hint">
      {kf.preset
        ? 'Preset group changes affect only this keyframe.'
        : "Add or remove changes the player's match presence from this keyframe onward. Earlier keyframes are not changed."}
    </p>
  </Section>

  {se && se !== 'ball' && kf[se[0]]?.[+se.slice(1)] && (
    <Section title={`Position · ${D.teams[se[0]].players[+se.slice(1)]?.name || '#' + D.teams[se[0]].players[+se.slice(1)]?.n}`}>
      <div className="f">
        <label>
          X (0–68)
          <input
            type="number"
            step="0.5"
            value={kf[se[0]][+se.slice(1)][0]}
            onChange={(e) => K(f => {
              f[se[0]][+se.slice(1)][0] = +e.target.value;
              const id = `${se[0]}${+se.slice(1)}`;
              f.manual = {
                ...(f.manual || {}),
                modified: true,
                source: 'manual',
                players: [...new Set([...(f.manual?.players || []), id])]
              };
            })}
          />
        </label>

        <label>
          Y (0–105)
          <input
            type="number"
            step="0.5"
            value={kf[se[0]][+se.slice(1)][1]}
            onChange={(e) => K(f => {
              f[se[0]][+se.slice(1)][1] = +e.target.value;
              const id = `${se[0]}${+se.slice(1)}`;
              f.manual = {
                ...(f.manual || {}),
                modified: true,
                source: 'manual',
                players: [...new Set([...(f.manual?.players || []), id])]
              };
            })}
          />
        </label>
      </div>

      <p className="hint">
        You can also click the pitch to move the selected player in this keyframe.
      </p>
    </Section>
  )}
  {se === 'ball' && (
    <Section title="Ball position">
      <div className="f">
        <label>
          X
          <input type="number" step="0.5" value={kf.ball?.[0] ?? 34}
            onChange={(e) => K(f => { f.ball[0] = +e.target.value; f.hold = null; })}/>
        </label>
        <label>
          Y
          <input type="number" step="0.5" value={kf.ball?.[1] ?? 52.5}
            onChange={(e) => K(f => { f.ball[1] = +e.target.value; f.hold = null; })}/>
        </label>
      </div>
      <p className="hint">Ball coordinates may leave the pitch. Projection-safe limits are applied automatically.</p>
    </Section>
  )}
</>}

        {kfSub==='stats'&&<Section title="Score, possession & match statistics"><div className="g4"><span/><span>{D.teams.A.name}</span><span>{D.teams.B.name}</span>{STATS.map(([key,label])=>[<span key={key}>{label}</span>,<input key={key+'a'} type="number" step={key==='xg'?0.01:1} value={kf.stats?.[key]?.[0]??''} placeholder={key==='xg'?'Auto':''} onChange={(e)=>K(f=>{f.stats[key]=Array.isArray(f.stats[key])?f.stats[key]:[null,null];f.stats[key][0]=e.target.value===''?null:+e.target.value})}/>,<input key={key+'b'} type="number" step={key==='xg'?0.01:1} value={kf.stats?.[key]?.[1]??''} placeholder={key==='xg'?'Auto':''} onChange={(e)=>K(f=>{f.stats[key]=Array.isArray(f.stats[key])?f.stats[key]:[null,null];f.stats[key][1]=e.target.value===''?null:+e.target.value})}/>])}</div></Section>}
      </>}
      {tab === 'fo' && <>
        <SubTabs items={[['team','Team layout'],['halves','Half setup']]} value={formationSub} onChange={setFormationSub}/>
        <div className="r"><span className="seg2">{[['first','1st half'],['second','2nd half']].map(([h,l])=><button key={h} className={formationHalf===h?'pri':''} onClick={()=>setFormationHalf(h)}>{l}</button>)}</span></div>
        {formationSub==='team'?['A','B'].map(k=> <Section key={k} title={`${k==='A'?'Home':'Away'} · ${D.teams[k].name}`}><label className="hint">Preset<select value={D.teams[k].formation||'4-3-3'} onChange={(e)=>upd(d=>setTeamFormation(d,k,formationHalf,e.target.value))}>{Object.keys(FORMATIONS).map(x=> <option key={x}>{x}</option>)}</select></label><div className="r"><button onClick={()=>upd(d=>setTeamFormation(d,k,formationHalf,D.teams[k].formation||'4-3-3'))}>Apply preset</button><button onClick={()=>upd(d=>d.kfs.forEach(kf=>{if((formationHalf==='second')!==frameSw(kf))return;(kf[k]||[]).forEach((q,i)=>kf[k][i]=mirrorPitch(q))}))}>Mirror</button><button onClick={()=>upd(d=>setTeamFormation(d,k,formationHalf,D.teams[k].formation||'4-3-3',true))}>Mirror & apply</button></div></Section>):<Section title="Copy & reset"><p className="hint">Choose a team and preset to update only the selected half. Dragging a player on the pitch edits the current keyframe without replacing unrelated positions.</p></Section>}
      </>}
      {tab === 'pl' && <>
        <SubTabs items={[['check','Lineup check'],['active','Active / bench'],['roster','Full roster'],['spotlight','Spotlight']]} value={playerSub} onChange={setPlayerSub}/>
        {playerSub==='check'&&['A','B'].map(k=>{
          const T=D.teams[k], count=T.starterCount??T.players.filter(p=>!p.bench).length;
          const starters=T.players.slice(0,count), warnings=D.meta.lineupWarnings?.[k]||[];
          return <Section key={k} title={`${k==='A'?'Home':'Away'} · ${T.name} · ${T.formation||'formation unavailable'}`}>
            {warnings.length
              ? <ul className="lineup-warnings">{warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>
              : <small className="hint lineup-ok">No lineup fallback warnings.</small>}
            <div className="lineup-table-wrap"><table className="lineup-table">
              <thead><tr><th>Shirt / player</th><th>Row:col</th><th>Role</th><th>position_id</th><th>pitch_x</th><th>pitch_y</th></tr></thead>
              <tbody>{starters.map((p,i)=><tr key={`${k}${i}`}>
                <td>#{p.n||i+1} {p.name||'Unnamed'}</td>
                <td>{p.row&&p.col?`${p.row}:${p.col}`:'—'}</td>
                <td><select aria-label={`Role for ${p.name||`#${p.n||i+1}`}`} value={p.roleLocked?p.role:'auto'} onChange={(e)=>onRoleChange(k,i,e.target.value)}>
                  <option value="auto">Auto ({p.autoRole||p.role||'MID'})</option>
                  <option value="GK">GK</option><option value="DEF">DEF</option><option value="MID">MID</option><option value="FWD">FWD</option>
                </select></td>
                <td>{p.apiPositionId??'—'}</td><td>{p.apiPitchX??'—'}</td><td>{p.apiPitchY??'—'}</td>
              </tr>)}</tbody>
            </table></div>
          </Section>;
        })}
        {playerSub==='check' && D.meta.lineupWarnings?.engineMovement?.length > 0 &&
          <Section title={`Movement validation · ${D.meta.lineupWarnings.engineMovement.length} warning(s)`}>
            {D.meta.lineupWarnings.engineMovement.map((warning, index) =>
              <small className="narration-warning" key={index}>{warning}</small>
            )}
          </Section>}
        {playerSub==='active'&&['A','B'].map(k=>{const active=D.teams[k].players.map((p,i)=>({p,i,id:k+i})).filter(({p})=>p.join!== 'never'&&!p.bench);const bench=D.teams[k].players.map((p,i)=>({p,i,id:k+i})).filter(({p})=>p.join==='never'||p.bench);return <Section key={k} title={`${k==='A'?'Home':'Away'} · ${D.teams[k].name}`}><div className="r"><button onClick={()=>setBulk(active.map(x=>x.id))}>Select active</button><button onClick={()=>setBulk(bench.map(x=>x.id))}>Select bench</button><button onClick={()=>setBulk([])}>Clear</button></div><small className="hint">On pitch ({active.length})</small>{active.map(({p,i,id})=><label className="prow row" key={id}><input type="checkbox" checked={bulk.includes(id)} onChange={()=>setBulk(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id])}/><i style={{background:D.teams[k].color}}/><b>#{p.n}</b><span className="nm" onClick={()=>setSe(id)}>{p.name||'Unnamed'}</span></label>)}<small className="hint">Substitution bench ({bench.length})</small>{bench.map(({p,i,id})=><label className="prow row" key={id}><input type="checkbox" checked={bulk.includes(id)} onChange={()=>setBulk(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id])}/><i style={{background:D.teams[k].color}}/><b>#{p.n}</b><span className="nm" onClick={()=>setSe(id)}>{p.name||'Unnamed'}</span></label>)}</Section>})}
        {playerSub==='active'&&<Section title="Bulk actions"><div className="r"><button className="pri" disabled={!bulk.length} onClick={()=>bulk.forEach(id=>onJoin(id[0],+id.slice(1)))}>Add selected to this keyframe</button><button className="dng" disabled={!bulk.length} onClick={()=>upd(d=>bulk.forEach(id=>d.teams[id[0]].players[+id.slice(1)].join='never'))}>Move to bench</button></div></Section>}
        {playerSub==='roster'&&<>
        {['A', 'B'].map((k) => { const T = D.teams[k]; return (
          <div className="team" key={k}>
            <div className="th"><b>{k === 'A' ? 'Home' : 'Away'}: {T.name}</b>
              <input type="color" value={T.color} onChange={(e) => upd((d) => { d.teams[k].color = e.target.value; })} />
              <span className="cnt"><button onClick={() => setN(k, T.players.length - 1)}>−</button><span>{T.players.length}</span><button onClick={() => setN(k, T.players.length + 1)}>+</button></span></div>
            {T.players.map((p, i) => { const id = k + i, on = se === id; return (
              <div key={id} className={'prow' + (on ? ' on' : '')}>
                <div className="row" onClick={(e) => (!on ? setSe(id) : e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON' && setSe(null))}><i style={{ background: T.color }} />
                  <input className="n" type="number" min="0" max="99" value={p.n} title="Shirt number" onChange={(e) => player(k, i, { n: e.target.value })} />
                  <input className="nm" placeholder="Name (optional)" value={p.name || ''} onChange={(e) => player(k, i, { name: e.target.value })} /></div>
                {on && <div className="photo">
                  <label className="hint">Lineup role
                    <select value={p.roleLocked ? p.role : 'auto'} onChange={(e) => onRoleChange(k, i, e.target.value)}>
                      <option value="auto">Auto ({p.autoRole || p.role || 'MID'})</option>
                      <option value="GK">Goalkeeper</option>
                      <option value="DEF">Defender</option>
                      <option value="MID">Midfielder</option>
                      <option value="FWD">Forward</option>
                    </select>
                  </label>
                  <small className="hint">Auto uses detected formation rows for starters and category IDs for substitutes. Lock a role to keep your correction when re-simulating.{p.apiPositionId != null ? ` PitchAPI position ID: ${p.apiPositionId}.` : ''}</small>
                  <div className="r" style={{ justifyContent: 'flex-start' }}><button className="dng" onClick={() => delPlayer(id)}>Delete player (Del)</button>{p.join != null && <span className="hint">joins at keyframe {D.kfs.findIndex((x) => x.id === p.join) + 1}</span>}</div>
                </div>}
                {on && <PhotoControls obj={p.photo ? { src: p.photo, size: p.size, zoom: p.zoom, x: p.x, y: p.y } : null} onChange={(o) => player(k, i, o ? { photo: o.src, size: o.size, zoom: o.zoom, x: o.x, y: o.y } : { photo: null, size: 1, zoom: 1, x: 0, y: 0 })} />}
              </div>); })}
          </div>); })}
        {['A','B'].map(k=>{const active=D.teams[k].players.map((p,i)=>({p,i,id:k+i})).filter(({p})=>p.join!== 'never'&&!p.bench);const bench=D.teams[k].players.map((p,i)=>({p,i,id:k+i})).filter(({p})=>p.join==='never'||p.bench);return <div className="team" key={'mg'+k}><b>{k==='A'?'Home':'Away'} players</b>
          <div className="r"><button onClick={()=>setBulk(active.map(x=>x.id))}>Select all active</button><button onClick={()=>setBulk(bench.map(x=>x.id))}>Select bench</button><button onClick={()=>setBulk([])}>Clear</button></div>
          <small className="hint">On pitch ({active.length})</small>{active.map(({p,i,id})=><label className="prow row" key={id}><input type="checkbox" checked={bulk.includes(id)} onChange={()=>setBulk(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id])}/><i style={{background:D.teams[k].color}}/><b>#{p.n}</b><span className="nm" onClick={()=>setSe(id)}>{p.name||'Unnamed'}</span></label>)}
          <small className="hint">Substitution bench ({bench.length})</small>{bench.map(({p,i,id})=><label className="prow row" key={id}><input type="checkbox" checked={bulk.includes(id)} onChange={()=>setBulk(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id])}/><i style={{background:D.teams[k].color}}/><b>#{p.n}</b><span className="nm" onClick={()=>setSe(id)}>{p.name||'Unnamed'}</span></label>)}
        </div>})}
        <div className="r"><button className="pri" disabled={!bulk.length} onClick={()=>bulk.forEach(id=>onJoin(id[0],+id.slice(1)))}>Add selected to this keyframe</button><button className="dng" disabled={!bulk.length} onClick={()=>upd(d=>bulk.forEach(id=>{d.teams[id[0]].players[+id.slice(1)].join='never'}))}>Move selected to bench</button></div>
        </>}
        {playerSub==='spotlight'&&<Section title="Player photo spotlight">
          {!se || se==='ball'?<small className="hint">Select a player on the pitch first.</small>:<>
            <label className="hint toggle-row"><input type="checkbox" checked={!!kf.spotlights?.[se]?.visible} onChange={(e)=>upd(d=>{d.kfs[sel].spotlights=d.kfs[sel].spotlights||{};d.kfs[sel].spotlights[se]={...(d.kfs[sel].spotlights[se]||{x:540,y:960,size:220}),visible:e.target.checked}})}/>Show spotlight</label>
            <label className="sl">Size<input type="range" min="80" max="500" value={kf.spotlights?.[se]?.size||220} onChange={(e)=>upd(d=>{d.kfs[sel].spotlights=d.kfs[sel].spotlights||{};d.kfs[sel].spotlights[se]={...(d.kfs[sel].spotlights[se]||{visible:true,x:540,y:960}),size:+e.target.value}})}/></label>
            <div className="f">
              <label>X<input type="number" min="0" max="1080" value={kf.spotlights?.[se]?.x||540} onChange={(e)=>upd(d=>{d.kfs[sel].spotlights=d.kfs[sel].spotlights||{};d.kfs[sel].spotlights[se]={...(d.kfs[sel].spotlights[se]||{visible:true,size:220,y:960}),x:+e.target.value}})}/></label>
              <label>Y<input type="number" min="0" max="1920" value={kf.spotlights?.[se]?.y||960} onChange={(e)=>upd(d=>{d.kfs[sel].spotlights=d.kfs[sel].spotlights||{};d.kfs[sel].spotlights[se]={...(d.kfs[sel].spotlights[se]||{visible:true,size:220,x:540}),y:+e.target.value}})}/></label>
            </div>
            <div className="r"><button onClick={()=>onPlaceSpotlight?.(se)}>Place by clicking the canvas</button><button onClick={()=>upd(d=>{const setting=structuredClone(d.kfs[sel].spotlights?.[se]||{visible:true,x:540,y:960,size:220});for(let i=sel+1;i<d.kfs.length;i++)d.kfs[i].spotlights=d.kfs[i].spotlights||{},d.kfs[i].spotlights[se]=structuredClone(setting)})}>Apply to next keyframes</button></div>
          </>}
        </Section>}
      </>}
      {tab === 'ev' && <>
        <SubTabs items={ [['types','Event types'],['notifications','Notifications'],['inventory','Event list']] } value={eventSub} onChange={setEventSub}/>
        {eventSub === 'types' ? <>
          {['sub', 'yellow', 'red'].map((kind) => {
            const list = (D.events || []).filter((event) =>
              kind === 'sub' ? event.kind === 'sub' : event.kind === 'card' && (kind === 'red' ? event.red : !event.red)
            );
            const enabled = D.evOn?.[kind] !== false && !(kind === 'yellow' || kind === 'red' && D.evOn?.card === false);
            const key = kind === 'sub' ? 'sub' : 'card';
            const title = kind === 'sub' ? 'Substitutions' : kind === 'yellow' ? 'Yellow cards' : 'Red cards';
            const count = D.kfs.filter((frame) =>
              kind === 'sub' ? frame.ev === 'sub' || frame.htSubs?.length :
                kind === 'yellow' ? frame.comment?.type === 'yellow' :
                  frame.comment?.type === 'red'
            ).length;
            return <Section key={kind} title={title}>
              <label className="hint toggle-row">
                <input type="checkbox" checked={enabled} onChange={(event) => {
                  const next = structuredClone(D);
                  const message = setEvents(next, key, event.target.checked);
                  upd((d) => Object.assign(d, next));
                  setMsg(message);
                }} />
                Enabled
              </label>
              <small className="hint">{list.length} event(s) · {count} keyframes</small>
            </Section>;
          })}
          <Section title="Generated timeline keyframes">
            {[
              ['firstHalfOpening', '1st-half opening movements', (frame) => frame.initial && frame.half === 1 && frame.t > 0 && !frame.htSubs],
              ['secondHalfOpening', '2nd-half opening movements', (frame) => frame.initial && frame.half === 2 && frame.t > 0 && !frame.htSubs && frame.ph !== 'H2'],
              ['goals', 'Goals', (frame) => frame.ev === 'goal' || frame.goalFor || frame.comment?.type === 'goal'],
              ['eventIdle', 'Idle movement after events/presets/substitutions', (frame) => frame.generated?.source === 'idle-event'],
              ['fittingIdle', 'Idle keyframes that fill the replay window', (frame) => ['stat-filler', 'time-filler'].includes(frame.generated?.source)]
            ].map(([key, label, matches]) => {
              const count = D.kfs.filter(matches).length;
              return <div key={key}>
                <label className="hint toggle-row">
                  <input
                    type="checkbox"
                    checked={D.meta?.simulationFrameVisibility?.[key] !== false}
                    onChange={(event) => setSimulationFrameVisibility(key, event.target.checked)}
                  />
                  {label}
                </label>
                <small className="hint">{count} keyframe(s) · hidden from the timeline when disabled</small>
              </div>;
            })}
          </Section>
        </> : eventSub === 'notifications' ? <>
          <Section title="Notifications">
            <div className="r">
              <button onClick={()=>upd(d=>{d.meta.overlays.notifications.items=buildNotifications(d)})}>Reset to match events</button>
            </div>
            <p className="hint">Add, remove and edit notifications in Keyframe → Moment → Notification. Select a keyframe first.</p>
          </Section>
          <Section title="Notification settings">
            <label className="hint toggle-row"><input type="checkbox" checked={D.meta.overlays.notifications.enabled} onChange={(e)=>upd(d=>{d.meta.overlays.notifications.enabled=e.target.checked})}/>Enabled</label>
            <label className="sl">Width<input type="range" min="320" max="1000" value={D.meta.overlays.notifications.width} onChange={(e)=>upd(d=>{d.meta.overlays.notifications.width=+e.target.value})}/></label>
            <label className="sl">Height<input type="range" min="60" max="180" value={D.meta.overlays.notifications.height} onChange={(e)=>upd(d=>{d.meta.overlays.notifications.height=+e.target.value})}/></label>
            <label className="sl">Vertical position<input type="range" min="0" max="1920" value={D.meta.overlays.notifications.y} onChange={(e)=>upd(d=>{d.meta.overlays.notifications.y=+e.target.value})}/></label>
          </Section>
        </> : <Section title="Match events">
          <div className="mlist">
            {(D.events || []).map((event, index) => {
              const names = (event.swaps || []).map((swap) => {
                const incoming = D.teams[swap.k]?.players[swap.i];
                const outgoing = D.teams[swap.k]?.players[swap.o];
                const incomingName = incoming?.name || (incoming ? `#${incoming.n}` : 'IN');
                const outgoingName = outgoing?.name || (outgoing ? `#${outgoing.n}` : 'OUT');
                return `${incomingName} ↔ ${outgoingName}${swap.m != null ? ` (${swap.m}')` : ''}`;
              }).join(', ') || event.text || 'Card event';
              return <button className="mrow" key={event.id || index} onClick={() => {
                const frameIndex = D.kfs.findIndex((frame) =>
                  frame.evId === event.id || event.kind === 'goal' && frame.comment?.type === 'goal' && frame.minute === event.m
                );
                if (frameIndex >= 0 && onSelectKeyframe) onSelectKeyframe(frameIndex);
                else setMsg(`Event at ${event.m}' has no matching keyframe`);
              }}>
                <b>{event.m}'</b>
                <small>{names}</small>
              </button>;
            })}
          </div>
        </Section>}
      </>}
      {tab === 'ma' && <>
        <SubTabs items={[['teams','Teams'],['display','Display'],['overlays','Overlays'],['sound','Sound'],['visual','Visual'],['rules','Rules']]} value={matchSub} onChange={setMatchSub}/>
        {matchSub==='teams'
          ? <>
              <Section title="Team names">
                <div className="f">
                  <label>Home team name<input value={D.teams.A.name} onChange={(e)=>upd(d=>{d.teams.A.name=e.target.value})}/></label>
                  <label>Away team name<input value={D.teams.B.name} onChange={(e)=>upd(d=>{d.teams.B.name=e.target.value})}/></label>
                </div>
              </Section>
              {['A','B'].map(k=>{
                const team=D.teams[k], defaults=TEAM_LAYOUT_DEFAULTS[k];
                const layoutControl=(group,property,label,min,max)=>{
                  const key=group==='badge'?'badgeLayout':'nameLayout';
                  return <label>{label}<input type="number" min={min} max={max} step="1"
                    value={team[key]?.[property]??defaults[group][property]}
                    onChange={(e)=>upd(d=>{d.teams[k][key]={...(d.teams[k][key]||{}),[property]:+e.target.value}})}/></label>;
                };
                return <Section key={k} title={`${k==='A'?'Home':'Away'} badge`}>
                  <div className="th">{team.badge&&<img src={team.badge} alt="" style={{height:34}}/>}<label className="up">Upload<input type="file" accept="image/*" hidden onChange={async(e)=>{const f=e.target.files[0];if(f){const src=await readPhoto(f,true);upd(d=>{d.teams[k].badge=src})}e.target.value=''}}/></label>{team.badge&&<button onClick={()=>upd(d=>{d.teams[k].badge=null})}>Remove</button>}</div>
                  <label className="hint">Team and pitch color<input type="color" value={team.color} onChange={(e)=>upd(d=>{d.teams[k].color=e.target.value})}/></label>
                  <small className="hint">Badge position and size</small>
                  <div className="f">{layoutControl('badge','x','Badge X',0,1080)}{layoutControl('badge','y','Badge Y',0,400)}{layoutControl('badge','size','Badge size',10,300)}</div>
                  <small className="hint">Team name position and size</small>
                  <div className="f">{layoutControl('name','x','Name X',0,1080)}{layoutControl('name','y','Name Y',0,400)}{layoutControl('name','size','Name size',8,72)}</div>
                </Section>;
              })}
            </>
          : matchSub === 'display' ? <>
              <Section title="Pitch display">
                <label className="hint">Pitch fit<select value={D.meta.fit||'stretch'} onChange={(e)=>upd(d=>{d.meta.fit=e.target.value})}><option value="stretch">Stretch to fill the board</option><option value="crop">Keep proportions</option></select></label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showNames} onChange={(e)=>upd(d=>{d.meta.showNames=e.target.checked})}/>Show player names</label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showZoneDebug} onChange={(e)=>upd(d=>{d.meta.showZoneDebug=e.target.checked})}/>Zones</label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showReactionRadius} onChange={(e)=>upd(d=>{d.meta.showReactionRadius=e.target.checked})}/>Reaction radius</label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showLeash} onChange={(e)=>upd(d=>{d.meta.showLeash=e.target.checked})}/>Leash</label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showHomePosition} onChange={(e)=>upd(d=>{d.meta.showHomePosition=e.target.checked})}/>Home position</label>
                <label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showTargetLines} onChange={(e)=>upd(d=>{d.meta.showTargetLines=e.target.checked})}/>Target lines</label>
                {import.meta.env.DEV&&<label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showLineupDebug} onChange={(e)=>upd(d=>{d.meta.showLineupDebug=e.target.checked})}/>Show lineup debug</label>}
                {import.meta.env.DEV&&<label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showPitchDebug} onChange={(e)=>upd(d=>{d.meta.showPitchDebug=e.target.checked})}/>Show pitch boundary + calibration</label>}
                {import.meta.env.DEV&&<label className="hint toggle-row"><input type="checkbox" checked={!!D.meta.showVisualDebug} onChange={(e)=>upd(d=>{d.meta.showVisualDebug=e.target.checked})}/>Show visual flash zones</label>}
              </Section>
            </> : matchSub === 'overlays'
              ? <>
                <Section title="Channel logo">
                  <label>Logo path<input value={D.meta.overlays.channelLogo||''} onChange={(e)=>upd(d=>{d.meta.overlays.channelLogo=e.target.value})}/></label>
                  <small className="hint">External paths must be browser-accessible. The overlay remains usable if the logo fails.</small>
                </Section>
                <Section title="Half-time / full-time summary">
                  <label className="hint toggle-row"><input type="checkbox" checked={D.meta.overlays.summary.enabled!==false} onChange={(e)=>upd(d=>{d.meta.overlays.summary.enabled=e.target.checked})}/>Enabled</label>
                  <label className="sl">Half-time stats<input type="range" min="1" max="60" step="0.5" value={D.meta.overlays.summary.firstHalfSeconds ?? D.meta.overlays.summary.seconds} onChange={(e)=>upd(d=>{d.meta.overlays.summary.firstHalfSeconds=+e.target.value})}/><span>{D.meta.overlays.summary.firstHalfSeconds ?? D.meta.overlays.summary.seconds} s</span></label>
                  <label className="sl">Full-time stats<input type="range" min="1" max="60" step="0.5" value={D.meta.overlays.summary.fullTimeSeconds ?? D.meta.overlays.summary.seconds} onChange={(e)=>upd(d=>{d.meta.overlays.summary.fullTimeSeconds=+e.target.value})}/><span>{D.meta.overlays.summary.fullTimeSeconds ?? D.meta.overlays.summary.seconds} s</span></label>
                  <label className="sl">Blur<input type="range" min="0" max="40" value={D.meta.overlays.summary.blur} onChange={(e)=>upd(d=>{d.meta.overlays.summary.blur=+e.target.value})}/></label>
                  <label className="sl">Panel size<input type="range" min=".45" max="1" step=".01" value={D.meta.overlays.summary.panelSize} onChange={(e)=>upd(d=>{d.meta.overlays.summary.panelSize=+e.target.value})}/></label>
                  <label className="sl">Logo size<input type="range" min="80" max="360" value={D.meta.overlays.summary.logoSize} onChange={(e)=>upd(d=>{d.meta.overlays.summary.logoSize=+e.target.value})}/></label>
                  <div className="r">
                    <button onClick={()=>{const f=D.kfs.find(k=>k.ph==='HT');if(f)onPreviewPopup?.(matchTimeToPresentationTime(D,f.t)+(D.meta.overlays.summary.firstHalfSeconds ?? D.meta.overlays.summary.seconds)/2)}}>Preview half-time</button>
                    <button onClick={()=>{const f=D.kfs.find(k=>k.ph==='FT');if(f)onPreviewPopup?.(matchTimeToPresentationTime(D,f.t)+(D.meta.overlays.summary.fullTimeSeconds ?? D.meta.overlays.summary.seconds)/2)}}>Preview full-time</button>
                  </div>
                </Section>
                <Section title="Card pop-up">
                  <label className="hint toggle-row"><input type="checkbox" checked={normalizeOverlaySettings(D.meta).cardPopup.enabled} onChange={(e)=>upd(d=>{d.meta.overlays.cardPopup={...normalizeOverlaySettings(d.meta).cardPopup,enabled:e.target.checked}})}/>Enabled</label>
                  <label className="sl">Duration<input type="range" min="1" max="15" step="0.5" value={normalizeOverlaySettings(D.meta).cardPopup.duration} onChange={(e)=>upd(d=>{d.meta.overlays.cardPopup={...normalizeOverlaySettings(d.meta).cardPopup,duration:+e.target.value}})}/><span>{normalizeOverlaySettings(D.meta).cardPopup.duration} s</span></label>
                  <label className="sl">Size<input type="range" min="0.6" max="1.5" step="0.05" value={normalizeOverlaySettings(D.meta).cardPopup.size} onChange={(e)=>upd(d=>{d.meta.overlays.cardPopup={...normalizeOverlaySettings(d.meta).cardPopup,size:+e.target.value}})}/><span>{normalizeOverlaySettings(D.meta).cardPopup.size}×</span></label>
                </Section>
                <Section title="Goal pop-up">
                  <label className="hint toggle-row"><input type="checkbox" checked={D.meta.overlays.goalPopup.enabled!==false} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.enabled=e.target.checked})}/ >Enabled</label>
                  <label className="sl">Delay<input type="range" min="0" max="6" step=".1" value={D.meta.overlays.goalPopup.delay} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.delay=+e.target.value})}/></label>
                  <label className="sl">Duration<input type="range" min="2" max="6" step=".1" value={D.meta.overlays.goalPopup.duration} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.duration=+e.target.value})}/></label>
                  <label className="sl">Card size<input type="range" min=".5" max="1.5" step=".05" value={D.meta.overlays.goalPopup.cardSize} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.cardSize=+e.target.value})}/></label>
                  <label className="sl">Vertical position<input type="range" min="0" max="1920" value={D.meta.overlays.goalPopup.y} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.y=+e.target.value})}/></label>
                  <label className="sl">Logo size<input type="range" min="80" max="360" value={D.meta.overlays.goalPopup.logoSize} onChange={(e)=>upd(d=>{d.meta.overlays.goalPopup.logoSize=+e.target.value})}/></label>
                  <button onClick={()=>{const i=D.kfs.findIndex(k=>k.goalFor||k.comment?.type==='goal'||k.ev==='goal');if(i>=0)onSelectKeyframe?.(i)}}>Preview goal</button>
                </Section>

                <Section title="Half-time logo transition">
                  <label className="hint toggle-row"><input type="checkbox" checked={stingerSettings.enabled} onChange={(e)=>patchStinger({enabled:e.target.checked})}/>Enabled</label>
                  <label className="sl">Duration<input type="range" min="0.6" max="4" step=".1" value={stingerSettings.duration} onChange={(e)=>patchStinger({duration:+e.target.value})}/></label>
                  <label className="sl">Logo size<input type="range" min="120" max="900" value={stingerSettings.logoSize} onChange={(e)=>patchStinger({logoSize:+e.target.value})}/></label>
                  <div className="f">
                    <label>Accent colour<input type="color" value={stingerSettings.colorA} onChange={(e)=>patchStinger({colorA:e.target.value})}/></label>
                    <label>Panel colour<input type="color" value={stingerSettings.colorB} onChange={(e)=>patchStinger({colorB:e.target.value})}/></label>
                  </div>
                  <button onClick={()=>{const w=stingerWindow(D); if(w) onPreviewPopup?.(w.start + w.duration*0.5);}}>Preview (logo frame)</button>
                  <small className="hint">Drag across the timeline there, or press Play, to see the whole animation.</small>
                </Section>
              </>
              : matchSub === 'sound'
              ? <SoundPanel D={D} upd={upd} setMsg={setMsg}/>
              : matchSub === 'rules'
                ? <RulesPanel D={D} upd={upd} selectedId={se} frameIndex={sel} onSelectKeyframe={onSelectKeyframe} onOpenKeyframes={() => setTab('kf')}/>
                : <VisualPanel D={D} upd={upd} setMsg={setMsg}/>}
      </>}
    </aside>
  );
}