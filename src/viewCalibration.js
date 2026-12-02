// Source-image pixels paired with pitch coordinates in metres.
// Update these landmarks when the background artwork is adjusted.
export const VIEW_CALIBRATION = {
  full: {
    image: [768, 1364],
    points: [
      { world: [2, 0], pixel: [52, 1138] },
      { world: [68, 0], pixel: [710, 1138] },
      { world: [0, 105], pixel: [37, 319] },
      { world: [70, 105], pixel: [730, 319] },
      { world: [0, 52.5], pixel: [24, 694] },
      { world: [68, 52.5], pixel: [747, 694] }
    ]
  },
  home: {
    image: [768, 1365],
    points: [
      { world: [0, 0],       pixel: [6, 1035] },   // home goal line, left
      { world: [68, 0],      pixel: [760, 1035] }, // home goal line, right
      { world: [0, 52.5],    pixel: [110, 352] },  // halfway line, left
      { world: [68, 52.5],   pixel: [659, 352] },  // halfway line, right
      { world: [13.84, 12.5], pixel: [178, 822] }, // penalty box, left corner
      { world: [54.16, 13.5], pixel: [586, 822] }  // penalty box, right corner
    ]
  },
  away: {
    image: [768, 1365],
    points: [
      { world: [2, 109], pixel: [102, 400] },
      { world: [65, 111], pixel: [642, 391] },
      { world: [2, 52.5], pixel: [0, 1190] },
      { world: [68, 52.5], pixel: [820, 1160] },
      { world: [13.84, 88.5], pixel: [189, 544] },
      { world: [54.16, 88.5], pixel: [577, 564] }
    ]
  }
};
