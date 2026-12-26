// Saves recent Bleacher Report headlines as JSON. Browsers can't read the feed directly (no CORS header),
// so .github/workflows/headlines.yml runs this and publishes the result on the `headlines` branch.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const FEED = 'https://feeds.bleacherreport.com/articles';
const LEAGUES = {
  NFL: 'nfl', NBA: 'nba', WNBA: 'wnba', MLB: 'mlb', NHL: 'nhl', MLS: 'mls', 'College Football': 'college-football',
  "College Basketball (Men's)": 'mens-college-basketball', 'World Football': 'premier-league',
};
const DAYS = 7;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const plain = (xml) => xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => (name ? NAMED[name] ?? all : String.fromCodePoint(Number(dec ?? `0x${hex}`))))
  .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

export function parseFeed(xml, now = Date.now()) {
  const stories = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const all = (tag) => [...item.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => plain(m[1]));
    const tags = all('category');
    return {
      title: all('title')[0] ?? '', summary: (all('description')[0] ?? '').slice(0, 240), url: all('link')[0] ?? '',
      at: Date.parse(all('pubDate')[0]), leagues: tags.flatMap((tag) => LEAGUES[tag] ?? []), tags,
    };
  });
  return stories
    .filter((s) => s.title && s.url.startsWith('https://bleacherreport.com/') && s.at > now - DAYS * 864e5 && s.at < now + 36e5 && !s.tags.includes('No Syndication'))
    .sort((a, b) => b.at - a.at).slice(0, 800)
    .map(({ tags, ...story }) => story);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const response = await fetch(FEED, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Feed answered ${response.status}`);
  const stories = parseFeed(await response.text());
  // Fail instead of replacing good headlines with nothing if the feed changes shape.
  if (!stories.length) throw new Error('No stories found in the feed');
  await writeFile(process.argv[2], JSON.stringify({ stories }));
  console.log(`Saved ${stories.length} stories`);
}
