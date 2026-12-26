import test from 'node:test';
import assert from 'node:assert/strict';
import { planNews, pickNews, describeNews, bleacher } from '../js/tools/news.js';
import { parseFeed } from '../js/tools/feed.js';

const now = Date.parse('2026-12-26T20:00Z');

test('recognizes requests for sports news only', () => {
  assert.equal(planNews("What's the latest on the Bengals?").team, 'bengals');
  assert.deepEqual(planNews('Any NBA news?').leagues, ['nba']);
  assert.equal(planNews('sports headlines').label, 'sports news');
  for (const text of ['Any news today?', 'What was the latest NFL score?', 'Who is injured on the Bengals?', 'Did the Bengals win?', 'Remind me to read NFL news', "What's the latest on tonight's game?"]) assert.equal(planNews(text), null, text);
});

test('reads the feed and leaves out unusable stories', () => {
  const item = (title, extra = '', link = 'https://bleacherreport.com/a', date = 'Sat, 26 Dec 2026 19:00:00 +0000') => `<item><title>${title}</title><description><![CDATA[Some <b>text</b>]]></description><pubDate>${date}</pubDate><link>${link}</link><category>NFL</category>${extra}</item>`;
  const stories = parseFeed([item('Jets&#39; Star &amp; Co'), item('No', '<category>No Syndication</category>'), item('Bad', '', 'https://evil.example/'), item('Old', '', undefined, 'Sat, 05 Dec 2026 19:00:00 +0000')].join(''), now);
  assert.deepEqual(stories, [{ title: "Jets' Star & Co", summary: 'Some text', url: 'https://bleacherreport.com/a', at: Date.parse('2026-12-26T19:00Z'), leagues: ['nfl'] }]);
});

test('mixes outlets, drops repeats, credits each story', () => {
  const s = (source, title, hours, leagues = ['nfl']) => ({ source, title, summary: '', url: source === 'ESPN' ? 'https://www.espn.com/x' : 'https://bleacherreport.com/x', at: now - hours * 36e5, leagues });
  const picked = pickNews([
    s('Bleacher Report', 'David Bailey Hyped by Jevon Kearse as Jets Star Attempts to Break Rookie Sack Record', 1),
    s('ESPN', "Jevon Kearse rooting for Jets' David Bailey to break his rookie sack record", 2),
    s('ESPN', 'Steelers rule out Freiermuth', 3), s('ESPN', 'Lakers win', 1, ['nba']), s('ESPN', 'Ancient', 90),
  ], { leagues: ['nfl'] }, now);
  assert.deepEqual(picked.map((p) => p.title.split(' ')[0]), ['David', 'Steelers']);
  assert.match(describeNews(picked, { label: 'NFL news' }, now), /- Bleacher Report, 1 hour ago: David.*\n- ESPN, 3 hours ago: Steelers rule out Freiermuth\./);
});

test('prefers the live relay and falls back to the saved copy', async (t) => {
  const item = '<item><title>Live story</title><pubDate>' + new Date().toUTCString() + '</pubDate><link>https://bleacherreport.com/a</link><category>NFL</category></item>';
  let relayUp = true;
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).startsWith('https://relay.test')
    ? new Response(relayUp ? item : 'down', { status: relayUp ? 200 : 502 })
    : Response.json({ stories: [{ title: 'Saved story', url: 'https://bleacherreport.com/b', at: Date.now(), leagues: ['nfl'] }] })));
  const title = async (...args) => (await bleacher(undefined, ...args))[0].title;
  assert.equal(await title(true, 'https://relay.test/'), 'Live story');
  assert.equal(await title(false, 'https://relay.test/'), 'Saved story');
  relayUp = false;
  assert.equal(await title(true, 'https://relay.test/'), 'Saved story');
});
