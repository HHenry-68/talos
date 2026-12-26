// Responses API client for Grok (xAI) and Groq: POST /responses, streamed as server-sent events.
import { settings } from '../storage/settings.js';
import { activeModel, provider } from './providers.js';
import { endpoint } from '../net/endpoints.js';

export class ServiceError extends Error {
  constructor(kind, detail = '', retryIn = null) {
    super(detail || kind);
    this.kind = kind;
    this.retryIn = retryIn; // seconds, when a rate limit says
  }
}

// Reads waits such as "try again in 1m7.5s" or "in 450ms".
export function parseWait(text) {
  const m = text.match(/try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?/i);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) / (m[4] === 'ms' ? 1000 : 1);
}

export async function errorFrom(response) {
  let detail = '';
  let code = '';
  try {
    const text = await response.text();
    try {
      const body = JSON.parse(text);
      code = body.error?.code ?? '';
      detail = body.error?.message ?? (typeof body.error === 'string' ? body.error : body.message) ?? text;
    } catch { detail = text; }
  } catch { /* the status is enough */ }
  detail = String(detail).slice(0, 300);
  const { status } = response;
  let kind = 'server';
  if (status === 401 || /api key|invalid token/i.test(detail)) kind = 'key';
  else if (status === 402 || /credit|balance|spending limit/i.test(detail)) kind = 'credit';
  else if (status === 403) kind = 'forbidden';
  else if (status === 429) kind = 'rate';
  else if (status === 413) kind = 'large';
  else if (code === 'tool_use_failed') kind = 'tool';
  else if (status === 404) kind = 'model';
  else if (status === 400) kind = 'request';
  const header = Number(response.headers.get('retry-after'));
  return new ServiceError(kind, detail, kind === 'rate' ? parseWait(detail) ?? (header || null) : null);
}

export async function* parseSSE(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer = (buffer + (value ?? '')).replace(/\r\n/g, '\n');
      const blocks = buffer.split('\n\n');
      buffer = done ? '' : blocks.pop();
      for (const block of blocks) {
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (data === '[DONE]') return;
        if (data) yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function grokFetch(path, init = {}) {
  const { url, headers } = await endpoint('grok', path);
  try {
    return await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ServiceError(navigator.onLine ? 'unreachable' : 'offline');
  }
}

const pause = (seconds, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, seconds * 1000);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});
const MAX_WAIT = 20;

// POSTs a request, retrying once where that is likely to help. Resolves to an OK response.
export async function postAI(path, body, signal) {
  const send = () => grokFetch(path, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let response = await send();
  if (response.ok) return response;
  let error = await errorFrom(response);
  // Some models don't accept a reasoning setting; drop it and try once more.
  if (error.kind === 'request' && (body.reasoning || body.reasoning_effort) && /reason/i.test(error.message)) {
    delete body.reasoning;
    delete body.reasoning_effort;
    delete body.include;
    response = await send();
    if (response.ok) return response;
    error = await errorFrom(response);
  }
  // A short rate-limit wait, or a tool call the model garbled, is worth one quiet retry.
  if (error.kind === 'tool' || (error.kind === 'rate' && error.retryIn !== null && error.retryIn <= MAX_WAIT)) {
    if (error.retryIn > 1) dispatchEvent(new CustomEvent('talos:wait', { detail: Math.ceil(error.retryIn) }));
    await pause(error.retryIn ? error.retryIn + 0.5 : 0, signal);
    response = await send();
    if (response.ok) return response;
    error = await errorFrom(response);
  }
  throw error;
}

// Streams one response. Calls onText(delta) and onItem(item); resolves to the output items.
export async function streamResponse(request, { signal, onText, onItem } = {}) {
  const { effort } = settings();
  const body = provider().shape({ model: activeModel(), stream: true, ...request });
  if (effort) body.reasoning = { effort };
  const response = await postAI('/responses', body, signal);

  const items = [];
  let finished = false;
  for await (const event of parseSSE(response.body)) {
    switch (event.type) {
      case 'response.output_text.delta': onText?.(event.delta); break;
      case 'response.output_item.added': onItem?.(event.item, 'added'); break;
      case 'response.output_item.done': items.push(event.item); onItem?.(event.item, 'done'); break;
      case 'response.completed':
      case 'response.incomplete': {
        finished = true;
        const output = event.response?.output;
        if (output?.length) return output;
        break;
      }
      case 'response.failed':
      case 'error':
        throw new ServiceError('server', event.response?.error?.message ?? event.message ?? event.error?.message);
    }
  }
  if (!finished) throw new ServiceError('interrupted');
  return items;
}
