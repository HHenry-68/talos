// Every overlay position lives here. Coordinates are PERCENTAGES of the photo, so overlays
// stay locked to the artwork at any size. `at()` converts a box measured in photo pixels
// (open assets/interface.webp in any image editor and read off x, y, width, height).
export const PHOTO = { src: 'assets/interface.webp', width: 1672, height: 941 };

const pct = (value, total) => +((value / total) * 100).toFixed(3);
export const at = (x, y, w, h) => ({
  left: pct(x, PHOTO.width),
  top: pct(y, PHOTO.height),
  width: pct(w, PHOTO.width),
  height: pct(h, PHOTO.height),
});

// Centre and radii of the energy core. x and rx are % of width; y and ry are % of height.
export const CORE = { x: pct(837, 1672), y: pct(437, 941), r: pct(134, 1672) };
export const FLOOR = { x: pct(837, 1672), y: pct(683, 941), rx: pct(335, 1672), ry: pct(62, 941) };
export const WAVE = { inner: pct(136, 1672), outer: pct(290, 1672), height: pct(46, 941) };
// The animation canvas only covers the middle of the photo, which keeps it cheap.
export const CANVAS = at(490, 170, 694, 600);

// Text regions. `mask` hides the sample text baked into the photo behind live text.
export const REGIONS = {
  online: { ...at(244, 71, 130, 26), mask: true },
  statusLines: { ...at(60, 108, 212, 70), mask: true },
  date: { ...at(1440, 65, 168, 24), mask: true },
  time: { ...at(1428, 92, 192, 48), mask: true },

  process0: { ...at(56, 267, 402, 31), mask: true, warm: true },
  process1: { ...at(56, 309, 402, 34), mask: true },
  process2: { ...at(56, 352, 402, 36), mask: true },

  perfScore: { ...at(96, 645, 68, 42), mask: true },
  perf0: { ...at(254, 606, 172, 23), mask: true },
  perf1: { ...at(254, 639, 172, 23), mask: true },
  perf2: { ...at(254, 672, 172, 23), mask: true },

  world0: { ...at(248, 808, 178, 23), mask: true },
  world1: { ...at(248, 836, 178, 23), mask: true },
  world2: { ...at(248, 865, 178, 23), mask: true },

  sportsStamp: { ...at(1540, 228, 88, 23), mask: true },
  sports0: { ...at(1343, 278, 272, 46), mask: true },
  sports1: { ...at(1343, 335, 272, 46), mask: true },
  sports2: { ...at(1343, 392, 272, 46), mask: true },

  memory: { ...at(1320, 519, 300, 76), mask: true },
  insight: { ...at(1320, 665, 208, 54), mask: true },
  predictionLabel: { ...at(1352, 816, 250, 25), mask: true },
  predictionValue: { ...at(1352, 848, 84, 42), mask: true },

  input: { ...at(612, 811, 486, 50), mask: true },

  // No sample text underneath these.
  coreStatus: at(737, 410, 200, 54),
  toolbar: at(1212, 126, 172, 46),
  chat: at(505, 574, 664, 170),
  chatExpanded: at(505, 184, 664, 560),
};

// Invisible buttons over artwork that already looks like a control.
export const HOTSPOTS = {
  mic: { ...at(518, 798, 84, 76), label: 'Talk to Talos (or hold Space)' },
  send: { ...at(1106, 811, 50, 50), label: 'Send message' },
  core: { ...at(703, 303, 268, 268), label: 'Tap the core to talk', round: true },
  search: { ...at(54, 458, 72, 88), label: 'Search the web' },
  analyze: { ...at(142, 458, 72, 88), label: 'Analyze something' },
  strategy: { ...at(230, 458, 74, 88), label: 'Strategy help' },
  control: { ...at(316, 458, 74, 88), label: 'Settings' },
  memoryIcon: { ...at(402, 458, 74, 88), label: 'Notes and memory' },
  tasksPanel: { ...at(40, 226, 440, 168), label: 'Open tasks and timers' },
  memoryPanel: { ...at(1202, 482, 444, 122), label: 'Open memory' },
  worldPanel: { ...at(34, 764, 398, 136), label: 'Refresh headlines' },
  sportsPanel: { ...at(1198, 222, 448, 226), label: 'Refresh sports headlines' },
  insightPanel: { ...at(1218, 628, 428, 116), label: 'Refresh sports headline' },
  predictionPanel: { ...at(1262, 776, 384, 124), label: 'Refresh win chance' },
};
