// Update these source-image points whenever the corresponding background artwork changes.
export const VISUAL_ZONES = Object.freeze({
  full: {
    image: [768, 1364],
    // Update these anchors when the full-pitch background artwork changes.
    photographers: [
      [80, 300], [688, 300],
      [6, 470], [762, 470],
      [36, 800], [762, 800],
      [50, 1190], [488, 1190]
    ],
    // Update these polygons when the full-pitch crowd artwork changes.
    crowd: [
      [[60, 286], [708, 286], [708, 310], [60, 310]],
      [[0, 310], [42, 310], [42, 1138], [0, 1138]],
      [[726, 310], [768, 310], [768, 1138], [726, 1138]],
      [[0, 1143], [768, 1143], [768, 1364], [0, 1364]]
    ]
  },
  home: {
    image: [768, 1365],
    // Update these anchors when the home-half background artwork changes.
    photographers: [
      [18, 310], [750, 310],
      [8, 570], [760, 570],
      [8, 830], [760, 830],
      [250, 1050], [518, 1050]
    ],
    // Update these polygons when the home-half crowd artwork changes.
    crowd: [
      [[0, 290], [82, 290], [82, 1035], [0, 1035]],
      [[686, 290], [768, 290], [768, 1035], [686, 1035]],
      [[0, 1038], [768, 1038], [768, 1365], [0, 1365]]
    ]
  },
  away: {
    image: [768, 1365],
    // Update these anchors when the away-half background artwork changes.
    photographers: [
      [8, 430], [760, 430],
      [5, 640], [763, 640],
      [5, 850], [763, 850],
      [5, 1060], [763, 1060]
    ],
    // Update these polygons when the away-half crowd artwork changes.
    crowd: [
      [[0, 290], [50, 290], [50, 1185], [0, 1185]],
      [[718, 290], [768, 290], [768, 1185], [718, 1185]]
    ]
  }
});
