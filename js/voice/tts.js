// Speaks sentences in order: the chosen service first, then the other one, then Chrome's built-in voice.
import { settings } from '../storage/settings.js';
import { endpoint } from '../net/endpoints.js';
import { errorFrom, ServiceError } from '../ai/grok.js';
import { get, set } from '../storage/db.js';
import { audioContext, makeAnalyser, meter } from './audio.js';

const PREFETCH = 2; // sentences requested ahead of the one playing (Fish allows 5 at once, Deepgram 15)

const PATIENCE = { stock: 2500, reply: 4000 }; // ms of silence to allow before Chrome's voice takes over
const late = (ms) => new Promise((resolve) => { setTimeout(resolve, ms, null); });
const REST = 5 * 60000; // how long to leave a service alone after it fails or stalls
const RATE = 24000; // 16-bit mono samples a second

// Audio that can be played while it is still arriving.
class Clip {
  chunks = [];
  bytes = [];
  done = false;
  left = null; // half a sample, when a network chunk splits one
  waiting = [];

  add(bytes) {
    this.bytes.push(bytes);
    if (this.left) { bytes = Uint8Array.of(...this.left, ...bytes); this.left = null; }
    if (bytes.length % 2) { this.left = bytes.slice(-1); bytes = bytes.slice(0, -1); }
    if (bytes.length) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.chunks.push(Float32Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768));
    }
    this.wake();
  }
  end() { this.done = true; this.wake(); }
  wake() { for (const resolve of this.waiting.splice(0)) resolve(); }

  // The next chunk of samples, or null at the end.
  async next(index, signal) {
    while (index >= this.chunks.length && !this.done && !signal?.aborted) {
      await new Promise((resolve) => {
        this.waiting.push(resolve);
        signal?.addEventListener('abort', resolve, { once: true });
      });
    }
    return signal?.aborted ? null : this.chunks[index] ?? null;
  }
}

export const NAMES = { fish: 'Fish Audio', deepgram: 'Deepgram' };

// The voice services to use, the chosen one first. Those without a key are left out.
export function services() {
  const { voiceService, fishKey, deepgramKey } = settings();
  const ready = [fishKey && 'fish', deepgramKey && 'deepgram'].filter(Boolean);
  return ready.sort((x, y) => (y === voiceService) - (x === voiceService));
}

const REQUESTS = {
  fish: (text, voice = settings().fishVoice) => {
    const { fishModel } = settings();
    return {
      path: '/v1/tts',
      headers: { model: fishModel },
      body: {
        text, reference_id: voice || undefined, format: 'pcm', sample_rate: RATE,
        latency: fishModel === 's3-pro' ? 'low' : 'balanced', chunk_length: 100, normalize: true,
      },
    };
  },
  // Aura voices are on v1 and Flux voices on v2.
  deepgram: (text, voice = settings().deepgramVoice) => ({
    path: `${voice.startsWith('flux-') ? '/v2/speak?' : '/v1/speak?container=none&'}${new URLSearchParams({ model: voice, encoding: 'linear16', sample_rate: RATE })}`,
    body: { text },
  }),
};

// Raw samples are asked for. If a WAV file comes back anyway, skip its header so it isn't heard as a click.
function withoutHeader(bytes) {
  const text = String.fromCharCode(...bytes.subarray(0, 200));
  return text.startsWith('RIFF') && text.includes('data') ? bytes.subarray(text.indexOf('data') + 8) : bytes;
}

// Resolves as soon as the service starts sending audio; the rest keeps arriving in the background.
export async function synthesize(text, signal, { service = services()[0] ?? 'fish', voice, onDone } = {}) {
  try {
    return await request(service, text, signal, voice, onDone);
  } catch (error) {
    error.service = service;
    throw error;
  }
}

async function request(service, text, signal, voice, onDone) {
  const { path, headers: extra, body } = REQUESTS[service](text, voice);
  const { url, headers } = await endpoint(service, path);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', signal,
      headers: { ...headers, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
    throw new ServiceError(navigator.onLine ? 'unreachable' : 'offline');
  }
  if (!response.ok) throw await errorFrom(response);
  const clip = new Clip();
  const reader = response.body.getReader();
  const pull = async () => {
    try {
      for (let part = await reader.read(), first = true; !part.done; part = await reader.read(), first = false) clip.add(first ? withoutHeader(part.value) : part.value);
    } catch { clip.cut = true; /* play what arrived */ } finally { clip.end(); }
    if (!clip.cut) onDone?.(clip);
  };
  pull();
  if (!(await clip.next(0, signal)) && !signal?.aborted) throw new ServiceError('server');
  return clip;
}

// Schedules chunks back to back. Resolves when the last one has been heard.
export async function playClip(clip, output, signal, onStart, onNode, lead = 0.06) {
  const ctx = audioContext();
  let at = 0;
  let ended = Promise.resolve();
  for (let i = 0; ; i++) {
    const samples = await clip.next(i, signal);
    if (!samples) break;
    const buffer = ctx.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples, 0);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(output);
    if (at < ctx.currentTime) at = ctx.currentTime + (i ? 0.06 : lead); // a small cushion at the start or after a gap
    node.start(at);
    at += buffer.duration;
    ended = new Promise((resolve) => { node.onended = resolve; signal?.addEventListener('abort', resolve, { once: true }); });
    onNode?.(node);
    if (!i) onStart?.();
  }
  await ended;
}

// Short stock phrases are kept on this device, so they play at once.
const finished = async (clip) => { for (let i = 0; await clip.next(i); i++); };
const recording = new Map(); // phrases on their way, by key
async function stockClip(text, service) {
  const { fishVoice, fishModel, deepgramVoice } = settings();
  const key = service === 'deepgram' ? `speech:${deepgramVoice}:${text}` : `speech:${fishModel}:${fishVoice}:${text}`;
  const saved = await get(key).catch(() => null);
  if (saved) {
    const clip = new Clip();
    clip.add(new Uint8Array(saved));
    clip.end();
    return clip;
  }
  // Never cancelled: interrupting Talos must not throw the recording away.
  if (!recording.has(key)) {
    recording.set(key, synthesize(text, undefined, { service, onDone: async (clip) => {
      const audible = clip.chunks.some((chunk) => chunk.some((v) => Math.abs(v) > 0.01)); // never keep a silent one
      if (audible) await new Blob(clip.bytes).arrayBuffer().then((bytes) => set(key, bytes)).catch(() => {});
    } }).then((clip) => { finished(clip).then(() => recording.delete(key)); return clip; }).catch((error) => { recording.delete(key); throw error; }));
  }
  return recording.get(key);
}

// Records stock phrases ahead of time, one after another. Each is requested once per voice.
export async function prepare(lines) {
  const [service] = services();
  if (!service) return;
  for (const line of lines) {
    try {
      await finished(await stockClip(line, service));
    } catch { return; } // it is tried again when needed
  }
}

const ERRORS = {
  key: 'rejected the API key.',
  credit: 'is out of credit.',
  rate: 'is rate limiting requests.',
  forbidden: 'would not allow that voice.',
  request: 'could not use that voice.',
  unreachable: 'could not be reached from this browser.',
  offline: 'could not be reached. You seem to be offline.',
};
export const explainVoice = (error) => `${NAMES[error?.service] ?? 'The voice service'} ${ERRORS[error?.kind] ?? 'had a problem.'}`;

export class Speaker {
  constructor({ onStart, onIdle, onNotice, onWaiting }) {
    Object.assign(this, { onStart, onIdle, onNotice, onWaiting });
    this.queue = [];
    this.nodes = new Set();
    this.running = false;
    this.open = false;
    this.synthLevel = 0;
    this.rested();
    addEventListener('talos:settings', () => this.rested()); // a new key or voice gets a fresh start
  }

  rested() { this.restUntil = 0; this.avoid = {}; }

  // Saved phrases still play in the usual voice while its service is resting.
  local(item) { return this.useFallback || (!item.stock && performance.now() < this.restUntil); }

  // Begin a reply. `say` may then be called as sentences arrive; `finish` marks the end.
  begin() {
    this.stop();
    this.controller = new AbortController();
    this.requests = new AbortController();
    this.useFallback = false;
    this.open = true;
  }

  // stock: a fixed phrase worth keeping on this device. lead: seconds of quiet before it.
  say(text, { stock = false, lead } = {}) {
    if (!this.open) return;
    this.queue.push({ text, stock, lead });
    this.prefetch();
    if (!this.running) this.run(this.controller);
  }

  finish() {
    this.open = false;
    if (!this.running) this.onIdle?.();
  }

  get busy() { return this.running; }

  stop() {
    this.controller?.abort();
    this.requests?.abort();
    this.controller = null;
    this.queue = [];
    this.open = false;
    this.running = false;
    for (const node of this.nodes) try { node.stop(); } catch { /* already stopped */ }
    this.nodes.clear();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  prefetch() {
    if (this.useFallback) return;
    for (const item of this.queue.slice(0, PREFETCH)) {
      if (item.audio || this.local(item)) continue;
      item.audio = this.fetchAudio(item, this.requests.signal);
      item.audio.catch(() => {}); // handled when its turn to play comes
    }
  }

  // If the chosen service fails, the other one takes over when it has a key.
  async fetchAudio({ text, stock }, signal) {
    const able = services();
    if (!able.length) throw new ServiceError('nokey');
    const rested = able.filter((service) => !(performance.now() < this.avoid[service]));
    let problem;
    for (const service of rested.length ? rested : able.slice(0, 1)) {
      try {
        return await (stock ? stockClip(text, service) : synthesize(text, signal, { service }));
      } catch (error) {
        if (signal.aborted) throw error;
        const known = performance.now() < this.avoid[service];
        this.avoid[service] = performance.now() + REST;
        const next = able.find((other) => other !== service && !(performance.now() < this.avoid[other]));
        if (next && !known) this.onNotice?.(`${explainVoice(error)} Using ${NAMES[next]} for now.`);
        problem = error;
      }
    }
    throw problem;
  }

  async run(controller) {
    this.running = true;
    const { signal } = controller;
    while (this.queue.length && !signal.aborted) {
      const item = this.queue[0];
      let clip = null;
      if (!this.local(item)) {
        this.prefetch();
        const asked = performance.now();
        try {
          clip = await Promise.race([item.audio, late(item.stock ? PATIENCE.stock : PATIENCE.reply)]);
          if (signal.aborted) return;
          if (!item.stock) {
            dispatchEvent(new CustomEvent('talos:voice', { detail: { ms: performance.now() - asked, gaveUp: !clip } }));
            if (!clip) { // stay with one voice for the rest of this reply, and stop queueing
              this.useFallback = true;
              this.requests.abort();
              this.restUntil = performance.now() + REST;
              this.onNotice?.(`${NAMES[services()[0]] ?? 'The voice service'} is slow right now. Using Chrome's voice for the next 5 minutes.`);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          this.useFallback = true;
          this.onNotice?.(error.kind === 'nokey'
            ? "Using Chrome's voice until a voice key is added in Settings."
            : `${explainVoice(error)} Using Chrome's voice for now.`);
        }
      }
      if (signal.aborted) return;
      this.queue.shift();
      this.prefetch();
      if (clip) await this.play(clip, signal, item.lead);
      else await this.speakLocally(item.text, signal);
    }
    if (signal.aborted) return;
    this.running = false;
    if (this.open) this.onWaiting?.();
    else this.onIdle?.();
  }

  play(clip, signal, lead) {
    if (!this.analyser) {
      this.analyser = makeAnalyser();
      this.analyser.connect(audioContext().destination);
      this.meter = meter(this.analyser, 3.5);
    }
    return playClip(clip, this.analyser, signal, () => this.onStart?.(this.meter), (node) => {
      this.nodes.add(node);
      node.addEventListener('ended', () => this.nodes.delete(node));
    }, lead);
  }

  speakLocally(text, signal) {
    if (!('speechSynthesis' in window)) return Promise.resolve();
    return new Promise((resolve) => {
      const words = new SpeechSynthesisUtterance(text);
      words.rate = 1.03;
      words.onboundary = () => { this.synthLevel = 0.75; };
      // Chrome occasionally never fires "end"; don't let that stall the queue.
      const guard = setTimeout(resolve, 4000 + text.length * 110);
      const done = () => { clearTimeout(guard); resolve(); };
      words.onend = words.onerror = done;
      signal.addEventListener('abort', done, { once: true });
      this.utterance = words; // keeps it from being garbage collected mid-sentence
      speechSynthesis.speak(words);
      // Browser speech can't be analysed, so approximate a level from word boundaries.
      this.onStart?.({
        level: () => (this.synthLevel = Math.max(0.12, this.synthLevel * 0.93)),
        fill: (bins) => { for (let i = 0; i < bins.length; i++) bins[i] = 200 * this.synthLevel * (0.6 + 0.4 * Math.sin(i * 1.7 + performance.now() / 90)); },
      });
    });
  }
}
