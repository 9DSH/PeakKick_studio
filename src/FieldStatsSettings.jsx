import { normalizeOverlaySettings } from './overlays/overlaySettings.js';
import { DEFAULT_STATS, STAT_SOURCES, autoValue, showsStats, goalWindowAt } from './overlays/fieldStats.js';
import { matchTimeToPresentationTime } from './overlays/presentationClock.js';

const SLIDERS = [
  ['writeSeconds', 'Writing time (s)', 0.5, 8, 0.5],
  ['startDelay', 'Delay after preset starts (s)', 0, 15, 0.1],
  ['displaySeconds', 'Time on pitch (s, 0 = until preset ends)', 0, 30, 0.5],
  ['posX', 'Left / right (m)', 10, 58, 1], ['depth', 'Distance from goal line (m)', 8, 50, 1],
  ['width', 'Text width (m)', 20, 62, 1]
];

export default function FieldStatsSettings({ D, upd, sel, onPreview }) {
  const settings = normalizeOverlaySettings(D.meta).goalPopup;
  const kf = goalWindowAt(D, D.kfs[sel].t, true)?.frame || D.kfs[sel];
  const patch = (change) => upd((d) => {
    d.meta.overlays = { ...d.meta.overlays, goalPopup: { ...normalizeOverlaySettings(d.meta).goalPopup, ...change } };
  });
  const patchStat = (id, change) =>
    patch({ stats: settings.stats.map((s) => s.id === id ? { ...s, ...change } : s) });
  const patchFrame = (change) => upd((d) => {
    const f = d.kfs.find((x) => x.id === kf.id);
    f.popup = { ...f.popup, kind: 'goal', ...change };
  });
  const preview = () => {
    const span = goalWindowAt(D, kf.t);
    if (!span) return;
    const at = span.startT + settings.startDelay + Math.min(settings.writeSeconds, (span.endT - span.startT) * 0.8);
    onPreview?.(matchTimeToPresentationTime(D, at));
  };

  return <>
    <label className="hint toggle-row"><input type="checkbox" checked={settings.enabled}
      onChange={(e) => patch({ enabled: e.target.checked })}/>Write goal stats on the pitch</label>
    {settings.stats.map((s) => <div className="f" key={s.id}>
      <label>Label<input value={s.label} onChange={(e) => patchStat(s.id, { label: e.target.value })}/></label>
      <label>Shows<select value={s.source} onChange={(e) => patchStat(s.id, { source: e.target.value })}>
        {STAT_SOURCES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>Value for all goals<input value={s.value} placeholder={s.source === 'custom' ? 'Type a value' : 'Automatic'}
        onChange={(e) => patchStat(s.id, { value: e.target.value })}/></label>
      <button className="dng" onClick={() => patch({ stats: settings.stats.filter((x) => x.id !== s.id) })}>Remove stat</button>
    </div>)}
    <div className="r">
      <button className="pri" disabled={settings.stats.length >= 9} onClick={() => patch({
        stats: [...settings.stats, { id: 'stat-' + Date.now(), label: 'New stat', source: 'custom', value: '0' }]
      })}>Add stat</button>
      <button onClick={() => patch({ stats: DEFAULT_STATS })}>Restore default stats</button>
    </div>
    {SLIDERS.map(([key, label, min, max, step]) => <label className="sl" key={key}>{label}
      <input type="range" min={min} max={max} step={step} value={settings[key]}
        onChange={(e) => patch({ [key]: +e.target.value })}/>
      <span>{settings[key]}</span>
    </label>)}
    <small className="hint">Keyframe {sel + 1}</small>
    <div className="r">
      {showsStats(kf)
        ? <button onClick={() => patchFrame({ enabled: false })}>Hide on this keyframe</button>
        : <button onClick={() => patchFrame({ enabled: true })}>Show on this keyframe</button>}
      <button onClick={preview}>Preview writing</button>
    </div>
    {showsStats(kf) && settings.stats.map((s) => <label className="hint" key={s.id}>{s.label} (this goal only)
      <input value={kf.popup?.values?.[s.id] ?? ''} placeholder={s.value || autoValue(D, kf, s.source)}
        onChange={(e) => patchFrame({ values: { ...kf.popup?.values, [s.id]: e.target.value } })}/>
    </label>)}
  </>;
}
