import { normalizeVisualSettings } from './visualEffects.js';

function Section({ title, children }) {
  return <section className="editor-section"><div className="section-title">{title}</div><div className="section-body">{children}</div></section>;
}

function Slider({ label, value, min, max, step, suffix = '', onChange }) {
  return <label className="hint">
    {label}
    <input type="range" min={min} max={max} step={step} value={value}
      onChange={(event) => onChange(+event.target.value)}/>
    <span>{value}{suffix}</span>
  </label>;
}

export default function VisualPanel({ D, upd, setMsg }) {
  const settings = normalizeVisualSettings(D.meta);
  const update = (change) => upd((d) => {
    d.meta.visual = normalizeVisualSettings(d.meta);
    change(d.meta.visual);
  });
  const updateGroup = (group, patch) => update((visual) => {
    visual[group] = { ...visual[group], ...patch };
  });
  const reset = () => {
    if (!window.confirm('Reset all visual effect controls to their defaults?')) return;
    update((visual) => Object.assign(visual, normalizeVisualSettings({})));
    setMsg('Visual effect controls reset.');
  };

  return <>
    <Section title="Visual effects">
      <label className="hint toggle-row">
        <input type="checkbox" checked={settings.enabled}
          onChange={(event) => update((visual) => { visual.enabled = event.target.checked; })}/>
        Enable visual effects
      </label>
      <label className="hint toggle-row">
        <input type="checkbox" checked={settings.previewInEditor}
          onChange={(event) => update((visual) => { visual.previewInEditor = event.target.checked; })}/>
        Preview flashes while editing
      </label>
    </Section>
    <Section title="Photographers">
      <label className="hint toggle-row">
        <input type="checkbox" checked={settings.photographers.enabled}
          onChange={(event) => updateGroup('photographers', { enabled: event.target.checked })}/>
        Enable photographer flashes
      </label>
      <Slider label="Frequency (flashes per second)" value={settings.photographers.frequency}
        min="0" max="12" step="0.1" onChange={(frequency) => updateGroup('photographers', { frequency })}/>
      <Slider label="Brightness" value={settings.photographers.intensity}
        min="0" max="1" step="0.01" onChange={(intensity) => updateGroup('photographers', { intensity })}/>
      <Slider label="Size" value={settings.photographers.size}
        min="0.5" max="2" step="0.05" onChange={(size) => updateGroup('photographers', { size })}/>
    </Section>
    <Section title="Crowd">
      <label className="hint toggle-row">
        <input type="checkbox" checked={settings.crowd.enabled}
          onChange={(event) => updateGroup('crowd', { enabled: event.target.checked })}/>
        Enable crowd flashes
      </label>
      <Slider label="Frequency (flashes per second)" value={settings.crowd.frequency}
        min="0" max="40" step="0.5" onChange={(frequency) => updateGroup('crowd', { frequency })}/>
      <Slider label="Brightness" value={settings.crowd.intensity}
        min="0" max="1" step="0.01" onChange={(intensity) => updateGroup('crowd', { intensity })}/>
      <Slider label="Size" value={settings.crowd.size}
        min="0.5" max="2" step="0.05" onChange={(size) => updateGroup('crowd', { size })}/>
    </Section>
    <Section title="Goal reaction">
      <label className="hint toggle-row">
        <input type="checkbox" checked={settings.goalBoost.enabled}
          onChange={(event) => update((visual) => {
            visual.goalBoost = { ...visual.goalBoost, enabled: event.target.checked };
          })}/>
        Increase flash frequency after a goal
      </label>
      <Slider label="Frequency multiplier after a goal" value={settings.goalBoost.multiplier}
        min="1" max="10" step="0.1" onChange={(multiplier) => update((visual) => {
          visual.goalBoost = { ...visual.goalBoost, multiplier };
        })}/>
      <Slider label="Duration" value={settings.goalBoost.durationSeconds}
        min="1" max="30" step="0.5" suffix=" s" onChange={(durationSeconds) => update((visual) => {
          visual.goalBoost = { ...visual.goalBoost, durationSeconds };
        })}/>
      <p className="hint">The boost applies to photographer and crowd flashes after either team scores.</p>
    </Section>
    <Section title="Reset">
      <button onClick={reset}>Reset visual controls</button>
    </Section>
  </>;
}
