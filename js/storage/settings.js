// Settings live in localStorage only. Never log these values or put them in a URL.
const KEY = 'talos.settings';
const DEFAULTS = {
  // grokKey holds the Grok or Groq key; ai/providers.js tells them apart.
  grokKey: '', grokModel: '', effort: 'low',
  voiceService: 'fish', // or 'deepgram'
  fishKey: '', fishVoice: '', fishModel: 's3-pro-free',
  deepgramKey: '', deepgramVoice: 'aura-2-draco-en',
  voiceOn: true, wakeOn: false, topics: 'NFL, top world news, technology',
};

let current = load();

function load() {
  try {
    const { fantasyTeam, fantasyPassword, voiceEngine, ...saved } = JSON.parse(localStorage.getItem(KEY) || '{}');
    // The ESPN fantasy link and the Bronze voice were removed, so erase what they had saved.
    if (fantasyTeam !== undefined || fantasyPassword !== undefined || voiceEngine !== undefined) localStorage.setItem(KEY, JSON.stringify(saved));
    return { ...DEFAULTS, ...saved };
  }
  catch { return { ...DEFAULTS }; }
}

export const settings = () => current;

export function saveSettings(patch) {
  current = { ...current, ...patch };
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
