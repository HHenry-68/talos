// Conversation history and the "about me" note.
import { get, set } from './db.js';
import { provider } from '../ai/providers.js';
import { claimsScore } from '../ai/verify.js';

const MAX_MESSAGES = 24;
const TOKEN_BUDGET = 6000; // roughly four characters per token

export const aboutMe = async () => (await get('about')) ?? '';
export const ABOUT_LIMIT = 4000;
export const setAboutMe = (text) => set('about', text.slice(0, ABOUT_LIMIT));
export const history = async () => (await get('history')) ?? [];
export const recentHistory = async () => trimHistory(dropUnverified(await history()), provider().historyTokens);

// An unchecked score must not come back later as if it were established.
export function dropUnverified(messages) {
  return messages.filter((message, i) => {
    const answer = message.role === 'user' ? messages[i + 1] : message;
    return !(answer?.role === 'assistant' && !answer.verified && claimsScore(answer.content));
  });
}

export function trimHistory(messages, budget = TOKEN_BUDGET) {
  const kept = [];
  let tokens = 0;
  for (const message of messages.slice(-MAX_MESSAGES).reverse()) {
    tokens += Math.ceil(message.content.length / 4);
    if (tokens > budget && kept.length) break;
    kept.unshift(message);
  }
  while (kept[0]?.role === 'assistant') kept.shift();
  return kept;
}

export async function remember(user, assistant, extra = {}) {
  const at = Date.now();
  await set('history', trimHistory([
    ...(await history()),
    { role: 'user', content: user, at },
    { role: 'assistant', content: assistant, at, ...extra },
  ]));
}
