// Settings live in localStorage only. Never log these values or put them in a URL.
const KEY = 'talos.settings';
const DEFAULTS = {
  grokKey: '', grokModel: 'grok-4.7', effort: 'low',
  fishKey: '', fishVoice: '', fishModel: 's3-pro-free',
  voiceOn: true, wakeOn: false, topics: 'NFL, top world news, technology',
  proxyUrl: '', proxyToken: '',
};

let current = load();

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}

export const settings = () => current;

export function saveSettings(patch) {
  current = { ...current, ...patch };
  if (!current.grokModel) current.grokModel = DEFAULTS.grokModel;
  localStorage.setItem(KEY, JSON.stringify(current));
  dispatchEvent(new Event('talos:settings'));
}

// Accepts a bare voice ID or a pasted link such as https://fish.audio/m/<id>/.
export function parseVoiceId(text) {
  const trimmed = text.trim();
  return trimmed.match(/[0-9a-f]{32}/i)?.[0] ?? trimmed;
}

export function clearSettings() {
  localStorage.removeItem(KEY);
  current = { ...DEFAULTS };
  dispatchEvent(new Event('talos:settings'));
}
