import { PROVIDERS, providerFor, provider, activeModel } from '../ai/providers.js';
import { settings, saveSettings, parseVoiceId } from '../storage/settings.js';
import { grokFetch, errorFrom } from '../ai/grok.js';
import { explain } from '../ai/errors.js';
import { synthesize, playClip, explainFish } from '../voice/tts.js';
import { testLink, parseTeamLink } from '../tools/fantasy.js';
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
  field('fantasyPassword').type = 'password';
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

  document.getElementById('make-password').onclick = async () => {
    const password = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const input = field('fantasyPassword');
    input.value = password;
    const output = document.getElementById('fantasy-result');
    output.className = '';
    try {
      await navigator.clipboard.writeText(password);
      output.textContent = 'Password made and copied. Paste it into Cloudflare as PASSWORD, then press Save here.';
    } catch {
      input.type = 'text';
      input.select();
      output.textContent = 'Password made. Copy it from the box into Cloudflare as PASSWORD, then press Save here.';
    }
  };

  document.getElementById('test-fantasy').onclick = () => test(document.getElementById('fantasy-result'), async () => {
    if (!parseTeamLink(settings().fantasyTeam)) throw fail('That link needs a league and a team number. Copy it from your own "My Team" page.');
    return testLink();
  });

  document.getElementById('test-fish').onclick = () => test(document.getElementById('fish-result'), async () => {
    const ctx = audioContext();
    let clip;
    try { clip = await synthesize('Talos online. At your service.'); }
    catch (error) { throw fail(explainFish(error)); }
    playClip(clip, ctx.destination);
    return settings().fishVoice ? 'Voice works.' : 'Works, but with a default voice. Add a voice model ID.';
  });
}
