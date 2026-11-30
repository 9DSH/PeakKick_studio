export const PITCH = Object.freeze({ width: 68, length: 105 });
export const MAX_PLAYER_SPEED = 8;
export const GOALKEEPER_DEPTH_M = 5.5;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, amount) => a + (b - a) * amount;
export const shift = (pos, amount, centerX = 34) =>
  pos.map((q) => [clamp(centerX + (q[0] - centerX) * amount, 0, 68), clamp(q[1], 0, 105)]);

export const dir = (side, sw = false) => ((side === 'A') !== !!sw ? 1 : -1);
export const depthOf = (side, q, sw = false) => dir(side, sw) > 0 ? q[1] : 105 - q[1];
export const yAtDepth = (side, depth, sw = false) =>
  dir(side, sw) > 0 ? clamp(depth, 0, 105) : 105 - clamp(depth, 0, 105);

export function pressureMoves(pos, defendingSide, carrier, receiver, duration = 1, keeperIndex = 0, sw = false) {
  const moves = {};
  const targets = [carrier, receiver].filter(Boolean);
  const defenders = pos[defendingSide] || [];
  defenders.forEach((start, index) => {
    if (index === keeperIndex) return;
    if (index === 0 && !carrier) return;
    const target = targets[Math.min(index, targets.length - 1)];
    if (!target || index === 0 && distance(start, carrier) > 100) return;
    const fraction = index === 0 ? 0.55 : index === 1 ? 0.35 : 0.12;
    const end = [
      clamp(lerp(start[0], target[0], fraction), 0, 68),
      clamp(lerp(start[1], target[1], fraction), 0, 105)
    ];
    const defendingDepth = clamp(depthOf(defendingSide, end, sw), 0, 52.5);
    end[1] = yAtDepth(defendingSide, defendingDepth, sw);
    moves[`${defendingSide}${index}`] = {
      start: [...start],
      end,
      duration,
      type: index === 0 ? 'press' : index === 1 ? 'cover' : 'compact'
    };
  });
  return moves;
}

export function attackFrame(base, side, destinations, amount) {
  const pos = {
    A: base.A.map((q) => [...q]),
    B: base.B.map((q) => [...q])
  };
  Object.entries(destinations || {}).forEach(([id, end]) => {
    const team = id[0], index = Number(id.slice(1));
    if (pos[team]?.[index]) {
      pos[team][index] = [
        lerp(pos[team][index][0], end[0], amount),
        lerp(pos[team][index][1], end[1], amount)
      ];
    }
  });
  return pos;
}

export function emitChain({ base, side, holders, destinations, frame, makeFrame }) {
  const frames = [];
  const count = Math.max(1, holders.length);
  for (let i = 0; i < count; i++) {
    const fraction = (i + 1) / count;
    const pos = attackFrame(base, side, destinations, fraction);
    frames.push(makeFrame(frame(pos, holders[i], i, fraction)));
  }
  return frames;
}
