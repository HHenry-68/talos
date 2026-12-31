import test from 'node:test';
import assert from 'node:assert/strict';
import { planPictures, sameName, names, readEspn } from '../js/tools/pictures.js';
import { wantsChart, readSchedule, readBank, numberIn, chartFrom, givenChart, describeChart, number, digest } from '../js/tools/charts.js';
import { ticks } from '../js/ui/cards.js';

test('knows when pictures are wanted, and of what', () => {
  const cases = {
    'Show me pictures of Joe Burrow': 'Joe Burrow', 'hey Talos, can you show me some photos of the Eiffel Tower please?': 'Eiffel Tower',
    'pictures of red pandas': 'red pandas', 'show me a picture of a bengal tiger.': 'bengal tiger', 'Show me bengal tiger pictures': 'bengal tiger',
    'What does a narwhal look like?': 'narwhal', 'find an image of Mount Everest': 'Mount Everest', 'can you show me what a quokka looks like': 'quokka',
  };
  for (const [said, subject] of Object.entries(cases)) assert.equal(planPictures(said)?.subject, subject, said);
  for (const said of ['show me the score', 'show me my notes', 'what does it look like', 'describe the picture of health', 'who won best picture', 'more', 'draw me a dragon', 'What does the weather look like?']) assert.equal(planPictures(said), null, said);
});

test('matches people by name, allowing a small slip in the first name', () => {
  for (const [a, b] of [['Jeremiyah Love', 'jeremiah love'], ["Ja'Marr Chase", 'jamar chase'], ['José Ramírez', 'jose ramirez'], ['Joe Burrow', 'joe burrow']]) assert.ok(sameName(a, b), `${a} / ${b}`);
  for (const [a, b] of [['Jordan Love', 'jeremiyah love'], ['Joe Burrow', 'Jon Burrow'], ['Chase Brown', 'jamar chase'], ['Colston Loveland', 'jeremiah love'], ['Love', 'Dove']]) assert.ok(!sameName(a, b), `${a} / ${b}`);
  assert.ok(names('Two Red Panda Cubs', 'red pandas'));
  assert.ok(!names('USS Jeremiah O\'Brien, a ship visitors love', 'jeremiyah love'));
});

test('takes only photos labelled with the athlete from ESPN', () => {
  const photo = (name, id) => ({ name: `${name} [600x400]`, url: `https://a.espncdn.com/photo/2026/0907/${id}_600x400_3-2.jpg` });
  const stories = { type: 'article', contents: [{ link: { web: 'https://www.espn.com/nfl/story/_/id/1' }, images: [photo('Jeremiyah Love', 'r1'), photo('Caleb Williams', 'r2')] }, { images: [photo('Jeremiyah Love', 'r1'), photo('Jeremiyah Love for FvF', 'r3'), { name: 'Jeremiyah Love', url: 'https://evil.example/photo/2026/1/r9_1.jpg' }] }] };
  const player = { type: 'player', contents: [{ displayName: 'Jeremiyah Love', subtitle: 'Arizona Cardinals', image: { default: 'https://a.espncdn.com/i/headshots/nfl/players/full/4870808.png' }, link: { web: 'https://www.espn.com/nfl/player/_/id/4870808' } }] };
  const found = readEspn({ results: [player, stories] }, 'jeremiyah love');
  assert.deepEqual(found.pictures.map((p) => p.src.match(/r\d|headshots/)[0]), ['r1', 'r3', 'headshots']);
  assert.deepEqual(readEspn({ results: [stories] }, 'jeremiah love'), { name: 'Jeremiyah Love', pictures: [] }, 'a misspelling points to the right name');
  assert.deepEqual(readEspn({ results: [stories] }, 'red panda'), { name: null, pictures: [] });
});

test('knows when a graph is wanted', () => {
  for (const said of ['Graph the population of Japan', 'make a bar chart of Super Bowl wins by team', 'Can you make me a graph of the Bengals points this season?', 'show me a line graph of US inflation', 'a chart of the tallest buildings', 'chart 5, 7 and 9', 'plot US GDP since 1990', 'I want you to make a graph of that']) assert.ok(wantsChart(said), said);
  for (const said of ['Show me the Bengals depth chart', 'what is the plot of Inception', 'plot twist ideas', 'what does this graph mean?', 'explain bar charts', 'show me the plot of Dune', 'who tops the music charts']) assert.ok(!wantsChart(said), said);
});

const game = (week, me, them, done = true) => ({ date: `2026-10-0${week}T17:00Z`, week: { number: week }, competitions: [{ status: { type: { completed: done } }, competitors: [
  { homeAway: 'away', team: { id: '9', shortDisplayName: 'Ravens' }, score: { value: them } }, { homeAway: 'home', team: { id: '4', shortDisplayName: 'Bengals' }, score: { value: me } }] }] });

test('reads game points from ESPN, finished games only', () => {
  const feed = { team: { id: '4' }, events: [game(1, 33, 27), game(2, 20, 6), game(3, 0, 0, false)] };
  assert.deepEqual(readSchedule(feed).map((g) => [g.week, g.value, g.against]), [[1, 33, 'vs Ravens'], [2, 20, 'vs Ravens']]);
  assert.deepEqual(readSchedule(feed, 'allowed').map((g) => g.value), [27, 6]);
});

const bank = (rows) => [{}, rows.map(([code, date, value]) => ({ country: { value: code }, countryiso3code: code, date, value }))];
test('turns World Bank rows into lines or a fair bar comparison', () => {
  const lines = readBank(bank([['JPN', '2003', 3], ['JPN', '2001', 1], ['JPN', '2002', null], ['DEU', '2001', 5], ['DEU', '2002', 6], ['DEU', '2003', 7]]), ['x', 'Pop'], { title: 'T' });
  assert.deepEqual([lines.kind, lines.labels, lines.series[0].values], ['line', ['2001', '2002', '2003'], [1, null, 3]]);
  const bars = readBank(bank([['A', '2024', 9], ['A', '2023', 1], ['B', '2023', 2], ['C', '2023', 3], ['D', '2023', 4]]), ['x', 'Pop'], { title: 'T' });
  assert.deepEqual([bars.kind, bars.title, bars.labels, bars.series[0].values], ['bar', 'T (2023)', ['D', 'C', 'B', 'A'], [4, 3, 2, 1]], 'one year that every country has');
});

test('reads numbers out of table cells, and nothing else', () => {
  const cases = { '1,234': 1234, '$1.5 million': 1500000, '−3.2%': -3.2, '828 m': 828, '6': 6, '.750': 0.75, '1,234 (2020)': 1234, '27–24': null, '12 March 2020': null, March: null, '': null, '5 June': null, '—': null, '3-1': null };
  for (const [cell, want] of Object.entries(cases)) assert.equal(numberIn(cell), want, cell);
});

const wins = { page: 'Super Bowl wins', about: 'By team', headers: ['Team', 'Wins', 'Note'], numeric: [false, true, false],
  rows: [['Bengals', '0', ''], ['Steelers', '6', ''], ['Bears', '1', ''], ['Total', '60', '']] };
test('charts exactly the table values, whatever the AI says', () => {
  const chart = chartFrom([wins], { table: 0, label_column: 0, value_columns: [1, 2, 9] }, 'Wins');
  assert.deepEqual([chart.kind, chart.labels, chart.series], ['bar', ['Steelers', 'Bears', 'Bengals'], [{ name: 'Wins', values: [6, 1, 0] }]]);
  assert.match(chart.source.url, /wiki\/Super_Bowl_wins$/);
  assert.match(describeChart(chart), /Steelers is highest at 6, and Bengals is lowest at 0\. The numbers are from Wikipedia, "Super Bowl wins"/);
  for (const bad of [{ table: -1, label_column: 0, value_columns: [1] }, { table: 0, label_column: 0, value_columns: [2] }, { table: 0, label_column: 7, value_columns: [1] }]) assert.throws(() => chartFrom([wins], bad, 'x'));
  const part = chartFrom([wins], { table: 0, label_column: 0, value_columns: [1], limit: 2 }, 'Wins');
  assert.match(describeChart(part), /Steelers is first at 6, then Bears at 1\. Showing 2 of 3\./);
  assert.match(digest([wins]), /0 Team \| 1# Wins \| 2 Note/);
});

test('sorts years into a line', () => {
  const t = { page: 'P', headers: ['Year', 'N'], numeric: [true, true], rows: [['2003', '3'], ['2001', '1'], ['2002', '2']] };
  const chart = chartFrom([t], { table: 0, label_column: 0, value_columns: [1] }, 'N');
  assert.deepEqual([chart.kind, chart.labels, chart.series[0].values], ['line', ['2001', '2002', '2003'], [1, 2, 3]]);
});

test('graphs only numbers the user typed', () => {
  const said = 'Graph my scores: math 90, art 1,250 and gym 85.5';
  assert.deepEqual(givenChart({ title: 'T', labels: ['Math', 'Art', 'Gym'], values: [90, 1250, 85.5] }, said).series[0].values, [90, 1250, 85.5]);
  assert.throws(() => givenChart({ title: 'T', labels: ['Math', 'Art'], values: [90, 91] }, said));
  assert.throws(() => givenChart({ title: 'T', labels: ['a', 'b'], values: [90, 90] }, said));
});

test('words numbers for the ear and for axes', () => {
  assert.equal(number(331_900_000), '331.9 million');
  assert.equal(number(27_720_700_000_000, { prefix: '$' }), '$27.72 trillion');
  assert.equal(number(12_500, { short: true }), '12.5K');
  assert.equal(number(-3.2, { suffix: '%' }), '-3.2%');
  assert.deepEqual(ticks(0, 41, 4), [0, 20, 40, 60]);
  assert.deepEqual(ticks(3, 3).length > 1, true);
});
