// Reads Wikipedia and Wikimedia Commons (free, no key). They ask busy callers to wait, so this does.
export const WIKI = 'https://en.wikipedia.org/w/api.php';
export const COMMONS = 'https://commons.wikimedia.org/w/api.php';

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

export async function wiki(base, params, signal) {
  const url = `${base}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: 2, origin: '*', ...params })}`;
  for (let tries = 0; ; tries++) {
    let problem;
    try {
      const response = await fetch(url, { signal });
      const data = response.ok ? await response.json() : { error: { code: String(response.status) } };
      if (!data.error) return data;
      problem = data.error.code;
    } catch (error) {
      if (signal?.aborted) throw error;
      problem = 'busy'; // a refusal without a CORS header looks like a network failure
    }
    if (tries === 2 || !/busy|429|50\d|ratelimited|maxlag/.test(problem)) throw new Error(`wiki: ${problem}`);
    await pause(700 * (tries + 1), signal);
  }
}

// Article titles for some words. The title index still answers when full search is busy.
export async function findArticles(words, limit, signal) {
  try {
    const { query } = await wiki(WIKI, { list: 'search', srsearch: words, srlimit: limit, srprop: '' }, signal);
    if (query?.search?.length) return query.search.map((p) => p.title);
  } catch (error) { if (signal?.aborted) throw error; }
  const { query } = await wiki(WIKI, { list: 'prefixsearch', pssearch: words, pslimit: limit }, signal);
  return (query?.prefixsearch ?? []).map((p) => p.title);
}
