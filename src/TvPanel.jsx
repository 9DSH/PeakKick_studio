import { putVideo, deleteVideo } from './videoStore.js';
import { clipId, getTvWindows } from './overlays/tvWindows.js';
import { forgetClip } from './overlays/tvScreen.js';
import { matchTimeToPresentationTime } from './overlays/presentationClock.js';
import ScorerTagSettings from './ScorerTagSettings.jsx';

const SLIDERS = [
  ['size', 'Screen size', 0.5, 1, 0.01, 1],
  ['zoom', 'Zoom', 1, 3, 0.05, 1],
  ['offsetX', 'Move left/right', -1, 1, 0.05, 0],
  ['offsetY', 'Move up/down', -1, 1, 0.05, 0]
];

const readDuration = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  const done = (fn, value) => { URL.revokeObjectURL(url); fn(value); };
  video.preload = 'metadata';
  video.onloadedmetadata = () => done(resolve, video.duration);
  video.onerror = () => done(reject, new Error('This browser cannot play that video. Use MP4 (H.264) or WebM.'));
  video.src = url;
});

function TrimSliders({ clip, onChange }) {
  // Some WebM files report no usable length, so fall back to 60 s.
  const total = Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 60;
  const max = Math.floor(total * 10) / 10;
  const start = Math.min(clip.trimStart ?? 0, Math.max(0, max - 0.1));
  const end = Math.min(clip.trimEnd || max, max);
  const snap = (v, lo, hi) => Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10;
  const setStart = (v) => onChange({ trimStart: snap(v, 0, end - 0.1) });
  const setEnd = (v) => {
    const next = snap(v, start + 0.1, max);
    onChange({ trimEnd: next >= max ? null : next });
  };

  return <div>
    {[['Start in video', start, setStart], ['End in video', end, setEnd]].map(([label, value, set]) =>
      <div key={label}>
        <label className="sl">{label}
          <input type="range" min="0" max={max} step="0.1" value={value}
            onChange={(e) => set(+e.target.value)} />
          <span>{value.toFixed(1)} s</span>
        </label>
        <div className="r">
          <button onClick={() => set(value - 0.1)}>−0.1 s</button>
          <button onClick={() => set(value + 0.1)}>+0.1 s</button>
        </div>
      </div>)}
    <div className="r">
      <small className="hint">Selected length: {(end - start).toFixed(1)} s</small>
      <button onClick={() => onChange({ trimStart: 0, trimEnd: null })}>Reset trim</button>
    </div>
  </div>;
}

export default function TvPanel({ D, upd, setMsg, onPreview }) {
  const windows = getTvWindows(D);

  const patch = (id, change) => upd((d) => {
    d.meta.tvClips = { ...(d.meta.tvClips || {}) };
    d.meta.tvClips[id] = { ...d.meta.tvClips[id], ...change };
  });

  const upload = async (id, file) => {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) return setMsg('Video is too large. The maximum is 100 MB.');
    try {
      const duration = await readDuration(file);
      const videoId = 'tv-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      await putVideo(videoId, file);
      const old = D.meta.tvClips?.[id];
      if (old) { forgetClip(old.videoId); await deleteVideo(old.videoId); }
      patch(id, { videoId, name: file.name, duration, enabled: true, trimStart: 0, trimEnd: null });
      setMsg('Video added. Press Preview to adjust it.');
    } catch (error) {
      setMsg(error.message);
    }
  };

  const remove = async (id, clip) => {
    forgetClip(clip.videoId);
    await deleteVideo(clip.videoId).catch(() => {});
    upd((d) => { delete d.meta.tvClips[id]; });
  };

  return <section className="editor-section">
    <div className="section-title">Stadium TV footage</div>
    <div className="section-body">
      <label className="sl">Scoreboard height in TV mode
        <input type="range" min="285" max="900" step="5" value={D.meta.tvHeight ?? 525}
          onChange={(e) => upd((d) => { d.meta.tvHeight = +e.target.value; })} />
        <span>{D.meta.tvHeight ?? 525} px</span>
      </label>
      {!windows.length && <p className="hint">Generate the replay first, then upload the goal videos here.</p>}
      {windows.map((win) => {
        const id = clipId(D, win.key);
        const clip = D.meta.tvClips?.[id];
        const player = win.scorer ? D.teams[win.scorer[0]]?.players[+win.scorer.slice(1)] : null;
        const length = matchTimeToPresentationTime(D, win.endT) - matchTimeToPresentationTime(D, win.startT);
        return <div key={win.key} style={{ borderBottom: '1px solid #263640', padding: '8px 0' }}>
          <b>{Math.floor(win.minute || 0)}' {D.teams[win.team]?.name} {player?.name || ''}</b>
          <div className="hint">{win.isGoal ? 'Goal' : 'Preset without goal'}, screen time {length.toFixed(1)} s
            {clip ? ', video ' + Number(clip.duration).toFixed(1) + ' s: ' + clip.name : ''}</div>
          <div className="r">
            <label className="up">{clip ? 'Replace video' : 'Upload video'}
              <input type="file" accept="video/mp4,video/webm" hidden
                onChange={(e) => { upload(id, e.target.files[0]); e.target.value = ''; }} />
            </label>
            {clip && <button onClick={() => onPreview(matchTimeToPresentationTime(D, win.startT) + 0.5)}>Preview</button>}
            {clip && <button onClick={() => remove(id, clip)}>Remove</button>}
          </div>
          {clip && <>
            <label className="hint toggle-row"><input type="checkbox" checked={clip.enabled !== false}
              onChange={(e) => patch(id, { enabled: e.target.checked })} />Show on scoreboard</label>
            {SLIDERS.map(([key, label, min, max, step, def]) => <label className="sl" key={key}>{label}
              <input type="range" min={min} max={max} step={step} value={clip[key] ?? def}
                onChange={(e) => patch(id, { [key]: +e.target.value })} />
            </label>)}
            <TrimSliders clip={clip} onChange={(change) => patch(id, change)} />
            <div className="f">
              <label>Length<select value={clip.timing || 'cut'} onChange={(e) => patch(id, { timing: e.target.value })}>
                <option value="cut">Normal speed</option>
                <option value="fit">Fit to screen time</option>
                <option value="loop">Loop</option>
              </select></label>
              <label>Picture<select value={clip.fit || 'cover'} onChange={(e) => patch(id, { fit: e.target.value })}>
                <option value="cover">Fill the screen</option>
                <option value="contain">Show whole picture</option>
              </select></label>
              {win.isGoal && <label>TV starts<select value={clip.startAt || 'presetStart'}
                onChange={(e) => patch(id, { startAt: e.target.value })}>
                <option value="goal">At the goal</option>
                <option value="presetStart">When the preset starts</option>
              </select></label>}
            </div>
            <ScorerTagSettings D={D} upd={upd} win={win} clip={clip} onPreview={onPreview}
              onChange={(change) => patch(id, change)} />
          </>}
        </div>;
      })}
    </div>
  </section>;
}
