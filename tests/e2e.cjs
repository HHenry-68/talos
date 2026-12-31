// Drives the real app in Chromium against stand-ins for the xAI and Fish Audio APIs.
// Needs Playwright. `npm run test:e2e` runs both halves at once; `node tests/e2e.cjs chat` runs one.
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
const answer = (text, annotations = []) => {
  const item = { type: 'message', role: 'assistant', id: 'm1', status: 'completed', content: [{ type: 'output_text', text, annotations }] };
  return sse([
    { type: 'response.created', response: {} },
    ...text.match(/[\s\S]{1,9}/g).map((delta) => ({ type: 'response.output_text.delta', delta })),
    { type: 'response.output_item.done', item },
    { type: 'response.completed', response: { status: 'completed', output: [item] } },
  ]);
};
// The same answer, preceded by proof that a search ran.
const searched = (...args) => answer(...args).replaceAll('"output":[', '"output":[{"type":"web_search_call","id":"w1","status":"completed"},');
const call = (name, args) => {
  const items = [{ type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'opaque' }, { type: 'function_call', id: 'f1', call_id: 'c1', name, arguments: JSON.stringify(args) }];
  return sse([...items.map((item) => ({ type: 'response.output_item.done', item })), { type: 'response.completed', response: { status: 'completed', output: items } }]);
};
// One second of quiet 440 Hz, as raw 16-bit samples.
function tone() {
  const n = 24000, b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) b.writeInt16LE(6000 * Math.sin((i / n) * 440 * Math.PI * 2), i * 2);
  return b;
}

(async () => {
  const server = createServer(async (req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'text/plain' }).end(body); }
    catch { res.writeHead(404).end(); }
  }).listen(0);
  const base = `http://localhost:${server.address().port}/`;
  const shots = path.join(root, 'test-output');
  await mkdir(shots, { recursive: true });

  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  // Headless Chromium has no speech service, so a scripted recognizer stands in for it.
  await context.addInitScript(() => {
    window.recognizers = [];
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() { this.live = true; window.recognizers.push(this); }
      hear(transcript, isFinal) { this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })] }); }
      stop() { if (this.live) { this.live = false; setTimeout(() => this.onend?.(), 10); } }
      abort() { this.stop(); }
    };
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const grok = [], fish = [], stock = []; // stock: fixed phrases, recorded ahead of time
  const STOCK = /^(Done\. |There are no windows|Let me check|Looking that up|One moment)/;
  let fishDelay = 0, slowVoice = 0;
  let script = [], fishStatus = 200;
  await context.route('https://api.x.ai/**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url().endsWith('/models')) return route.fulfill({ headers: cors, json: { data: [{ id: 'grok-4.7' }] } });
    grok.push({ headers: request.headers(), body: request.postDataJSON() });
    const next = script.shift();
    if (typeof next === 'object') return route.fulfill({ status: next.status, headers: cors, json: { error: next.error } });
    route.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: next });
  });
  // Real shape and real games from the feed on 2026-12-26; the clock is frozen to match.
  const game = (date, state, detail, away, home, extra = {}) => ({ date, status: { type: { state, completed: state === 'post', shortDetail: detail } }, competitions: [{ competitors: [home, away].map(([displayName, abbreviation, score], i) => ({ homeAway: i ? 'away' : 'home', score: String(score), team: { displayName, shortDisplayName: displayName.split(' ').at(-1), abbreviation } })), ...extra }] });
  const nfl = { events: [
    game('2026-12-26T21:30Z', 'pre', '12/26 - 4:30 PM EST', ['Cincinnati Bengals', 'CIN', 0], ['Indianapolis Colts', 'IND', 0], { odds: [{ moneyline: { home: { close: { odds: '+337' } }, away: { close: { odds: '-430' } } } }] }),
    game('2026-12-25T21:30Z', 'post', 'Final', ['Buffalo Bills', 'BUF', 24], ['Denver Broncos', 'DEN', 20]),
    game('2026-12-26T01:15Z', 'post', 'Final', ['Los Angeles Rams', 'LAR', 13], ['Seattle Seahawks', 'SEA', 20], { headlines: [{ shortLinkText: 'Seahawks hold off Rams' }] }),
    game('2026-12-20T18:00Z', 'post', 'Final', ['Cincinnati Bengals', 'CIN', 31], ['Houston Texans', 'HOU', 10]),
  ] };
  let scoreboardUp = true;
  const espnNews = { articles: [{ type: 'Story', headline: 'Steelers rule out TE Pat Freiermuth', description: 'Out Sunday.', published: '2026-12-26T04:00:00Z', links: { web: { href: 'https://www.espn.com/nfl/story/1' } } }] };
  await context.route('https://raw.githubusercontent.com/**', (route) => route.fulfill({ headers: cors, json: { stories: [
    { title: 'Packers-Bears Tackle to Be Reviewed <img src=x>', summary: 'S', url: 'https://bleacherreport.com/articles/2', at: Date.parse('2026-12-26T05:00:00Z'), leagues: ['nfl'] },
    { title: 'Bad link', summary: '', url: 'https://evil.example/', at: Date.parse('2026-12-26T05:30:00Z'), leagues: ['nfl'] }] } }));
  // The live relay has a newer story than the saved copy.
  await context.route('https://talos-news.*.workers.dev/**', (route) => route.fulfill({ headers: { ...cors, 'content-type': 'text/xml' }, body: '<item><title>Live from the relay</title><pubDate>Sat, 26 Dec 2026 05:30:00 +0000</pubDate><link>https://bleacherreport.com/articles/3</link><category>NFL</category></item>' }));
  await context.route('https://site.api.espn.com/**', (route) => (route.request().url().includes('/news') ? route.fulfill({ headers: cors, json: espnNews }) : scoreboardUp && route.request().url().includes('202612')
    ? route.fulfill({ headers: cors, json: nfl }) : route.fulfill({ status: scoreboardUp ? 200 : 503, headers: cors, json: { events: [] } })));
  const gameFeed = { scoringPlays: [], header: { competitions: [{ date: '2026-12-26T05:00Z', status: { period: 1, displayClock: '9:30', type: { state: 'in', name: 'STATUS_IN_PROGRESS', shortDetail: '9:30 - 1st' } },
    competitors: [['home', 'Colts', 'Indianapolis', 'IND', '11'], ['away', 'Bengals', 'Cincinnati', 'CIN', '4']].map(([homeAway, name, location, abbreviation, id]) => ({ homeAway, score: '0', team: { id, name, location, abbreviation, displayName: `${location} ${name}` } })) }] } };
  const liveGame = gameFeed.header.competitions[0];
  const board = { events: [{ id: '77', date: '2026-12-26T05:00Z', shortName: 'CIN @ IND', status: { type: { state: 'in' } }, competitions: [{ competitors: liveGame.competitors }] }] };
  await context.route(/site\.api\.espn\.com.*(summary\?event=77|nfl\/scoreboard$)/, (route) => route.fulfill({ headers: cors, json: route.request().url().includes('summary') ? gameFeed : board }));
  await context.clock.install({ time: new Date('2026-12-26T06:00:00Z') });
  const groq = [];
  await context.route('https://api.groq.com/**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url().endsWith('/models')) return route.fulfill({ headers: cors, json: { data: [{ id: 'openai/gpt-oss-120b' }] } });
    groq.push({ url: request.url(), headers: request.headers(), body: request.postDataJSON() });
    const next = script.shift();
    if (typeof next === 'object') return route.fulfill({ status: next.status, headers: cors, json: { error: { message: next.error } } });
    route.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: next });
  });
  await context.route('https://api.fish.audio/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url().includes('/wallet/')) return route.fulfill({ headers: cors, json: { credit: '1.5', available_credit: '1.5' } });
    const body = request.postDataJSON();
    (STOCK.test(body.text) ? stock : fish).push({ headers: request.headers(), body, at: Date.now() });
    if (fishStatus !== 200) return route.fulfill({ status: fishStatus, headers: cors, json: { status: fishStatus, message: 'Invalid Token' } });
    if (slowVoice && body.reference_id) await new Promise((resolve) => { setTimeout(resolve, slowVoice); });
    if (fishDelay) await new Promise((resolve) => { setTimeout(resolve, fishDelay); });
    route.fulfill({ headers: { ...cors, 'content-type': 'audio/pcm' }, body: tone() });
  });
  const deepgram = [];
  let deepgramStatus = 200;
  await context.route('https://api.deepgram.com/**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const { authorization } = request.headers();
    if (!authorization) return route.fulfill({ status: 401, headers: cors, json: { err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials.' } });
    deepgram.push({ url: new URL(request.url()), authorization, text: request.postDataJSON().text });
    if (deepgramStatus !== 200) return route.fulfill({ status: deepgramStatus, headers: cors, json: { err_code: 'ASR_PAYMENT_REQUIRED', err_msg: 'Project does not have enough credits.' } });
    route.fulfill({ headers: { ...cors, 'content-type': 'audio/l16;rate=24000' }, body: tone() });
  });
  const state = (want) => page.waitForFunction((s) => document.getElementById('stage').dataset.state === s, want, { timeout: 12000 });
  const say = async (text) => { await page.fill('#prompt', text); await page.press('#prompt', 'Enter'); };
  const only = process.argv[2];
  const step = async (name, run, half) => {
    if (half && only && half !== only) return;
    await run();
    console.log('ok -', name);
  };

  await step('first launch opens Settings, saves keys, extracts a voice ID from a link', async () => {
    await page.goto(base);
    await page.waitForSelector('#settings[open]');
    await page.fill('[name=grokKey]', 'xai-test');
    await page.fill('[name=fishKey]', 'test-fish');
    await page.fill('[name=fishVoice]', 'https://fish.audio/m/933563129e564b19a115bedd57b7406a/');
    await page.click('#test-grok');
    await page.waitForFunction(() => document.getElementById('grok-result').textContent === 'Connected to Grok.');
    await page.screenshot({ path: path.join(shots, 'settings.png') });
    await page.click('#settings button.primary');
    await page.waitForFunction(() => document.querySelector('[data-region=online]').textContent === 'ONLINE');
  });

  await step('streams a reply, shows source chips, and speaks it in order', async () => {
    script = [searched('The council approved the plan on Sunday. [[1]](https://www.espn.com/nfl/recap) That covers **three** districts, and the mayor did most of the work.\n\n- Next: a vote\n- Starts: 8:20 PM', [{ type: 'url_citation', url: 'https://www.espn.com/nfl/recap', title: '1' }])];
    await say('What is the latest news on the city plan?');
    await state('speaking');
    await page.waitForSelector('.win:not(:has(#log)) .chips a');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, 'chat.png') });
    assert.equal(await page.textContent('.chips a'), 'espn.com');
    await state('idle');
    const { body, headers } = grok[0];
    assert.equal(headers.authorization, 'Bearer xai-test');
    assert.equal(body.model, 'grok-4.7');
    assert.equal(body.store, false);
    assert.match(body.input[0].content, /^You are Talos/);
    assert.deepEqual(body.tools, [{ type: 'web_search' }, { type: 'x_search' }]);
    assert.equal(stock[0].body.text, 'Let me check.');
    assert.ok(stock[0].at <= fish[0].at, 'speaks before the search is back');
    assert.equal(fish[0].body.format, 'pcm');
    assert.equal(fish[0].body.text, 'The council approved the plan on Sunday.');
    assert.equal(fish[0].body.reference_id, '933563129e564b19a115bedd57b7406a');
    assert.equal(fish[0].headers.model, 's3-pro-free');
    assert.ok(fish.every((f) => !/http|\*/.test(f.body.text)));
  }, 'chat');

  await step('runs local tools and returns their results to Grok', async () => {
    grok.length = 0;
    script = [call('set_timer', { minutes: 25, label: 'Focus' }), answer('Timer set.')];
    await say('Set a 25 minute focus timer');
    await page.waitForFunction(() => document.querySelector('[data-region=process0]').textContent.includes('Focus'));
    await state('idle');
    const sent = grok[1].body.input;
    assert.equal(sent.at(-1).type, 'function_call_output');
    assert.equal(sent.at(-1).call_id, 'c1');
    assert.equal(JSON.parse(sent.at(-1).output).started, 'Focus');
    assert.ok(sent.some((i) => i.type === 'reasoning'));
    assert.ok(grok[0].body.input.some((i) => i.content === 'What is the latest news on the city plan?'), 'history is sent');
  }, 'chat');

  await step('tasks, notes and memory tools', async () => {
    const results = await page.evaluate(async () => {
      const { runTool } = await import('./js/tools/index.js');
      const r = (n, a) => runTool(n, JSON.stringify(a));
      return {
        add: await r('add_task', { title: 'Buy milk', due: '2030-01-02' }), list: await r('list_tasks', {}),
        done: await r('complete_task', { title: 'milk' }), after: await r('list_tasks', {}),
        note: await r('add_note', { text: 'Garage code is on the fridge' }), found: await r('search_notes', { query: 'garage' }),
        past: await r('set_reminder', { text: 'x', at: '2001-01-01T10:00' }), bad: await r('constructor', {}), junk: await runTool('add_task', '{'),
        brief: await r('daily_briefing', {}), about: await r('update_about_me', { fact: 'Follows the Bengals.' }),
      };
    });
    assert.equal(results.list.tasks[0].title, 'Buy milk');
    assert.equal(results.done.completed, 'Buy milk');
    assert.equal(results.after.tasks.length, 0);
    assert.equal(results.found.notes.length, 1);
    assert.match(results.past.error, /has passed/);
    assert.match(results.bad.error, /Unknown tool/);
    assert.ok(results.junk.error);
    assert.equal(results.brief.topics.length, 3);
    assert.ok(results.about.remembered);
    const full = await page.evaluate(async () => {
      const { runTool } = await import('./js/tools/index.js');
      const { aboutMe, setAboutMe } = await import('./js/storage/memory.js');
      const before = await aboutMe();
      await setAboutMe('x'.repeat(3995));
      const reply = await runTool('update_about_me', JSON.stringify({ fact: 'Likes tea.' }));
      const kept = (await aboutMe()).length;
      await setAboutMe(before);
      return { reply, kept };
    });
    assert.match(full.reply.error, /Nothing was saved/);
    assert.equal(full.kept, 3995);
  }, 'interface');

  await step('timers fire with an alert', async () => {
    await page.evaluate(async () => { const { addAlarm } = await import('./js/tools/alarms.js'); await addAlarm('timer', 'Tea', Date.now() + 1200); });
    await page.waitForFunction(() => document.querySelector('.win.alert')?.textContent.includes("Time's up: Tea"));
    await page.click('.win.alert [aria-label=Close]');
    await page.waitForTimeout(3500);
    await state('idle');
  }, 'chat');

  await step('Escape silences speech at once', async () => {
    script = [answer('One long sentence to begin with here. '.repeat(12))];
    await say('Talk for a while');
    await state('speaking');
    await page.keyboard.press('Escape');
    await state('idle');
    const count = fish.length;
    await page.waitForTimeout(1500);
    assert.equal(await page.getAttribute('#stage', 'data-state'), 'idle');
    assert.ok(fish.length <= count + 1);
  }, 'chat');

  await step('falls back with a notice when Fish Audio fails', async () => {
    fishStatus = 401;
    script = [answer('Still here.')];
    await say('Hello');
    await page.waitForFunction(() => document.getElementById('toasts').textContent.includes('rejected the API key'));
    await state('idle');
    fishStatus = 200;
  }, 'chat');

  await step('speaks with Deepgram when chosen, and falls back to Fish when its credit runs out', async () => {
    const dialog = async (fill) => { await page.click('#settings-btn'); await page.waitForSelector('#settings[open]'); await fill(); };
    const pick = (name, value) => page.selectOption(`[name=${name}]`, value);
    await dialog(async () => {
      assert.equal(await page.isVisible('[name=deepgramKey]'), false);
      await pick('voiceService', 'deepgram');
      assert.equal(await page.isVisible('[name=fishKey]'), false);
      await page.click('#test-voice');
      await page.waitForFunction(() => document.getElementById('voice-result').textContent === 'Paste your Deepgram key first.');
      await page.fill('[name=deepgramKey]', 'test-dg');
      await page.click('#test-voice');
      await page.waitForFunction(() => document.getElementById('voice-result').textContent === 'Voice works.');
      await page.screenshot({ path: path.join(shots, 'deepgram.png') });
      const sent = deepgram.at(-1);
      assert.equal(sent.authorization, 'Token test-dg');
      assert.equal(sent.url.pathname, '/v1/speak');
      assert.deepEqual(Object.fromEntries(sent.url.searchParams), { container: 'none', model: 'aura-2-draco-en', encoding: 'linear16', sample_rate: '24000' });
      await pick('deepgramVoice', 'flux-warren-en');
      await page.click('#settings-form [value=save]');
    });
    const before = fish.length;
    script = [answer('Hello from Deepgram.'), answer('Still talking.'), answer('And again.')];
    await say('Hello');
    await state('speaking');
    assert.equal(deepgram.at(-1).text, 'Hello from Deepgram.');
    assert.equal(deepgram.at(-1).url.pathname, '/v2/speak');
    assert.equal(fish.length, before, 'Fish is left alone');
    await state('idle');
    deepgramStatus = 402;
    await say('Hello');
    await state('speaking');
    assert.match(await page.textContent('#toasts'), /Deepgram is out of credit. Using Fish Audio for now/);
    assert.equal(fish.at(-1).body.text, 'Still talking.');
    await state('idle');
    const asked = deepgram.length;
    await say('Hello');
    await state('speaking');
    assert.equal(fish.at(-1).body.text, 'And again.');
    assert.equal(deepgram.filter((d, i) => i >= asked && d.text === 'And again.').length, 0, 'and Deepgram rests');
    await state('idle');
    deepgramStatus = 200;
    await dialog(async () => { await pick('voiceService', 'fish'); await page.click('#settings-form [value=save]'); });
  }, 'chat');

  await step('shows pictures, and draws graphs from the source\'s own numbers', async () => {
    const pixel = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="375"><rect width="500" height="375" fill="#a40"/></svg>');
    await context.route(/^https:\/\/(upload|thumb)\.wikimedia\.org\//, (route) => (route.request().url().includes('blocked') ? route.abort() : route.fulfill({ headers: { ...cors, 'content-type': 'image/svg+xml' }, body: pixel })));
    const file = (name, i) => ({ title: `File:${name}.jpg`, index: i, imageinfo: [{ mime: 'image/jpeg', width: 900, height: 700, thumburl: `https://${i % 2 ? 'thumb' : 'upload'}.wikimedia.org/${encodeURIComponent(name)}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}.jpg`, extmetadata: { Artist: { value: '<a href="//x">Ann <b>Lee</b></a><img src=x onerror=alert(1)>' }, LicenseShortName: { value: 'CC BY 4.0' } } }] });
    const table = '<h2>By team</h2><table class="wikitable"><tr><th>Team</th><th>Wins</th></tr><tr><td>Steelers<sup>[1]</sup></td><td>6</td></tr><tr><td rowspan="1">Bengals</td><td>0</td></tr><tr><td>Bears</td><td>1</td></tr></table>';
    let busy = 1;
    const wiki = (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (busy-- > 0) return route.fulfill({ headers: cors, json: { error: { code: 'cirrussearch-too-busy-error' } } });
      const json = q.get('action') === 'parse' ? { parse: { title: 'Super Bowl wins', text: table } }
        : q.get('list') === 'search' ? { query: { search: [{ title: q.get('srsearch').includes('love') ? 'Jeremiah' : 'Red panda' }] } }
          : q.get('prop')?.startsWith('pageimages') ? { query: { pages: [{ title: 'Red panda', pageimage: 'Red_panda_two.jpg' }] } }
            : q.get('generator') === 'images' ? { query: { pages: [file('Red panda one', 1), file('Red panda two', 2), file('A map', 3), { ...file('Red icon', 4), imageinfo: [{ mime: 'image/svg+xml' }] }] } }
              : { query: { pages: q.get('gsrsearch').includes('Love') ? [file('USS Jeremiah ship', 1), file('Love boat', 2)] : [file('Red panda search', 1), file('Red panda one', 2), file('Red panda blocked', 3), file('Ship', 4)] } };
      return route.fulfill({ headers: cors, json });
    };
    await context.route('https://en.wikipedia.org/**', wiki);
    await context.route('https://commons.wikimedia.org/**', wiki);
    const card = (title, kind) => page.locator('.win', { has: page.locator('.win-title', { hasText: title }) }).last().locator(`.${kind}`);

    const asked = grok.length;
    await say('Show me pictures of red pandas');
    const pics = card('Show me pictures of red pandas', 'pictures');
    await pics.waitFor();
    await page.waitForTimeout(500);
    assert.equal(grok.length, asked, 'no AI needed');
    assert.deepEqual(await pics.locator('figcaption span').allTextContents(), ['Red panda two', 'Red panda one', 'Red panda search'], 'main picture first; icons, blocked and unrelated ones dropped');
    assert.equal(await pics.locator('figcaption a').first().textContent(), 'Ann Lee · CC BY 4.0');
    await pics.locator('button').first().click();
    assert.equal(await pics.locator('figure.big').count(), 1);
    await page.screenshot({ path: path.join(shots, 'pictures.png') });
    await state('idle');

    // A player with few free photos: ESPN's, never ships.
    await context.route('https://a.espncdn.com/**', (route) => route.fulfill({ headers: { 'content-type': 'image/svg+xml' }, body: pixel }));
    await context.route(/site\.api\.espn\.com\/apis\/search/, (route) => route.fulfill({ headers: cors, json: { results: [
      ...(/jeremiyah/i.test(route.request().url()) ? [{ type: 'player', contents: [{ displayName: 'Jeremiyah Love', subtitle: 'Arizona Cardinals', image: { default: 'https://a.espncdn.com/i/headshots/nfl/players/full/1.png' } }] }] : []),
      { type: 'article', contents: [{ images: [{ name: 'Jeremiyah Love [600x400]', caption: 'Love runs', url: 'https://a.espncdn.com/photo/2026/0907/r1_600x400_3-2.jpg' }] }] }] } }));
    for (const spelling of ['jeremiyah', 'jeremiah']) {
      await say(`show me a picture of ${spelling} love`);
      const shot = card(`show me a picture of ${spelling} love`, 'pictures');
      await shot.waitFor();
      assert.deepEqual(await shot.locator('figcaption span').allTextContents(), ['Love runs', 'Jeremiyah Love, Arizona Cardinals']);
      assert.match(await page.locator('#log .msg.assistant').last().textContent(), /some pictures of Jeremiyah Love/);
      await state('idle');
    }

    script = [call('plan_chart', { source: 'wikipedia', title: 'Super Bowl wins by team', article: 'Super Bowl wins' }), call('pick_table', { table: 0, label_column: 0, value_columns: [1], wins: [99, 99] })];
    await say('Make a bar chart of Super Bowl wins by team');
    const bars = card('Make a bar chart', 'chart');
    await bars.waitFor();
    await bars.locator('summary').click();
    assert.equal(await bars.locator('table').textContent(), 'WinsSteelers6Bears1Bengals0');
    assert.equal(await bars.locator('svg g.band').count(), 3);
    await bars.locator('svg').focus();
    await page.keyboard.press('ArrowDown');
    assert.match(await bars.locator('.tip').textContent(), /Steelers6/);
    assert.match(await page.locator('#log .msg.assistant').last().textContent(), /Steelers is highest at 6, and Bengals is lowest at 0. The numbers are from Wikipedia/);
    await page.screenshot({ path: path.join(shots, 'chart.png') });
    await state('idle');

    script = [call('plan_chart', { source: 'wikipedia', title: 'X', article: 'Y' }), call('pick_table', { table: -1, label_column: 0, value_columns: [1] })];
    await say('Graph the number of dragons');
    await page.waitForFunction(() => /won't draw a made-up graph/.test([...document.querySelectorAll('#log .msg.assistant')].at(-1).textContent));
    assert.equal(await card('Graph the number of dragons', 'chart').count(), 0);
    await state('idle');
  }, 'chat');

  await step('explains API errors in character', async () => {
    for (const [status, error, want] of [[401, 'Unauthorized', 'turned down that API key'], [429, 'Too many requests', 'rate limited'], [400, 'Incorrect API key provided', 'turned down that API key']]) {
      script = [{ status, error }];
      await say('Hello');
      await page.waitForFunction((w) => [...document.querySelectorAll('#log .msg.error')].at(-1)?.textContent.includes(w), want);
    }
    await state('idle');
  }, 'chat');

  await step('a gsk_ key switches everything to Groq', async () => {
    const before = grok.length;
    await page.evaluate(() => document.getElementById('settings-btn').click());
    await page.fill('[name=grokModel]', 'grok-4.7');
    await page.fill('[name=grokKey]', 'gsk_test');
    assert.match(await page.textContent('#brain-hint'), /This is a Groq key/);
    assert.equal(await page.inputValue('[name=grokModel]'), '');
    await page.click('#test-grok');
    await page.waitForFunction(() => document.getElementById('grok-result').textContent === 'Connected to Groq.');
    await page.click('#settings button.primary');

    script = [
      { status: 429, error: 'Rate limit reached for model. Please try again in 450ms. Need more tokens? Upgrade today.' },
      call('add_task', { title: 'Call Sam' }),
      answer('Done, and he is a top\u2011notch caller.\u30102\u2020L6-L10\u3011\n\nSources: [ESPN](https://www.espn.com/a), [NFL](https://www.nfl.com/b)'),
    ];
    fish.length = 0;
    await say('Add a task to call Sam');
    await page.waitForFunction(() => document.querySelectorAll('#log .msg:last-child .chips a').length === 2);
    const text = await page.textContent('#log .msg:last-child');
    assert.doesNotMatch(text, /\u3010|Sources/);
    await state('idle');
    assert.equal(fish.map((f) => f.body.text).join(' '), 'Done, and he is a top-notch caller.');
    const { url, headers, body } = groq[0];
    assert.equal(url, 'https://api.groq.com/openai/v1/responses');
    assert.equal(headers.authorization, 'Bearer gsk_test');
    assert.equal(body.model, 'openai/gpt-oss-120b');
    assert.deepEqual(body.tools[0], { type: 'browser_search' });
    for (const field of ['store', 'include', 'prompt_cache_key', 'max_turns']) assert.ok(!(field in body), field);
    assert.equal(groq[2].body.input.at(-1).type, 'function_call_output');

    // Groq searches go through Chat Completions, whose server-side record is the proof and the source list.
    const found = (content, urls) => ([
      ...(urls ? [{ executed_tools: [{ index: 0, type: 'browser_search', arguments: '{}' }] }, { executed_tools: [{ index: 0, type: 'browser_search', arguments: '{}', output: 'page text', search_results: { results: urls.map((url) => ({ url, title: 'T' })) } }] }] : []),
      ...content.match(/[\s\S]{1,7}/g).map((c) => ({ content: c })),
    ].map((delta) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`).join('') + 'data: [DONE]\n\n');
    script = [found('Here you go:\n```json\n' + JSON.stringify({ world: ['X', 'Y', 'Z'] }) + '\n```', ['https://apnews.com/a'])];
    await page.evaluate(() => { const b = document.querySelector('[data-open=world]'); if (b.getAttribute('aria-pressed') === 'false') b.click(); });
    await page.click('[data-action=world]');
    await page.waitForFunction(() => document.querySelector('[data-region=world2]').textContent === 'Z');
    assert.equal(groq.at(-1).url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(groq.at(-1).body.tool_choice, 'required');

    script = [found('Rates held steady, [says AP](https://made-up.example/x).', ['https://apnews.com/rates'])];
    await say('Latest news on interest rates?');
    await page.waitForFunction(() => document.querySelector('#log .msg:last-child .chips a')?.href === 'https://apnews.com/rates');
    assert.equal(await page.locator('#log .msg:last-child a[href*="made-up"]').count(), 0, 'invented links are dropped');
    await state('idle');
    script = [found('Rates rose. Sources: [AP](https://apnews.com/fake)\u30101\u2020L1\u3011')];
    await say('Any news today?');
    await page.waitForFunction(() => document.querySelector('#log .msg:last-child').textContent.includes("I won't guess"));
    await state('idle');

    script = [{ status: 429, error: 'Rate limit reached. Please try again in 7m12s.' }];
    await say('Again');
    await page.waitForFunction(() => document.querySelector('#log .msg.error:last-child')?.textContent.includes('about 8 minutes'));
    assert.equal(grok.length, before, 'nothing goes to xAI');
  }, 'chat');

  await step('model output cannot inject HTML or script links', async () => {
    script = [answer('<img src=x onerror=alert(1)> [click](javascript:alert(1)) done.')];
    await say('Try it');
    await page.waitForFunction(() => [...document.querySelectorAll('#log .msg.assistant')].at(-1)?.textContent.includes('done.'));
    assert.equal(await page.locator('#log img').count(), 0);
    assert.equal(await page.locator('#log a[href^=javascript]').count(), 0);
    await state('idle');
  }, 'interface');

  await step('panels show real games, real odds, and searched headlines', async () => {
    const text = (region) => page.textContent(`[data-region=${region}]`);
    await page.waitForFunction(() => document.querySelector('[data-region=sports0]').textContent.includes('Rams 13, Seahawks 20'));
    assert.match(await text('sports2'), /Bengals at Colts/);
    assert.equal(await text('predictionValue'), '78%');
    assert.equal(await text('predictionLabel'), 'Bengals to beat Colts');
    assert.match(await text('insight'), /^Packers-Bears Tackle/);
    script = [searched(JSON.stringify({ world: ['One', 'Two', 'Three'] }))];
    await page.evaluate(() => { const b = document.querySelector('[data-open=world]'); if (b.getAttribute('aria-pressed') === 'false') b.click(); });
    await page.click('[data-action=world]');
    await page.waitForFunction(() => document.querySelector('[data-region=world2]').textContent === 'Three');
    await page.screenshot({ path: path.join(shots, 'panels.png') });
  }, 'interface');

  const last = () => page.evaluate(() => [...document.querySelectorAll('#log .msg.assistant')].at(-1)?.textContent ?? '');
  const lastIs = (part) => page.waitForFunction((p) => [...document.querySelectorAll('#log .msg.assistant')].at(-1)?.textContent.includes(p), part);
  await step('never invents a score', async () => {
    // The exact failure reported: a made-up final for a game that has not been played.
    const asked = grok.length;
    script = [];
    await say('What is the latest NFL game score?');
    await lastIs('Seattle Seahawks beat the Los Angeles Rams 20-13');
    assert.doesNotMatch(await last(), /28.17|Colts/);
    assert.equal(grok.length, asked, 'plain score questions skip the AI');
    await state('idle');

    script = [call('get_scores', { league: 'nfl', team: 'Bengals', when: 'recent' })];
    await say('Did Cincinnati win their last football game?');
    await lastIs("That one hasn't been played yet.");
    assert.match(await last(), /Cincinnati Bengals beat the Houston Texans 31-10/);
    assert.equal(grok.at(-1).body.tool_choice, 'required');
    await state('idle');

    // A score slipped into an ordinary answer is caught, withdrawn, and looked up.
    script = [answer('Sure. The Bengals beat the Colts 28\u201117 in that game.'), call('get_scores', { league: 'nfl', team: 'Colts', when: 'recent' })];
    await say('Tell me something fun about Cincinnati');
    await lastIs("hasn't been played yet");
    assert.doesNotMatch(await page.textContent('#log'), /28.17/);
    assert.ok(fish.every((f) => !/28.17/.test(f.body.text)), 'and is never spoken');
    await state('idle');
  }, 'interface');

  await step('catches invented scores for any team, and checks old games by search', async () => {
    script = [answer('Happy to help. The Lakers beat the Celtics 110-102.'), call('get_scores', { league: 'nfl', when: 'recent' })];
    await say('Tell me a fun fact');
    await lastIs('Seahawks beat');
    script = [answer('Sure. New England won 34-28 in Super Bowl LI.'), searched('New England won Super Bowl LI, 34-28.')];
    await say('Tell me a great comeback story');
    await lastIs('New England won Super Bowl LI, 34-28.');
    assert.doesNotMatch(await page.textContent('#log'), /110-102/);
    await state('idle');
    const asked = grok.length;
    await say('How did the Bengals do?');
    await lastIs('Bengals beat the Houston Texans 31-10');
    assert.equal(grok.length, asked);
    await state('idle');
  }, 'interface');

  await step('follows a live game, speaks up on a score, and stops at the final', async () => {
    const asked = grok.length;
    await state('idle');
    await say('Follow the Bengals game');
    await lastIs("Following it now. It's tied 0-0 with 9:30 left in the first quarter.");
    await state('idle');
    const spoken = fish.length;
    liveGame.competitors[1].score = '7';
    liveGame.status.displayClock = '8:02';
    gameFeed.scoringPlays.push({ id: 'p1', team: { id: '4' }, scoringType: { displayName: 'Touchdown' }, text: "Ja'Marr Chase 20 Yd pass from Joe Burrow (Evan McPherson Kick)" });
    await page.clock.runFor(14000);
    await lastIs("Touchdown, Bengals. Ja'Marr Chase 20 yard pass from Joe Burrow. The Bengals lead the Colts 7-0 with 8:02 left in the first quarter.");
    assert.match(await page.textContent('[data-panel=active]'), /CIN 7, IND 0/);
    await state('idle');
    assert.ok(fish.length > spoken);
    await say("What's the score?");
    await lastIs('The Bengals lead the Colts 7-0 with 8:02 left');
    await state('idle');
    liveGame.status = { period: 4, displayClock: '0:00', type: { state: 'post', completed: true, name: 'STATUS_FINAL', shortDetail: 'Final' } };
    await page.clock.runFor(14000);
    await lastIs('Final: the Bengals beat the Colts 7-0.');
    await state('idle');
    await say('Stop following the game');
    await lastIs("I'm not following a game right now.");
    assert.equal(grok.length, asked);
    await state('idle');
  }, 'interface');

  await step('lists sports news from both outlets without the AI', async () => {
    const asked = grok.length;
    await say('Any NFL news?');
    await lastIs('ESPN, 2 hours ago: Steelers rule out TE Pat Freiermuth');
    assert.match(await last(), /Bleacher Report, \d+ minutes ago: Live from the relay/);
    assert.doesNotMatch(await last(), /Bad link/);
    await page.waitForFunction(() => document.querySelectorAll('#log .msg:last-child .chips a').length === 2);
    assert.equal(grok.length, asked);
    await state('idle');
  }, 'interface');

  await step('windows move, resize, slide away and come back', async () => {
    await page.click('#clear');
    await page.waitForFunction(() => !document.querySelector('.win:not([hidden])'));
    script = [answer('First answer.'), answer('Second answer here.')];
    await say('Window one');
    await lastIs('First answer.');
    await state('idle');
    await say('Window two');
    await lastIs('Second answer here.');
    await state('idle');
    const win = (title) => page.locator('.win', { has: page.locator('.win-title', { hasText: title }) });
    const one = win('Window one');
    const box = (w) => w.boundingBox();
    const area = await page.locator('#area').boundingBox();
    const [a, b] = [await box(one), await box(win('Window two'))];
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'replies do not cover each other');
    await page.screenshot({ path: path.join(shots, 'windows.png') });

    const drag = async (from, dx, dy, steps = 12, wait = 120) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx, from.y + dy, { steps });
      await page.waitForTimeout(wait);
      await page.mouse.move(from.x + dx + 1, from.y + dy);
      await page.mouse.up();
      await page.waitForTimeout(350);
    };
    const near = (x, y, what) => assert.ok(Math.abs(x - y) < 4, `${what}: ${x} and ${y}`);
    const head = async (w) => { const at = await box(w); return { x: at.x + 40, y: at.y + 12 }; };
    await drag(await head(one), 60, 90);
    const moved = await box(one);
    near(moved.x, a.x + 61, 'x'); near(moved.y, a.y + 90, 'y');
    await drag({ x: moved.x + moved.width - 5, y: moved.y + moved.height - 5 }, 70, 50);
    const sized = await box(one);
    near(sized.width, moved.width + 71, 'width'); near(sized.height, moved.height + 50, 'height');
    await drag(await head(one), 0, -400, 12);
    assert.ok(!(await one.isVisible()), 'dragging off the top slides it away');
    await page.click('.chip:has-text("Window one")');
    await page.waitForTimeout(250);
    const back = await box(one);
    near(back.x, sized.x, 'comes back to x'); near(back.width, sized.width, 'keeps its size');
    await drag(await head(one), -(back.x - area.x) - 30, 0); // only a little over the edge: stays
    near((await box(one)).x, area.x, 'stops at the edge');

    await page.click('[data-open=sports]');
    await drag(await head(win('Sports')), -120, 60);
    const sports = await box(win('Sports'));
    await page.click('#tidy');
    const all = await page.locator('.win:visible').evaluateAll((nodes) => nodes.map((n) => { const q = n.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom]; }));
    assert.equal(all.length, 3);
    for (const p of all) for (const q of all) if (p !== q) assert.ok(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], 'tidy leaves no overlap');
    await page.screenshot({ path: path.join(shots, 'tidy.png') });
    const asked = grok.length;
    const heard = await page.evaluate(async () => {
      const { windowCommand } = await import('./js/ui/windows.js');
      return ['Tidy.', 'tidy up', 'Talos, tidy up the windows please', 'Can you organize my screen?', 'clear', 'Clear the screen', 'clear all the windows', 'clear everything',
        'clear my tasks', 'Clear history', 'tidy my notes', 'How do I clear the screen on a Chromebook?', 'Is the sky clear?', 'clear skies tomorrow?', 'organize a trip to Ohio'].map(windowCommand);
    });
    assert.deepEqual(heard, [...Array(4).fill('tidy'), ...Array(4).fill('clear'), ...Array(7).fill(null)]);
    await drag(await head(one), 40, 40);
    await say('Clear the screen');
    await page.waitForFunction(() => !document.querySelector('.win:not([hidden])'));
    await page.click('.chip:has-text("Window one")');
    await page.click('[data-open=sports]');
    await state('idle');
    await say('Tidy up');
    await page.waitForTimeout(300);
    const pair = [await box(one), await box(win('Sports'))].sort((p, q) => p.x - q.x);
    assert.ok(pair[0].x + pair[0].width <= pair[1].x, 'tidied by request');
    assert.equal(grok.length, asked, 'window commands skip the AI');
    await state('speaking');
    assert.ok(stock.some((f) => f.body.text === 'Done. Everything is tidy.'));
    await state('idle');
    // By voice: the reply waits for the microphone to close, then plays in full.
    for (let i = 0; i < 2; i++) { // fresh, then from the saved copy
      await page.click('[data-hotspot=core]');
      await state('listening');
      await page.evaluate(() => { const mic = window.recognizers.filter((r) => r.live).at(-1); mic.stop = () => { mic.live = false; setTimeout(() => mic.onend(), 400); }; mic.hear('tidy up', true); });
      await page.waitForTimeout(200);
      assert.equal(await page.getAttribute('#stage', 'data-state'), 'idle', 'quiet until the microphone closes');
      await state('speaking');
      await page.waitForTimeout(600);
      assert.equal(await page.getAttribute('#stage', 'data-state'), 'speaking', 'not cut off');
      await state('idle');
    }
    assert.match(await page.textContent('#toasts'), /Everything is tidy/);

    // With slow speech: interrupting keeps the recording, and Chrome's voice steps in.
    await page.waitForTimeout(500);
    const texts = stock.map((f) => f.body.text);
    assert.equal(new Set(texts).size, 6, 'every phrase is recorded ahead of time');
    assert.equal(texts.length, 6, 'and only once');
    await page.evaluate(async () => {
      const db = await import('./js/storage/db.js');
      const { settings } = await import('./js/storage/settings.js');
      await db.set(`speech:${settings().fishModel}:${settings().fishVoice}:Done. Everything is tidy.`, null);
    });
    await page.evaluate(() => { speechSynthesis.speak = (words) => { window.localVoice = words.text; setTimeout(() => words.onend(), 200); }; });
    fishDelay = 4000;
    await say('tidy up');
    await page.waitForTimeout(300);
    await say('tidy up');
    await page.waitForFunction(() => window.localVoice === 'Done. Everything is tidy.', null, { timeout: 3400 });
    await page.waitForTimeout(3500);
    fishDelay = 0;
    assert.equal(stock.length, 7, 'one recording shared by both');
    await state('idle');
    await say('tidy up');
    await state('speaking');
    assert.equal(stock.length, 7, 'then played from the saved copy');
    await state('idle');

    // A stalled Fish hands over to Chrome's voice, rests, then gets another try.
    fishDelay = 9000;
    script = [answer('Slow sentence one is here. Slow sentence two is here. Slow sentence three is here.'), answer('Quick again.')];
    await say('Tell me a story');
    await page.waitForFunction(() => window.localVoice.endsWith('Slow sentence three is here.'), null, { timeout: 6500 });
    assert.match(await page.textContent('#toasts'), /Fish Audio is slow/);
    assert.match(await page.textContent('[data-region=statusLines]'), /too slow, used Chrome/);
    await state('idle');
    fishDelay = 0;
    script = [answer('While resting.'), answer('Quick again.')];
    const asleep = fish.length;
    await say('And another');
    await page.waitForFunction(() => window.localVoice === 'While resting.', null, { timeout: 3000 });
    assert.equal(fish.length, asleep, 'no waiting on Fish while it rests');
    await state('idle');
    await win('And another').locator('[aria-label=Close]').click();
    await page.waitForTimeout(350);
    await page.clock.fastForward(301000);
    await say('And another');
    await state('speaking');
    assert.equal(fish.at(-1).body.text, 'Quick again.');
    await state('idle');
    assert.match(await page.textContent('[data-region=statusLines]'), /s wait/);

    // The speed check: a slow voice, then everything quick.
    const spoken = () => page.locator('.win', { has: page.locator('.win-title', { hasText: 'Voice speed check' }) });
    await page.click('[data-open=system]');
    slowVoice = 2800;
    await page.click('[data-action=speed]');
    await page.waitForFunction(() => /The voice you picked is the slow part/.test(document.querySelector('#log').textContent), null, { timeout: 14000 });
    assert.match(await spoken().first().textContent(), /Reaching Fish: 0\.\d+s.*speech service: 0\.\d+s.*Your voice: 2\.\d+s, then 2\.\d+s.*standard voice: 0\.\ds.*handed to Chrome 1 time.*\$1\.50/s);
    await page.screenshot({ path: path.join(shots, 'speed.png') });
    slowVoice = 0;
    await page.click('[data-action=speed]');
    await page.waitForFunction(() => /Fish is quick right now/.test(document.querySelector('#log').textContent), null, { timeout: 9000 });
    assert.equal(await spoken().count(), 1, 'repeat checks share a window');
    await spoken().locator('[aria-label=Close]').click();
    await page.waitForTimeout(350);
    await page.click('[data-open=system]');
    await win('Tell me a story').locator('[aria-label=Close]').click();
    await win('And another').locator('[aria-label=Close]').click();
    await page.waitForTimeout(350);
    await page.click('#tidy');
    await one.locator('[aria-label=Close]').click();
    await page.waitForTimeout(350);
    assert.equal(await one.count(), 0);
    assert.match(await page.textContent('#log'), /First answer/, 'closed replies stay in the history');
    assert.ok(sports.x > area.x);
    const before = await box(win('Sports'));
    await page.reload();
    await page.waitForSelector('[data-panel=sports]');
    await page.waitForTimeout(400);
    near((await box(win('Sports'))).x, before.x, 'panels are remembered after a reload');
    await page.waitForFunction(() => document.querySelector('#log')?.textContent.includes('First answer'));
  }, 'interface');

  await step('refuses when nothing was searched', async () => {
    script = [answer('The price is $412 today.')];
    await say('What is the price of gold today?');
    await lastIs("I won't guess");
    assert.doesNotMatch(await last(), /412/);
    await state('idle');
    scoreboardUp = false;
    script = [call('get_scores', { league: 'nfl', when: 'recent' }), answer('Bengals 28, Colts 17.')];
    await say('What was the latest NFL score?');
    await page.waitForFunction(() => [...document.querySelectorAll('#log .msg.assistant')].filter((n) => n.textContent.includes("I won't guess")).length === 2);
    scoreboardUp = true;
    await state('idle');
  }, 'interface');

  await step('keyboard: / focuses the input; notes open', async () => {
        await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'prompt');
    await page.click('[data-open=notes]');
    await page.waitForSelector('[data-panel=notes] .items li');
    await page.click('[data-open=notes]');
  }, 'interface');

  const hear = (text, final) => page.evaluate(([t, f]) => window.recognizers.filter((r) => r.live).at(-1).hear(t, f), [text, final]);
  await step('hold Space to talk, release to send', async () => {
    script = [answer('Heard you.')];
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.down('Space');
    await state('listening');
    await hear('what time', false);
    assert.equal(await page.inputValue('#prompt'), 'what time');
    await page.waitForTimeout(400);
    await hear('what time is it', true);
    await page.keyboard.up('Space');
    await page.waitForFunction(() => [...document.querySelectorAll('#log .msg.user')].at(-1).textContent === 'what time is it');
    await state('speaking');
    await state('idle');
  }, 'interface');

  await step('Hey Talos wakes, barges in on speech, and ignores other talk', async () => {
    await page.click('#wake-btn');
    script = [answer('A long reply that goes on. '.repeat(10)), answer('Second answer.')];
    await hear('hey Talos tell me a story', true);
    await state('speaking');
    await hear('a long reply that goes on', true);
    assert.equal(await page.getAttribute('#stage', 'data-state'), 'speaking');
    await hear('hey Talos', false);
    await state('listening');
    await hear('hey Talos what is new', true);
    await page.waitForFunction(() => [...document.querySelectorAll('#log .msg.assistant')].at(-1).textContent === 'Second answer.');
    await state('idle');
    await page.click('#wake-btn');
  }, 'interface');

  await step('reloads offline from the service worker, history intact', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(500);
    server.close(); server.closeAllConnections();
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[data-region=online]')?.textContent === 'OFFLINE');
    assert.ok(await page.locator('#log .msg.user').count() >= 2);
    await context.setOffline(false);
  }, 'interface');

  await step('portrait layout keeps the core and input on screen', async () => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(400);
    for (const id of ['#composer', '#toolbar', '[data-hotspot=core]', '[data-hotspot=send]', '[data-hotspot=mic]', '#desk']) {
      const box = await page.locator(id).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 768, `${id} ${JSON.stringify(box)}`);
    }
    await page.screenshot({ path: path.join(shots, 'portrait.png') });
  }, 'interface');

  assert.deepEqual(problems, []);
  await browser.close();
  console.log('all passed');
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
