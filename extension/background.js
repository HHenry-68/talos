// Passes a few fixed requests from Talos to ESPN Fantasy, using the ESPN sign-in already in this browser.
// It never reads, stores or passes on the sign-in. It can change a lineup and pick up players, nothing else.
const PAGE = 'https://hhenry-68.github.io/talos/';
const league = (host, m) => `https://lm-api-${host}.fantasy.espn.com/apis/v3/games/ffl/seasons/${m.season}/segments/0/leagues/${m.league}`;

const whole = (value, low = 0, high = 1e10) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Error('bad request');
  return value;
};

async function send(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000), ...options });
  } catch { return { ok: false, status: 0 }; }
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

const actions = {
  hello: () => ({ ok: true, version: chrome.runtime.getManifest().version }),
  league: (m) => send(`${league('reads', m)}?${['mSettings', 'mTeam', 'mRoster', 'mMatchupScore', 'mStatus'].map((v) => `view=${v}`).join('&')}`),
  schedule: (m) => send(`https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${m.season}?view=proTeamSchedules_wl`),
  players(m) {
    const period = whole(m.period, 1, 30);
    const players = { limit: 25, ...(m.name
      ? { filterName: { value: String(m.name).slice(0, 60) }, sortPercOwned: { sortPriority: 1, sortAsc: false } }
      : { filterStatus: { value: ['FREEAGENT', 'WAIVERS'] }, filterSlotIds: { value: [whole(m.slot, 0, 24)] }, sortAppliedStatTotal: { sortPriority: 1, sortAsc: false, value: `11${m.season}${period}` } }) };
    return send(`${league('reads', m)}?view=kona_player_info&scoringPeriodId=${period}`, { headers: { 'X-Fantasy-Filter': JSON.stringify({ players }) } });
  },
  move(m) {
    const team = whole(m.team, 1, 1000);
    const lineup = m.type === 'ROSTER';
    if (!lineup && !['FREEAGENT', 'WAIVER'].includes(m.type)) throw new Error('bad request');
    if (!Array.isArray(m.items) || !m.items.length || m.items.length > 40) throw new Error('bad request');
    const items = m.items.map((item) => {
      const playerId = whole(item.playerId, -1e6);
      if (lineup) return { playerId, type: 'LINEUP', fromLineupSlotId: whole(item.from, 0, 24), toLineupSlotId: whole(item.to, 0, 24) };
      if (item.type === 'ADD') return { playerId, type: 'ADD', toTeamId: team };
      if (item.type === 'DROP') return { playerId, type: 'DROP', fromTeamId: team };
      throw new Error('bad request');
    });
    const body = { isLeagueManager: false, teamId: team, type: m.type, memberId: String(m.member).slice(0, 60), scoringPeriodId: whole(m.period, 1, 30), executionType: 'EXECUTE', items };
    if (m.type === 'WAIVER') body.bidAmount = whole(m.bid ?? 0, 0, 100000);
    return send(`${league('writes', m)}/transactions/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  },
};

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  (async () => {
    if (!sender.url?.startsWith(PAGE) || !Object.hasOwn(actions, message?.op)) throw new Error('not allowed');
    if (message.op !== 'hello') { whole(message.season, 2020, 2100); if (message.op !== 'schedule') whole(message.league, 1); }
    return actions[message.op](message);
  })().then(reply, (error) => reply({ ok: false, status: -1, error: error.message }));
  return true;
});
