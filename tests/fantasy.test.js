import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const saved = JSON.stringify({ fantasyTeam: 'https://fantasy.espn.com/football/team?leagueId=77&teamId=3&seasonId=2026' });
globalThis.localStorage = { getItem: () => saved, setItem() {} };
const { planFantasy, runFantasy, readTeam, improve, matchPlayers, parseTeamLink, pending, ADD_ON } = await import('../js/tools/fantasy.js');
const data = createRequire(import.meta.url)('./fantasy-data.cjs');

const LATER = Date.now() + 3600_000;
let league, moves, refuse, apply;
function reset() { league = data.league(); moves = []; refuse = null; apply = true; }
globalThis.chrome = { runtime: { sendMessage(id, m, reply) {
  assert.equal(id, ADD_ON);
  if (m.op === 'league') return reply({ ok: true, status: 200, data: structuredClone(league) });
  if (m.op === 'schedule') return reply({ ok: true, status: 200, data: data.schedule(LATER) });
  if (m.op === 'players') return reply({ ok: true, status: 200, data: { players: data.freeAgents().filter((p) => !m.name || p.player.fullName.toLowerCase().includes(m.name.toLowerCase())) } });
  moves.push(m);
  if (refuse) return reply({ ok: false, status: 409, data: { messages: [refuse] } });
  const { entries } = league.teams[1].roster;
  if (apply && m.type === 'ROSTER') for (const i of m.items) entries.find((e) => e.playerId === i.playerId).lineupSlotId = i.to;
  if (apply && m.type === 'FREEAGENT') for (const i of m.items) {
    if (i.type === 'DROP') entries.splice(entries.findIndex((e) => e.playerId === i.playerId), 1);
    else entries.push({ playerId: i.playerId, lineupSlotId: 20, playerPoolEntry: data.freeAgents().find((p) => p.id === i.playerId) });
  }
  reply({ ok: true, status: 200, data: {} });
} } };
const say = async (text) => { const plan = planFantasy(text, { pending: pending(), connected: true }); return plan && runFantasy(plan); };

test('reads team links and only its own kind of request', () => {
  assert.deepEqual(parseTeamLink('https://fantasy.espn.com/football/team?leagueId=77&teamId=3'), { league: 77, team: 3 });
  assert.equal(parseTeamLink('https://fantasy.espn.com/football/league?leagueId=77'), null);
  for (const [q, what] of [['Check my lineup', 'check'], ["How's my matchup?", 'matchup'], ['Who are the best free agent running backs?', 'agents'], ['Should I start Hall or Evans?', 'compare'],
    ['Start Breece Hall over Tee Higgins', 'swap'], ['Can you bench Chase Brown for Breece Hall?', 'swap'], ['Pick up Samaje Perine and drop Chase Brown', 'add'], ["Who's on my fantasy team?", 'roster']]) assert.equal(planFantasy(q, { connected: true })?.do, what, q);
  for (const q of ['Start a timer for 5 minutes', 'Play some music', 'Add milk to my list', 'Remind me to pick up milk', 'Yes', 'Did the Bengals win?', 'Start following the Bengals game', 'Drop']) assert.equal(planFantasy(q, { connected: true }), null, q);
  assert.equal(planFantasy('Pick up milk and drop it off', { connected: false }), null);
  assert.deepEqual(planFantasy('Pick up Tony Pollard and drop Tee Higgins for $12', { connected: true }), { do: 'add', add: 'Tony Pollard', drop: 'Tee Higgins', bid: 12 });
});

test('matches names as speech recognition hears them', () => {
  const players = readTeam(data.league(), data.schedule(LATER), { league: 77, team: 3 }).players;
  const names = (said) => matchPlayers(said, players).map((p) => p.name);
  assert.deepEqual(names('jamar chase'), ["Ja'Marr Chase"]);
  assert.deepEqual(names('Higgins'), ['Tee Higgins']);
  assert.deepEqual(names('mike'), ['Mike Evans', 'Mike Gesicki']);
  assert.deepEqual(names('Patrick Mahomes'), []);
});

test('replaces starters who are out, and never suggests one who cannot play', () => {
  const team = readTeam(data.league(), data.schedule(LATER), { league: 77, team: 3 });
  assert.deepEqual(improve(team).map((c) => [c.in.name, c.out.name]), [['Breece Hall', 'Chase Brown']]);
  const started = readTeam(data.league(), data.schedule(Date.now() - 1000), { league: 77, team: 3 });
  assert.deepEqual(improve(started), []);
});

test('changes nothing without a yes, then confirms from the team itself', async () => {
  reset();
  assert.match(await say('Check my lineup'), /Chase Brown is out\..*Start Breece Hall .* and bench Chase Brown \(out\).*Say yes/s);
  assert.equal(moves.length, 0);
  assert.match(await say('No'), /won't change/);
  assert.equal(await say('Yes'), null);
  await say('Check my lineup');
  assert.equal(await say('yes'), 'Done. Breece Hall is in your lineup, and ESPN shows the change.');
  assert.deepEqual(moves[0].items, [{ playerId: 5, from: 20, to: 2 }, { playerId: 2, from: 2, to: 20 }]);
  assert.equal(await say('yes'), null); // one yes, one move
});

test('adds and drops, with the rules for waivers, taken and protected players', async () => {
  reset();
  assert.match(await say('Pick up Perine and drop Chase Brown'), /^Pick up Samaje Perine and drop Chase Brown\? Say yes/);
  assert.match(await say('Do it'), /^Done\. Samaje Perine is on your team and Chase Brown is off it/);
  assert.match(await say('Pick up Chuba Hubbard and drop Tee Higgins'), /on Touchdown Town/);
  assert.match(await say('Pick up Tony Pollard and drop Jamar Chase'), /doesn't allow Ja'Marr Chase/);
  assert.match(await say('Pick up Tony Pollard'), /roster is full/);
  assert.match(await say('Pick up Tony Pollard and drop Tee Higgins for 12 dollars'), /claim for Tony Pollard with a \$12 bid and drop Tee Higgins/);
  await say('yes');
  assert.deepEqual([moves.at(-1).type, moves.at(-1).bid], ['WAIVER', 12]);
  assert.equal(await say('Pick up the dry cleaning'), null);
});

test('never claims a move worked when it did not', async () => {
  reset();
  refuse = 'Player is locked';
  await say('Start Breece Hall over Chase Brown');
  assert.equal(await say('yes'), 'ESPN refused the move: Player is locked. Nothing was changed.');
  refuse = null; apply = false;
  await say('Start Breece Hall over Chase Brown');
  assert.match(await say('yes'), /doesn't show the change/);
  await say('Start Breece Hall over Chase Brown');
  league.teams[1].roster.entries[4].playerPoolEntry.lineupLocked = true;
  const count = moves.length;
  assert.match(await say('yes'), /haven't done anything/);
  assert.equal(moves.length, count);
});

test('answers from ESPN numbers', async () => {
  reset();
  assert.equal(await say("How's my matchup?"), "You're behind Touchdown Town, 90.3 to 81.5. ESPN projects you to finish 120.0 to 110.0.");
  assert.match(await say('Should I start Breece Hall or Chase Brown?'), /^I'd go with Breece Hall/);
  assert.match(await say('Best free agent running backs'), /- Tony Pollard, 22\.0 \(on waivers\)/);
});

test('the relay needs the password, sticks to one team, and only makes known moves', async () => {
  const { default: relay } = await import('../relay/fantasy.js');
  const env = { PASSWORD: 'p'.repeat(40), ESPN_S2: 's'.repeat(120), SWID: '11111111-2222-3333-4444-555555555555', TEAM_LINK: 'https://fantasy.espn.com/football/team?leagueId=77&teamId=3' };
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, options) => { sent.push({ url, ...options }); return Response.json({}); };
  try {
    const ask = async (message, password = env.PASSWORD, vars = env) => {
      const response = await relay.fetch(new Request('https://relay.test/', { method: 'POST', headers: { Authorization: `Bearer ${password}` }, body: JSON.stringify(message) }), vars);
      return response.status;
    };
    const move = { op: 'move', season: 2026, league: 77, team: 3, member: 'someone else', period: 16, type: 'ROSTER', items: [{ playerId: 5, from: 20, to: 2 }] };
    assert.equal(await ask(move, 'wrong'), 403);
    assert.equal(await ask(move, '', { ...env, PASSWORD: '' }), 500);
    assert.equal(await ask({ ...move, league: 78 }), 400);
    assert.equal(await ask({ ...move, team: 4 }), 400);
    assert.equal(await ask({ ...move, type: 'TRADE' }), 400);
    assert.equal(await ask({ ...move, op: 'trade' }), 400);
    assert.equal(await ask(move, env.PASSWORD, { ...env, ESPN_S2: 'short' }), 500);
    assert.equal(sent.length, 0);
    assert.equal(await ask(move), 200);
    assert.equal(sent[0].url, 'https://lm-api-writes.fantasy.espn.com/apis/v3/games/ffl/seasons/2026/segments/0/leagues/77/transactions/');
    assert.equal(sent[0].headers.Cookie, `espn_s2=${env.ESPN_S2}; SWID={${env.SWID}}`);
    assert.equal(JSON.parse(sent[0].body).memberId, `{${env.SWID}}`);
    assert.equal(await ask({ op: 'players', season: 2026, league: 77, period: 16, name: 'José' }), 200);
    assert.match(sent[1].headers['X-Fantasy-Filter'], /Jos\\u00e9/);
  } finally { globalThis.fetch = real; }
});

test('the add-on keeps its fixed ID and matches the download', () => {
  const manifest = readFileSync('extension/manifest.json');
  const hash = createHash('sha256').update(Buffer.from(JSON.parse(manifest).key, 'base64')).digest('hex').slice(0, 32);
  assert.equal([...hash].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join(''), ADD_ON);
  const zip = readFileSync('talos-espn.zip');
  for (const file of ['manifest.json', 'background.js']) assert.ok(zip.includes(readFileSync(`extension/${file}`)), `run npm run pack: ${file}`);
});
