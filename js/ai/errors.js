const LINES = {
  nokey: 'I need a Grok API key before I can think. Open Settings and I will be right with you.',
  key: 'Grok turned down that API key. Check it in Settings.',
  credit: 'The Grok account appears to be out of credit. A top-up at console.x.ai should revive me.',
  forbidden: 'Grok says this key lacks permission for that. Check its access at console.x.ai.',
  rate: 'I am being rate limited. Give it a moment and ask again.',
  model: 'Grok does not recognize that model name. Check it in Settings.',
  request: 'Grok would not accept that request.',
  offline: 'We appear to be offline. Tasks, notes and timers still work.',
  unreachable: 'I could not reach Grok. A network filter or extension may be blocking api.x.ai.',
  interrupted: 'The connection dropped mid-thought. Ask me again.',
  server: 'Grok is having trouble at the moment. Try again shortly.',
};

export function explain(error) {
  const line = LINES[error?.kind] ?? 'Something went wrong on my side. Try that again.';
  return error?.kind === 'request' && error.message ? `${line} It said: ${error.message}` : line;
}
