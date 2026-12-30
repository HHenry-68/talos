// Every overlay position lives here. Coordinates are PERCENTAGES of the photo, so overlays
// stay locked to the artwork at any size. `at()` converts a box measured in photo pixels
// (open assets/workspace.webp in any image editor and read off x, y, width, height).
export const PHOTO = { src: 'assets/workspace.webp', width: 1672, height: 941 };

const pct = (value, total) => +((value / total) * 100).toFixed(3);
export const at = (x, y, w, h) => ({
  left: pct(x, PHOTO.width),
  top: pct(y, PHOTO.height),
  width: pct(w, PHOTO.width),
  height: pct(h, PHOTO.height),
});

// Centre and radii of the energy core. x and rx are % of width; y and ry are % of height.
export const CORE = { x: pct(251, 1672), y: pct(450, 941), r: pct(128, 1672) };
export const FLOOR = { x: pct(251, 1672), y: pct(682, 941), rx: pct(236, 1672), ry: pct(54, 941) };
export const WAVE = { inner: pct(132, 1672), outer: pct(224, 1672), height: pct(42, 941) };
// The animation canvas only covers the core's column, which keeps it cheap.
export const CANVAS = at(0, 158, 502, 600);

// `mask` hides the sample text baked into the photo behind live text.
export const REGIONS = {
  topline: at(540, 14, 620, 30),
  toolbar: at(58, 164, 386, 40),
  coreStatus: at(151, 423, 200, 54),
  quick: at(66, 750, 370, 28),
  input: { ...at(130, 812, 352, 52), mask: true },
  desk: at(590, 142, 1030, 674), // the big empty panel, clear of its cut corner
};

// Invisible buttons over artwork that already looks like a control.
export const HOTSPOTS = {
  mic: { ...at(50, 800, 78, 78), label: 'Talk to Talos (or hold Space)' },
  send: { ...at(484, 812, 52, 54), label: 'Send message' },
  core: { ...at(123, 322, 256, 256), label: 'Tap the core to talk', round: true },
};
