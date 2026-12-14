import { fieldForAttacker } from '../orientation.js';
import { pointTeamFrame, pointWorld, projectIntoZone, zoneFor } from '../roleZones.js';
import { limitSpeed } from '../movementEngine.js';

export function repairFrames(D, frames, previousFrames = []) {
  const output = structuredClone(frames || []);
  const ordered = [...previousFrames, ...output].sort((a, b) => a.t - b.t);
  output.forEach((frame) => {
    if (!Number.isFinite(frame.t)) frame.t = 0;
    frame.t = Math.max(0, Math.min(58.8, frame.t));
    if (!frame.field || !['full', 'home', 'away'].includes(frame.field)) {
      frame.field = frame.attackingSide ? fieldForAttacker(frame.attackingSide, !!frame.sw) : 'full';
    }
    frame.sw = !!frame.sw;
    frame.movements = frame.movements || {};
    ['A', 'B'].forEach((team) => {
      (D.teams[team]?.players || []).forEach((player, index) => {
        const id = `${team}${index}`;
        const point = frame[team]?.[index] || frame.mv?.[id];
        if (!point || frame.zoneExempt?.[id] === 'goal-involvement') return;
        const zone = zoneFor(player, team, D.teams[team].formation, frame.sw);
        const projected = pointWorld(team, projectIntoZone(zone, pointTeamFrame(team, point, frame.sw)), frame.sw);
        if (!frame[team]) frame[team] = [];
        frame[team][index] = projected;
        if (frame.mv?.[id]) frame.mv[id] = projected;
        const combinedIndex = ordered.findIndex((entry) => entry === frame);
        const previous = combinedIndex > 0 ? ordered[combinedIndex - 1] : null;
        const start = previous?.[team]?.[index] || previous?.mv?.[id];
        const dt = frame.t - (previous?.t ?? frame.t);
        if (start && dt > 0 && !frame.instant && !previous?.instant) {
          const speed = String(player.role).toUpperCase() === 'GK' ? 5 : 8;
          const capped = limitSpeed(start, projected, speed, dt);
          frame[team][index] = capped;
          if (frame.mv?.[id]) frame.mv[id] = capped;
        }
      });
    });
    if (frame.hold) {
      const [team, ...digits] = frame.hold;
      const holder = frame[team]?.[Number(digits.join(''))] || frame.mv?.[frame.hold];
      if (holder) delete frame.ball;
    }
    if (!frame.hold && !Array.isArray(frame.ball)) frame.ball = [34, 52.5];
  });
  return output.sort((a, b) => a.t - b.t);
}
