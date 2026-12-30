import { PROVIDERS, providerFor, provider, activeModel } from '../ai/providers.js';
import { settings, saveSettings, parseVoiceId } from '../storage/settings.js';
import { grokFetch, errorFrom } from '../ai/grok.js';
import { explain } from '../ai/errors.js';
import { synthesize, playClip, explainVoice, NAMES as SERVICES } from '../voice/tts.js';
import { audioContext } from '../voice/audio.js';

const dialog = document.getElementById('settings');
const form = document.getElementById('settings-form');
const field = (name) => form.elements.namedItem(name);
const NAMES = [...form.elements].filter((e) => e.name).map((e) => e.name);

export function openSettings() {
  const current = settings();
  for (const name of NAMES) {
    const input = field(name);
    if (input.type === 'checkbox') input.checked = current[name];
    else input.value = current[name];
  }
  showProvider();
  showVoice();
  for (const output of form.querySelectorAll('output')) output.textContent = '';
  if (!dialog.open) dialog.showModal();
}

// Names the service the typed key belongs to, and suggests its model.
function showProvider() {
  const key = field('grokKey').value.trim();
  const { name, model, owns } = PROVIDERS[providerFor(key)];
  document.getElementById('brain-hint').textContent = key
    ? `This is a ${name} key. It is only sent to ${name}.`
    : 'Use a Grok key (console.x.ai, starts with xai-) or a Groq key (console.groq.com, starts with gsk_).';
  const input = field('grokModel');
  input.placeholder = model;
  if (input.value && !owns(input.value)) input.value = '';
}

// Shows only the fields the chosen voice service needs.
function showVoice() {
  for (const group of form.querySelectorAll('[data-voice]')) group.hidden = group.dataset.voice !== field('voiceService').value;
}

function values() {
  const patch = {};
  for (const name of NAMES) {
    const input = field(name);
    patch[name] = input.type === 'checkbox' ? input.checked : input.value.trim();
  }
  patch.fishVoice = parseVoiceId(patch.fishVoice);
  return patch;
}

// Tests save what's typed first, so they exercise exactly what Talos will use.
async function test(output, action) {
  saveSettings(values());
  output.className = '';
  output.textContent = 'Testing…';
  try {
    output.textContent = await action();
    output.className = 'ok';
  } catch (error) {
    output.textContent = error.text ?? error.message;
    output.className = 'bad';
  }
}
const fail = (text) => Object.assign(new Error(text), { text });

export function initSettings() {
  field('grokKey').addEventListener('input', showProvider);
  field('voiceService').addEventListener('change', () => { showVoice(); document.getElementById('voice-result').textContent = ''; });
  form.addEventListener('submit', () => saveSettings(values()));
  document.getElementById('settings-cancel').onclick = () => dialog.close();

  document.getElementById('test-grok').onclick = () => test(document.getElementById('grok-result'), async () => {
    let response;
    try {
      response = await grokFetch('/models');
      if (!response.ok) throw await errorFrom(response);
    } catch (error) { throw fail(explain(error)); }
    const { data = [] } = await response.json();
    const wanted = activeModel();
    const known = data.some((m) => m.id === wanted || m.aliases?.includes(wanted));
    if (!known && data.length) throw fail(`Key works, but "${wanted}" isn't listed. Try ${data.filter((m) => (provider() === PROVIDERS.xai ? /^grok-\d/ : /gpt-oss/).test(m.id)).map((m) => m.id).slice(-3).join(', ')}.`);
    return `Connected to ${provider().name}.`;
  });

  document.getElementById('test-voice').onclick = () => test(document.getElementById('voice-result'), async () => {
    const ctx = audioContext();
    const service = settings().voiceService;
    if (!settings()[`${service}Key`]) throw fail(`Paste your ${SERVICES[service]} key first.`);
    let clip;
    try { clip = await synthesize('Talos online. At your service.', undefined, { service }); }
    catch (error) { throw fail(explainVoice(error)); }
    playClip(clip, ctx.destination);
    return service === 'deepgram' || settings().fishVoice ? 'Voice works.' : 'Works, but with a default voice. Add a voice model ID.';
  });
}
