// Fills the headline panels. Sports panels use the scoreboard feed. World headlines need an AI search,
// so they refresh only when tapped.
import { ServiceError } from './grok.js';
import { verifiedSearch } from './search.js';
import { get, set } from '../storage/db.js';
import { stripCitations } from '../voice/speech-text.js';
import { provider, activeModel } from './providers.js';
import { fetchScores } from '../tools/scores.js';
import { fetchNews, ago } from '../tools/news.js';
import { isReady } from '../net/endpoints.js';

const string = { type: 'string' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMA = object({
  world: { type: 'array', items: string, description: 'Exactly 3 top world headlines, at most 24 characters each' },
});

export const cachedFeeds = () => get('feeds');

// Real games from the scoreboard feed. Free, so it can run whenever the app opens.
export async function refreshSports() {
  const [recent, next, top] = await Promise.all([fetchScores({ league: 'nfl', when: 'recent' }), fetchScores({ league: 'nfl', when: 'upcoming' }),
    fetchNews({ leagues: ['nfl'] }, undefined, { count: 1 }).catch(() => [])]);
  const row = ({ state, detail, date, away, home }) => (state === 'scheduled'
    ? { title: `${away.short} at ${home.short}`, detail: date.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
    : { title: `${away.short} ${away.score}, ${home.short} ${home.score}`, detail: state === 'live' ? `Live: ${detail}` : `Final, ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` });
  const live = recent.games.filter((g) => g.state === 'live');
  const games = [...live, ...recent.games.filter((g) => g.state === 'final').slice(0, 2), ...next.games.filter((g) => g.state === 'scheduled')].slice(0, 3);
  const upcoming = next.games.find((g) => g.state === 'scheduled' && g.favorite);
  await set('sports', {
    at: Date.now(), games: games.map(row),
    headline: top[0]?.title ?? recent.games.find((g) => g.state === 'final' && g.headline)?.headline ?? '',
    headlineFrom: top[0] ? `${top[0].source}, ${ago(top[0].at)}` : 'ESPN',
    prediction: upcoming && {
      label: `${upcoming[upcoming.favorite.side].short} to beat ${upcoming[upcoming.favorite.side === 'home' ? 'away' : 'home'].short}`,
      percent: upcoming.favorite.percent,
    },
  });
}

export async function refreshFeeds(signal) {
  if (!(await isReady('grok'))) throw new ServiceError('nokey');
  const [search] = provider().searchTools(activeModel());
  if (!search) throw new ServiceError('nosearch');
  // Groq can't combine search with enforced JSON, so there the schema goes in the prompt instead.
  const enforced = search.type === 'web_search';
  const { text, searched } = await verifiedSearch({
    signal,
    input: [
      { role: 'system', content: `You fill small dashboard panels with current facts. It is ${new Date().toString()}. Search first. Use only facts your searches returned from the last 48 hours; never estimate a number yourself. No citations or markup in the values.${enforced ? '' : ` Open at most three pages. Reply with only a JSON object matching this schema: ${JSON.stringify(SCHEMA)}`}` },
      { role: 'user', content: 'List the three biggest world news headlines right now.' },
    ],
    ...(enforced && { format: { type: 'json_schema', name: 'dashboard', schema: SCHEMA, strict: true } }),
  });
  if (!searched) throw new ServiceError('unverified');

  const clean = (value) => stripCitations(String(value ?? '')).trim();
  let raw;
  try { raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new ServiceError('interrupted'); }
  const feeds = {
    at: Date.now(),
    world: (raw.world ?? []).slice(0, 3).map(clean),
  };
  await set('feeds', feeds);
  return feeds;
}
