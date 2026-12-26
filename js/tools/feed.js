// Reads Bleacher Report's RSS feed. Shared by the app and scripts/headlines.mjs.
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
