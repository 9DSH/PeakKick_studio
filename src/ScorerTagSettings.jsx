import { SCORER_DEFAULTS, scorerSettings, scorerTiming } from './overlays/scorerTag.js';

const SLIDERS = [
  ['delay', 'Delay after TV video starts (s)', 0, 8, 0.1],
  ['duration', 'Duration (s)', 0.5, 15, 0.5],
  ['speed', 'In/out animation (s)', 0.1, 1.5, 0.05],
  ['posX', 'Position left to right', 0, 1, 0.01],
  ['posY', 'Position bottom to top', 0, 1, 0.01],
  ['scale', 'Size', 0.5, 2, 0.05],
  ['width', 'Width', 300, 900, 10],
  ['opacity', 'Background opacity', 0, 1, 0.01]
];

export default function ScorerTagSettings({ D, upd, win, clip, onChange, onPreview }) {
  const cfg = scorerSettings(clip);
  const set = (change) => onChange({ scorerTag: { ...clip.scorerTag, ...change } });
  const timing = scorerTiming(D, win, clip);
  const applyToAll = () => upd((d) => {
    Object.values(d.meta.tvClips || {}).forEach((other) => {
      // The chosen player stays separate for each video.
      other.scorerTag = { ...cfg, playerId: other.scorerTag?.playerId || '' };
    });
  });

  return <div>
    <label className="hint toggle-row"><input type="checkbox" checked={cfg.enabled}
      onChange={(e) => set({ enabled: e.target.checked })} />Show scorer tag on TV</label>
    {cfg.enabled && <>
      <div className="f">
        <label>Player<select value={cfg.playerId} onChange={(e) => set({ playerId: e.target.value })}>
          <option value="">Automatic (goal scorer)</option>
          {['A', 'B'].flatMap((t) => D.teams[t].players.map((p, i) =>
            <option key={t + i} value={t + i}>{D.teams[t].name} #{p.n} {p.name}</option>))}
        </select></label>
        <label>Look<select value={cfg.style} onChange={(e) => set({ style: e.target.value })}>
          <option value="card">Card</option>
          <option value="bar">Flat bar</option>
          <option value="minimal">Text only</option>
        </select></label>
        <label>Animation<select value={cfg.animation} onChange={(e) => set({ animation: e.target.value })}>
          <option value="left">Slide from left</option>
          <option value="bottom">Slide from bottom</option>
          <option value="fade">Fade</option>
          <option value="pop">Pop</option>
        </select></label>
        <label>Accent colour<input type="color"
          value={cfg.accent || D.teams[win.team]?.color || '#22d3ee'}
          onChange={(e) => set({ accent: e.target.value })} /></label>
        <label>Top line<input value={cfg.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label>Main line<input value={cfg.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Bottom line<input value={cfg.detail} onChange={(e) => set({ detail: e.target.value })} /></label>
      </div>
      <small className="hint">You can use {'{name} {number} {team} {minute} {score}'}. Leave a line empty to hide it.</small>
      <label className="hint toggle-row"><input type="checkbox" checked={cfg.showPhoto}
        onChange={(e) => set({ showPhoto: e.target.checked })} />Show player photo</label>
      {SLIDERS.map(([key, label, min, max, step]) => <label className="sl" key={key}>{label}
        <input type="range" min={min} max={max} step={step} value={cfg[key]}
          onChange={(e) => set({ [key]: +e.target.value })} />
        <span>{cfg[key]}</span>
      </label>)}
      <p className="hint">On screen for {timing.visible.toFixed(1)} s.
        {timing.visible + 0.05 < cfg.duration ? ' Cut short because the next video starts.' : ''}</p>
      <div className="r">
        <button disabled={!timing.visible} onClick={() => onPreview((timing.from + timing.to) / 2)}>Preview tag</button>
        <button onClick={applyToAll}>Use this style for all videos</button>
        <button onClick={() => onChange({ scorerTag: { ...SCORER_DEFAULTS } })}>Reset tag</button>
      </div>
    </>}
  </div>;
}
