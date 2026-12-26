// Follows one live game on ESPN's feed and says when something important happens. No AI is involved:
// every sentence is worded here from the feed. The page has to stay open for updates to arrive.
import { LEAGUES, FEED, NICKNAMES, LEAGUE_WORDS } from './scores.js';
import { get, set } from '../storage/db.js';

const LIVE_POLL = 12_000;
const kindOf = (league) => (/football|nfl/.test(league) ? 'football' : /nba|basketball/.test(league) ? 'basketball' : league === 'nhl' ? 'hockey' : league === 'mlb' ? 'baseball' : 'soccer');
const PERIODS = { football: [4, 'quarter'], basketball: [4, 'quarter'], hockey: [3, 'period'], soccer: [2, 'half'], baseball: [9, 'inning'] };
const periodsOf = (league) => (league === 'mens-college-basketball' ? [2, 'half'] : PERIODS[kindOf(league)]);
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];

async function load(url, signal) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([AbortSignal.timeout(9000), ...(signal ? [signal] : [])]) });
  if (!response.ok) throw new Error(`live ${response.status}`);
  return response.json();
}

// ---------- Reading the feed

const tidy = (text) => String(text ?? '').replace(/[[\]*`_<>]/g, '').replace(/^\(\d+:\d+\)\s*/, '').replace(/\bNo Huddle-?/g, '').replace(/\bShotgun\s*/g, '')
  .replace(/#\d+\s*/g, '').replace(/\b(\d+) Yds?\b/g, '$1 yard').replace(/\byds\b/g, 'yards').replace(/\byd\b/g, 'yard').replace(/\s*\([^)]*\)\s*$/, '').replace(/\b(Rush|Run|Pass|Field Goal|Kick|Punt|Return|Interception|Fumble)\b/g, (w) => w.toLowerCase()).replace(/\s+/g, ' ').trim().slice(0, 200);

export function readGame(feed, league) {
  const game = feed.header?.competitions?.[0];
  if (!game) throw new Error('no game in the feed');
  const { type = {}, period = 0, displayClock = '' } = game.status ?? {};
  const college = league.includes('college');
  const side = (where) => {
    const c = game.competitors.find((x) => x.homeAway === where);
    return { id: String(c.team.id), name: (college ? c.team.location : c.team.name) ?? c.team.displayName, abbr: c.team.abbreviation ?? '', score: Number(c.score ?? 0) };
  };
  // Football lists scoring plays, soccer lists key events, the rest mark plays as scoring.
  const scoring = feed.scoringPlays ?? (feed.keyEvents ?? feed.plays ?? []).filter((p) => p.scoringPlay);
  const all = feed.drives?.current?.plays ?? feed.plays ?? feed.keyEvents ?? [];
  return {
    league, date: Date.parse(game.date), away: side('away'), home: side('home'), period, clock: displayClock, detail: type.shortDetail ?? '',
    state: type.state === 'post' ? (type.completed ? 'final' : 'off') : type.state === 'in' ? 'live' : 'scheduled',
    pause: /HALFTIME/.test(type.name ?? '') ? 'half' : /END_PERIOD/.test(type.name ?? '') ? 'end' : '',
    scoring: scoring.map((p) => ({ id: String(p.id), team: String(p.team?.id ?? ''), type: p.scoringType?.displayName ?? '', text: tidy(p.text) })),
    lastPlay: tidy(all.at(-1)?.text),
  };
}

// ---------- Wording

const plainNames = (league) => /college|premier|mls/.test(league);
const the = (g, side, capital = false) => (plainNames(g.league) ? side.name : `${capital ? 'The' : 'the'} ${side.name}`);

const secondsLeft = (g) => (g.clock.includes(':') ? g.clock.split(':').reduce((m, s) => m * 60 + Number(s), 0) : Number(g.clock));

function clockPhrase(g) {
  const [regular, unit] = periodsOf(g.league);
  if (g.pause) return '';
  if (unit === 'inning') return g.detail ? `, ${g.detail.toLowerCase()}` : '';
  if (g.league === 'premier-league' || g.league === 'mls') { const m = g.clock.match(/^\d+/); return m ? `, ${m[0]} minutes in` : ''; }
  const when = g.period > regular ? 'overtime' : `the ${ORDINAL[g.period] ?? ''} ${unit}`;
  if (!g.clock || /^0?:?0*(\.0)?$/.test(g.clock)) return ` in ${when}`;
  const seconds = secondsLeft(g);
  return ` with ${seconds < 60 ? `${Math.ceil(seconds)} second${seconds > 1 ? 's' : ''}` : g.clock} left in ${when}`;
}
const order = (g) => (g.away.score > g.home.score ? [g.away, g.home] : [g.home, g.away]);

function standing(g) {
  const [top, low] = order(g);
  if (top.score === low.score) return `It's tied ${top.score}-${low.score}`;
  return `${the(g, top, true)} lead ${the(g, low)} ${top.score}-${low.score}`;
}

export function describeLive(g) {
  if (g.state === 'final') return finalLine(g);
  if (g.state === 'off') return `That game is listed as ${g.detail || 'not being played'}.`;
  if (g.state === 'scheduled') return `${the(g, g.away, true)} and ${the(g, g.home)} haven't started yet. Start time is ${startTime(g.date)}.`;
  const pause = g.pause === 'half' ? ' at halftime' : g.pause === 'end' ? ` at the end of the ${ORDINAL[g.period] ?? ''} ${periodsOf(g.league)[1]}` : '';
  return `${standing(g)}${pause || clockPhrase(g)}.${g.lastPlay ? ` Last play: ${g.lastPlay.replace(/[.\s]*$/, '')}.` : ''}`;
}
function finalLine(g) {
  const [top, low] = order(g);
  return top.score === low.score ? `Final: ${the(g, g.away)} and ${the(g, g.home)} tied ${top.score}-${low.score}.`
    : `Final: ${the(g, top)} beat ${the(g, low)} ${top.score}-${low.score}.`;
}
function startTime(ms) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${time} on ${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`;
}

// ---------- Deciding what is worth saying

const periodsEnded = (g) => (g.state !== 'live' ? 0 : g.pause ? g.period : Math.max(0, g.period - 1));
const leader = (g) => Math.sign(g.away.score - g.home.score);
const total = (g) => g.away.score + g.home.score;

// What has already been said about a game. Kept in storage, so a reload doesn't repeat it.
export const baseline = (g) => ({
  state: g.state, seen: g.scoring.map((p) => p.id), ended: periodsEnded(g), said: [g.away.score, g.home.score], late: 0,
  leader: leader(g), leadAt: 0, close: false,
});

// Compares a new reading with what was said. Returns the new lines and the updated record.
export function whatsNew(g, before, now = Date.now()) {
  const said = { ...before, seen: [...before.seen] };
  const lines = [];
  const kind = kindOf(g.league);
  const [regular, unit] = periodsOf(g.league);
  const scored = () => { said.said = [g.away.score, g.home.score]; said.late = 0; };

  if (before.state === 'scheduled' && g.state === 'live') lines.push(`${the(g, g.away, true)} and ${the(g, g.home)} are under way.`);
  said.state = g.state;

  if (g.state === 'live' || g.state === 'final') {
    const fresh = g.scoring.filter((p) => !said.seen.includes(p.id));
    said.seen.push(...fresh.map((p) => p.id));
    if (kind !== 'basketball' && fresh.length) {
      for (const play of fresh.slice(-2)) {
        const team = [g.away, g.home].find((s) => s.id === play.team);
        const word = kind === 'hockey' || kind === 'soccer' ? 'Goal' : play.type || 'Score';
        const clean = play.text.length > 4 && play.text.length < 110 ? ` ${play.text.replace(/[.\s]*$/, '')}.` : '';
        lines.push(`${word}${team ? `, ${team.name}` : ''}.${clean}`);
      }
      if (g.state === 'live') lines[lines.length - 1] += ` ${standing(g)}${clockPhrase(g)}.`;
      scored();
    } else if (kind !== 'basketball' && g.state === 'live') {
      const change = total(g) - said.said[0] - said.said[1];
      if (g.away.score === said.said[0] && g.home.score === said.said[1]) said.late = 0;
      else if (kind === 'football' && change === 1) scored(); // the extra point after a touchdown already announced
      else if (++said.late >= 3) { // the play never got listed, or a score was taken back
        lines.push(`${change < 0 ? 'The score was corrected' : 'The score has changed'}. ${standing(g)}${clockPhrase(g)}.`);
        scored();
      }
    }
  }

  if (g.state === 'live') {
    const ended = periodsEnded(g);
    if (ended > before.ended) {
      // If play has already resumed, the period ended before any score found in this same check.
      const put = (line, score) => (lines.length && !g.pause ? lines.unshift(line) : lines.push(`${line} ${score}`));
      const half = regular % 2 === 0 && ended === regular / 2;
      if (unit !== 'inning' && ended < regular) put(`${half ? 'Halftime' : `End of the ${ORDINAL[ended]} ${unit}`}.`, `${standing(g)}.`);
      else if (unit !== 'inning' && ended === regular && leader(g) === 0 && kind !== 'soccer') put("We're going to overtime.", `${standing(g)}.`);
      said.ended = ended;
    }
    if (kind === 'basketball') {
      const seconds = secondsLeft(g);
      const last = g.period >= regular && !g.pause;
      const lead = leader(g);
      // Leads swap constantly early on, so space those out. Late in the game, call each one.
      if (lead && before.leader && lead !== before.leader && !lines.length && (now - before.leadAt > 180_000 || (last && seconds <= 300))) {
        lines.push(`Lead change. ${standing(g)}${clockPhrase(g)}.`);
        said.leadAt = now;
      }
      if (lead) said.leader = lead;
      if (last && !before.close && seconds > 0 && seconds <= 120 && Math.abs(g.away.score - g.home.score) <= 5) {
        lines.push(`Close finish. ${standing(g)}${clockPhrase(g)}.`);
        said.close = true;
      }
    }
  }
  if (g.state === 'final' && before.state !== 'final') lines.push(finalLine(g));
  if (g.state === 'off' && before.state !== 'off') lines.push(`${the(g, g.away, true)} and ${the(g, g.home)} game is now listed as ${g.detail || 'not being played'}.`);
  return { lines, said };
}

// ---------- Finding a game from what the user said

const FILLER = new Set('hey hi ok okay talos please can could will would you start following follow tracking track watching watch keep me updated posted an eye on for about give get send live game games match score scores update updates the a of in at to and is are s it what whats how hows happening going happened just last play right now today tonight with this that they them doing tell let know when someone against vs versus play by'.split(' '));
const wordsIn = (text) => text.toLowerCase().replace(/'s\b/g, '').match(/[a-z0-9]+/g) ?? [];
const names = { ...NICKNAMES };

export async function findGame(text, signal) {
  const words = wordsIn(text);
  const wanted = words.filter((w) => !FILLER.has(w) && !Object.hasOwn(LEAGUE_WORDS, w));
  const named = Object.keys(LEAGUE_WORDS).filter((l) => LEAGUE_WORDS[l].test(text));
  const known = Object.keys(names).filter((l) => names[l].split(' ').some((n) => words.includes(n)));
  const leagues = named.length ? named : known.length ? known : wanted.length ? Object.keys(LEAGUES) : [];
  const boards = await Promise.allSettled(leagues.map(async (league) => ((await load(`${FEED}/${LEAGUES[league][1]}/scoreboard`, signal)).events ?? []).map((event) => ({ event, league }))));
  signal?.throwIfAborted();
  if (leagues.length && boards.every((b) => b.status === 'rejected')) throw new Error('scoreboard unavailable');
  const said = ` ${words.join(' ')} `;
  const games = boards.flatMap((b) => b.value ?? []).map(({ event, league }) => {
    const teams = (event.competitions?.[0]?.competitors ?? []).map((c) => c.team ?? {});
    // A nickname beats a city, since cities have several teams.
    const hit = (field) => teams.some((t) => t[field] && said.includes(` ${wordsIn(t[field]).join(' ')} `));
    const state = event.status?.type?.state;
    return { id: event.id, league, name: event.shortName ?? event.name ?? '', date: Date.parse(event.date), state, match: hit('name') || hit('shortDisplayName') ? 2 : hit('location') ? 1 : 0 };
  });
  const best = Math.max(0, ...games.map((g) => g.match));
  const pool = wanted.length ? games.filter((g) => g.match && g.match === best) : games.filter((g) => g.state === 'in');
  if (!wanted.length && pool.length !== 1) return null; // "the game", but which?
  const rank = { in: 0, pre: 1, post: 2 };
  return pool.sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'post' ? b.date - a.date : a.date - b.date))[0] ?? null;
}

const readFrom = async ({ league, id }, signal) => readGame(await load(`${FEED}/${LEAGUES[league][1]}/summary?event=${encodeURIComponent(id)}`, signal), league);

// ---------- Following

let current = null; // { id, league, name, said, latest }
let announce = () => {};
let timer = 0;
let failures = 0;

export const following = () => current && { label: current.latest ? `${current.latest.away.abbr} ${current.latest.away.score}, ${current.latest.home.abbr} ${current.latest.home.score}` : current.name, detail: current.latest?.detail ?? '', state: current.latest?.state };

const save = () => set('following', current && { id: current.id, league: current.league, name: current.name, said: current.said, at: Date.now() });

export async function unfollow() {
  clearTimeout(timer);
  current = null;
  await save();
}

function next() {
  clearTimeout(timer);
  if (!current) return;
  const g = current.latest;
  const wait = g?.state === 'scheduled' ? Math.min(300_000, Math.max(30_000, (g.date - Date.now()) / 2)) : LIVE_POLL;
  timer = setTimeout(check, wait);
}

async function check() {
  const game = current;
  if (!game) return;
  try {
    const latest = await readFrom(game);
    if (current !== game) return;
    if (failures >= 10) announce(['The game feed is back.']);
    failures = 0;
    const { lines, said } = whatsNew(latest, game.said);
    Object.assign(game, { latest, said });
    if (lines.length) announce(lines);
    if (latest.state === 'final' || latest.state === 'off') return await unfollow();
    await save();
  } catch {
    if (current === game && ++failures === 10) announce(["I've lost the live feed for the game. I'll keep trying."]);
  }
  next();
}

// Call once at startup. Picks up a game that was being followed before a reload.
export async function startLive(callback) {
  announce = callback;
  const saved = await get('following').catch(() => null);
  if (!saved || current || Date.now() - saved.at > 12 * 3600_000 || !Object.hasOwn(LEAGUES, saved.league)) return;
  current = { ...saved, latest: null };
  // After a long gap, start from now instead of reading out everything that was missed.
  if (Date.now() - saved.at > 300_000) {
    try {
      const game = current;
      const latest = await readFrom(game);
      if (current !== game) return;
      Object.assign(game, { latest, said: { ...baseline(latest), state: latest.state === 'final' ? 'live' : latest.state } });
    } catch { /* the first check will catch up */ }
  }
  check();
}

// ---------- Requests

const FOLLOW = /^(?:(?:hey |ok |okay )?talos,? )?(?:please |can you |could you |will you )?(?:(?:start )?(?:follow|following|track|tracking)\b(?! up)|(?:start )?watch(?:ing)?\b(?=.*\b(?:game|match)\b)|keep (?:me (?:updated|posted)|an eye) on\b|(?:give me |get me |send me |i want )?(?:live|game|score) updates?\b)/i;
const STOP = /\b(?:stop|quit|end|cancel|turn off) (?:the |my )?(?:following|watching|tracking|(?:live |game |score )*updates?)\b|\bunfollow\b/i;
const STATUS = /\b(?:happening|going on) (?:in|with|at)\b.*\b(?:game|match)\b|\bhow(?:'?s| is)\b.*\b(?:game|match)\b|\blast play\b/i;
const STATUS_FOLLOWED = /\bwhat(?:'?s| is) the score\b|\bwhat(?:'?s| is) happening\b|\bwhat just happened\b|\bhow are they doing\b/i;

export function planLive(text, isFollowing = false) {
  if (text.length > 120) return null;
  if (STOP.test(text)) return isFollowing || /follow|game|score|live/i.test(text) ? 'stop' : null;
  const words = wordsIn(text);
  const sporty = /\b(game|match)\b/i.test(text) || Object.values(LEAGUE_WORDS).some((w) => w.test(text)) || Object.values(names).some((list) => list.split(' ').some((n) => words.includes(n)));
  if (FOLLOW.test(text) && !/\bmy\b/i.test(text) && (sporty || /\b(live|score) updates?\b/i.test(text))) return 'follow';
  const elsewhere = words.some((w) => !FILLER.has(w));
  if (STATUS.test(text) && (isFollowing || elsewhere) && !/\b(video|board|card)\b/i.test(text)) return 'status';
  return isFollowing && !elsewhere && STATUS_FOLLOWED.test(text) ? 'status' : null;
}

// Carries out a plan. Resolves to the reply, or null when the question is better answered another way.
export async function runLive(plan, text, signal) {
  if (plan === 'stop') {
    if (!current) return "I'm not following a game right now.";
    const { name } = current;
    await unfollow();
    return `Okay, no more updates on ${name.replace(/ @ | VS /i, ' at ')}.`;
  }
  const vague = !wordsIn(text).some((w) => !FILLER.has(w));
  if (plan === 'status' && current && vague) {
    const game = current;
    try { return describeLive(await readFrom(game, signal)); } catch (error) {
      if (signal?.aborted) throw error;
      return "The live feed isn't answering right now. Try again in a minute.";
    }
  }
  let found;
  try { found = await findGame(text, signal); } catch (error) {
    if (signal?.aborted) throw error;
    return plan === 'follow' ? "I can't reach the scoreboard right now, so I can't follow that game. Try again in a minute." : null;
  }
  if (!found) {
    if (plan === 'status') return null;
    return vague ? 'Which game? Give me a team name, like "Follow the Bengals game".' : "I couldn't find a current game for that team.";
  }
  let latest;
  try { latest = await readFrom(found, signal); } catch (error) {
    if (signal?.aborted) throw error;
    return "I found the game, but its live feed isn't answering. Try again in a minute.";
  }
  if (plan === 'status' || latest.state === 'final' || latest.state === 'off') return describeLive(latest);
  clearTimeout(timer);
  failures = 0;
  current = { ...found, latest, said: baseline(latest) };
  await save();
  next();
  const promise = "I'll speak up for the big moments as long as Talos stays open.";
  return latest.state === 'live' ? `Following it now. ${describeLive(latest)} ${promise}`
    : `I'll follow ${the(latest, latest.away)} and ${the(latest, latest.home)}, starting at ${startTime(latest.date)}. ${promise}`;
}
