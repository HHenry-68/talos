// Scores and schedules from ESPN's public scoreboard feed (no key; unofficial, so it may change).
// The sentence the user hears is written here from the data. The model never types a score.
export const FEED = 'https://site.api.espn.com/apis/site/v2/sports';
export const LEAGUES = {
  nfl: ['NFL', 'football/nfl'], 'college-football': ['college football', 'football/college-football'],
  nba: ['NBA', 'basketball/nba'], wnba: ['WNBA', 'basketball/wnba'], 'mens-college-basketball': ["men's college basketball", 'basketball/mens-college-basketball'],
  mlb: ['MLB', 'baseball/mlb'], nhl: ['NHL', 'hockey/nhl'], 'premier-league': ['Premier League', 'soccer/eng.1'], mls: ['MLS', 'soccer/usa.1'],
};

export const scoreTool = {
  type: 'function', name: 'get_scores', description: 'Look up game results or schedules for one league.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['league', 'when'],
    properties: {
      league: { type: 'string', enum: Object.keys(LEAGUES) },
      team: { type: 'string', description: 'Team nickname such as Bengals. Omit unless the user asked about a team.' },
      when: { type: 'string', enum: ['recent', 'today', 'upcoming', 'date'], description: 'recent: latest results. upcoming: next games. date: a particular day.' },
      date: { type: 'string', description: 'YYYY-MM-DD, only when `when` is date' },
    },
  },
};

const month = (date, shift = 0) => {
  const d = new Date(date.getFullYear(), date.getMonth() + shift, 1);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const day = (date) => date.toLocaleDateString('en-CA');

// Win chance implied by the two moneylines, with the bookmaker's margin divided out.
export function favorite(moneyline) {
  const chance = (side) => {
    const line = Number(moneyline?.[side]?.close?.odds);
    if (!line) return NaN;
    return line < 0 ? -line / (-line + 100) : 100 / (line + 100);
  };
  const [home, away] = [chance('home'), chance('away')];
  if (!(home > 0 && away > 0)) return null;
  return { side: home >= away ? 'home' : 'away', percent: Math.round((Math.max(home, away) / (home + away)) * 100) };
}

export function readGames(feed) {
  return (feed.events ?? []).map((event) => {
    const { type = {} } = event.status ?? {};
    const side = (where) => {
      const c = event.competitions?.[0]?.competitors?.find((x) => x.homeAway === where) ?? {};
      return { name: c.team?.displayName ?? 'TBD', short: c.team?.shortDisplayName ?? c.team?.displayName ?? 'TBD', abbr: c.team?.abbreviation ?? '', score: Number(c.score) };
    };
    const state = type.state === 'post' ? (type.completed ? 'final' : 'off') : type.state === 'in' ? 'live' : 'scheduled';
    return { date: new Date(event.date), state, detail: type.shortDetail ?? '', away: side('away'), home: side('home'),
      favorite: favorite(event.competitions?.[0]?.odds?.[0]?.moneyline),
      headline: event.competitions?.[0]?.headlines?.[0]?.shortLinkText ?? '' };
  }).filter((game) => !Number.isNaN(+game.date) && (['scheduled', 'off'].includes(game.state) || (Number.isFinite(game.home.score) && Number.isFinite(game.away.score))))
    .sort((a, b) => a.date - b.date);
}

export function pickGames(games, { team, when, date }, now = new Date()) {
  const wanted = (team ?? '').toLowerCase().trim();
  const isTeam = (side) => side.name.toLowerCase().includes(wanted) || side.abbr.toLowerCase() === wanted || (side.short.length > 3 && wanted.includes(side.short.toLowerCase()));
  const mine = wanted ? games.filter((g) => isTeam(g.away) || isTeam(g.home)) : games;
  const finals = mine.filter((g) => g.state === 'final');
  const live = mine.filter((g) => g.state === 'live');
  const next = mine.filter((g) => g.state === 'scheduled' && g.date >= now);
  if (when === 'date') return mine.filter((g) => day(g.date) === date).slice(0, 8);
  if (when === 'today') return mine.filter((g) => day(g.date) === day(now)).slice(0, 8);
  if (when === 'upcoming') return [...live, ...next].slice(0, wanted ? 2 : 4);
  return [...live, ...finals.slice(wanted ? -1 : -3).reverse(), ...(wanted ? next.slice(0, 1) : [])];
}

export async function fetchScores(args, signal, now = new Date()) {
  if (!Object.hasOwn(LEAGUES, args.league)) throw new Error('unknown league');
  const [league, path] = LEAGUES[args.league];
  const when = ['recent', 'today', 'upcoming', 'date'].includes(args.when) ? args.when : 'recent';
  const query = { team: args.team, when, date: args.date };
  let months = [month(now)];
  if (when === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date ?? '')) throw new Error('bad date');
    months = [args.date.slice(0, 7).replace('-', '')];
  } else if (when === 'recent' && now.getDate() <= 10) months.unshift(month(now, -1));
  if ((when === 'upcoming' || args.team) && now.getDate() >= 20) months.push(month(now, 1));
  const feeds = await Promise.all(months.map(async (m) => {
    const response = await fetch(`${FEED}/${path}/scoreboard?dates=${m}&limit=1000`, { signal: signal ?? AbortSignal.timeout(12000), cache: 'no-store' });
    if (!response.ok) throw new Error(`scoreboard ${response.status}`);
    return readGames(await response.json());
  }));
  return { league, when, games: pickGames(feeds.flat().sort((a, b) => a.date - b.date), query, now), source: `https://www.espn.com/${args.league === 'premier-league' ? 'soccer' : args.league === 'mls' ? 'soccer' : args.league}/scoreboard` };
}

const onDay = (date) => date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
const atTime = (date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// Soccer clubs read better without "The".
export function describeGame({ state, detail, date, away, home }, the = 'the ') {
  const The = the && 'The ';
  if (state === 'scheduled') return `${The}${away.name} play ${the}${home.name} on ${onDay(date)} at ${atTime(date)}. That one hasn't been played yet.`;
  if (state === 'off') return `${The}${away.name} at ${home.name} game on ${onDay(date)} is listed as ${detail || 'not completed'}.`;
  const [top, low] = away.score > home.score ? [away, home] : [home, away];
  if (state === 'live') return `In progress (${detail}): ${top.name} ${top.score}, ${low.name} ${low.score}.`;
  if (top.score === low.score) return `${The}${away.name} and ${home.name} tied ${top.score}-${low.score} on ${onDay(date)}.`;
  return `${The}${top.name} beat ${the}${low.name} ${top.score}-${low.score} on ${onDay(date)}.`;
}

export function describeGames({ league, when, games }) {
  const the = ['Premier League', 'MLS'].includes(league) ? '' : 'the ';
  if (games.length === 1) return describeGame(games[0], the);
  const lead = { recent: `Here are the latest ${league} games.`, today: `Here is today in the ${league}.`, upcoming: `Coming up in the ${league}:`, date: `${league} games that day:` }[when];
  return `${lead}\n\n${games.map((game) => `- ${describeGame(game, the)}`).join('\n')}`;
}

export const NICKNAMES = {
  nfl: '49ers bears bengals bills broncos browns buccaneers chargers chiefs colts commanders cowboys dolphins eagles falcons jaguars lions packers patriots raiders rams ravens saints seahawks steelers texans titans vikings',
  nba: 'lakers celtics warriors knicks bulls cavaliers mavericks nuggets pistons rockets clippers grizzlies bucks timberwolves pelicans 76ers spurs raptors wizards',
  mlb: 'yankees dodgers mets cubs astros braves phillies padres orioles guardians mariners brewers',
  nhl: 'bruins penguins blackhawks oilers canucks canadiens flyers sabres predators',
};
export const LEAGUE_WORDS = { nfl: /\bnfl\b/i, nba: /\bnba\b/i, wnba: /\bwnba\b/i, mlb: /\bmlb\b/i, nhl: /\bnhl\b/i, mls: /\bmls\b/i, 'premier-league': /\bpremier league\b/i };

// Reads simple questions ("did the Bengals win?") without the AI. Returns null when unsure.
export function planScores(text, now = new Date()) {
  if (text.length > 90 || /\b(college|state|university|how many|record|standings|season|ever|week|month|year|ago|week \d+|stats?|points?|touchdowns?|goals?|should|will|would|could|predict\w*|think|why|best|worst|who scored|bowl|series|finals|playoffs?|on|against|vs|versus|(mon|tues|wednes|thurs|fri|satur|sun)days?|since|before|after|\d{4})\b/i.test(text)) return null;
  const words = new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const teams = Object.entries(NICKNAMES).flatMap(([league, names]) => names.split(' ').filter((name) => words.has(name)).map((team) => ({ league, team })));
  const leagues = Object.keys(LEAGUE_WORDS).filter((league) => LEAGUE_WORDS[league].test(text));
  if (teams.length > 1 || leagues.length > 1 || (teams[0] && leagues[0] && teams[0].league !== leagues[0])) return null;
  const league = teams[0]?.league ?? leagues[0];
  if (!league) return null;
  const plan = { league, team: teams[0]?.team };
  // A league question naming a team not listed above needs the AI to sort out.
  if (!plan.team && /\b(did|do|does) the\b/i.test(text)) return null;
  if (/\b(yesterday|last night)\b/i.test(text)) {
    return { ...plan, when: 'date', date: day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) };
  }
  if (/\b(today|tonight)\b/i.test(text)) return { ...plan, when: 'today' };
  if (/\btomorrow\b/i.test(text)) return null;
  if (/\b(next|upcoming|what time|when (do|does|is|are))\b/i.test(text)) return { ...plan, when: 'upcoming' };
  if (/\b(scores?|won|win|winning|beat|lost|lose|losing|results?|latest|last)\b|\bhow (did|are) .+ (do|doing)\b/i.test(text)) return { ...plan, when: 'recent' };
  return null;
}
