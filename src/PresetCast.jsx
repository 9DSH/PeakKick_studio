import { useEffect, useState } from 'react';
import { isVisibleAt, presence } from './engine.js';
import { goalPlayers } from './presetPlayers.js';

export default function PresetCast({ D, sel, onApply, onSelectKeyframe }) {
  const group = D.kfs[sel].preset.group;
  const firstIndex = D.kfs.findIndex((frame) => frame.preset?.group === group);
  const first = D.kfs[firstIndex];
  const onPitch = (team) => D.teams[team].players
    .map((player, index) => ({ player, index, id: team + index }))
    .filter(({ player }) => presence(D, player, first.t, true) > 0);
  const shown = () => ['A', 'B'].flatMap(onPitch).map(({ id }) => id)
    .filter((id) => isVisibleAt(D, id, first.t, first));
  const locked = goalPlayers(D, group);
  const initial = () => [...new Set([...shown(), ...locked])];
  const key = initial().join(',');
  const [chosen, setChosen] = useState(initial);
  useEffect(() => setChosen(initial()), [group, key]);

  if (sel !== firstIndex) {
    return <div className="r">
      <button onClick={() => onSelectKeyframe(firstIndex)}>Choose preset players (go to first keyframe)</button>
    </div>;
  }
  const side = first.preset.side || 'A';
  const hasAttacker = onPitch(side).some(({ player, id }) => player.role !== 'GK' && chosen.includes(id));
  const toggle = (id) => setChosen((ids) => ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  return <section className="editor-section">
    <div className="section-title">Preset players ({chosen.length} chosen)</div>
    <div className="section-body">
      {['A', 'B'].map((team) => <div key={team}>
        <small className="hint">{D.teams[team].name} · {team === side ? 'attacking' : 'defending'}</small>
        {onPitch(team).map(({ player, index, id }) => <label className="prow row toggle-row" key={id}>
          <input type="checkbox" checked={chosen.includes(id)} disabled={locked.includes(id)} onChange={() => toggle(id)} />
          <i style={{ background: D.teams[team].color }} />
          <b>#{player.n || index + 1}</b>
          <span className="nm">{player.name || 'Player ' + (index + 1)}</span>
        </label>)}
      </div>)}
      <div className="r">
        <button onClick={() => setChosen(locked)}>Clear</button>
        <button className="pri" disabled={!hasAttacker} onClick={() => onApply(group, chosen)}>
          Regenerate preset with these players
        </button>
      </div>
      <p className="hint">Only ticked players appear until the preset ends. The match scorer and assister stay ticked.</p>
    </div>
  </section>;
}
