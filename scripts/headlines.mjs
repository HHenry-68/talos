// Saves recent Bleacher Report headlines as JSON. Browsers can't read the feed directly (no CORS header),
// so .github/workflows/headlines.yml runs this and publishes the result on the `headlines` branch.
import { writeFile } from 'node:fs/promises';
import { parseFeed } from '../js/tools/feed.js';

const FEED = 'https://feeds.bleacherreport.com/articles';

const response = await fetch(FEED, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`Feed answered ${response.status}`);
const stories = parseFeed(await response.text());
// Fail instead of replacing good headlines with nothing if the feed changes shape.
if (!stories.length) throw new Error('No stories found in the feed');
await writeFile(process.argv[2], JSON.stringify({ stories }));
console.log(`Saved ${stories.length} stories`);
