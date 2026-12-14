export const BEHAVIOURS = Object.freeze([
  { id: 'dribble_past', label: 'Dribble past', trigger: 'carrier faces a nearby defender', who: 'ball carrier', effect: 'advance with the ball while staying in role zone', limits: 'one defender; short carry', priority: 8, params: { maxDistance: 8 } },
  { id: 'press_carrier', label: 'Press carrier', trigger: 'opponent controls the ball', who: 'nearest eligible defender', effect: 'close the carrier and reduce time', limits: 'stay in role zone', priority: 9, params: { maxDistance: 12 } },
  { id: 'cover_lane', label: 'Cover lane', trigger: 'a pass is likely', who: 'second nearest defender', effect: 'occupy the receiver or passing lane', limits: 'stay in role zone', priority: 8, params: { maxDistance: 10 } },
  { id: 'compact_shift', label: 'Compact shift', trigger: 'opponent controls the ball', who: 'remaining defending line', effect: 'shift toward the ball side as a unit', limits: 'stay in role zone', priority: 6, params: { maxDistance: 6 } },
  { id: 'support_run', label: 'Support run', trigger: 'teammate has possession or receives a pass', who: 'nearest available teammate', effect: 'offer a forward passing option', limits: 'stay in role zone', priority: 7, params: { maxDistance: 10 } },
  { id: 'ball_side_drift', label: 'Ball-side drift', trigger: 'ball moves to a new lane', who: 'nearby teammates', effect: 'adjust laterally toward the ball', limits: 'stay in role zone', priority: 4, params: { maxDistance: 5 } },
  { id: 'loose_ball_attach', label: 'Loose-ball attach', trigger: 'frame has a holder and a free ball', who: 'nearest player', effect: 'attach the ball to its declared holder', limits: 'ball follows holder', priority: 10, params: {} },
  { id: 'gk_track', label: 'Goalkeeper track', trigger: 'ball enters the goalkeeper threat area', who: 'goalkeeper', effect: 'track ball laterally', limits: 'goalkeeper zone; 5 m/s', priority: 7, params: { maxDistance: 4 } },
  { id: 'recover_to_role', label: 'Recover to role', trigger: 'play moves away from player', who: 'unassigned players', effect: 'move toward formation role anchor', limits: 'stay in role zone', priority: 2, params: { maxDistance: 5 } },
  { id: 'celebration', label: 'Celebration', trigger: 'API-confirmed goal', who: 'scorer and nearby teammates', effect: 'brief celebration movement', limits: 'zone exemption only for scorer or assister in goal window', priority: 5, params: { maxDistance: 3 } }
]);

export default BEHAVIOURS;
