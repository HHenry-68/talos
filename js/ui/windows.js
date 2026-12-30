// The movable windows in the big panel. Positions are percentages of the desk, so a layout survives a resize.
// Replies get a window each and tuck away as chips in the tray. Panels (sports, notes, ...) live in index.html,
// open from the dock, and remember where they were left.
const SAVED = 'talos.windows';
const CROWD = 4; // replies left open before the oldest untouched one is tucked away
const TRAY = 12;
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const SPOTS = [[2, 3], [35, 8], [57, 3], [2, 42], [30, 38], [57, 40], [14, 20], [44, 24]];
const DEFAULTS = {
  sports: { x: 61, y: 3, w: 37 }, world: { x: 22, y: 52, w: 37 }, active: { x: 2, y: 3, w: 40 }, system: { x: 2, y: 34, w: 34 },
  tasks: { x: 6, y: 6, w: 50, h: 70 }, notes: { x: 12, y: 10, w: 50, h: 70 }, memory: { x: 18, y: 6, w: 60, h: 84 }, history: { x: 24, y: 4, w: 56, h: 90 },
};

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const between = (low, value, high) => Math.max(low, Math.min(value, high));
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
function control(label, text, onclick) {
  const button = Object.assign(make('button', '', text), { type: 'button', title: label, onclick });
  button.setAttribute('aria-label', label);
  return button;
}

// "Tidy", "clear the screen", "Talos, tidy up my windows please". Whole phrases only, so "clear my tasks" is left alone.
const PLACE = "(?: (?:up|away|off|out))?(?: (?:(?:all|all of|everything on) )?(?:(?:the|my|your|these|those) )?(?:screen|windows?|desk|box|panel|workspace|everything|all|it|this|that|them)(?: (?:up|away|off|out))?)?";
const COMMAND = new RegExp(`^(?:(?:hey |ok |okay )?talos,? )?(?:(?:please|can you|could you|will you|would you|now) )*(?:(tidy|organi[sz]e|arrange|straighten)|(clear))${PLACE}(?:,? (?:please|for me|now|talos))*[.!?]*$`, 'i');
export function windowCommand(text) {
  const match = text.trim().match(COMMAND);
  return match ? (match[1] ? 'tidy' : 'clear') : null;
}

export class Desk {
  constructor() {
    this.area = document.getElementById('area');
    this.tray = document.getElementById('tray');
    this.windows = new Map();
    this.top = 1;
    this.count = 0;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(SAVED)) ?? {}; } catch { /* start fresh */ }
    this.watch = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        for (const win of this.windows.values()) if (win.open && !win.held && (target === this.area || target === win.node)) this.keepInside(win);
      }
    });
    this.watch.observe(this.area);

    for (const body of this.area.querySelectorAll('[data-panel]')) {
      const id = body.dataset.panel;
      const win = this.build(id, body.dataset.title, body);
      const old = saved[id];
      const sane = old && ['x', 'y', 'w'].every((k) => Number.isFinite(old[k]));
      win.box = sane ? { x: old.x, y: old.y, w: old.w, h: Number.isFinite(old.h) ? old.h : undefined } : { ...DEFAULTS[id] };
      win.panel = true;
      win.button = document.querySelector(`[data-open="${id}"]`);
      if (win.button) win.button.onclick = () => this.toggle(id);
      this.draw(win);
      if (old ? old.open : id === 'sports') this.open(id);
    }
    document.getElementById('tidy').onclick = () => this.tidy();
    document.getElementById('clear').onclick = () => this.clear();
  }

  showing() { return [...this.windows.values()].filter((w) => w.open); }

  build(id, title, body) {
    const node = make('section', 'win');
    node.hidden = true;
    node.setAttribute('aria-label', title);
    const head = make('header', 'win-head');
    const name = make('span', 'win-title', title);
    name.title = title;
    const win = { id, node, body, title, open: false, held: false, touched: false, box: {} };
    head.append(name, control('Slide away', '–', () => this.putAway(win)), control('Close', '×', () => this.close(win)));
    head.tabIndex = 0;
    head.title = 'Drag to move. Arrow keys work too, and Shift with arrows resizes.';
    body.classList.add('win-body');
    node.append(head, body, ...EDGES.map((edge) => {
      const grip = make('i', `grip ${edge}`);
      grip.addEventListener('pointerdown', (event) => this.resize(win, event, edge));
      return grip;
    }));
    node.addEventListener('pointerdown', () => this.raise(win), true);
    node.addEventListener('focusin', () => this.raise(win));
    head.addEventListener('pointerdown', (event) => this.drag(win, event));
    head.addEventListener('dblclick', (event) => { if (event.target.tagName !== 'BUTTON') this.fill(win); });
    head.addEventListener('keydown', (event) => this.nudge(win, event));
    this.area.append(node);
    this.windows.set(id, win);
    this.watch.observe(node);
    return win;
  }

  // ---------- Opening and closing

  // A new window for something Talos says. `id` reuses a window that is still around.
  reply(title, { alert = false, id = `reply${++this.count}` } = {}) {
    let win = this.windows.get(id);
    if (!win) {
      win = this.build(id, title, make('div', ''));
      win.node.classList.toggle('alert', alert);
      const idle = this.showing().filter((w) => !w.panel && !w.touched);
      if (idle.length >= CROWD) this.putAway(idle.sort((a, b) => a.z - b.z)[0]);
      win.box = this.freeSpot();
      this.draw(win);
    }
    this.open(id);
    return win;
  }

  open(id) {
    const win = this.windows.get(id);
    win.motion?.cancel();
    win.chip?.remove();
    win.chip = null;
    win.open = true;
    win.node.hidden = false;
    this.raise(win);
    this.keepInside(win);
    if (!calm.matches) win.node.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'ease-out' });
    this.sync(win);
    if (win.panel) dispatchEvent(new CustomEvent('talos:panel', { detail: id }));
    return win;
  }

  toggle(id) {
    const win = this.windows.get(id);
    if (win.open && win.z === this.top) this.putAway(win); else this.open(id);
  }

  // Slides a window off the desk. Replies leave a chip in the tray; panels come back from the dock.
  putAway(win, side = 'down') {
    if (!win.open) return;
    const { offsetWidth: w, offsetHeight: h } = this.area;
    this.leave(win, { left: `translateX(-${w}px)`, right: `translateX(${w}px)`, up: `translateY(-${h}px)`, down: `translateY(${h}px)` }[side]);
    if (win.panel) return;
    win.chip = control(`Bring back: ${win.title}`, win.title, () => this.open(win.id));
    win.chip.className = 'chip';
    this.tray.prepend(win.chip);
    const old = [...this.windows.values()].filter((w2) => w2.chip);
    if (old.length > TRAY) this.close(old[0]);
  }

  close(win) {
    if (win.panel) return this.leave(win, 'scale(.9)');
    win.chip?.remove();
    this.windows.delete(win.id);
    this.watch.unobserve(win.node);
    if (win.open) this.leave(win, 'scale(.9)', () => win.node.remove()); else win.node.remove();
  }

  leave(win, transform, done = () => {}) {
    win.open = false;
    this.sync(win);
    if (win.node.contains(document.activeElement)) document.activeElement.blur();
    const end = () => { if (!win.open) win.node.hidden = true; win.node.classList.remove('leaving'); done(); };
    if (calm.matches) return end();
    win.node.classList.add('leaving');
    win.motion = win.node.animate([{}, { transform, opacity: 0 }], { duration: 240, easing: 'ease-in', fill: 'forwards' });
    win.motion.finished.then(() => { end(); win.motion.cancel(); }, () => win.node.classList.remove('leaving'));
  }

  reset() { for (const win of [...this.windows.values()]) if (!win.panel) this.close(win); }

  // ---------- Placing

  draw(win) {
    const { x, y, w, h } = win.box;
    Object.assign(win.node.style, { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: h ? `${h}%` : '' });
    win.node.classList.toggle('sized', Boolean(h));
  }

  raise(win) {
    if (win.z === this.top && win.z) return;
    win.node.style.zIndex = win.z = ++this.top;
  }

  sync(win) {
    win.button?.setAttribute('aria-pressed', win.open);
    if (!win.panel) return;
    const all = {};
    for (const w of this.windows.values()) if (w.panel) all[w.id] = { ...w.box, open: w.open };
    localStorage.setItem(SAVED, JSON.stringify(all));
  }

  keepInside(win) {
    const { offsetWidth: W, offsetHeight: H } = this.area;
    if (!W || !win.node.offsetWidth) return;
    const x = (between(0, (win.box.x / 100) * W, Math.max(0, W - win.node.offsetWidth)) / W) * 100;
    const y = (between(0, (win.box.y / 100) * H, Math.max(0, H - win.node.offsetHeight)) / H) * 100;
    if (Math.abs(x - win.box.x) < 0.05 && Math.abs(y - win.box.y) < 0.05) return;
    Object.assign(win.box, { x, y });
    this.draw(win);
  }

  // The spot covering least of what is already open.
  freeSpot() {
    const { offsetWidth: W, offsetHeight: H } = this.area;
    const size = { w: 41, h: 42 };
    const taken = this.showing().map(({ node, box }) => ({ x: box.x, y: box.y, w: (node.offsetWidth / W) * 100, h: (node.offsetHeight / H) * 100 }));
    const overlap = ([x, y]) => taken.reduce((sum, t) => sum
      + Math.max(0, Math.min(x + size.w, t.x + t.w) - Math.max(x, t.x)) * Math.max(0, Math.min(y + size.h, t.y + t.h) - Math.max(y, t.y))
      + (Math.abs(x - t.x) < 3 && Math.abs(y - t.y) < 3 ? 500 : 0), 0);
    const [x, y] = SPOTS.reduce((best, spot) => (overlap(spot) < overlap(best) - 1 ? spot : best));
    return { x, y, w: size.w };
  }

  // More room for a picture or graph, unless the user has already placed the window.
  widen(win, w = 56) {
    if (win.touched || win.box.w >= w) return;
    win.box.w = w;
    win.box.x = Math.min(win.box.x, 100 - w);
    this.draw(win);
    this.keepInside(win);
  }

  clear() { for (const win of this.showing()) this.putAway(win); }

  // Lays everything out in a neat grid.
  tidy() {
    const open = this.showing().sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    if (!open.length) return;
    const columns = open.length < 2 ? 1 : open.length < 5 ? 2 : 3;
    const rows = Math.ceil(open.length / columns);
    const gap = 1.4;
    open.forEach((win, i) => {
      const row = Math.floor(i / columns);
      const across = row === rows - 1 ? open.length - row * columns : columns; // the last row fills the width
      const w = (100 - gap * (across + 1)) / across;
      const h = (100 - gap * (rows + 1)) / rows;
      win.box = { x: gap + (i % columns) * (w + gap), y: gap + row * (h + gap), w, h };
      this.draw(win);
      this.sync(win);
    });
  }

  // Double-click: fill the desk, or go back.
  fill(win) {
    const { before } = win;
    win.before = before ? null : win.box;
    win.box = before ?? { x: 0, y: 0, w: 100, h: 100 };
    win.touched = true;
    this.draw(win);
    this.keepInside(win);
    this.sync(win);
  }

  // ---------- Hands on

  // Follows a pointer until it lets go.
  hold(win, event, move, drop) {
    if (event.button || win.held) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    win.held = win.touched = true;
    win.node.classList.add('held');
    const start = { px: event.clientX, py: event.clientY, x: win.node.offsetLeft, y: win.node.offsetTop, w: win.node.offsetWidth, h: win.node.offsetHeight, W: this.area.offsetWidth, H: this.area.offsetHeight };
    const onMove = (e) => move(start, e.clientX - start.px, e.clientY - start.py, e);
    const stop = (e) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', stop);
      target.removeEventListener('pointercancel', stop);
      win.held = false;
      win.node.classList.remove('held', 'going');
      if (e.type !== 'pointerup' || !drop?.(start)) this.keepInside(win);
      this.sync(win);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  }

  // Dragging most of the way off an edge, or flicking toward one, slides the window away.
  drag(win, event) {
    if (event.target.closest('button')) return;
    const from = { x: win.box.x, y: win.box.y };
    const trail = [];
    let side = null;
    this.hold(win, event, (s, dx, dy, e) => {
      if (win.before && Math.hypot(dx, dy) > 4) win.before = null;
      const [x, y] = [s.x + dx, s.y + dy];
      Object.assign(win.box, { x: (x / s.W) * 100, y: (y / s.H) * 100 });
      this.draw(win);
      trail.push({ t: e.timeStamp, dx, dy });
      while (trail.length > 2 && e.timeStamp - trail[0].t > 90) trail.shift();
      const out = { left: -x / s.w, right: (x + s.w - s.W) / s.w, up: -y / s.h, down: (y + s.h - s.H) / s.h };
      const [far, share] = Object.entries(out).sort((a, b) => b[1] - a[1])[0];
      side = share > 0.45 ? far : null;
      const time = Math.max(1, e.timeStamp - trail[0].t);
      const speed = { x: (dx - trail[0].dx) / time, y: (dy - trail[0].dy) / time };
      const flick = Math.abs(speed.x) > Math.abs(speed.y) ? (speed.x < 0 ? 'left' : 'right') : speed.y < 0 ? 'up' : 'down';
      if (!side && Math.max(Math.abs(speed.x), Math.abs(speed.y)) > 1.6 && out[flick] > 0.08) side = flick;
      win.node.classList.toggle('going', Boolean(side));
    }, () => {
      if (!side) return false;
      this.putAway(win, side);
      Object.assign(win.box, from); // it comes back to where it was
      win.motion?.finished.then(() => this.draw(win), () => this.draw(win));
      if (!win.motion) this.draw(win);
      return true;
    });
  }

  resize(win, event, edge) {
    event.stopPropagation();
    this.raise(win);
    this.hold(win, event, (s, dx, dy) => {
      const small = { w: Math.min(170, s.W), h: Math.min(90, s.H) };
      let { x, y, w, h } = s;
      if (edge.includes('e')) w = between(small.w, s.w + dx, s.W - s.x);
      if (edge.includes('s')) h = between(small.h, s.h + dy, s.H - s.y);
      if (edge.includes('w')) { w = between(small.w, s.w - dx, s.x + s.w); x = s.x + s.w - w; }
      if (edge.includes('n')) { h = between(small.h, s.h - dy, s.y + s.h); y = s.y + s.h - h; }
      win.before = null;
      win.box = { x: (x / s.W) * 100, y: (y / s.H) * 100, w: (w / s.W) * 100, h: (h / s.H) * 100 };
      this.draw(win);
    });
  }

  nudge(win, event) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Delete') return this.putAway(win);
    const step = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[event.key];
    if (!step) return;
    event.preventDefault();
    win.touched = true;
    if (event.shiftKey) {
      const h = win.box.h ?? (win.node.offsetHeight / this.area.offsetHeight) * 100;
      win.box.w = between(16, win.box.w + step[0], 100 - win.box.x);
      win.box.h = between(12, h + step[1], 100 - win.box.y);
    } else { win.box.x += step[0]; win.box.y += step[1]; }
    this.draw(win);
    this.keepInside(win);
    this.sync(win);
  }
}
