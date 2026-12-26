// Works out where to send Grok and Fish Audio requests, and with which credentials.
import { settings } from '../storage/settings.js';

const DIRECT = { grok: 'https://api.x.ai/v1', fish: 'https://api.fish.audio' };

export async function isReady(service) {
  return Boolean(settings()[`${service}Key`]);
}

export async function endpoint(service, path) {
  return { url: DIRECT[service] + path, headers: { Authorization: `Bearer ${settings()[`${service}Key`]}` } };
}
