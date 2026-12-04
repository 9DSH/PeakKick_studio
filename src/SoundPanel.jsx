import { useEffect, useRef, useState } from 'react';
import { SOUND_CUES, normalizeSoundSettings, previewCue, stopPreviewCue, getAudio } from './sound.js';
import { chooseSoundDirectory, getSoundDirectoryStatus, putSample, deleteSample } from './soundStore.js';

function Section({ title, children }) {
  return <section className="editor-section"><div className="section-title">{title}</div><div className="section-body">{children}</div></section>;
}

export default function SoundPanel({ D, upd, setMsg }) {
  const settings = normalizeSoundSettings(D.meta);
  const previewStop = useRef(null);
  const previewIdRef = useRef(null);
  const [previewId, setPreviewId] = useState(null);
  const [folder, setFolder] = useState({ projectName: null, soundName: null, permission: 'checking' });
  useEffect(() => () => {
    previewStop.current?.();
    stopPreviewCue();
  }, []);
  useEffect(() => {
    let active = true;
    getSoundDirectoryStatus().then((status) => {
      if (active) setFolder(status);
    });
    return () => { active = false; };
  }, []);

  const patchSound = (patch) => upd((d) => {
    d.meta.sound = normalizeSoundSettings(d.meta);
    Object.assign(d.meta.sound, patch);
  });

  const patchCue = (id, patch) => upd((d) => {
    d.meta.sound = normalizeSoundSettings(d.meta);
    d.meta.sound.cues[id] = { ...d.meta.sound.cues[id], ...patch };
  });

  const getDuration = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => { const duration = Number.isFinite(audio.duration) ? audio.duration : 0; URL.revokeObjectURL(url); resolve(duration); };
    audio.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read audio metadata')); };
    audio.src = url;
  });

  const upload = async (id, file) => {
    if (!file) return;
    const cue = SOUND_CUES[id];
    const isAmbient = id === 'crowdAmbient';
    const maxBytes = isAmbient ? 4 * 1024 * 1024 : 1.5 * 1024 * 1024;
    const maxDuration = isAmbient ? 60 : 12;
    if (file.size > maxBytes) return setMsg(`Sound too large. Maximum is ${isAmbient ? '4 MB' : '1.5 MB'}.`);
    let duration = 0;
    try {
      duration = await getDuration(file);
      if (!duration || duration > maxDuration + 0.25) return setMsg(`Sound is too long. Maximum is ${maxDuration} seconds.`);
    } catch (error) {
      return setMsg(error.message);
    }
    try {
      const { ctx } = getAudio();
      await ctx.decodeAudioData(await file.arrayBuffer());
    } catch {
      return setMsg('Could not decode this audio file. The synth fallback is unchanged.');
    }
    const extension = file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() || 'audio';
    const idValue = `sfx-${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
    try {
      await putSample(idValue, file);
    } catch (error) {
      return setMsg(error.message);
    }
    upd((d) => {
      d.meta.sound = normalizeSoundSettings(d.meta);
      d.meta.sound.cues[id].samples.push({
        id: idValue, name: file.name, mime: file.type, size: file.size,
        duration: +duration.toFixed(2), volume: 1
      });
    });
    setMsg(`Custom sound uploaded for ${cue.label}.`);
  };

  const remove = async (id, sampleId) => {
    try {
      await deleteSample(sampleId);
    } catch (error) {
      setMsg(`Could not delete the sound file: ${error.message}`);
      return;
    }
    upd((d) => {
      d.meta.sound = normalizeSoundSettings(d.meta);
      d.meta.sound.cues[id].samples = d.meta.sound.cues[id].samples.filter((sample) => sample.id !== sampleId);
    });
    setMsg(`Custom sound removed from ${SOUND_CUES[id].label}.`);
  };

  const setSampleVolume = (id, sampleId, volume) => upd((d) => {
    d.meta.sound = normalizeSoundSettings(d.meta);
    d.meta.sound.cues[id].samples = d.meta.sound.cues[id].samples.map((sample) =>
      sample.id === sampleId ? { ...sample, volume } : sample
    );
  });

  const togglePreview = async (id, sampleId = null) => {
    const previewKey = `${id}:${sampleId || 'random'}`;
    if (previewIdRef.current === previewKey) {
      previewStop.current?.();
      stopPreviewCue();
      previewStop.current = null;
      previewIdRef.current = null;
      setPreviewId(null);
      return;
    }
    previewStop.current?.();
    stopPreviewCue();
    previewStop.current = null;
    previewIdRef.current = previewKey;
    setPreviewId(previewKey);
    try {
      const stop = await previewCue(id, undefined, settings, () => {
        if (previewIdRef.current === previewKey) {
          previewStop.current = null;
          previewIdRef.current = null;
          setPreviewId(null);
        }
      }, sampleId);
      if (previewIdRef.current === previewKey) previewStop.current = stop;
      else stop();
    } catch (error) {
      previewIdRef.current = null;
      setPreviewId(null);
      setMsg(`Preview failed: ${error.message}`);
    }
  };

  const resetAll = async () => {
    if (!window.confirm('Reset sound levels and options? Uploaded sample files and their lists will be kept. Remove samples individually if you want to delete them.')) return;
    patchSound({ enabled: true, master: 0.8, crowd: 0.6, respectHiddenFrames: false, passGap: 0.25, passMode: 'all', blendSeconds: 0.35,
      cues: Object.fromEntries(Object.entries(SOUND_CUES).map(([id, def]) => [id, {
        enabled: true, volume: def.defaultVolume, samples: settings.cues[id].samples
      }])) });
    setMsg('Sound settings reset. Uploaded sounds were kept.');
  };

  const chooseFolder = async () => {
    try {
      setFolder({ ...folder, permission: 'checking' });
      const selected = await chooseSoundDirectory();
      setFolder(selected);
      setMsg(`Project sound folder is ready: ${selected.projectName}\\sound\\.`);
    } catch (error) {
      const status = await getSoundDirectoryStatus();
      setFolder(status);
      setMsg(`Could not select project folder: ${error.message}`);
    }
  };

  const groups = ['Ball', 'Referee', 'Crowd', 'Stadium PA'];
  return <>
    <Section title="Sound effects">
      <div className="r sound-folder-control">
        <button onClick={chooseFolder}>{folder.projectName ? 'Change project folder' : 'Choose project folder'}</button>
        <small className="hint">
          {folder.permission === 'granted'
            ? `Saving in ${folder.projectName}\\sound\\`
            : folder.permission === 'needs-permission'
              ? `Permission expired for ${folder.projectName}; select it again.`
              : folder.permission === 'checking'
                ? 'Checking sound folder…'
                : 'Choose the project folder; uploads are saved in its sound folder.'}
        </small>
      </div>
      <label className="hint toggle-row"><input type="checkbox" checked={settings.enabled} onChange={(e) => patchSound({ enabled: e.target.checked })}/>Enable sound effects</label>
      <label className="hint">Master volume <input type="range" min="0" max="1" step="0.01" value={settings.master} onChange={(e) => patchSound({ master: +e.target.value })}/></label>
      <label className="hint">Crowd ambience <input type="range" min="0" max="1" step="0.01" value={settings.crowd} onChange={(e) => patchSound({ crowd: +e.target.value })}/></label>
      <label className="hint">Event blend / fade <input type="range" min="0" max="2" step="0.05" value={settings.blendSeconds} onChange={(e) => patchSound({ blendSeconds: +e.target.value })}/><span>{settings.blendSeconds.toFixed(2)} s</span><small>Higher values make cue transitions overlap more smoothly.</small></label>
      <label className="hint toggle-row"><input type="checkbox" checked={settings.respectHiddenFrames} onChange={(e) => patchSound({ respectHiddenFrames: e.target.checked })}/>Respect hidden frames</label>
      <label className="hint">Minimum pass gap (seconds)<input type="range" min="0" max="1" step="0.01" value={settings.passGap} onChange={(e) => patchSound({ passGap: +e.target.value })}/></label>
      <label className="hint">Pass sounds<select value={settings.passMode} onChange={(e) => patchSound({ passMode: e.target.value })}><option value="all">All passes</option><option value="buildups">Goal build-ups only</option></select></label>
    </Section>
    {groups.map((group) => <Section key={group} title={group}>
      {Object.values(SOUND_CUES).filter((cue) => cue.group === group).map((cue) => {
        const cueSettings = settings.cues[cue.id];
        return <div className="sound-cue-row" key={cue.id}>
          <label className="toggle-row"><input type="checkbox" checked={cueSettings.enabled} onChange={(e) => patchCue(cue.id, { enabled: e.target.checked })}/><b>{cue.label}</b></label>
          <label className="hint">Volume <input type="range" min="0" max="2" step="0.01" value={cueSettings.volume} onChange={(e) => patchCue(cue.id, { volume: +e.target.value })}/><span>{cueSettings.volume.toFixed(2)}</span></label>
          <div className="r">
            <button onClick={() => togglePreview(cue.id)}>{previewId === `${cue.id}:random` ? 'Pause' : 'Preview random'}</button>
            <label className="up">Add sounds<input type="file" multiple accept="audio/wav,audio/mpeg,audio/ogg,audio/mp4,audio/*" hidden onChange={(e) => { Promise.all([...e.target.files].map((file) => upload(cue.id, file))); e.target.value = ''; }}/></label>
          </div>
          <small className="sound-badge">{cueSettings.samples.length ? `${cueSettings.samples.length} custom sample${cueSettings.samples.length === 1 ? '' : 's'} · randomly selected` : 'Synth'}</small>
          {cueSettings.samples.map((sample) => <div className="sound-sample-row" key={sample.id}>
            <span className="sound-sample-name" title={sample.name}>{sample.name}</span>
            <label className="hint">Volume <input type="range" min="0" max="2" step="0.01" value={sample.volume} onChange={(e) => setSampleVolume(cue.id, sample.id, +e.target.value)}/><span>{sample.volume.toFixed(2)}</span></label>
            <button onClick={() => togglePreview(cue.id, sample.id)}>{previewId === `${cue.id}:${sample.id}` ? 'Pause' : 'Preview'}</button>
            <button onClick={() => remove(cue.id, sample.id)}>Remove</button>
          </div>)}
        </div>;
      })}
    </Section>)}
    <Section title="Reset and recording">
      <button onClick={resetAll}>Reset sound controls (keep uploaded files)</button>
      <p className="hint">Custom audio files are saved in the selected project’s <code>sound</code> folder and are not part of exported JSON. Remove individual files above to delete them. Recorded WebM videos include the mixed audio track.</p>
    </Section>
  </>;
}
