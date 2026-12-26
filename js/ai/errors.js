import { provider } from './providers.js';

const lines = ({ name, console, host }) => ({
  nokey: 'I need an API key before I can think. Open Settings and I will be right with you.',
  key: `${name} turned down that API key. Check it in Settings.`,
  credit: `The ${name} account appears to be out of credit. A top-up at ${console} should revive me.`,
  forbidden: `${name} says this key lacks permission for that. Check its access at ${console}.`,
  rate: 'I am being rate limited. Give it a moment and ask again.',
  large: `That was too much text for this ${name} plan's per-minute limit. Try a shorter question, or upgrade at ${console}.`,
  unverified: 'I could not confirm that with a live search, so I left it out.',
  nosearch: 'This model has no web search. Clear the model box in Settings to use the default.',
  tool: 'I fumbled one of my own tools. Ask me again.',
  model: `${name} does not recognize that model name. Check it in Settings.`,
  request: `${name} would not accept that request.`,
  offline: 'We appear to be offline. Tasks, notes and timers still work.',
  unreachable: `I could not reach ${name}. A network filter or extension may be blocking ${host}.`,
  interrupted: 'The connection dropped mid-thought. Ask me again.',
  server: `${name} is having trouble at the moment. Try again shortly.`,
});

export function explain(error) {
  const line = lines(provider())[error?.kind] ?? 'Something went wrong on my side. Try that again.';
  if (error?.kind === 'rate' && error.retryIn) {
    const wait = error.retryIn < 90 ? `${Math.ceil(error.retryIn)} seconds` : `${Math.ceil(error.retryIn / 60)} minutes`;
    return `I have hit ${provider().name}'s usage limit. Ask again in about ${wait}.`;
  }
  return error?.kind === 'request' && error.message ? `${line} It said: ${error.message}` : line;
}
