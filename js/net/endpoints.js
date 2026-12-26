// Works out where to send AI and Fish Audio requests, and with which credentials.
import { settings } from '../storage/settings.js';
import { provider } from '../ai/providers.js';

const base = (service) => (service === 'fish' ? 'https://api.fish.audio' : provider().base);

export async function isReady(service) {
  return Boolean(settings()[`${service}Key`]);
}

export async function endpoint(service, path) {
  return { url: base(service) + path, headers: { Authorization: `Bearer ${settings()[`${service}Key`]}` } };
}
