// Fills the headline panels. Runs only when the user taps a panel, since each refresh costs a search.
import { streamResponse, ServiceError } from './grok.js';
import { get, set } from '../storage/db.js';
import { stripCitations } from '../voice/speech-text.js';
import { provider, activeModel } from './providers.js';
import { isReady } from '../net/endpoints.js';

const string = { type: 'string' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMA = object({
  world: { type: 'array', items: string, description: 'Exactly 3 top world headlines, at most 24 characters each' },
  sports: { type: 'array', items: object({ title: string, detail: string }), description: 'Exactly 3 NFL stories. title: at most 32 characters. detail: at most 34, with a score, record or status' },
  insight: { ...string, description: 'One sourced, dated sports observation, at most 52 characters' },
  prediction: object({
    label: { ...string, description: 'What the percentage is for, at most 30 characters' },
    percent: { type: 'integer', description: 'A win probability published by a named source, or -1 if none was found' },
  }),
});

export const cachedFeeds = () => get('feeds');

export async function refreshFeeds(signal) {
  if (!(await isReady('grok'))) throw new ServiceError('nokey');
  const [search] = provider().searchTools(activeModel());
  if (!search) throw new ServiceError('nosearch');
  // Groq can't combine search with enforced JSON, so there the schema goes in the prompt instead.
  const enforced = search.type === 'web_search';
  let text = '';
  await streamResponse({
    input: [
      { role: 'system', content: `You fill small dashboard panels with current facts. It is ${new Date().toString()}. Search first. Use only facts your searches returned from the last 48 hours; never estimate a number yourself. No citations or markup in the values.${enforced ? '' : ` Open at most three pages. Reply with only a JSON object matching this schema: ${JSON.stringify(SCHEMA)}`}` },
      { role: 'user', content: 'Update the dashboard: world headlines, NFL news, one insight, and one published win probability for an upcoming NFL game.' },
    ],
    tools: [search],
    max_turns: 5,
    ...(enforced && { text: { format: { type: 'json_schema', name: 'dashboard', schema: SCHEMA, strict: true } } }),
  }, { signal, onText: (delta) => { text += delta; } });

  const clean = (value) => stripCitations(String(value ?? '')).trim();
  let raw;
  try { raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new ServiceError('interrupted'); }
  const percent = Number(raw.prediction?.percent);
  const feeds = {
    at: Date.now(),
    world: (raw.world ?? []).slice(0, 3).map(clean),
    sports: (raw.sports ?? []).slice(0, 3).map((s) => ({ title: clean(s.title), detail: clean(s.detail) })),
    insight: clean(raw.insight),
    prediction: percent >= 0 && percent <= 100 ? { label: clean(raw.prediction.label), percent } : null,
  };
  await set('feeds', feeds);
  return feeds;
}
