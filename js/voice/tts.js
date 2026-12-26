// Speaks sentences in order: Fish Audio first, Chrome's built-in voice if Fish fails.
import { settings } from '../storage/settings.js';
import { endpoint, isReady } from '../net/endpoints.js';
import { errorFrom, ServiceError } from '../ai/grok.js';
import { audioContext, makeAnalyser, meter } from './audio.js';

const PREFETCH = 2; // sentences requested ahead of the one playing (Fish allows 5 at once)

export async function synthesize(text, signal) {
  const { fishVoice, fishModel } = settings();
  const { url, headers } = await endpoint('fish', '/v1/tts');
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', signal,
      headers: { ...headers, 'Content-Type': 'application/json', model: fishModel },
      body: JSON.stringify({
        text, reference_id: fishVoice || undefined, format: 'mp3', mp3_bitrate: 128,
        latency: fishModel === 's3-pro' ? 'low' : 'balanced', normalize: true,
      }),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ServiceError(navigator.onLine ? 'unreachable' : 'offline');
  }
  if (!response.ok) throw await errorFrom(response);
  return audioContext().decodeAudioData(await response.arrayBuffer());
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
  constructor({ onStart, onIdle, onNotice }) {
    Object.assign(this, { onStart, onIdle, onNotice });
    this.queue = [];
    this.running = false;
    this.open = false;
    this.synthLevel = 0;
  }

  // Begin a reply. `say` may then be called as sentences arrive; `finish` marks the end.
  begin() {
    this.stop();
    this.controller = new AbortController();
    this.useFallback = false;
    this.open = true;
  }

  say(text) {
    if (!this.open) return;
    this.queue.push({ text });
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
    this.controller = null;
    this.queue = [];
    this.open = false;
    this.running = false;
    try { this.node?.stop(); } catch { /* already stopped */ }
    this.node = null;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  prefetch() {
    if (this.useFallback) return;
    for (const item of this.queue.slice(0, PREFETCH)) {
      if (item.audio) continue;
      item.audio = this.fetchAudio(item.text, this.controller.signal);
      item.audio.catch(() => {}); // handled when its turn to play comes
    }
  }

  async fetchAudio(text, signal) {
    if (!(await isReady('fish'))) throw new ServiceError('nokey');
    return synthesize(text, signal);
  }

  async run(controller) {
    this.running = true;
    const { signal } = controller;
    while (this.queue.length && !signal.aborted) {
      const item = this.queue[0];
      let buffer = null;
      if (!this.useFallback) {
        this.prefetch();
        try { buffer = await item.audio; } catch (error) {
          if (signal.aborted) return;
          this.useFallback = true;
          this.onNotice?.(error.kind === 'nokey'
            ? "Using Chrome's voice until a Fish Audio key is added in Settings."
            : `${explainFish(error)} Using Chrome's voice for now.`);
        }
      }
      if (signal.aborted) return;
      this.queue.shift();
      this.prefetch();
      if (buffer) await this.play(buffer, signal);
      else await this.speakLocally(item.text, signal);
    }
    if (signal.aborted) return;
    this.running = false;
    if (!this.open) this.onIdle?.();
  }

  play(buffer, signal) {
    const ctx = audioContext();
    if (!this.analyser) {
      this.analyser = makeAnalyser();
      this.analyser.connect(ctx.destination);
      this.meter = meter(this.analyser, 3.5);
    }
    return new Promise((resolve) => {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(this.analyser);
      node.onended = resolve;
      signal.addEventListener('abort', resolve, { once: true });
      this.node = node;
      node.start();
      this.onStart?.(this.meter);
    });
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
