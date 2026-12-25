import { PRESETS } from './presets.js';
import { CORNERS, applyCelebration, applyAllCelebrations } from './presetCelebration.js';

export default function CelebrationSettings({ D, upd }) {
  const goals = D.kfs.filter((f) => f.goalFor && f.preset?.group);
  return <section className="editor-section">
    <div className="section-title">Goal celebration</div>
    <div className="section-body">
      <label>Default corner
        <select value={D.meta.celebrationCorner || 'auto'} onChange={(e) => upd((d) => {
          d.meta.celebrationCorner = e.target.value;
          applyAllCelebrations(d);
        })}>
          {CORNERS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {!goals.length && <p className="hint">No goal presets yet.</p>}
      {goals.map((f) => <label key={f.preset.group}>
        {Math.floor(f.minute || 0) + "' " + (PRESETS[f.preset.id]?.label || f.preset.id)}
        <select value={D.meta.celebrationCorners?.[f.preset.group] || ''} onChange={(e) => upd((d) => {
          d.meta.celebrationCorners = { ...d.meta.celebrationCorners, [f.preset.group]: e.target.value };
          applyCelebration(d, f.preset.group);
        })}>
          <option value="">Use default</option>
          {CORNERS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>)}
    </div>
  </section>;
}
