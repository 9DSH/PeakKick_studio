import { useEffect, useRef, useState } from 'react';
import { cl, isVisibleAt } from './engine.js';
import { PRESETS } from './presets.js';
import { frameSw } from './orientation.js';
import matchRules from './rules/matchRules.js';
import { mapPresentationTime, matchTimeToPresentationTime } from './overlays/presentationClock.js';

const PAD = 22;

export default function Timeline({
  D,
  sel,
  se,
  mode,
  tot,
  maxSeconds,
  phRef,
  onSel,
  onTime,
  onTimes,
  onScrub,
  onAdd,
  onCopyPrevious,
  onCopyToNext,
  onDel,
  onLeave,
  onAttach,
  onJoin,
  onKeyframePlayerVisibility,
  onField,
  onSwapSides,
  swapOnlyThis,
  onSwapOnlyThisChange,
  onFitTo60,
  onUndoFit,
  canUndoFit,
  onPresetDuration
}) {
  const sc = useRef();
  const inner = useRef();
  const phEl = useRef();
  const dr = useRef(null);

  const [
    z,
    setZ
  ] = useState(1);

  const [half, setHalf] = useState('all');
  const [cw, setCw] = useState(800);
  const [fz, setFz] = useState(null);
  const [joinTeam, setJoinTeam] = useState('A');
  const [joinPlayer, setJoinPlayer] = useState(0);
  const [selectedIndices, setSelectedIndices] = useState([sel]);
  const selectedRef = useRef([sel]);
  const selectionAnchor = useRef(sel);
  const internalSelection = useRef(null);

  const k = D.kfs;
  const cur = k[sel];
  const snap = (v) => Math.round(v * 10) / 10;

  const htIndex = k.findIndex((f) => f.ph === 'HT');
  const h2Index = k.findIndex((f) => f.ph === 'H2');
  const fallbackH2 = k.findIndex((f) => f.sl === '2H');
  const minuteBoundary = k.findIndex((f) => f.minute >= 45);
  const secondStart = h2Index > 0 ? h2Index : fallbackH2 > 0 ? fallbackH2 : minuteBoundary;
  const firstEnd = htIndex > 0 ? htIndex : secondStart > 0 ? secondStart - 1 : -1;
  const hasHalves = firstEnd > 0 && secondStart > firstEnd;
  const splitGap = hasHalves ? k[secondStart].t - k[firstEnd].t : 0;
  const halfPadding = Math.min(0.35, Math.max(0, splitGap / 2));
  const range = () => (
    half === '1' && hasHalves
      ? [0, Math.min(tot, matchTimeToPresentationTime(D, k[firstEnd].t + halfPadding))]
      : half === '2' && hasHalves
        ? [Math.max(0, matchTimeToPresentationTime(D, k[secondStart].t - halfPadding)), tot]
        : [0, tot]
  );

  const [a, b] = fz ?? range();
  const select = (indices) => {
    const next = [...new Set(indices)].filter((index) => index >= 0 && index < k.length).sort((x, y) => x - y);
    selectedRef.current = next;
    setSelectedIndices(next);
  };

  useEffect(() => {
    if (internalSelection.current === sel) {
      internalSelection.current = null;
      return;
    }
    select([sel]);
    selectionAnchor.current = sel;
  }, [sel]);

  const pps = ((cw - 2 * PAD) / Math.max(1, b - a)) * z;
  const W = 2 * PAD + (b - a) * pps;
  const X = (t) => PAD + (t - a) * pps;
  const KP = (matchTime) => X(matchTimeToPresentationTime(D, matchTime));

  useEffect(() => {
    const el = sc.current;
    if (typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    setCw(el.clientWidth);

    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = sc.current;

    const h = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();

        setZ((v) =>
          cl(v * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 24)
        );
      }
    };

    el.addEventListener('wheel', h, { passive: false });

    return () => el.removeEventListener('wheel', h);
  }, []);

  useEffect(() => {
    phRef.current = (t, playing) => {
      const x = X(t);

      if (phEl.current) {
        phEl.current.style.left = x + 'px';
      }

      const s = sc.current;

      if (
        playing &&
        s &&
        (x < s.scrollLeft + 40 || x > s.scrollLeft + s.clientWidth - 60)
      ) {
        s.scrollLeft = x - s.clientWidth * 0.3;
      }
    };
  });

  useEffect(() => {
    const s = sc.current;
    const x = KP(cur.t);

    if (
      s &&
      (x < s.scrollLeft + 30 || x > s.scrollLeft + s.clientWidth - 30)
    ) {
      s.scrollLeft = Math.max(0, x - s.clientWidth * 0.4);
    }
  }, [sel, z, half]);

  const tAt = (e) => {
    const r = inner.current.getBoundingClientRect();

    return cl(
      a + (e.clientX - r.left - PAD) / pps,
      0,
      tot
    );
  };
  const matchTimeAt = (e) => mapPresentationTime(D, tAt(e)).matchTime;

  useEffect(() => {
    const mv = (e) => {
      const d = dr.current;
      if (!d) return;

      const t = tAt(e);

      if (d.kind === 'resize') {
        onPresetDuration?.(d.group, snap(matchTimeAt(e) - d.start));
      } else if (d.kind === 'scrub') {
        onScrub(t);
      } else {
        const delta = snap(matchTimeAt(e) - d.startTime);
        const updates = d.indices.map((index) => ({
          i: index,
          t: snap(d.times[index] + delta)
        }));
        if (onTimes) onTimes(updates);
        else if (updates.length) onTime(updates[0].i, updates[0].t);
      }
    };

    const up = () => {
      if (dr.current) {
        dr.current = null;
        setFz(null);
      }
    };

    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);

    return () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
  });

  const expandPresetGroups = (indices) => {
    const expanded = new Set(indices);
    indices.forEach((index) => {
      const group = k[index]?.preset?.group;
      if (group) {
        k.forEach((frame, frameIndex) => {
          if (frame.preset?.group === group) expanded.add(frameIndex);
        });
      }
    });
    return [...expanded].filter((index) => index > 0).sort((x, y) => x - y);
  };

  const startDrag = (e, indices) => {
    const movable = expandPresetGroups(indices);
    if (!movable.length) return;
    dr.current = {
      kind: 'kf',
      indices: movable,
      times: Object.fromEntries(movable.map((index) => [index, k[index].t])),
      startTime: matchTimeAt(e)
    };
    setFz([a, b]);
  };

  const down = (e) => {
    const handle = e.target.closest('[data-preset-resize]');
    if (handle) {
      e.preventDefault();
      const group = handle.dataset.presetResize;
      const start = k.find((frame) => frame.preset?.group === group).t;
      dr.current = { kind: 'resize', group, start };
      setFz([a, b]);
      return;
    }
    const groupMarker = e.target.closest('[data-preset-group]');
    if (groupMarker) {
      e.preventDefault();
      const group = groupMarker.dataset.presetGroup;
      const indices = k.map((frame, index) => frame.preset?.group === group ? index : -1)
        .filter((index) => index >= 0);
      select(indices);
      selectionAnchor.current = indices[0] ?? sel;
      if (indices.length) {
        if (indices[0] !== sel) internalSelection.current = indices[0];
        onSel(indices[0]);
        startDrag(e, indices);
      }
      return;
    }

    const marker = e.target.closest('[data-i]');

    if (marker) {
      e.preventDefault();
      const i = +marker.dataset.i;
      const current = selectedRef.current;
      if (e.shiftKey) {
        const start = selectionAnchor.current;
        const range = Array.from({ length: Math.abs(i - start) + 1 }, (_, offset) =>
          Math.min(i, start) + offset
        );
        const next = e.ctrlKey || e.metaKey ? [...current, ...range] : range;
        select(next);
        if (i !== sel) internalSelection.current = i;
        onSel(i);
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const next = current.includes(i) ? current.filter((index) => index !== i) : [...current, i];
        select(next);
        if (!current.includes(i)) {
          selectionAnchor.current = i;
          if (i !== sel) internalSelection.current = i;
          onSel(i);
        }
        return;
      }

      if (!current.includes(i)) select([i]);
      selectionAnchor.current = i;
      if (i !== sel) internalSelection.current = i;
      onSel(i);
      startDrag(e, selectedRef.current.includes(i) ? selectedRef.current : [i]);
    } else {
      dr.current = { kind: 'scrub' };
      setFz([a, b]);
      onScrub(tAt(e));
    }
  };

  const joins = (f) =>
    ['A', 'B']
      .flatMap((t) =>
        D.teams[t].players.flatMap((p) => [
          p.join === f.id ? `+${t}${p.n}` : null,
          p.leave === f.id ? `-${t}${p.n}` : null
        ])
      )
      .filter(Boolean)
      .join(' ');

  const step = pps < 10 ? 10 : pps < 22 ? 5 : pps < 45 ? 2 : 1;
  const ticks = [];

  for (
    let s = Math.ceil(a / step) * step;
    s <= b + 1e-6;
    s += step
  ) {
    ticks.push(s);
  }

  let lastX = -1e9;

  const showLabel = k.map((f, i) => {
    const x = KP(f.t);
    const s = i === sel || x - lastX >= 92;

    if (s) lastX = x;

    return s;
  });

  const presetGroups = new Map();
  k.forEach((frame, index) => {
    const group = frame.preset?.group;
    if (!group) return;
    const range = presetGroups.get(group) || { first: index, last: index, id: frame.preset.id };
    range.last = index;
    presetGroups.set(group, range);
  });
  const firstInGroup = new Map([...presetGroups.entries()].map(([group, range]) => [range.first, { group, ...range }]));

  const inRange = (f) => matchTimeToPresentationTime(D, f.t) >= a - 0.01 &&
    matchTimeToPresentationTime(D, f.t) <= b + 0.01;
  const frameVisible = (f) => {
    const visibility = D.meta?.simulationFrameVisibility || {};
    const initialMovement = f.initial && f.t > 0 && !f.htSubs && f.ph !== 'H2';
    const half = f.half || (Number(f.minute || 0) >= 45 ? 2 : 1);
    if (initialMovement && visibility[half === 1 ? 'firstHalfOpening' : 'secondHalfOpening'] === false) return false;
    if ((f.ev === 'goal' || f.goalFor || f.comment?.type === 'goal') && visibility.goals === false) return false;
    if (['stat-filler', 'time-filler'].includes(f.generated?.source) && visibility.fittingIdle === false) return false;
    if (f.generated?.source === 'idle-event' && visibility.eventIdle === false) return false;
    return true;
  };
  const selectHalf = (next) => {
    setFz(null);
    setZ(1);
    setHalf(next);
    if (next === '1' && hasHalves && sel > firstEnd) onSel(firstEnd);
    if (next === '2' && hasHalves && sel < secondStart) onSel(secondStart);
  };

  return (
    <div className="tlw">
      <div className="r">
        <b>Timeline</b>

        <button
          onClick={() => onSel(Math.max(0, sel - 1))}
          disabled={sel === 0}
        >
          ← Previous
        </button>

        <button
          onClick={() => onSel(Math.min(k.length - 1, sel + 1))}
          disabled={sel >= k.length - 1}
        >
          Next →
        </button>

        <button onClick={() => onAdd('empty')}>+ Empty keyframe</button>
        <button onClick={() => onAdd('reset')}>+ Reset lineup</button>
        <button onClick={onCopyPrevious} disabled={sel === 0} title="Copy the previous keyframe's player and ball positions into this one">Copy previous</button>
        <button onClick={onCopyToNext} disabled={sel >= k.length - 1} title="Copy player and ball positions into the next keyframe">Copy to next</button>
        <button onClick={onDel}>Delete</button>

        <span className="join-bar">
          <b>Join</b>

          <select
            value={joinTeam}
            onChange={(e) => {
              setJoinTeam(e.target.value);
              setJoinPlayer(0);
            }}
          >
            <option value="A">Home</option>
            <option value="B">Away</option>
          </select>

          <select
            value={joinPlayer}
            onChange={(e) => setJoinPlayer(+e.target.value)}
          >
            {D.teams[joinTeam].players.map((p, i) => (
              <option value={i} key={i}>
                #{p.n || i + 1} {p.name || `Player ${i + 1}`}
              </option>
            ))}
          </select>

          {cur.preset
            ? <button className="pri" onClick={() => onKeyframePlayerVisibility?.(`${joinTeam}${joinPlayer}`, true)}>+ Add to keyframe</button>
            : <>
              <button className="pri" onClick={() => onJoin(joinTeam, joinPlayer, 'formation')}>+ Add in formation</button>
              <button onClick={() => onJoin(joinTeam, joinPlayer, 'click')}>Place on pitch</button>
            </>}
           <button className="dng" onClick={() => cur.preset
             ? onKeyframePlayerVisibility?.(`${joinTeam}${joinPlayer}`, false)
             : onLeave(joinTeam + joinPlayer)}>− Remove</button>
        </span>

        <label className="hint">
          Time{' '}
          <input
            type="number"
            step="0.1"
            min="0"
            disabled={sel === 0}
            value={cur.t}
            onChange={(e) => onTime(sel, snap(+e.target.value))}
            style={{ width: 74 }}
          />{' '}
          s
        </label>

        <span className="seg2">
          {[
            ['home', 'Home bg (bottom)', 'Shows the physical bottom half; does not depend on which team defends it.'],
            ['away', 'Away bg (top)', 'Shows the physical top half; does not depend on which team defends it.'],
            ['full', 'Full', 'Shows the whole pitch.']
          ].map(([f, l, tip]) => (
            <button
              key={f}
              className={cur.field === f ? 'pri' : ''}
              onClick={() => onField(f)}
              title={tip}
            >
              {l}
            </button>
          ))}
        </span>
        <button onClick={() => onSwapSides?.(sel, swapOnlyThis)}>⇄ Swap sides</button>
        <label className="hint toggle-row"><input type="checkbox" checked={swapOnlyThis} onChange={(e) => onSwapOnlyThisChange(e.target.checked)} />This keyframe only</label>

        <span className="hint">
          Ball: {cur.hold ? `with ${cur.hold}` : 'free'}
        </span>

        {cur.hold && <button onClick={() => onAttach(null)}>Detach ball</button>}
        {!cur.hold && se && se !== 'ball' && isVisibleAt(D, se, cur.t, cur) &&
          <button onClick={() => onAttach(se)}>Attach ball to selected player</button>}
      </div>

      <div className="r">
        <span className="seg2">
          {[
            ['all', 'Whole match'],
            ['1', '1st half'],
            ['2', '2nd half']
          ].map(([h, l]) => (
            <button
              key={h}
              className={half === h ? 'pri' : ''}
              disabled={h !== 'all' && !hasHalves}
              onClick={() => selectHalf(h)}
            >
              {l}
            </button>
          ))}
        </span>

        <span className="hint">Zoom</span>

        <button onClick={() => setZ((v) => cl(v / 1.4, 1, 24))}>−</button>
        <button onClick={() => setZ((v) => cl(v * 1.4, 1, 24))}>+</button>
        <button onClick={() => setZ(1)}>Fit view</button>
        {onFitTo60 && <button onClick={onFitTo60}>Fit to 60 s</button>}
        {canUndoFit && onUndoFit && <button onClick={onUndoFit}>Undo fit</button>}

        <span className="hint">{Math.round(z * 100)}%</span>

        <span className="hint">
          <span className={tot > maxSeconds ? 'length-over' : ''}>
            Length {tot.toFixed(1)} s · {k.length} keyframes
          </span>
        </span>
      </div>

      <div className="trkw" ref={sc}>
        <div id="trk" ref={inner} style={{ width: W }} onPointerDown={down}>
          {ticks.map((s) => (
            <span key={s}>
              <i className="tkl" style={{ left: X(s) }} />
              <span className="tick" style={{ left: X(s) }}>
                {s}s
              </span>
            </span>
          ))}

          {k.map((f, i) => {
            const n = k[i + 1];
            const visible = frameVisible(f);
            const orientationChanged = i > 0 && frameSw(k[i - 1]) !== frameSw(f);

            if (!inRange(f)) return null;

            return (
              <span key={i}>
                {n && inRange(n) && (
                  <>
                    <i
                      className="bar"
                      style={{
                        left: KP(f.t),
                        width: KP(n.t) - KP(f.t)
                      }}
                    />

                    {KP(n.t) - KP(f.t) >= 44 && (
                      <span
                        className="seg"
                        style={{ left: (KP(f.t) + KP(n.t)) / 2 }}
                      >
                        {(matchTimeToPresentationTime(D, n.t) - matchTimeToPresentationTime(D, f.t)).toFixed(1)}s
                      </span>
                    )}
                  </>
                )}

                {visible && <div
                  data-i={i}
                  data-time={f.t}
                  className={
                    'mk' +
                    (f.bridge ? ' bridge' : '') +
                    (i === sel && mode === 'kf' ? ' on' : '') +
                  (selectedIndices.includes(i) ? ' multi-selected' : '') +
                    (f.manual?.modified ? ' manual' : ' generated')
                  }
                  style={{ left: KP(f.t) }}
                  title={
                    f.manual?.modified
                      ? `Manually modified${f.preset ? ` · ${PRESETS[f.preset.id]?.label || f.preset.id}` : ''}`
                      : f.preset ? `${PRESETS[f.preset.id]?.label || f.preset.id} · ${f.preset.role}` : 'Generated / API keyframe'
                  }
                >
                  {i + 1}
                </div>}
                {visible && orientationChanged &&                 <span className="swap-mark" style={{ left: KP(f.t) }} title="Sides changed">⇄</span>}

                {visible && firstInGroup.has(i) && (() => {
                  const range = firstInGroup.get(i);
                  return <div
                    className="preset-bracket"
                    data-preset-group={range.group}
                    style={{                     left: KP(k[range.first].t), width: Math.max(10, KP(k[range.last].t) - KP(k[range.first].t)) }}
                    title={`${PRESETS[range.id]?.label || range.id} · ${range.group}`}
                  ><span>{PRESETS[range.id]?.label || range.id}</span>
                    <i data-preset-resize={range.group} title="Drag to stretch or compact"
                      style={{ position: 'absolute', right: -5, top: -9, width: 10, height: 16, borderRadius: 3, background: '#a78bfa', cursor: 'ew-resize', zIndex: 4 }} />
                  </div>;
                })()}

                {visible && D.evOn?.sub !== false && (f.ev === 'sub' || f.htSubs) && (
                  <span className="evmark sub" style={{ left: KP(f.t) }}>
                    SUB
                  </span>
                )}

                {visible && (f.ev === 'card' ||
                  f.comment?.type === 'yellow' ||
                  f.comment?.type === 'red') && (
                  <span
                    className={`evmark ${
                      f.comment?.type === 'red' ? 'red' : 'yellow'
                    }`}
                    style={{ left: KP(f.t) }}
                  >
                    {f.comment?.type === 'red' ? 'RED' : 'YC'}
                  </span>
                )}

                {visible && showLabel[i] && (
                  <span className="mt" style={{ left: KP(f.t) }}>
                    {f.t.toFixed(1)}s · {f.field[0].toUpperCase()}{f.preset ? ` · ${PRESETS[f.preset.id]?.label || f.preset.id}` : ' '}
                    <b style={{ color: '#00e5ff' }}>{joins(f)}</b>
                  </span>
                )}
              </span>
            );
          })}

          <i
            className="bar t"
            style={{ left: KP(k.at(-1).t),
              width: (matchRules.tailSeconds ?? matchRules.timeline.replayTailSeconds) * pps }}
          />

          {k
            .filter((f) => f.comment?.type === 'goal' && inRange(f))
            .map((f) => (
              <div key={'g' + f.id} className="gl" style={{ left: KP(f.t) }}>
                ⚽
              </div>
            ))}

          {((half === '2' ? secondStart : firstEnd) > 0) && inRange(k[half === '2' ? secondStart : firstEnd]) && (
            <div className="htl" style={{ left: KP(k[half === '2' ? secondStart : firstEnd].t) }}>
              <span>{half === '2' ? '2H' : 'HT'}</span>
            </div>
          )}

          <i ref={phEl} className="ph" />
        </div>
      </div>

      <p className="hint" style={{ textAlign: 'center' }}>
        Drag markers to change their time. Ctrl/Cmd-click selects multiple markers;
        Shift-click selects a range. Drag any selected marker to move them together.
        Drag a preset bracket to move that group, or its right handle to change its length. Click empty space to scrub,
        Ctrl + mouse wheel (or the + and − buttons) to zoom. H/A/F under a marker
        = Home, Away or Full field. ⚽ = goal, +A9 / -B4 = player joins / leaves.
      </p>
    </div>
  );
}