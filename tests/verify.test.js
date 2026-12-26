import test from 'node:test';
import assert from 'node:assert/strict';
import { route, claimsScore, scorePairs } from '../js/ai/verify.js';
import { readGames, pickGames, favorite, describeGame, planScores } from '../js/tools/scores.js';

test('routes live questions to a lookup and leaves the rest alone', () => {
  const cases = {
    scores: ['What was the latest NFL game score?', 'who won the Bengals game', "what's the latest on tonight's game?", 'Did the Colts win last night', 'When do the Bengals play next?', 'nba scores'],
    live: ['top news today', "what's the weather", 'Who is injured on the Bengals this week?', 'current price of bitcoin', 'Latest iPhone release date', 'Search the web for pasta recipes'],
    open: ['Set a 25 minute focus timer', 'Quiz me on photosynthesis', 'Explain how interceptions work', 'Remind me to watch the game tonight', 'Give me my daily briefing', 'Hello', 'Remember that I follow the Bengals'],
  };
  for (const [kind, texts] of Object.entries(cases)) for (const text of texts) assert.equal(route(text), kind, text);
  assert.equal(route('what about the Bears?', 'scores'), 'scores');
  assert.equal(route('are you sure?', 'live'), 'live');
});

test('spots score claims', () => {
  assert.deepEqual(scorePairs('beat them 28\u201117 and 20 to 13'), ['17-28', '13-20']);
  assert.ok(claimsScore('Cincinnati Bengals defeating the Indianapolis Colts 28\u201117'));
  assert.ok(!claimsScore('Meet from 10-12 on 2026-12-26.'));
});

test('unplayed games never carry a score', () => {
  const event = { date: '2026-12-26T21:30Z', status: { type: { state: 'pre' } }, competitions: [{ competitors: [{ homeAway: 'home', score: '0', team: { displayName: 'Indianapolis Colts' } }, { homeAway: 'away', score: '0', team: { displayName: 'Cincinnati Bengals' } }] }] };
  const games = readGames({ events: [event] });
  assert.doesNotMatch(describeGame(games[0]), /\b0\b/);
  assert.equal(pickGames(games, { when: 'recent' }, new Date('2026-12-26T06:00Z')).length, 0);
  assert.deepEqual(favorite({ home: { close: { odds: '+337' } }, away: { close: { odds: '-430' } } }), { side: 'away', percent: 78 });
  assert.equal(favorite(undefined), null);
});

test('only the provider record proves a search', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  const { readExecuted, keepRealLinks, Gate } = await import('../js/ai/search.js');
  assert.equal(readExecuted(undefined).searched, false);
  assert.equal(readExecuted([{ type: 'browser_search', arguments: '{}' }]).searched, false);
  const { searched, sources } = readExecuted([{ type: 'browser_search', arguments: '{}', output: 'Title https://a.com/x text' }]);
  assert.ok(searched && sources.has('https://a.com/x'));
  assert.equal(keepRealLinks('See [A](https://a.com/x) and [B](https://b.com).', sources), 'See [A](https://a.com/x) and B.');

  const out = [];
  const gate = new Gate((text) => out.push(text), (text) => keepRealLinks(text, sources));
  for (const c of 'Rates held. See [B. Co](https://b.com). Sources matter.\nSources: [Z](https://z.com). More.') gate.push(c);
  assert.equal(out.length, 0, 'silent until a search is proven');
  gate.prove();
  assert.equal(gate.end().trim(), 'Rates held. See B. Co. Sources matter.');
});

test('plain score questions need no AI; unclear ones do', () => {
  const now = new Date(2026, 11, 26, 12);
  assert.deepEqual(planScores('What was the latest NFL score?', now), { league: 'nfl', team: undefined, when: 'recent' });
  assert.deepEqual(planScores('Did the Bengals win?', now), { league: 'nfl', team: 'bengals', when: 'recent' });
  assert.equal(planScores('When do the Lakers play next?', now).when, 'upcoming');
  assert.equal(planScores('Who won in the NBA last night?', now).date, '2026-12-25');
  for (const text of ['Did the Giants win?', 'Did the Bengals beat the Colts?', 'Who won Super Bowl 50?', 'How many games have the Bengals won?', 'Did the Bengals win on Sunday?', 'Will the Bengals win tonight?']) assert.equal(planScores(text, now), null, text);
});
