// ESPN fantasy football: reads the user's team and makes the moves they confirm. The AI is never involved.
// Requests go through the add-on in /extension, which uses the ESPN sign-in already in Chrome, or through the
// owner's own Cloudflare Worker (relay/fantasy.js) when a relay password is saved.
import { settings } from '../storage/settings.js';
import { get, set } from '../storage/db.js';

export const ADD_ON = 'ionefghffhpfikhphdopbgfnmdcgjabd'; // fixed by "key" in extension/manifest.json
export const RELAY = 'https://talos-fantasy.henrymarkhamlin.workers.dev/';
const SLOTS = { 0: 'quarterback', 2: 'running back', 3: 'running back or receiver', 4: 'receiver', 5: 'receiver or tight end', 6: 'tight end', 7: 'offensive player', 16: 'defense', 17: 'kicker', 20: 'bench', 21: 'injured reserve', 23: 'flex' };
const BENCH = 20;
const RESERVE = 21;
const POSITION_SLOTS = [[/\b(qbs?|quarterbacks?)\b/i, 0], [/\b(rbs?|running ?backs?)\b/i, 2], [/\b(wrs?|(wide )?receivers?|wideouts?)\b/i, 4], [/\b(tes?|tight ends?)\b/i, 6], [/\b(d\/?st|defen[sc]es?)\b/i, 16], [/\bkickers?\b/i, 17], [/\bflex\b/i, 23]];
const STATUS = { OUT: 'out', INJURY_RESERVE: 'on injured reserve', SUSPENSION: 'suspended', DOUBTFUL: 'doubtful', QUESTIONABLE: 'questionable' };
const HOLDS = ['OUT', 'INJURY_RESERVE', 'SUSPENSION', 'DOUBTFUL'];
const slotName = (slot) => SLOTS[slot] ?? 'starting';

export class FantasyError extends Error {}
const PROBLEMS = {
  setup: 'Your ESPN fantasy team isn\'t connected yet. Open Settings and follow the steps under "ESPN Fantasy".',
  addon: 'I can\'t find the ESPN add-on in this browser. Open Settings and follow the steps under "ESPN Fantasy", then reload Talos.',
  signin: 'ESPN won\'t show me your league. Go to fantasy.espn.com in this browser, make sure you\'re signed in, then ask me again.',
  league: 'ESPN can\'t find that league. Check your team link in Settings.',
  team: 'I can\'t find your team in that league. In Settings, paste the link from your own "My Team" page.',
  password: 'The fantasy relay didn\'t accept the password. The one in Settings must match PASSWORD in Cloudflare.',
  relay: 'I can\'t reach your fantasy relay. Check that it\'s deployed in Cloudflare with the name talos-fantasy.',
  expired: 'ESPN didn\'t accept the sign-in saved in your relay. It has probably expired, so copy ESPN_S2 and SWID into Cloudflare again.',
  down: 'ESPN Fantasy isn\'t answering right now. Try again in a minute.',
};
const problem = (name) => new FantasyError(PROBLEMS[name]);

// ---------- Talking to the add-on

export function parseTeamLink(link) {
  const id = (name) => Number(String(link ?? '').match(new RegExp(`[?&]${name}=(\\d{1,12})(?!\\d)`, 'i'))?.[1]) || 0;
  return id('leagueId') && id('teamId') ? { league: id('leagueId'), team: id('teamId') } : null;
}
const account = () => parseTeamLink(settings().fantasyTeam);
const seasonOf = (now = new Date()) => (now.getMonth() < 6 ? now.getFullYear() - 1 : now.getFullYear());

async function viaRelay(message) {
  let response;
  try {
    response = await fetch(RELAY, { method: 'POST', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${settings().fantasyPassword}`, 'Content-Type': 'application/json' }, body: JSON.stringify(message) });
  } catch { throw problem('relay'); }
  if (response.status === 403) throw problem('password');
  const reply = await response.json().catch(() => null);
  if (response.ok && reply) return reply;
  throw reply?.error ? new FantasyError(`Your fantasy relay has a problem: ${String(reply.error).slice(0, 120)}.`) : problem('relay');
}

export async function send(message) {
  if (settings().fantasyPassword) return viaRelay(message);
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.sendMessage) throw problem('addon');
  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(problem('down')), 15000);
    runtime.sendMessage(ADD_ON, message, (answer) => {
      clearTimeout(timer);
      if (runtime.lastError || !answer) reject(problem('addon')); else resolve(answer);
    });
  });
  return reply;
}
async function read(message) {
  const reply = await send(message);
  if (reply.ok && reply.data) return reply.data;
  throw problem(reply.status === 401 || reply.status === 403 ? (settings().fantasyPassword ? 'expired' : 'signin') : reply.status === 404 ? 'league' : 'down');
}

// ---------- Reading the team

function readPlayer(entry, period, kickoffs, now) {
  const pool = entry.playerPoolEntry ?? entry;
  const { player } = pool;
  const kickoff = kickoffs[player.proTeamId];
  const stat = player.stats?.find((s) => s.scoringPeriodId === period && s.statSourceId === 1 && s.statSplitTypeId === 1);
  return {
    id: player.id, name: player.fullName, slot: entry.lineupSlotId, eligible: player.eligibleSlots ?? [], status: player.injuryStatus ?? '',
    projected: stat?.appliedTotal ?? 0, bye: !kickoff, locked: Boolean(pool.lineupLocked) || (kickoff > 0 && kickoff <= now),
    droppable: player.droppable !== false, availability: pool.status, onTeam: pool.onTeamId,
  };
}

export function readTeam(data, schedule, { league, team }, now = Date.now()) {
  const period = data.scoringPeriodId;
  const kickoffs = Object.fromEntries((schedule.settings?.proTeams ?? []).map((t) => [t.id, t.proGamesByScoringPeriod?.[period]?.[0]?.date]));
  const mine = data.teams?.find((t) => t.id === team);
  if (!mine?.roster) throw problem('team');
  const name = (t) => t?.name ?? ([t?.location, t?.nickname].filter(Boolean).join(' ') || 'your opponent');
  const current = data.schedule?.find((m) => m.matchupPeriodId === data.status?.currentMatchupPeriod && [m.home?.teamId, m.away?.teamId].includes(team));
  const points = (side) => side && { name: name(data.teams.find((t) => t.id === side.teamId)), points: side.totalPointsLive ?? side.totalPoints ?? 0, projected: side.totalProjectedPointsLive };
  const { rosterSettings = {}, acquisitionSettings = {} } = data.settings ?? {};
  const counts = Object.entries(rosterSettings.lineupSlotCounts ?? {}).map(([slot, count]) => [Number(slot), count]);
  return {
    league, team, period, kickoffs, season: data.seasonId ?? seasonOf(), member: mine.primaryOwner ?? mine.owners?.[0] ?? '', name: name(mine),
    teams: Object.fromEntries(data.teams.map((t) => [t.id, name(t)])),
    players: mine.roster.entries.map((e) => readPlayer(e, period, kickoffs, now)),
    slots: counts.filter(([slot, count]) => count > 0 && slot !== BENCH && slot !== RESERVE),
    size: counts.filter(([slot]) => slot !== RESERVE).reduce((sum, [, count]) => sum + count, 0),
    budget: Boolean(acquisitionSettings.isUsingAcquisitionBudget), minimumBid: acquisitionSettings.minimumBid ?? 0,
    keepsStars: rosterSettings.isUsingUndroppableList !== false,
    matchup: current && { us: points(current.home?.teamId === team ? current.home : current.away), them: points(current.home?.teamId === team ? current.away : current.home) },
  };
}

let schedule; // kickoff times, kept for the visit
export async function loadTeam() {
  const mine = account();
  if (!mine) throw problem('setup');
  const season = seasonOf();
  const [data, games] = await Promise.all([
    read({ op: 'league', season, league: mine.league }),
    schedule?.season === season ? schedule.games : read({ op: 'schedule', season }),
  ]);
  schedule = { season, games };
  return readTeam(data, games, mine);
}

const starters = (t) => t.players.filter((p) => p.slot !== BENCH && p.slot !== RESERVE);
const trouble = (p) => (HOLDS.includes(p.status) ? STATUS[p.status] : p.bye ? 'without a game this week' : '');
const points = (p) => p.projected.toFixed(1);

// The swaps worth making: first cover starters who won't play, then clear upgrades.
export function improve(team) {
  const bench = team.players.filter((p) => p.slot === BENCH && !p.locked && !trouble(p)).sort((a, b) => b.projected - a.projected);
  const changes = [];
  const put = (slot, out, floor) => {
    const at = bench.findIndex((p) => p.eligible.includes(slot) && p.projected >= floor);
    if (at >= 0) changes.push({ in: bench.splice(at, 1)[0], out, slot });
  };
  const open = starters(team).filter((p) => !p.locked);
  for (const p of open.filter(trouble)) put(p.slot, p, 0.1);
  for (const [slot, count] of team.slots) {
    for (let empty = count - team.players.filter((p) => p.slot === slot).length; empty > 0; empty--) put(slot, null, 0.1);
  }
  for (const p of open.filter((x) => !trouble(x)).sort((a, b) => a.projected - b.projected)) put(p.slot, p, p.projected + 2);
  return changes;
}

const changeLine = (c) => (c.out ? `Start ${c.in.name} (projected ${points(c.in)}) and bench ${c.out.name} (${trouble(c.out) || `projected ${points(c.out)}`})`
  : `Start ${c.in.name} (projected ${points(c.in)}) in your empty ${slotName(c.slot)} spot`);

// ---------- Matching names, which often come from speech

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}
export function matchPlayers(said, players) {
  const wanted = plain(said).replace(/^the /, '').replace(/ (defense|dst|d st)$/, '');
  if (wanted.length < 2) return [];
  const named = players.map((p) => ({ p, name: plain(p.name).replace(/ d st$/, '') }));
  const pick = (test) => named.filter(test).map((n) => n.p);
  const exact = pick((n) => n.name === wanted);
  if (exact.length) return exact;
  const words = wanted.split(' ');
  const partial = pick((n) => words.every((w) => n.name.split(' ').includes(w)));
  if (partial.length) return partial;
  if (wanted.length < 5) return [];
  return pick((n) => distance(n.name, wanted) <= 2 || (words.length === 1 && distance(n.name.split(' ').at(-1), wanted) <= 1));
}

// ---------- Understanding requests

const POLITE = /^(?:(?:hey |ok |okay )?talos,? )?(?:(?:please|can you|could you|will you|would you|go ahead and|i want to|i want you to|let's) )*/i;
const TRAILING = /(?:,? (?:please|this week|today|tonight|(?:in|into|on|to|from) my (?:fantasy )?(?:line-?up|team|roster)|(?:in|for) fantasy(?: football)?|at (?:flex|running back|receiver|tight end|quarterback)))*[.!?\s]*$/i;
const NOT_PLAYER = /\b(timer|music|song|playlist|video|quiz|game|games|following|task|list|note|reminder|computer|chromebook|app|briefing|minutes?|hours?|seconds?)\b/i;
const YES = /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|correct)(?:,? (?:please|do it|go ahead|make (?:it|the|that|those).*|confirm(?:ed)?))?|do it|go ahead|confirm(?:ed)?|make (?:the|that|those) (?:changes?|moves?|swaps?))[.!]*$/i;
const NO = /^(?:no|nope|nah|don'?t|do not|wait|not now|never ?mind)\b/i;

export function planFantasy(text, { pending = false, connected = false } = {}) {
  if (text.length > 160) return null;
  if (pending && YES.test(text.trim())) return { do: 'yes' };
  if (pending && NO.test(text.trim())) return { do: 'no' };
  const said = text.trim().replace(POLITE, '').replace(TRAILING, '');
  let m;
  if (/\b(?:check|review|fix|set|optimi[sz]e|look (?:at|over)|how(?:'?s| is| does)|improve)\b.*\bline-?up\b/i.test(text) || (/\bmy (?:fantasy )?players\b/i.test(text) && /\b(news|hurt|injur\w*|out|playing|update|status)\b/i.test(text)) || (connected && /^who should i (?:start|play)$/i.test(said))) return { do: 'check' };
  if (/\bmy (?:fantasy )?match-?up\b|\bmy fantasy (?:score|game|opponent)\b|\bwinning (?:in |my )*fantasy\b/i.test(text)) return { do: 'matchup' };
  if (/\bfree agents?\b|\bwaiver wire\b|\bon waivers\b/i.test(text) && !/\b(nfl news|signed|signing|nba|mlb|nhl|what is|what's a)\b/i.test(text)) return { do: 'agents', slot: POSITION_SLOTS.find(([words]) => words.test(text))?.[1] };
  if (/\b(?:who(?:'?s| is| are)|what(?:'?s| is)|show|list|read)\b.*\bmy (?:fantasy (?:team|football team|roster|bench|starters)|roster|bench|starters)\b/i.test(text)) return { do: 'roster' };
  if (!connected) return null;
  if ((m = said.match(/^(?:who )?should i (?:start|play),? (.+?),? or (.+)$/i))) return { do: 'compare', names: [m[1], m[2]] };

  const bid = Number(said.match(/\b(?:for|bid(?:ding)?(?: of)?) \$?(\d+)(?: dollars?| bucks?)?\b/i)?.[1] ?? NaN);
  const move = said.replace(/,? \b(?:with a |and )?(?:for|bid(?:ding)?(?: of)?) \$?\d+(?: dollars?| bucks?)?\b/i, '');
  const money = Number.isFinite(bid) ? { bid } : {};
  if ((m = move.match(/^(?:pick up|add|claim|grab|sign|get) (.+?),? (?:and |then )?(?:drop|cut|release)(?:ping)? (.+)$/i))) return { do: 'add', add: m[1], drop: m[2], ...money };
  if ((m = move.match(/^(?:drop|cut|release) (.+?),? (?:for|and (?:add|pick up|claim|grab|sign)) (.+)$/i))) return { do: 'add', add: m[2], drop: m[1], ...money };
  if ((m = move.match(/^(?:pick up|claim|sign) (.+)$/i)) || (/\bmy (?:fantasy )?(?:team|roster)\b/i.test(text) && (m = move.match(/^(?:add|grab|get) (.+)$/i)))) return { do: 'add', add: m[1], ...money, maybe: true };
  if (NOT_PLAYER.test(said)) return null;
  if ((m = said.match(/^(?:start|play|put in|sub in|use|put) (.+?) (?:over|instead of|in for|in place of|for|and (?:bench|sit)) (.+)$/i))) return { do: 'swap', in: m[1], out: m[2], maybe: true };
  if ((m = said.match(/^(?:bench|sit|replace|take out|sub out|swap out) (.+?) (?:for|with|and (?:start|play|put in)) (.+)$/i))) return { do: 'swap', in: m[2], out: m[1], maybe: true };
  if ((m = said.match(/^(?:swap|switch) (.+?) (?:and|with|for) (.+)$/i))) return { do: 'swap', in: m[1], out: m[2], either: true, maybe: true };
  if ((m = said.match(/^(?:start|play|put in) (.+)$/i)) && m[1].split(' ').length <= 4) return { do: 'swap', in: m[1], maybe: true };
  if ((m = said.match(/^(?:bench|sit) (.+)$/i)) && m[1].split(' ').length <= 4) return { do: 'swap', out: m[1], maybe: true };
  if ((m = said.match(/^drop (.+)$/i))) return { do: 'drop', drop: m[1], maybe: true };
  return null;
}

// ---------- Carrying them out

let waiting = null; // the move awaiting a yes
const LASTS = 120_000;
export const pending = () => Boolean(waiting && Date.now() - waiting.at < LASTS);
export const forgetMove = () => { waiting = null; };
export const connected = () => Boolean(account());

function propose(question, move) {
  waiting = { ...move, at: Date.now() };
  return `${question} Say yes to confirm.`;
}
const several = (found) => `Which one: ${found.slice(0, 4).map((p) => p.name).join(' or ')}?`;

// One player on the team, or a reply explaining why not. `null` means nobody matched.
function onTeam(said, team, among = team.players) {
  const found = matchPlayers(said, among);
  return found.length > 1 ? { reply: several(found) } : { player: found[0] ?? null };
}

function lineupMove(changes) {
  return { type: 'ROSTER', changes, items: changes.flatMap((c) => [{ playerId: c.in.id, from: c.in.slot, to: c.slot }, ...(c.out ? [{ playerId: c.out.id, from: c.slot, to: BENCH }] : [])]) };
}

function check(team) {
  const lines = [];
  for (const p of starters(team)) {
    const why = trouble(p);
    if (why) lines.push(`${p.name} is ${why}${p.locked ? ', but his game has started so he can\'t be moved' : ''}.`);
    else if (p.status === 'QUESTIONABLE' && !p.locked) lines.push(`${p.name} is questionable.`);
  }
  const changes = improve(team);
  const intro = lines.length ? lines.join(' ') : 'Everyone in your lineup is set to play.';
  if (!changes.length) return `${intro} I don't see a better option on your bench.`;
  return propose(`${intro} Here's what I'd change:\n\n${changes.map((c) => `- ${changeLine(c)}.`).join('\n')}\n\nShould I make ${changes.length > 1 ? 'these changes' : 'this change'}?`, lineupMove(changes));
}

function swap(plan, team) {
  const bench = team.players.filter((p) => p.slot === BENCH);
  const active = starters(team);
  let into = plan.in && onTeam(plan.in, team);
  let out = plan.out && onTeam(plan.out, team);
  if (plan.either && into.player && out.player && into.player.slot !== BENCH) [into, out] = [out, into];
  if (into?.reply || out?.reply) return into?.reply ?? out.reply;
  if ((into && !into.player) || (out && !out.player)) {
    if (!into?.player && !out?.player) return null; // probably not about fantasy at all
    return `I don't see ${into && !into.player ? plan.in : plan.out} on your team.`;
  }
  [into, out] = [into?.player, out?.player];
  if (into?.locked || out?.locked) return `${(into?.locked ? into : out).name}'s game has already started, so ESPN has locked him.`;
  if (into && active.includes(into)) return `${into.name} is already in your lineup.`;
  if (into?.slot === RESERVE) return `${into.name} is in your injured reserve spot. Move him to your bench in the ESPN app first.`;
  if (out && !active.includes(out)) return `${out.name} is already out of your lineup.`;
  if (!into) {
    into = bench.filter((p) => p.eligible.includes(out.slot) && !p.locked && !trouble(p)).sort((a, b) => b.projected - a.projected)[0];
    if (!into) return `You have nobody available on your bench who can take ${out.name}'s ${slotName(out.slot)} spot.`;
  }
  let slot = out?.slot;
  if (!out) {
    slot = team.slots.find(([s, count]) => into.eligible.includes(s) && team.players.filter((p) => p.slot === s).length < count)?.[0];
    if (slot === undefined) {
      out = active.filter((p) => into.eligible.includes(p.slot) && !p.locked).sort((a, b) => Boolean(trouble(b)) - Boolean(trouble(a)) || a.projected - b.projected)[0];
      if (!out) return `There's no spot open for ${into.name}. The players he could replace have already started.`;
      slot = out.slot;
    }
  }
  if (!into.eligible.includes(slot)) return `${into.name} can't play in ${out.name}'s ${slotName(slot)} spot.`;
  const warning = trouble(into) ? ` Careful: ${into.name} is ${trouble(into)}.` : into.status === 'QUESTIONABLE' ? ` Note that ${into.name} is questionable.` : '';
  const change = { in: into, out, slot };
  return propose(`${changeLine(change)}?${warning}`, lineupMove([change]));
}

const search = (team, name) => read({ op: 'players', league: team.league, season: team.season, period: team.period, name })
  .then((data) => (data.players ?? []).map((p) => readPlayer(p, team.period, team.kickoffs, Date.now())));

async function add(plan, team) {
  const name = plan.add.trim().replace(/^the /i, '').replace(/ (?:defen[sc]e|d\/?st)$/i, ''); // ESPN says "Bengals D/ST"
  let found = matchPlayers(name, await search(team, name));
  if (!found.length) found = matchPlayers(name, await search(team, name.split(/\s+/).at(-1)));
  if (!found.length) return plan.maybe ? null : `I can't find a player called ${plan.add.trim()}.`;
  if (found.length > 1) return several(found);
  const [player] = found;
  if (player.onTeam === team.team) return `${player.name} is already on your team.`;
  if (player.onTeam) return `${player.name} isn't available. He's on ${team.teams[player.onTeam] ?? 'another team'}.`;
  const items = [{ playerId: player.id, type: 'ADD' }];
  let drop;
  if (plan.drop) {
    const match = onTeam(plan.drop, team);
    if (match.reply) return match.reply;
    drop = match.player;
    if (!drop) return `I don't see ${plan.drop} on your team, so I haven't done anything.`;
    if (!drop.droppable && team.keepsStars) return `ESPN doesn't allow ${drop.name} to be dropped.`;
    if (drop.locked) return `${drop.name}'s game has already started, so ESPN has locked him.`;
    items.push({ playerId: drop.id, type: 'DROP' });
  } else if (team.players.filter((p) => p.slot !== RESERVE).length >= team.size) {
    return `${player.name} is available, but your roster is full. Tell me who to drop, like "Pick up ${player.name} and drop" followed by a name.`;
  }
  const waiver = player.availability === 'WAIVERS';
  const bid = waiver && team.budget ? Math.max(plan.bid ?? 0, team.minimumBid) : 0;
  const notes = [trouble(player) && `${player.name} is ${trouble(player)}.`, waiver && "He's on waivers, so ESPN will decide the claim later and you might not get him.", waiver && team.budget && plan.bid === undefined && 'To bid more, say the amount, like "for 10 dollars".'].filter(Boolean).join(' ');
  return propose(`${waiver ? 'Put in a claim for' : 'Pick up'} ${player.name}${bid || (waiver && team.budget) ? ` with a $${bid} bid` : ''}${drop ? ` and drop ${drop.name}` : ''}?${notes ? ` ${notes}` : ''}`,
    { type: waiver ? 'WAIVER' : 'FREEAGENT', items, bid, player, drop });
}

// Did the move really happen? Only ESPN's own copy of the team counts.
const landed = (move, team) => move.items.every((item) => {
  const player = team.players.find((p) => p.id === item.playerId);
  return move.type === 'ROSTER' ? player?.slot === item.to : item.type === 'ADD' ? player : !player;
});

async function carryOut(move) {
  const before = await loadTeam();
  const changed = move.items.some((item) => {
    const player = before.players.find((p) => p.id === item.playerId);
    return item.type === 'ADD' ? player : !player || player.locked || (move.type === 'ROSTER' && player.slot !== item.from);
  });
  if (changed) return 'Your team has changed or a game has started since I asked, so I haven\'t done anything. Ask me again.';
  let answer = null;
  try {
    answer = await send({ op: 'move', type: move.type, items: move.items, bid: move.bid, league: before.league, season: before.season, team: before.team, member: before.member, period: before.period });
  } catch { /* no answer doesn't mean it failed, so look at the team */ }
  if (answer && !answer.ok && answer.status > 0) {
    const reason = answer.data?.messages?.[0] ?? answer.data?.details?.[0]?.message;
    return `ESPN refused the move${typeof reason === 'string' ? `: ${reason.replace(/[<>*_`[\]]/g, '').slice(0, 200).replace(/\.*$/, '.')}` : '.'} Nothing was changed.`;
  }
  if (move.type === 'WAIVER') return answer?.ok ? `ESPN accepted your claim for ${move.player.name}. It'll be decided when waivers run.` : `I couldn't confirm that claim. Check the ESPN app before trying again.`;
  for (const wait of [300, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const after = await loadTeam().catch(() => null);
    if (after && landed(move, after)) {
      if (move.type === 'FREEAGENT') return `Done. ${move.player.name} is on your team${move.drop ? ` and ${move.drop.name} is off it` : ''}. ESPN shows the change.`;
      return `Done. ${move.changes.map((c) => c.in.name).join(' and ')} ${move.changes.length > 1 ? 'are' : 'is'} in your lineup, and ESPN shows the change.`;
    }
  }
  return "I sent that to ESPN, but your team doesn't show the change. Check the ESPN app before trying again.";
}

// Resolves to the reply, or null when the request turned out not to be about fantasy.
export async function runFantasy(plan) {
  const move = pending() ? waiting : null;
  waiting = null; // a move is offered once: anything but yes drops it
  try {
    if (plan.do === 'no') return "Okay, I won't change anything.";
    if (plan.do === 'yes') return await carryOut(move);
    const team = await loadTeam();
    if (plan.do === 'check') return check(team);
    if (plan.do === 'swap') return swap(plan, team);
    if (plan.do === 'add') return await add(plan, team);
    if (plan.do === 'drop') {
      const { player, reply } = onTeam(plan.drop, team);
      return reply ?? (player && `I only drop a player when picking up another. Say "Pick up", the new player's name, "and drop ${player.name}".`);
    }
    if (plan.do === 'compare') {
      const picks = plan.names.map((n) => onTeam(n, team));
      const ambiguous = picks.find((p) => p.reply);
      if (ambiguous) return ambiguous.reply;
      if (picks.some((p) => !p.player)) return null;
      const [best, other] = picks.map((p) => p.player).sort((a, b) => Boolean(trouble(a)) - Boolean(trouble(b)) || b.projected - a.projected);
      const line = (p) => `${p.name} is ${trouble(p) || `projected for ${points(p)} points`}${p.status === 'QUESTIONABLE' ? ' and questionable' : ''}`;
      return `I'd go with ${best.name}. ${line(best)}, and ${line(other)}, according to ESPN.`;
    }
    if (plan.do === 'matchup') {
      const { us, them } = team.matchup ?? {};
      if (!us) return "I don't see a matchup for your team this week.";
      if (!them) return `You have a bye in your league this week. ${us.name} has ${us.points.toFixed(1)} points.`;
      const [a, b] = [us.points.toFixed(1), them.points.toFixed(1)];
      const projected = us.projected && them.projected ? ` ESPN projects you to finish ${us.projected.toFixed(1)} to ${them.projected.toFixed(1)}.` : '';
      return `${us.points === them.points ? `You're tied with ${them.name}, ${a} to ${b}.` : us.points > them.points ? `You're ahead of ${them.name}, ${a} to ${b}.` : `You're behind ${them.name}, ${b} to ${a}.`}${projected}`;
    }
    if (plan.do === 'agents') {
      const slot = plan.slot ?? 23;
      const data = await read({ op: 'players', league: team.league, season: team.season, period: team.period, slot });
      const best = (data.players ?? []).map((p) => readPlayer(p, team.period, team.kickoffs, Date.now())).filter((p) => !trouble(p) && !p.locked).slice(0, 5);
      if (!best.length) return `I don't see any ${slotName(slot)} worth picking up who still has a game this week.`;
      return `Best available ${slot === 23 ? 'running backs, receivers and tight ends' : `${slotName(slot)} options`} by ESPN's projection this week:\n\n${best.map((p) => `- ${p.name}, ${points(p)}${p.availability === 'WAIVERS' ? ' (on waivers)' : ''}`).join('\n')}\n\nTo get one, say "Pick up" his name "and drop" someone.`;
    }
    const names = (list) => list.map((p) => p.name).join(', ') || 'nobody';
    return `Starting for ${team.name}: ${names(starters(team))}. On your bench: ${names(team.players.filter((p) => p.slot === BENCH))}.`;
  } catch (error) {
    if (error instanceof FantasyError) return plan.maybe && error.message === PROBLEMS.setup ? null : error.message;
    throw error;
  }
}

export async function testLink() {
  const team = await loadTeam();
  return `Connected to ${team.name}, ${team.players.length} players.`;
}

// Speaks up when a starter who can still be replaced is ruled out.
export function watchTeam(announce) {
  const look = async () => {
    if (!connected()) return;
    try {
      const team = await loadTeam();
      const saved = await get('fantasyWarned');
      const warned = saved?.period === team.period ? saved.ids : [];
      const fresh = starters(team).filter((p) => !p.locked && HOLDS.includes(p.status) && !warned.includes(p.id));
      if (!fresh.length) return;
      await set('fantasyWarned', { period: team.period, ids: [...warned, ...fresh.map((p) => p.id)] });
      announce(fresh.map((p) => `Fantasy alert: ${p.name} is ${STATUS[p.status]}, and he's in your lineup. Say "Check my lineup" for a replacement.`));
    } catch { /* try again next time */ }
  };
  setTimeout(look, 5000);
  setInterval(look, 600_000);
}
