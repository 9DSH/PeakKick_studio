import { useEffect, useState } from 'react';
import { getPresetSpan } from './presetTiming.js';

export default function PresetLength({ D, group, onResize }) {
  const span = getPresetSpan(D, group);
  const current = span ? +span.duration.toFixed(1) : 0;
  const [value, setValue] = useState(current);
  useEffect(() => setValue(current), [group, current]);
  if (!span) return null;
  return <div>
    <label className="hint">Preset length (seconds){' '}
      <input type="number" step="0.5" min={span.min.toFixed(1)} value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onResize(group, +value)} />
    </label>
    <div className="r">
      <button onClick={() => onResize(group, current * 0.8)}>Compact</button>
      <button onClick={() => onResize(group, current * 1.25)}>Stretch</button>
      <button className="pri" onClick={() => onResize(group, +value)}>Set length</button>
    </div>
  </div>;
}
