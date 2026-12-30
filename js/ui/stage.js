// Lays overlays over the photo from ui-map.js.
import { REGIONS, HOTSPOTS, CANVAS } from './ui-map.js';

export const el = {};

export function place(node, box) {
  for (const side of ['left', 'top', 'width', 'height']) node.style[side] = `${box[side]}%`;
}

export function buildStage() {
  const stage = document.getElementById('stage');
  place(document.getElementById('fx'), CANVAS);

  for (const node of document.querySelectorAll('[data-region]')) el[node.dataset.region] = node;
  for (const [name, box] of Object.entries(REGIONS)) {
    const node = el[name];
    node.classList.add('region');
    if (box.mask) node.classList.add('mask');
    place(node, box);
  }

  const spots = document.getElementById('hotspots');
  for (const [name, box] of Object.entries(HOTSPOTS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `hotspot${box.round ? ' round' : ''}`;
    button.dataset.hotspot = name;
    button.setAttribute('aria-label', box.label);
    button.title = box.label;
    place(button, box);
    spots.append(button);
    el[`${name}Button`] = button;
  }
  return stage;
}
