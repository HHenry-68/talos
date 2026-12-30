// Works out where to send AI and voice requests, and with which credentials.
import { settings } from '../storage/settings.js';
import { provider } from '../ai/providers.js';

const VOICES = { fish: 'https://api.fish.audio', deepgram: 'https://api.deepgram.com' };
const base = (service) => VOICES[service] ?? provider().base;

export async function isReady(service) {
  return Boolean(settings()[`${service}Key`]);
}

export async function endpoint(service, path) {
  return { url: base(service) + path, headers: { Authorization: `${service === 'deepgram' ? 'Token' : 'Bearer'} ${settings()[`${service}Key`]}` } };
}
