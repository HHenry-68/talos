// Runs the real add-on in Chrome against a stand-in for ESPN. Nothing leaves this machine.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { chromium } = require('playwright');
const data = require('./fantasy-data.cjs');

const root = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'talos-'));
  let context, server;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${temp}/k`, '-out', `${temp}/c`, '-days', '2', '-subj', '/CN=test'], { stdio: 'ignore' });
    const league = data.league();
    const seen = [];
    server = https.createServer({ key: fs.readFileSync(`${temp}/k`), cert: fs.readFileSync(`${temp}/c`) }, (request, response) => {
      const url = new URL(request.url, `https://${request.headers.host}`);
      const json = (value, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
      if (url.hostname.endsWith('fantasy.espn.com')) {
        let body = '';
        request.on('data', (chunk) => { body += chunk; }).on('end', () => {
          seen.push({ host: url.hostname, method: request.method, path: url.pathname, cookie: request.headers.cookie ?? '', body: body && JSON.parse(body) });
          if (!/espn_s2=/.test(request.headers.cookie ?? '')) return json({ messages: ['You are not authorized'] }, 401);
          if (request.method === 'POST') {
            for (const item of JSON.parse(body).items) league.teams[1].roster.entries.find((e) => e.playerId === item.playerId).lineupSlotId = item.toLineupSlotId;
            return json({});
          }
          json(url.searchParams.get('view') === 'proTeamSchedules_wl' ? data.schedule(Date.now() + 3600_000) : league);
        });
        return;
      }
      if (url.hostname === 'hhenry-68.github.io' || url.hostname === 'other.example') {
        const file = path.join(root, url.pathname.replace(/^\/talos/, '').replace(/\/$/, '/index.html'));
        if (file.startsWith(root) && fs.existsSync(file)) { response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain' }); return response.end(fs.readFileSync(file)); }
      }
      response.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const extension = path.join(root, 'extension');
    context = await chromium.launchPersistentContext(`${temp}/profile`, { channel: 'chromium', args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`] });
    await context.addInitScript(() => localStorage.setItem('talos.settings', JSON.stringify({ grokKey: 'gsk_test', voiceOn: false, fantasyTeam: 'https://fantasy.espn.com/football/team?leagueId=77&teamId=3' })));
    const page = await context.newPage();
    await page.goto('https://hhenry-68.github.io/talos/');
    const last = (text) => page.waitForFunction((t) => [...document.querySelectorAll('#log .assistant')].at(-1)?.textContent.includes(t), text, { timeout: 15000 });
    const say = async (text) => { await page.fill('#prompt', text); await page.press('#prompt', 'Enter'); };

    await say('Check my lineup');
    await last("make sure you're signed in");
    console.log('ok - says so when ESPN is not signed in');

    await context.addCookies([{ name: 'espn_s2', value: 'secret', domain: '.espn.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
    await say('Check my lineup');
    await last('Start Breece Hall');
    assert.ok(seen.every((r) => r.method === 'GET'));
    await say('Yes');
    await last('ESPN shows the change');
    const moves = seen.filter((r) => r.method === 'POST');
    assert.equal(moves.length, 1);
    assert.equal(moves[0].host, 'lm-api-writes.fantasy.espn.com');
    assert.match(moves[0].path, /^\/apis\/v3\/games\/ffl\/seasons\/20\d\d\/segments\/0\/leagues\/77\/transactions\/$/);
    assert.deepEqual(moves[0].body, { isLeagueManager: false, teamId: 3, type: 'ROSTER', memberId: '{A}', scoringPeriodId: 16, executionType: 'EXECUTE',
      items: [{ playerId: 5, type: 'LINEUP', fromLineupSlotId: 20, toLineupSlotId: 2 }, { playerId: 2, type: 'LINEUP', fromLineupSlotId: 2, toLineupSlotId: 20 }] });
    console.log('ok - makes a confirmed move with the browser sign-in');

    assert.ok(!(await page.evaluate(async () => JSON.stringify([{ ...localStorage }, document.cookie]))).includes('secret'));
    const id = await page.evaluate(async () => (await import('./js/tools/fantasy.js')).ADD_ON);
    const ask = (message) => page.evaluate(([to, m]) => new Promise((resolve) => chrome.runtime.sendMessage(to, m, resolve)), [id, message]);
    const base = { op: 'move', season: 2026, league: 77, team: 3, member: 'x', period: 16 };
    for (const bad of [{ op: 'trade' }, { ...base, type: 'TRADE', items: [{ playerId: 1 }] }, { ...base, league: '77/../1', type: 'ROSTER', items: [] }, { ...base, type: 'FREEAGENT', items: [{ playerId: 1, type: 'TRADE' }] }]) assert.equal((await ask(bad)).ok, false);
    assert.equal(seen.filter((r) => r.method === 'POST').length, 1);
    const stranger = await context.newPage();
    await stranger.goto('https://other.example/talos/README.md');
    assert.equal(await stranger.evaluate(() => typeof globalThis.chrome?.runtime?.sendMessage), 'undefined');
    console.log('ok - refuses anything else, and other sites cannot reach it');
    console.log('all passed');
  } finally {
    await context?.close();
    server?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exit(1); });
