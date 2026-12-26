import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { planLive, whatsNew, baseline, describeLive, readGame } = await import('../js/tools/live.js');

const game = (league, [away, home], period, clock, extra = {}) => ({
  league, date: 0, state: 'live', pause: '', detail: '', lastPlay: '', scoring: [], period, clock,
  away: { id: '4', name: 'Bengals', abbr: 'CIN', score: away }, home: { id: '11', name: 'Colts', abbr: 'IND', score: home }, ...extra,
});
const td = { id: 'a', team: '4', type: 'Touchdown', text: 'Chase Brown 3 yard rush' };

test('recognizes follow, status and stop requests, and nothing else', () => {
  for (const q of ['Follow the Bengals game', 'keep me updated on the Lakers', 'Give me live updates on the Bengals', 'Track the Colts']) assert.equal(planLive(q), 'follow', q);
  for (const q of ["What's happening in the Bengals game?", "How's the Lakers game going?"]) assert.equal(planLive(q), 'status', q);
  for (const q of ['Stop following', 'stop the live updates', 'Stop watching the game']) assert.equal(planLive(q, true), 'stop', q);
  for (const q of ['Track my package', 'I follow the Bengals', 'Remember that I follow the Bengals', 'Follow up on my email', 'Did the Bengals win?', "What's the score?", 'How do I update my Chromebook?', "What's happening in the world?"]) assert.equal(planLive(q), null, q);
  assert.equal(planLive("What's the score?", true), 'status');
  assert.equal(planLive("What's the Lakers score?", true), null);
});

test('announces each football score once, and period ends in order', () => {
  const start = baseline(game('nfl', [0, 0], 1, '9:00'));
  const scored = game('nfl', [6, 0], 1, '8:00', { scoring: [td] });
  const first = whatsNew(scored, start);
  assert.deepEqual(first.lines, ['Touchdown, Bengals. Chase Brown 3 yard rush. The Bengals lead the Colts 6-0 with 8:00 left in the first quarter.']);
  assert.deepEqual(whatsNew(scored, first.said).lines, []);
  assert.deepEqual(whatsNew({ ...scored, away: { ...scored.away, score: 7 } }, first.said).lines, []); // extra point
  const half = game('nfl', [7, 0], 2, '0:00', { pause: 'half', scoring: [td] });
  assert.deepEqual(whatsNew(half, { ...first.said, said: [7, 0], ended: 1 }).lines, ['Halftime. The Bengals lead the Colts 7-0.']);
  const late = whatsNew(game('nfl', [7, 0], 2, '14:30', { scoring: [td] }), start).lines;
  assert.equal(late[0], 'End of the first quarter.');
  assert.match(late[1], /^Touchdown/);
  assert.deepEqual(whatsNew({ ...scored, state: 'final' }, first.said).lines, ['Final: the Bengals beat the Colts 6-0.']);
});

test('reports a score that is never listed or is taken back', () => {
  let said = baseline(game('nfl', [7, 0], 1, '8:00'));
  const lines = [];
  for (let i = 0; i < 4; i++) { const r = whatsNew(game('nfl', [0, 0], 1, '7:30'), said); said = r.said; lines.push(...r.lines); }
  assert.deepEqual(lines, ["The score was corrected. It's tied 0-0 with 7:30 left in the first quarter."]);
});

test('keeps basketball to lead changes, quarter ends and close finishes', () => {
  let said = baseline(game('nba', [10, 8], 1, '6:00'));
  const next = (score, period, clock, now, extra) => { const r = whatsNew(game('nba', score, period, clock, extra), said, now); said = r.said; return r.lines; };
  assert.deepEqual(next([12, 8], 1, '5:40', 1e6), []);
  assert.match(next([12, 13], 1, '5:00', 1e6)[0], /^Lead change\. The Colts lead the Bengals 13-12/);
  assert.deepEqual(next([15, 13], 1, '4:40', 1e6 + 20_000), []); // too soon after the last one
  assert.match(next([98, 97], 4, '45.2', 2e6).join(' '), /Close finish\. The Bengals lead the Colts 98-97 with 46 seconds left/);
});

test('reads and words the ESPN game feed', () => {
  const feed = { drives: { current: { plays: [{ text: '(9:10) No Huddle-Shotgun #9 J.Burrow pass complete to #1 J.Chase for 12 yds' }] } }, header: { competitions: [{ date: '2026-12-26T21:30Z',
    status: { period: 3, displayClock: '9:10', type: { state: 'in', name: 'STATUS_IN_PROGRESS' } },
    competitors: [['home', 'Colts', '11', '10'], ['away', 'Bengals', '4', '14']].map(([homeAway, name, id, score]) => ({ homeAway, score, team: { id, name } })) }] } };
  assert.equal(describeLive(readGame(feed, 'nfl')), 'The Bengals lead the Colts 14-10 with 9:10 left in the third quarter. Last play: J.Burrow pass complete to J.Chase for 12 yard.'.replace('12 yard.', '12 yards.'));
});
