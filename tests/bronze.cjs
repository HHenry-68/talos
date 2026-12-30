// Runs the real Bronze voice models in Chromium: download, speech, reload, and every way it can fail.
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.json': 'application/json' };

(async () => {
  let downloads = 0;
  const server = createServer(async (req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (file.endsWith('.onnx')) downloads++;
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(body); }
    catch { res.writeHead(404).end(); }
  }).listen(0);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

  const visit = async (break_) => {
    const context = await browser.newContext({ serviceWorkers: break_ ? 'block' : 'allow' });
    await context.addInitScript(() => { localStorage.getItem('talos.settings') ?? localStorage.setItem('talos.settings', JSON.stringify({ grokKey: 'gsk_x', fishKey: 'test-fish' })); });
    const page = await context.newPage();
    const fish = [];
    page.on('pageerror', (e) => assert.fail(e.message));
    await context.route('https://**', (route) => route.abort());
    await context.route('https://api.fish.audio/**', (route) => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      fish.push(route.request().postDataJSON().text);
      return route.fulfill({ headers, body: Buffer.alloc(24000, 40) });
    });
    await break_?.(context);
    await page.goto(`http://localhost:${server.address().port}/`);
    const info = () => page.evaluate(async () => ({ ...(await import('./js/voice/bronze.js')).bronze, cores: crossOriginIsolated }));
    const settle = async (want) => {
      for (let i = 0; i < 150 && !['ready', 'slow', 'failed'].includes((await info()).state); i++) await page.waitForTimeout(200);
      assert.equal((await info()).state, want);
    };
    const state = (s) => page.waitForFunction((v) => document.getElementById('stage').dataset.state === v, s, { timeout: 9000 });
    const say = async (text) => { await page.fill('#prompt', text); await page.press('#prompt', 'Enter'); };
    return { context, page, fish, info, settle, state, say };
  };

  const a = await visit();
  await a.settle('ready');
  assert.match(await a.page.textContent('#toasts'), /Downloading.*Bronze is ready/);
  const before = a.fish.length; // Fish may have filled in while Bronze downloaded
  await a.say('tidy up');
  await a.state('speaking');
  await a.state('idle');
  assert.equal(a.fish.length, before, 'Bronze speaks without Fish');
  const [clip, dropped] = await a.page.evaluate(async () => {
    const { speakBronze } = await import('./js/voice/bronze.js');
    const stop = new AbortController();
    const first = speakBronze('It starts at 8:20 PM, and tickets cost $45.50 🏈 – “great” value.');
    const second = speakBronze('This one is interrupted.', stop.signal).then(() => 'spoken', (error) => error.name);
    stop.abort();
    const { samples, rate } = await first;
    return [{ seconds: samples.length / rate, peak: samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }, await second];
  });
  assert.ok(clip.seconds > 3 && clip.seconds < 12 && clip.peak > 0.1, JSON.stringify(clip));
  assert.equal(dropped, 'AbortError');
  assert.equal(downloads, 4);
  await a.page.reload();
  await a.settle('ready');
  assert.equal(downloads, 4, 'saved after the first download');
  assert.ok((await a.info()).cores, 'can use several cores');
  await a.page.click('[data-open=system]');
  assert.match(await a.page.textContent('[data-region=statusLines]'), /Version: ?\d+.*Voice: ?Bronze \(/);
  await a.context.close();
  console.log('ok - downloads once, speaks by itself, survives a reload');

  const b = await visit((context) => context.route('**/vocoder.int8.onnx', (route) => route.abort()));
  await b.settle('failed');
  assert.match(await b.page.textContent('#toasts'), /could not load/);
  await b.say('tidy up');
  await b.state('speaking');
  assert.ok(b.fish.length, 'Fish fills in');
  await b.context.close();
  console.log('ok - Fish fills in when the download fails');

  const c = await visit((context) => context.route('**/bronze-worker.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'onmessage = ({ data }) => postMessage({ id: data.id, result: { share: 2.5, steps: 5 } })' })));
  await c.settle('slow');
  assert.match(await c.page.textContent('#toasts'), /too slow/);
  await c.say('tidy up');
  await c.state('speaking');
  assert.ok(c.fish.length);
  console.log('ok - Fish fills in on a slow device');

  await browser.close();
  console.log('all passed');
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
