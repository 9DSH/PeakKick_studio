// Time spans in which a preset (and its celebration) is playing.
export function presetSpans(D) {
  const kfs = D?.kfs || [];
  const spans = [];
  for (let i = 0; i < kfs.length; i++) {
    const group = kfs[i].preset?.group;
    if (!group) continue;
    const moment = kfs[i].momentId;
    let next = i + 1;
    while (next < kfs.length && (kfs[next].preset?.group === group ||
      (kfs[next].celebration && kfs[next].momentId === moment))) next++;
    spans.push({ start: kfs[i].t, end: kfs[next]?.t ?? kfs.at(-1).t + 1.2 });
    i = next - 1;
  }
  return spans;
}

export const presetAt = (D, t) =>
  presetSpans(D).some((s) => t >= s.start - 1e-6 && t < s.end - 1e-6);

// How long an overlay that starts at "start" may stay. 0 = do not draw it.
export function overlayDuration(D, start, now, duration) {
  if (presetAt(D, now)) return 0;
  const span = presetSpans(D).find((s) => s.end > start + 1e-6);
  if (!span) return duration;
  return Math.max(0, Math.min(duration, span.start - start));
}
