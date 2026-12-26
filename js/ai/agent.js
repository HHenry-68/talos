// One user turn: stream Grok, run any local tools it asks for, and repeat until it answers.
import { streamResponse, ServiceError } from './grok.js';
import { systemPrompt } from './prompt.js';
import { toolSchemas, runTool } from '../tools/index.js';
import { aboutMe, recentHistory, remember } from '../storage/memory.js';
import { provider, activeModel } from './providers.js';
import { isReady } from '../net/endpoints.js';

const MAX_ROUNDS = 5;
const cacheKey = `talos-${crypto.randomUUID()}`;

export async function ask(text, { signal, onText, onActivity } = {}) {
  if (!(await isReady('grok'))) throw new ServiceError('nokey');
  const search = provider().searchTools(activeModel());
  const past = (await recentHistory()).map(({ role, content }) => ({ role, content }));
  const input = [
    { role: 'system', content: systemPrompt({ about: await aboutMe(), search: search[0]?.type }) },
    ...past,
    { role: 'user', content: text },
  ];
  const tools = [...search, ...toolSchemas];
  const started = performance.now();
  let latency = 0;
  let reply = '';
  const sources = new Map();

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let roundText = '';
    const output = await streamResponse({
      input, tools, prompt_cache_key: cacheKey, max_turns: 6,
      ...(round === MAX_ROUNDS - 1 && { tool_choice: 'none' }),
    }, {
      signal,
      onText(delta) {
        latency ||= Math.round(performance.now() - started);
        if (!roundText && reply) { reply += '\n\n'; onText?.('\n\n'); }
        roundText += delta;
        reply += delta;
        onText?.(delta);
      },
      onItem(item, phase) {
        if (phase === 'added') onActivity?.(item.type);
        for (const part of item.content ?? []) {
          for (const note of part.annotations ?? []) {
            if (note.type === 'url_citation') sources.set(note.url, note.title);
          }
        }
      },
    });

    const calls = output.filter((item) => item.type === 'function_call');
    if (!calls.length) break;
    input.push(...provider().replay(output));
    for (const call of calls) {
      const result = await runTool(call.name, call.arguments);
      input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) });
    }
    signal?.throwIfAborted();
  }

  if (!reply.trim()) throw new ServiceError('interrupted');
  await remember(text, reply);
  return { reply, sources, latency };
}
