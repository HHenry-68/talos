// Canvas effects layered over the photo with mix-blend-mode: screen.
// States ease into each other: each frame moves the live parameters toward the state's targets.
import { CORE, FLOOR, WAVE, CANVAS, PHOTO } from './ui-map.js';

const STATES = {
  idle: { glow: 0.2, spin: 0.12, arcs: 0.3, tight: 0, orbit: 0, wave: 0.12, floor: 0.16, react: 0 },
  listening: { glow: 0.36, spin: 0.3, arcs: 0.75, tight: 0.1, orbit: 0, wave: 0.35, floor: 0.3, react: 1 },
  thinking: { glow: 0.3, spin: 1.1, arcs: 0.6, tight: 0.04, orbit: 1, wave: 0.2, floor: 0.35, react: 0 },
  speaking: { glow: 0.34, spin: 0.35, arcs: 0.6, tight: 0, orbit: 0, wave: 0.4, floor: 0.35, react: 1 },
};
const TAU = Math.PI * 2;
const RINGS = [
  { r: 1.1, dir: 1, dash: [0.5, 0.35, 1.1, 0.5], w: 2 },
  { r: 1.25, dir: -0.6, dash: [1.4, 0.8, 0.3, 0.9], w: 1.3 },
  { r: 1.55, dir: 0.4, dash: [0.25, 0.6, 0.9, 1.2], w: 1.6 },
  { r: 1.86, dir: -0.25, dash: [0.7, 1.7, 0.4, 0.8], w: 1.2 },
];
const BARS = 72;

export class Animation {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = 'idle';
    this.now = { ...STATES.idle };
    this.level = 0;
    this.bins = new Uint8Array(128);
    this.source = null;
    this.t = 0;
    this.fps = 60;
    this.quality = 1;
    this.slowFor = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = Array.from({ length: 36 }, () => this.spawn({}, true));
    this.frame = this.frame.bind(this);

    new ResizeObserver(() => this.resize()).observe(canvas);
    document.addEventListener('visibilitychange', () => this.sync());
    this.reduced.addEventListener('change', () => this.sync());
    this.resize();
    this.sync();
  }

  setState(state) {
    this.state = state;
    if (this.reduced.matches) this.drawStill();
  }

  // source: { level(): 0..1, fill?(Uint8Array) } or null
  setSource(source) { this.source = source; }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.25) * this.quality;
    this.canvas.width = Math.round(clientWidth * ratio);
    this.canvas.height = Math.round(clientHeight * ratio);
    // k: canvas pixels per photo pixel.
    const k = this.canvas.width / ((CANVAS.width / 100) * PHOTO.width);
    const x = (p) => ((p - CANVAS.left) / 100) * PHOTO.width * k;
    const y = (p) => ((p - CANVAS.top) / 100) * PHOTO.height * k;
    const w = (p) => (p / 100) * PHOTO.width * k;
    const h = (p) => (p / 100) * PHOTO.height * k;
    this.g = {
      k, cx: x(CORE.x), cy: y(CORE.y), r: w(CORE.r),
      fx: x(FLOOR.x), fy: y(FLOOR.y), frx: w(FLOOR.rx), fry: h(FLOOR.ry),
      waveIn: w(WAVE.inner), waveOut: w(WAVE.outer), waveH: h(WAVE.height),
    };
    this.sprite = this.makeGlow(Math.round(this.g.r * 2.1));
    if (this.reduced.matches) this.drawStill();
  }

  // Pre-rendered glow: drawing a sprite is far cheaper than a blur filter or live gradient.
  makeGlow(radius) {
    const c = document.createElement('canvas');
    c.width = c.height = radius * 2;
    const g = c.getContext('2d');
    const fill = g.createRadialGradient(radius, radius, radius * 0.1, radius, radius, radius);
    fill.addColorStop(0, 'rgba(255,150,30,.12)');
    fill.addColorStop(0.42, 'rgba(255,160,40,.34)');
    fill.addColorStop(0.49, 'rgba(255,196,96,.85)');
    fill.addColorStop(0.58, 'rgba(255,140,20,.38)');
    fill.addColorStop(1, 'rgba(255,110,0,0)');
    g.fillStyle = fill;
    g.fillRect(0, 0, radius * 2, radius * 2);
    return c;
  }

  sync() {
    cancelAnimationFrame(this.raf);
    this.last = 0;
    if (document.hidden) return;
    if (this.reduced.matches) this.drawStill();
    else this.raf = requestAnimationFrame(this.frame);
  }

  spawn(p, anywhere = false) {
    p.x = Math.random() * 2 - 1;
    p.life = anywhere ? Math.random() : 0;
    p.speed = 0.05 + Math.random() * 0.12;
    p.size = 0.7 + Math.random() * 1.6;
    p.drift = Math.random() * TAU;
    return p;
  }

  frame(ts) {
    this.raf = requestAnimationFrame(this.frame);
    const gap = this.last ? ts - this.last : 16.7;
    this.last = ts;
    const dt = Math.min(gap, 60) / 1000;
    this.fps += (1000 / Math.max(gap, 1) - this.fps) * 0.05;
    // Sustained slow frames: drop canvas resolution once or twice rather than stutter.
    this.slowFor = this.fps < 40 ? this.slowFor + dt : 0;
    if (this.slowFor > 3 && this.quality > 0.5) {
      this.quality -= 0.25;
      this.slowFor = 0;
      this.resize();
    }
    this.update(dt);
    this.draw();
  }

  update(dt) {
    this.t += dt;
    const target = STATES[this.state];
    const ease = 1 - Math.exp(-dt * 5);
    for (const key in target) this.now[key] += (target[key] - this.now[key]) * ease;
    const raw = this.source ? this.source.level() : 0;
    this.level += (raw - this.level) * (raw > this.level ? 0.5 : 0.15);
    if (this.source?.fill) this.source.fill(this.bins);
    else this.bins.fill(0);
    this.spinAngle = (this.spinAngle || 0) + dt * this.now.spin;
    for (const p of this.particles) {
      p.life += dt * p.speed * (1 + this.now.orbit);
      if (p.life > 1) this.spawn(p);
    }
  }

  drawStill() {
    this.now = { ...STATES[this.state] };
    this.level = 0;
    this.spinAngle = 0;
    this.draw();
  }

  draw() {
    const { ctx, g, now, t } = this;
    if (!g) return;
    const level = this.level * now.react;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.lineCap = 'round';

    // Core glow
    const breath = this.reduced.matches ? 0.5 : 0.5 + 0.5 * Math.sin(t * 1.1);
    const size = this.sprite.width * (1 + breath * 0.02 + level * 0.12);
    ctx.globalAlpha = Math.min(1, now.glow * (0.65 + 0.35 * breath) + level * 0.6);
    ctx.drawImage(this.sprite, g.cx - size / 2, g.cy - size / 2, size, size);

    this.drawRings(level);
    if (now.orbit > 0.02) this.drawOrbit();
    if (now.react > 0.02) this.drawBars();
    this.drawWave(level);
    this.drawFloor(level);
    this.drawParticles();
    ctx.globalAlpha = 1;
  }

  drawRings(level) {
    const { ctx, g, now } = this;
    ctx.strokeStyle = '#ffb347';
    for (const ring of RINGS) {
      const r = g.r * (ring.r - now.tight * (ring.r - 1) + level * 0.05);
      ctx.lineWidth = ring.w * g.k * (1 + level);
      ctx.globalAlpha = Math.min(1, now.arcs * 0.7 + level * 0.4);
      let a = this.spinAngle * ring.dir;
      ctx.beginPath();
      for (let i = 0; i < 4; i += 2) {
        ctx.moveTo(g.cx + r * Math.cos(a), g.cy + r * Math.sin(a));
        ctx.arc(g.cx, g.cy, r, a, a + ring.dash[i]);
        a += ring.dash[i] + ring.dash[i + 1] + 0.6;
      }
      ctx.stroke();
    }
  }

  // Thinking: comets chase each other round the core.
  drawOrbit() {
    const { ctx, g, now, t } = this;
    ctx.strokeStyle = '#ffe0a0';
    for (let c = 0; c < 3; c++) {
      const r = g.r * (1.08 + c * 0.15);
      const head = t * (3.4 - c * 0.8) * (c % 2 ? -1 : 1) + c * 2;
      const dir = c % 2 ? 1 : -1;
      for (let s = 0; s < 10; s++) {
        ctx.globalAlpha = now.orbit * (1 - s / 10) * 0.85;
        ctx.lineWidth = (3.2 - s * 0.25) * g.k;
        ctx.beginPath();
        ctx.arc(g.cx, g.cy, r, Math.min(head + dir * s * 0.09, head + dir * (s + 1) * 0.09), Math.max(head + dir * s * 0.09, head + dir * (s + 1) * 0.09));
        ctx.stroke();
      }
    }
  }

  // Listening and speaking: spectrum bars around the core.
  drawBars() {
    const { ctx, g, now } = this;
    ctx.strokeStyle = '#ffc870';
    ctx.lineWidth = 2 * g.k;
    ctx.globalAlpha = now.react * 0.8;
    ctx.beginPath();
    for (let i = 0; i < BARS; i++) {
      const mirrored = i < BARS / 2 ? i : BARS - 1 - i;
      const v = this.bins[2 + mirrored] / 255;
      if (v < 0.04) continue;
      const a = -Math.PI / 2 + (i / BARS) * TAU;
      const r1 = g.r * 1.05;
      const r2 = r1 + g.r * 0.38 * v * v;
      ctx.moveTo(g.cx + r1 * Math.cos(a), g.cy + r1 * Math.sin(a));
      ctx.lineTo(g.cx + r2 * Math.cos(a), g.cy + r2 * Math.sin(a));
    }
    ctx.stroke();
  }

  // The horizontal wings on either side of the core.
  drawWave(level) {
    const { ctx, g, now, t } = this;
    const amp = g.waveH * (now.wave * 0.5 + level * 1.1);
    ctx.strokeStyle = '#ffd080';
    ctx.lineWidth = 1.6 * g.k;
    ctx.globalAlpha = Math.min(1, 0.25 + now.wave * 0.8 + level * 0.5);
    ctx.beginPath();
    for (const side of [-1, 1]) {
      for (const flip of [-1, 1]) {
        for (let i = 0; i <= 26; i++) {
          const p = i / 26;
          const x = g.cx + side * (g.waveIn + (g.waveOut - g.waveIn) * p);
          const taper = 1 - p;
          const y = g.cy + flip * (taper * g.waveH * 0.7 + Math.sin(p * 22 - t * 5) * amp * taper * 0.6);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
      }
    }
    ctx.stroke();
  }

  drawFloor(level) {
    const { ctx, g, now, t } = this;
    ctx.strokeStyle = '#ffa630';
    ctx.lineWidth = 1.8 * g.k;
    for (let i = 0; i < 3; i++) {
      const p = this.reduced.matches ? (i + 1) / 4 : (t * 0.16 + i / 3) % 1;
      ctx.globalAlpha = Math.min(1, (now.floor + level * 0.5) * Math.sin(p * Math.PI) * 1.4);
      ctx.beginPath();
      ctx.ellipse(g.fx, g.fy, g.frx * p, g.fry * p, 0, 0, TAU);
      ctx.stroke();
    }
  }

  drawParticles() {
    const { ctx, g, t } = this;
    if (this.reduced.matches) return;
    ctx.fillStyle = '#ffcf80';
    const count = this.quality < 1 ? 18 : this.particles.length;
    for (let i = 0; i < count; i++) {
      const p = this.particles[i];
      const x = g.cx + p.x * g.frx * 0.9 + Math.sin(t * 0.6 + p.drift) * 8 * g.k;
      const y = g.fy - p.life * (g.fy - 10 * g.k);
      ctx.globalAlpha = Math.sin(p.life * Math.PI) * 0.7;
      const s = p.size * g.k;
      ctx.fillRect(x, y, s, s);
    }
  }
}
