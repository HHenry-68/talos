// Talos news relay, for Cloudflare Workers.
// Passes along Bleacher Report's public news feed, and only that, so the Talos web app can read it.
// It uses no keys and stores nothing.
const FEED = 'https://feeds.bleacherreport.com/articles';
const ALLOWED = ['https://hhenry-68.github.io', 'http://localhost:8000'];

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    const headers = new Headers({
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Vary': 'Origin',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method !== 'GET') return new Response('Only GET is supported', { status: 405, headers });
    try {
      // Cloudflare may reuse a copy for up to 20 seconds, to go easy on the feed.
      const feed = await fetch(FEED, {
        // The feed refuses requests that don't name a program, and Workers don't by default.
        headers: { 'User-Agent': 'NewsRelay/1.0 (RSS reader)', 'Accept': 'application/rss+xml, text/xml' },
        cf: { cacheTtl: 20, cacheEverything: true },
      });
      if (!feed.ok) return new Response(`Feed answered ${feed.status}`, { status: 502, headers });
      headers.set('Content-Type', 'text/xml; charset=utf-8');
      return new Response(feed.body, { headers });
    } catch {
      return new Response('Feed did not answer', { status: 502, headers });
    }
  },
};
