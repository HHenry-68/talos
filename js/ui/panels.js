// Live content for the sports, news, activity and system windows.
import { el } from './stage.js';
import { all, get } from '../storage/db.js';
import { aboutMe, history } from '../storage/memory.js';
import { activeModel } from '../ai/providers.js';
import { activeAlarms } from '../tools/alarms.js';
import { bronze } from '../voice/bronze.js';
import { settings } from '../storage/settings.js';
import { following } from '../tools/live.js';
import { isReady } from '../net/endpoints.js';

const span = (text, className = 'line') => {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  node.title = className.startsWith('line') ? text : '';
  return node;
};
const pair = (label, value) => {
  const node = span('', 'line');
  node.append(span(`${label} `, 'dim'), value);
  return node;
};
const pad = (n) => String(n).padStart(2, '0');

export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 86400) return `${Math.round(s / 86400)}d`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
function ago(ms) {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
}

function voiceName() {
  if (settings().voiceEngine !== 'bronze') return 'Fish Audio';
  return {
    downloading: `getting Bronze, ${Math.round(bronze.progress * 100)}%`, starting: 'starting Bronze',
    ready: `Bronze (${(1 / bronze.share).toFixed(1)}x speed)`, slow: `Bronze too slow (${(1 / bronze.share).toFixed(1)}x speed)`, failed: 'Bronze did not load',
  }[bronze.state] ?? 'Bronze, not started';
}

export class Panels {
  constructor(animation, onBusy = () => {}) {
    this.onBusy = onBusy; // a timer or game has started
    this.busy = null;
    this.animation = animation;
    this.opened = Date.now();
    this.latency = 0;
    this.tasks = [];
    this.battery = null;
    navigator.getBattery?.().then((b) => { this.battery = b; }).catch(() => {});
    for (const name of ['online', 'offline', 'talos:settings']) addEventListener(name, () => this.status());
    addEventListener('talos:data', () => this.data());
    // Hidden tabs skip the repaint; alarms have their own clock.
    setInterval(() => { if (!document.hidden) this.tick(); }, 1000);
    this.status();
    this.data();
    this.tick();
  }

  async status() {
    const state = !navigator.onLine ? 'offline' : (await isReady('grok')) ? 'online' : 'setup';
    el.online.dataset.status = state;
    el.online.textContent = { online: 'ONLINE', offline: 'OFFLINE', setup: 'ADD KEYS' }[state];
  }

  // The version is the name of the saved copy this page came from.
  async readVersion() {
    const names = await globalThis.caches?.keys().catch(() => []) ?? [];
    this.version = names.find((name) => /^talos-v\d/.test(name))?.slice(7);
  }

  setVoice({ ms, gaveUp }) { this.voice = gaveUp ? 'too slow, used Chrome' : `${(ms / 1000).toFixed(1)}s wait`; this.tick(); }
  setLatency(ms) { this.latency = ms; this.tick(); }

  tick() {
    const now = new Date();
    el.date.textContent = now.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).toUpperCase();
    el.time.textContent = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':');

    const up = Math.floor((now - this.opened) / 60000);
    el.statusLines.replaceChildren(
      pair('Version:', this.version ?? 'not saved yet'),
      pair('Uptime:', `${Math.floor(up / 60)}h ${up % 60}m`),
      pair('Latency:', this.latency ? `${(this.latency / 1000).toFixed(1)}s` : 'no calls yet'),
      pair('Voice:', voiceName()),
      pair('Voice wait:', this.voice ?? 'no replies yet'),
      pair('Model:', activeModel().split('/').at(-1)),
    );

    el.perfScore.replaceChildren(String(Math.min(60, Math.round(this.animation.fps))), Object.assign(document.createElement('small'), { textContent: 'FPS' }));
    const heap = performance.memory?.usedJSHeapSize;
    const rtt = navigator.connection?.rtt;
    [
      ['Battery', this.battery ? `${Math.round(this.battery.level * 100)}%${this.battery.charging ? ' +' : ''}` : 'n/a'],
      ['App memory', heap ? `${Math.round(heap / 1048576)} MB` : 'n/a'],
      ['Network', !navigator.onLine ? 'offline' : rtt ? `~${rtt}ms` : 'up'],
    ].forEach(([label, value], i) => el[`perf${i}`].replaceChildren(span(label, ''), span(value, '')));

    this.processes();
    if (!this.version) this.readVersion();
  }

  // Timers first, with real progress, then open tasks.
  processes() {
    const now = Date.now();
    const rows = activeAlarms().map((a) => ({
      label: a.label, value: countdown(a.due - now), progress: Math.min(100, ((now - a.created) / (a.due - a.created)) * 100),
    }));
    const game = following();
    if (game) rows.unshift({ label: game.label, value: game.state === 'live' ? game.detail : 'soon', progress: 0 });
    if (this.busy !== null && rows.length > this.busy) this.onBusy();
    this.busy = rows.length;
    const today = new Date().toLocaleDateString('en-CA');
    for (const task of this.tasks) {
      rows.push({ label: task.title, value: task.due ? (task.due < today ? 'late' : task.due === today ? 'today' : task.due.slice(5)) : 'to do', progress: 0 });
    }
    const extra = rows.length - 5;
    if (extra > 0) rows.splice(4, rows.length, { label: `${extra + 1} more`, value: '', progress: 0 });
    if (!rows.length) rows.push({ label: 'No timers or tasks', value: '', progress: 0 });
    for (let i = 0; i < 5; i++) {
      const row = rows[i];
      el[`process${i}`].hidden = !row;
      if (!row) { el[`process${i}`].replaceChildren(); continue; }
      const meter = span('', 'meter');
      meter.style.setProperty('--p', row.progress);
      el[`process${i}`].replaceChildren(meter, span(row.label, 'line label'), span(row.value, 'gold'));
    }
  }

  async data() {
    this.tasks = (await all('tasks')).filter((t) => !t.done);
    this.processes();
    const [notes, about, past, feeds, sports] = await Promise.all([all('notes'), aboutMe(), history(), get('feeds'), get('sports')]);
    const last = past.at(-1);
    el.memory.replaceChildren(
      pair('About you:', about.split('\n').filter(Boolean).at(-1) ?? 'nothing saved yet'),
      pair('Notes:', `${notes.length} saved`),
      pair('Last discussed:', last ? ago(last.at) : 'never'),
    );
    this.feeds(feeds);
    this.sports(sports);
  }

  feeds(feeds, busy = false) {
    const wait = busy ? 'Searching…' : 'Press Update for headlines';
    for (let i = 0; i < 3; i++) {
      el[`world${i}`].replaceChildren(span(feeds?.world[i] ?? (i ? '' : wait)));
    }
  }

  sports(sports) {
    for (let i = 0; i < 3; i++) {
      const game = sports?.games[i];
      el[`sports${i}`].replaceChildren(span(game?.title ?? (i ? '' : 'Loading scores…')), span(game?.detail ?? '', 'line dim'));
    }
    const waiting = sports ? '' : 'Loading…';
    el.insight.textContent = sports?.headline || waiting || 'No recent headline';
    el.insight.title = sports?.headline ? `${sports.headline} (${sports.headlineFrom})` : '';
    el.predictionLabel.replaceChildren(span(sports?.prediction?.label ?? (waiting || 'No odds posted yet')));
    el.predictionLabel.title = 'Win chance implied by current betting odds, via ESPN';
    el.predictionValue.textContent = sports?.prediction ? `${sports.prediction.percent}%` : '--';
    el.sportsStamp.textContent = sports ? ago(sports.at) : '';
  }
}
