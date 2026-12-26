// Talos can think with Grok (xAI) or with models hosted on Groq. The key's prefix decides which,
// so a key is only ever sent to the company that issued it.
import { settings } from '../storage/settings.js';

export const PROVIDERS = {
  xai: {
    name: 'Grok', console: 'console.x.ai', host: 'api.x.ai', base: 'https://api.x.ai/v1',
    model: 'grok-4.7', owns: (model) => /^grok-/.test(model), historyTokens: 6000,
    searchTools: () => [{ type: 'web_search' }, { type: 'x_search' }],
    shape: (body) => ({ ...body, store: false, include: ['reasoning.encrypted_content'] }),
    replay: (items) => items,
  },
  groq: {
    name: 'Groq', console: 'console.groq.com', host: 'api.groq.com', base: 'https://api.groq.com/openai/v1',
    // Groq's free tier allows few tokens a minute, so send less history.
    model: 'openai/gpt-oss-120b', owns: (model) => !/^grok-/.test(model), historyTokens: 1500,
    searchTools: (model) => (/gpt-oss/.test(model) ? [{ type: 'browser_search' }] : []),
    // Groq's Responses API has no store, include, cache-key or max_turns fields.
    shape: ({ prompt_cache_key, max_turns, ...body }) => ({ max_output_tokens: 3000, ...body }),
    // Send back only what a tool round needs; search transcripts would burn the token limit.
    replay: (items) => items.filter((item) => ['reasoning', 'function_call', 'message'].includes(item.type)),
  },
};

export const providerFor = (key) => (key.trim().startsWith('gsk_') ? 'groq' : 'xai');
export const provider = () => PROVIDERS[providerFor(settings().grokKey)];
export function activeModel() {
  const { grokModel } = settings();
  return grokModel && provider().owns(grokModel) ? grokModel : provider().model;
}
