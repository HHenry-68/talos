// Speaks sentences in order: Fish Audio first, Chrome's built-in voice if Fish fails.
import { settings } from '../storage/settings.js';
import { endpoint, isReady } from '../net/endpoints.js';
import { errorFrom, ServiceError } from '../ai/grok.js';
import { get, set } from '../storage/db.js';
import { bronze, bronzeReady, speakBronze } from './bronze.js';
import { audioContext, makeAnalyser, meter } from './audio.js';

const PREFETCH = 2; // sentences requested ahead of the one playing (Fish allows 5 at once)

const PATIENCE = { stock: 2500, reply: 4000, bronze: 8000 }; // ms of silence to allow before Chrome's voice takes over
const late = (ms) => new Promise((resolve) => { setTimeout(resolve, ms, null); });
const RATE = 24000; // 16-bit mono samples a second, from Fish
const BRONZE_RATE = 44100;
const GAIN = 2.6; // brings Bronze up to Fish's loudness

// Audio that can be played while it is still arriving.
class Clip {
  chunks = [];
  bytes = [];
  done = false;
  rate = RATE;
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

// The whole sentence at once, as 16-bit samples like the ones Fish sends.
async function bronzeClip(text, signal) {
  const { samples, rate } = await speakBronze(text, signal);
  const clip = new Clip();
  clip.rate = rate;
  clip.add(new Uint8Array(Int16Array.from(samples, (v) => Math.max(-1, Math.min(1, v * GAIN)) * 32767).buffer));
  clip.end();
  return clip;
}

// Resolves as soon as Fish starts sending audio; the rest keeps arriving in the background.
export async function synthesize(text, signal, onDone) {
  const { fishVoice, fishModel } = settings();
  const { url, headers } = await endpoint('fish', '/v1/tts');
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', signal,
      headers: { ...headers, 'Content-Type': 'application/json', model: fishModel },
      body: JSON.stringify({
        text, reference_id: fishVoice || undefined, format: 'pcm', sample_rate: RATE,
        latency: fishModel === 's3-pro' ? 'low' : 'balanced', chunk_length: 100, normalize: true,
      }),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ServiceError(navigator.onLine ? 'unreachable' : 'offline');
  }
  if (!response.ok) throw await errorFrom(response);
  const clip = new Clip();
  const reader = response.body.getReader();
  const pull = async () => {
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) clip.add(part.value);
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
    const buffer = ctx.createBuffer(1, samples.length, clip.rate);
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
const recording = new Map(); // phrases on their way from Fish, by key
async function stockClip(text) {
  const { fishVoice, fishModel } = settings();
  const own = bronzeReady();
  const key = own ? `speech:bronze1:${text}` : `speech:${fishModel}:${fishVoice}:${text}`;
  const saved = await get(key).catch(() => null);
  if (saved) {
    const clip = new Clip();
    if (own) clip.rate = BRONZE_RATE;
    clip.add(new Uint8Array(saved));
    clip.end();
    return clip;
  }
  // Never cancelled: interrupting Talos must not throw the recording away.
  if (!recording.has(key)) {
    const keep = async (clip) => {
      const audible = clip.chunks.some((chunk) => chunk.some((v) => Math.abs(v) > 0.01)); // never keep a silent one
      if (audible) await new Blob(clip.bytes).arrayBuffer().then((bytes) => set(key, bytes)).catch(() => {});
    };
    const made = own ? bronzeClip(text).then((clip) => { keep(clip); return clip; }) : synthesize(text, undefined, keep);
    recording.set(key, made.then((clip) => { finished(clip).then(() => recording.delete(key)); return clip; }).catch((error) => { recording.delete(key); throw error; }));
  }
  return recording.get(key);
}

// Records stock phrases ahead of time, one after another. Each is requested from Fish once per voice.
export async function prepare(lines) {
  if (!bronzeReady() && !(await isReady('fish'))) return;
  for (const line of lines) {
    try {
      await finished(await stockClip(line));
    } catch { return; } // it is tried again when needed
  }
}

const FISH_ERRORS = {
  key: 'Fish Audio rejected the API key.',
  credit: 'Fish Audio is out of credit.',
  rate: 'Fish Audio is rate limiting requests.',
  request: 'Fish Audio could not use that voice ID.',
  unreachable: 'Fish Audio could not be reached from this browser.',
  offline: 'No connection to Fish Audio.',
};
export const explainFish = (error) => FISH_ERRORS[error?.kind] ?? 'Fish Audio had a problem.';

export class Speaker {
  constructor({ onStart, onIdle, onNotice, onWaiting }) {
    Object.assign(this, { onStart, onIdle, onNotice, onWaiting });
    this.queue = [];
    this.nodes = new Set();
    this.running = false;
    this.open = false;
    this.synthLevel = 0;
  }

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
      if (item.audio) continue;
      item.audio = this.fetchAudio(item, this.requests.signal);
      item.audio.catch(() => {}); // handled when its turn to play comes
    }
  }

  async fetchAudio({ text, stock }, signal) {
    if (bronzeReady()) {
      try { return await (stock ? stockClip(text) : bronzeClip(text, signal)); }
      catch (error) { if (signal.aborted) throw error; } // Fish takes over below
    }
    if (!(await isReady('fish'))) throw new ServiceError('nokey');
    return stock ? stockClip(text) : synthesize(text, signal);
  }

  async run(controller) {
    this.running = true;
    const { signal } = controller;
    while (this.queue.length && !signal.aborted) {
      const item = this.queue[0];
      let clip = null;
      if (!this.useFallback) {
        this.prefetch();
        const asked = performance.now();
        const own = bronzeReady();
        try {
          clip = await Promise.race([item.audio, late(item.stock ? PATIENCE.stock : own ? PATIENCE.bronze : PATIENCE.reply)]);
          if (signal.aborted) return;
          if (!item.stock) {
            dispatchEvent(new CustomEvent('talos:voice', { detail: { ms: performance.now() - asked, gaveUp: !clip } }));
            if (!clip) { // stay with one voice for the rest of this reply, and stop queueing at Fish
              this.useFallback = true;
              this.requests.abort();
              this.onNotice?.(`${own ? 'Bronze' : 'Fish Audio'} is slow right now. Using Chrome's voice for this reply.`);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          this.useFallback = true;
          this.onNotice?.(error.kind === 'nokey'
            ? bronze.state === 'downloading' || bronze.state === 'starting' ? "Using Chrome's voice until Bronze is ready." : "Using Chrome's voice until a Fish Audio key is added in Settings."
            : `${explainFish(error)} Using Chrome's voice for now.`);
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
