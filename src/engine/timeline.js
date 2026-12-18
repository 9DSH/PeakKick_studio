import { eventHalf, parseMatchMinute } from '../timelineEngine.js';
import matchRules from '../rules/matchRules.js';

export function orderTimelineMoments(D, moments = []) {
  const opening = [
    { key: 'opening-1', momentType: 'opening', half: 1, minute: 0, apiOrder: -2 },
    { key: 'opening-2', momentType: 'opening', half: 2, minute: 45, apiOrder: -1 }
  ];
  const source = [...opening, ...moments];
  return source
    .filter((moment) => {
      if (moment.event) {
        const half = eventHalf(moment.event);
        return moment.event.kind !== 'sub' || !(
          half === 1 && parseMatchMinute(moment.event.m).minute === 45 &&
          parseMatchMinute(moment.event.m).added === 0
        );
      }
      return true;
    })
    .sort((left, right) =>
      (Number(left.half) === 2 ? 2 : 1) - (Number(right.half) === 2 ? 2 : 1) ||
      parseMatchMinute(left.minute).elapsed - parseMatchMinute(right.minute).elapsed ||
      ((left.apiOrder ?? 999) - (right.apiOrder ?? 999))
    );
}

export function halftimeMoments(D) {
  const hasSecondHalf = (D.events || []).some((event) => eventHalf(event) === 2);
  return hasSecondHalf ? ['halfTime', 'secondHalfKickoff'] : ['halfTime', 'fullTime'];
}

export function quietMomentCount(minuteDifference) {
  const difference = Math.max(0, Number(minuteDifference) || 0);
  const scaled = difference > 20 ? matchRules.timeline.quietPassesMax
    : difference > 5 ? 3 : matchRules.timeline.quietPassesMin;
  return Math.max(matchRules.timeline.quietPassesMin,
    Math.min(matchRules.timeline.quietPassesMax, scaled));
}
