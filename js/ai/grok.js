// xAI Responses API client: POST /v1/responses, streamed as server-sent events.
import { settings } from '../storage/settings.js';
import { endpoint } from '../net/endpoints.js';

export class ServiceError extends Error {
  constructor(kind, detail = '') {
    super(detail || kind);
    this.kind = kind;
  }
}

export async function errorFrom(response) {
  let detail = '';
  try {
    const text = await response.text();
    try {
      const body = JSON.parse(text);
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
  else if (status === 404) kind = 'model';
  else if (status === 400) kind = 'request';
  return new ServiceError(kind, detail);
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

// Streams one response. Calls onText(delta) and onItem(item); resolves to the output items.
export async function streamResponse(request, { signal, onText, onItem } = {}) {
  const { grokModel, effort } = settings();
  const body = {
    model: grokModel, stream: true, store: false,
    include: ['reasoning.encrypted_content'], ...request,
  };
  if (effort) body.reasoning = { effort };
  const send = () => grokFetch('/responses', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  let response = await send();
  if (!response.ok) {
    let error = await errorFrom(response);
    // Some models don't accept a reasoning setting; drop it and try once more.
    if (error.kind === 'request' && body.reasoning && /reason/i.test(error.message)) {
      delete body.reasoning;
      delete body.include;
      response = await send();
      error = response.ok ? null : await errorFrom(response);
    }
    if (error) throw error;
  }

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
