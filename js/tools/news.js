// Sports headlines from ESPN (read directly) and Bleacher Report (live through relay/worker.js, or the
// copy saved every 30 minutes by .github/workflows/headlines.yml). The reply is built from the headlines themselves, not by the AI.
import { LEAGUES, FEED, NICKNAMES, LEAGUE_WORDS } from './scores.js';
import { parseFeed } from './feed.js';

// The relay's address, such as https://talos-news.example.workers.dev/. Also list it in the CSP in index.html.
// Empty means no relay: use the saved copy.
const RELAY = '';
const BLEACHER = 'https://raw.githubusercontent.com/HHenry-68/talos/headlines/bleacher-report.json';
const HOSTS = { ESPN: /^https:\/\/(www\.)?espn\.com\//, 'Bleacher Report': /^https:\/\/bleacherreport\.com\// };
const HOUR = 36e5;
// ESPN's team numbers, for asking about one team.
const TEAM_IDS = {
  nfl: { cardinals: 22, falcons: 1, ravens: 33, bills: 2, panthers: 29, bears: 3, bengals: 4, browns: 5, cowboys: 6, broncos: 7, lions: 8, packers: 9, texans: 34, colts: 11, jaguars: 30, chiefs: 12, raiders: 13, chargers: 24, rams: 14, dolphins: 15, vikings: 16, patriots: 17, saints: 18, giants: 19, jets: 20, eagles: 21, steelers: 23, '49ers': 25, seahawks: 26, buccaneers: 27, titans: 10, commanders: 28 },
  nba: { celtics: 2, bulls: 4, cavaliers: 5, mavericks: 6, nuggets: 7, pistons: 8, warriors: 9, rockets: 10, clippers: 12, lakers: 13, grizzlies: 29, bucks: 15, timberwolves: 16, pelicans: 3, knicks: 18, '76ers': 20, spurs: 24, raptors: 28, wizards: 27 },
  mlb: { braves: 15, orioles: 1, cubs: 16, guardians: 5, astros: 18, dodgers: 19, brewers: 8, mets: 21, yankees: 10, phillies: 22, padres: 25, mariners: 12 },
  nhl: { bruins: 1, sabres: 2, blackhawks: 4, oilers: 6, canadiens: 10, predators: 27, flyers: 15, penguins: 16, canucks: 22 },
};

const tidy = (text) => String(text ?? '').replace(/[[\]*`_<>]/g, '').replace(/\s+/g, ' ').trim();
const story = (source, { title, summary, url, at, leagues }) => ({ source, title: tidy(title), summary: tidy(summary), url: String(url ?? ''), at: Number(at), leagues: leagues ?? [] });
const usable = (now) => (s) => s.title && HOSTS[s.source].test(s.url) && s.at > now - 7 * 24 * HOUR && s.at < now + HOUR;

async function load(url, ms, signal) {
  const response = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]) });
  if (!response.ok) throw new Error(`news ${response.status}`);
  return response;
}

async function espn(league, team, signal) {
  const id = team && TEAM_IDS[league]?.[team];
  const { articles = [] } = await (await load(`${FEED}/${LEAGUES[league][1]}/news?limit=50${id ? `&team=${id}` : ''}`, 8000, signal)).json();
  return articles.filter((a) => a.type !== 'Media' && !/\/(betting|fantasy)\//.test(a.links?.web?.href ?? ''))
    .map((a) => story('ESPN', { title: a.headline, summary: a.description, url: a.links?.web?.href, at: Date.parse(a.published), leagues: [league] }));
}
export async function bleacher(signal, live, relay = RELAY) {
  let stories = [];
  if (live && relay) {
    try { stories = parseFeed(await (await load(relay, 4000, signal)).text()); } catch { signal?.throwIfAborted(); }
  }
  if (!stories.length) stories = (await (await load(BLEACHER, 5000, signal)).json()).stories ?? [];
  return stories.map((s) => story('Bleacher Report', s));
}

// Two outlets often cover one story; four long words in common is a good sign of that.
const words = (text) => new Set(text.toLowerCase().match(/[a-z]{4,}/g) ?? []);
const same = (a, b) => { const other = words(b.title); return [...words(a.title)].filter((w) => other.has(w)).length >= 4; };

export function pickNews(stories, { leagues, team }, now = Date.now(), count = 4) {
  const about = team && new RegExp(`\\b${team}\\b`, 'i');
  let pool = stories.filter(usable(now));
  if (about) {
    const named = pool.filter((s) => about.test(s.title));
    pool = named.length ? named : pool.filter((s) => about.test(s.summary));
  } else pool = pool.filter((s) => s.at > now - 48 * HOUR);
  const found = pool
    .filter((s) => !leagues || s.leagues.some((l) => leagues.includes(l)))
    .sort((a, b) => b.at - a.at);
  // Take turns between outlets, so one busy site doesn't crowd out the other.
  const queues = Object.keys(HOSTS).map((source) => found.filter((s) => s.source === source));
  if (found[0] && queues[0][0] !== found[0]) queues.reverse();
  const picked = [];
  while (picked.length < count && queues.some((q) => q.length)) {
    for (const queue of queues) {
      let next = queue.shift();
      while (next && picked.some((p) => same(p, next))) next = queue.shift();
      if (next && picked.length < count) picked.push(next);
    }
  }
  return picked;
}

// Either outlet can be down without losing the other. Throws only if both fail.
// live: worth a full feed download, because someone is waiting for the answer.
export async function fetchNews(plan, signal, { count, live = false } = {}) {
  const results = await Promise.allSettled([bleacher(signal, live), ...(plan.leagues ?? ['nfl', 'nba']).map((league) => espn(league, plan.team, signal))]);
  signal?.throwIfAborted();
  const loaded = results.filter((r) => r.status === 'fulfilled');
  if (!loaded.length) throw new Error('no news source answered');
  return pickNews(loaded.flatMap((r) => r.value), plan, Date.now(), count);
}

export function ago(at, now = Date.now()) {
  const minutes = Math.max(1, Math.round((now - at) / 60000));
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export function describeNews(stories, { label }, now = Date.now()) {
  const line = (s) => `${s.source}, ${ago(s.at, now)}: ${s.title}${/[.!?]['"]?$/.test(s.title) ? '' : '.'}`;
  // With only a story or two there is room for the detail.
  const full = (s) => `${line(s)} ${s.summary.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? ''}`.trim();
  return `Here's the latest ${label}.\n\n${stories.map((s) => `- ${stories.length < 3 ? full(s) : line(s)}`).join('\n')}`;
}

const ASKS = /\b(news|headlines?|rumou?rs?|latest (on|about|with|from)|updates? (on|about)|(what'?s|what is) (happening|going on|new) (with|in))\b/i;
// Pointed questions need an answer, not a list of headlines, so they go to web search.
const POINTED = /^(who|why|how|is|are|was|were|did|does|do|should|will|when|where|which)\b|\b(score|fantasy|odds|college|state|university|tasks?|notes?|remind|timer|briefing|search)\b/i;

// Recognizes requests for sports news. Returns null for anything else.
export function planNews(text) {
  const plainText = text.trim();
  if (plainText.length > 90 || !ASKS.test(plainText) || POINTED.test(plainText)) return null;
  const found = new Set(plainText.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  // For news, names shared between leagues are fine: the football team is assumed unless a league is named.
  const names = { ...NICKNAMES, nfl: `${NICKNAMES.nfl} giants cardinals panthers jets` };
  const leagues = Object.keys(LEAGUE_WORDS).filter((l) => LEAGUE_WORDS[l].test(plainText));
  const teams = Object.entries(names).flatMap(([league, list]) => list.split(' ').filter((n) => found.has(n)).map((team) => ({ league, team })));
  if (teams.length > 1 || leagues.length > 1) return null;
  if (teams[0]) {
    const { team, league } = teams[0];
    return { leagues: [leagues[0] ?? league], team, label: `on the ${team[0].toUpperCase()}${team.slice(1)}` };
  }
  if (leagues[0]) return { leagues, label: `${LEAGUES[leagues[0]][0]} news` };
  return /\bsports?\b/i.test(plainText) ? { label: 'sports news' } : null;
}
