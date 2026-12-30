// Bronze: Talos's own voice, made on this device. Downloads once, then needs no network.
import { settings } from '../storage/settings.js';

const STORE = 'talos-voice-1'; // its own cache, so app updates don't download it again
const FILES = {
  wasm: ['voice/runtime/ort-wasm-simd-threaded.wasm', 14848852],
  config: ['voice/bronze/config.json', 0], style: ['voice/bronze/style.bin', 51712],
  duration: ['voice/bronze/duration_predictor.int8.onnx', 1521526], text: ['voice/bronze/text_encoder.int8.onnx', 27431318],
  shape: ['voice/bronze/vector_estimator.int8.onnx', 40686657], wave: ['voice/bronze/vocoder.int8.onnx', 25977132],
};
const TOTAL = Object.values(FILES).reduce((sum, [, size]) => sum + size, 0);
const TOO_SLOW = 0.85; // see pace() in bronze-worker.js

let worker, starting, count = 0;
const waiting = new Map();
export const bronze = { state: 'off', progress: 0, share: 0, steps: 0 }; // off, downloading, starting, ready, slow, failed
const update = (patch) => { Object.assign(bronze, patch); dispatchEvent(new Event('talos:bronze')); };
export const bronzeReady = () => settings().voiceEngine === 'bronze' && bronze.state === 'ready';

async function download() {
  const store = await caches.open(STORE);
  const files = {};
  const parts = Object.entries(FILES);
  const missing = [];
  let got = 0;
  for (const [name, [url, size]] of parts) {
    const saved = await store.match(url);
    if (saved) { files[name] = await saved.arrayBuffer(); got += size; } else missing.push([name, url]);
  }
  if (!missing.length) return { files, fresh: false };
  navigator.storage?.persist?.().catch(() => {});
  update({ state: 'downloading', progress: got / TOTAL });
  for (const [name, url] of missing) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`download ${response.status}`);
    const chunks = [];
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value);
      got += part.value.length;
      const progress = Math.min(0.99, got / TOTAL);
      if (progress - bronze.progress > 0.01) update({ progress });
    }
    const blob = new Blob(chunks);
    await store.put(url, new Response(blob)); // saved file by file, so a dropped connection loses little
    files[name] = await blob.arrayBuffer();
  }
  return { files, fresh: true };
}

function ask(job, data = {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = ++count;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, job, ...data }, transfer);
  });
}

function quit(state) {
  worker?.terminate();
  worker = null;
  for (const { reject } of waiting.values()) reject(new Error('voice stopped'));
  waiting.clear();
  update({ state });
}

// Resolves to 'new' the first time the voice becomes usable on this device.
export function startBronze() {
  if (settings().voiceEngine !== 'bronze' || bronze.state === 'ready') return Promise.resolve();
  starting ??= (async () => {
    try {
      const { files, fresh } = await download();
      update({ state: 'starting' });
      worker = new Worker(new URL('./bronze-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const job = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) job?.reject(new Error(data.error)); else job?.resolve(data.result);
      };
      worker.onerror = () => quit('failed');
      // Several cores need the isolation headers that sw.js adds. Leave one core for the interface.
      const threads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
      const { share, steps } = await ask('load', { files, threads }, Object.values(files));
      Object.assign(bronze, { share, steps });
      if (share > TOO_SLOW) { quit('slow'); return 'slow'; }
      update({ state: 'ready' });
      return fresh ? 'new' : undefined;
    } catch (error) {
      console.warn('Bronze voice:', error.message);
      quit('failed');
      return 'failed';
    } finally { starting = null; }
  })();
  return starting;
}

// One sentence at a time, so an interruption drops the ones not started yet.
let line = Promise.resolve();
export function speakBronze(text, signal) {
  const job = line.then(() => {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    if (!worker) throw new Error('voice stopped');
    return ask('speak', { text });
  });
  line = job.catch(() => {});
  return job;
}
