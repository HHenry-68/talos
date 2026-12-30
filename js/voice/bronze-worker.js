// Runs the Bronze voice off the main thread, so the interface stays smooth.
// Four small models in a row: how long, what to say, shape the sound, make the wave.
import * as ort from '../../voice/runtime/ort.wasm.min.mjs';

let config, models, style, steps = 8;
const tensor = (data, dims) => new ort.Tensor(data instanceof BigInt64Array ? 'int64' : 'float32', data, dims);
const ones = (n) => tensor(new Float32Array(n).fill(1), [1, 1, n]);
const noise = () => Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))) * Math.cos(2 * Math.PI * Math.random());

async function load({ files, threads }) {
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.wasmPaths = { mjs: new URL('../../voice/runtime/ort-wasm-simd-threaded.mjs', import.meta.url).href };
  ort.env.wasm.wasmBinary = files.wasm;
  config = JSON.parse(new TextDecoder().decode(files.config));
  models = {};
  for (const name of ['duration', 'text', 'shape', 'wave']) {
    models[name] = await ort.InferenceSession.create(new Uint8Array(files[name]), { executionProviders: ['wasm'] });
  }
  const numbers = new Float32Array(files.style);
  style = { ttl: tensor(numbers.slice(0, 12800), [1, 50, 256]), dp: tensor(numbers.slice(12800), [1, 8, 16]) };
}

async function speak(text) {
  const { chars, rate, chunk, latent } = config;
  const clean = text.normalize('NFKD').replace(/[‘’´`]/g, "'").replace(/[“”]/g, '"').replace(/[–—‑]/g, '-').replace(/…/g, '...');
  const ids = BigInt64Array.from([...`<en>${clean}</en>`].map((c) => chars[c.codePointAt(0)]).filter((id) => id !== undefined), BigInt);
  const words = tensor(ids, [1, ids.length]);
  const mask = ones(ids.length);
  const { duration } = await models.duration.run({ text_ids: words, style_dp: style.dp, text_mask: mask });
  const seconds = duration.data[0] / 1.05;
  const { text_emb } = await models.text.run({ text_ids: words, style_ttl: style.ttl, text_mask: mask });
  const length = Math.ceil((seconds * rate) / chunk);
  const room = ones(length);
  const total = tensor(new Float32Array([steps]), [1]);
  let sound = tensor(Float32Array.from({ length: latent * length }, noise), [1, latent, length]);
  for (let i = 0; i < steps; i++) {
    sound = (await models.shape.run({
      noisy_latent: sound, text_emb, style_ttl: style.ttl, latent_mask: room, text_mask: mask,
      current_step: tensor(new Float32Array([i]), [1]), total_step: total,
    })).denoised_latent;
  }
  const { wav_tts } = await models.wave.run({ latent: sound });
  return { samples: wav_tts.data.slice(0, Math.floor(seconds * rate)), rate };
}

// How long speech takes to make, as a share of how long it lasts. Below 1 keeps up with talking.
async function pace() {
  const began = performance.now();
  const { samples, rate } = await speak('Talos is getting his voice ready for you.');
  return (performance.now() - began) / 1000 / (samples.length / rate);
}

const jobs = {
  async load(data) {
    await load(data);
    await speak('Ready.'); // the first run is always slow
    let share = await pace();
    if (share > 0.55) { steps = 5; share = await pace(); } // fewer passes: quicker, slightly rougher
    return { share, steps };
  },
  speak: ({ text }) => speak(text),
};

let line = Promise.resolve(); // one job at a time
onmessage = ({ data }) => {
  line = line.then(async () => {
    try {
      const result = await jobs[data.job](data);
      postMessage({ id: data.id, result }, result.samples ? [result.samples.buffer] : []);
    } catch (error) { postMessage({ id: data.id, error: String(error?.message ?? error) }); }
  });
};
