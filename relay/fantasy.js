// Cloudflare Worker: lets Talos use one ESPN fantasy team on a computer that can't run the add-on.
// It holds an ESPN sign-in, so it answers only to the password, only for the team in TEAM_LINK, and can only
// change that lineup or pick up players. Set these under Settings > Variables and Secrets, never in this file:
//   ESPN_S2, SWID, PASSWORD (type: Secret) and TEAM_LINK (type: Text).
const PAGE = 'https://hhenry-68.github.io';

const whole = (value, low = 0, high = 1e10) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Error('bad request');
  return value;
};
const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
async function same(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const headers = { 'Access-Control-Allow-Origin': PAGE, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '86400', 'Cache-Control': 'no-store', Vary: 'Origin' };
    const answer = (value, status = 200) => Response.json(value, { status, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return answer({ message: 'The relay is running. Talos does the rest.' });

    const secret = (name) => String(env[name] ?? '').trim();
    const password = secret('PASSWORD');
    if (password.length < 20) return answer({ error: 'PASSWORD is missing or too short' }, 500);
    if (!(await same(request.headers.get('Authorization') ?? '', `Bearer ${password}`))) return answer({ error: 'wrong password' }, 403);

    const s2 = secret('ESPN_S2').replace(/^espn_s2=/i, '');
    const swid = `{${secret('SWID').replace(/^SWID=/i, '').replace(/[{}]|%7B|%7D/gi, '')}}`;
    const number = (name) => Number(secret('TEAM_LINK').match(new RegExp(`[?&]${name}=(\\d{1,12})(?!\\d)`, 'i'))?.[1]);
    const [league, team] = [number('leagueId'), number('teamId')];
    if (!/^[^\s;,"]{50,}$/.test(s2)) return answer({ error: 'ESPN_S2 is missing or incomplete' }, 500);
    if (!/^\{[0-9a-f-]{36}\}$/i.test(swid)) return answer({ error: 'SWID is missing or incomplete' }, 500);
    if (!league || !team) return answer({ error: 'TEAM_LINK is missing or has no league and team number' }, 500);

    async function send(host, path, options = {}) {
      let response;
      try {
        response = await fetch(`https://lm-api-${host}.fantasy.espn.com/apis/v3/games/ffl/seasons/${path}`, {
          redirect: 'manual', signal: AbortSignal.timeout(12000), ...options,
          headers: { Accept: 'application/json', Cookie: `espn_s2=${s2}; SWID=${swid}`, ...options.headers },
        });
      } catch { return { ok: false, status: 0 }; }
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) };
    }

    try {
      const m = await request.json();
      const season = whole(m.season, 2020, 2100);
      if (m.op === 'schedule') return answer(await send('reads', `${season}?view=proTeamSchedules_wl`));
      if (m.league !== league) return answer({ error: 'The team link in Talos doesn\'t match TEAM_LINK' }, 400);
      const base = `${season}/segments/0/leagues/${league}`;
      if (m.op === 'league') return answer(await send('reads', `${base}?view=mSettings&view=mTeam&view=mRoster&view=mMatchupScore&view=mStatus`));
      const period = whole(m.period, 1, 30);
      if (m.op === 'players') {
        const players = { limit: 25, ...(m.name
          ? { filterName: { value: String(m.name).slice(0, 60) }, sortPercOwned: { sortPriority: 1, sortAsc: false } }
          : { filterStatus: { value: ['FREEAGENT', 'WAIVERS'] }, filterSlotIds: { value: [whole(m.slot, 0, 24)] }, sortAppliedStatTotal: { sortPriority: 1, sortAsc: false, value: `11${season}${period}` } }) };
        // Header values must be plain ASCII, so accents are escaped.
        const filter = JSON.stringify({ players }).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
        return answer(await send('reads', `${base}?view=kona_player_info&scoringPeriodId=${period}`, { headers: { 'X-Fantasy-Filter': filter } }));
      }
      const lineup = m.type === 'ROSTER';
      if (m.op !== 'move' || m.team !== team || (!lineup && !['FREEAGENT', 'WAIVER'].includes(m.type)) || !Array.isArray(m.items) || !m.items.length || m.items.length > 40) throw new Error('bad request');
      const items = m.items.map((item) => {
        const playerId = whole(item.playerId, -1e6);
        if (lineup) return { playerId, type: 'LINEUP', fromLineupSlotId: whole(item.from, 0, 24), toLineupSlotId: whole(item.to, 0, 24) };
        if (item.type === 'ADD') return { playerId, type: 'ADD', toTeamId: team };
        if (item.type === 'DROP') return { playerId, type: 'DROP', fromTeamId: team };
        throw new Error('bad request');
      });
      const body = { isLeagueManager: false, teamId: team, type: m.type, memberId: swid, scoringPeriodId: period, executionType: 'EXECUTE', items };
      if (m.type === 'WAIVER') body.bidAmount = whole(m.bid ?? 0, 0, 100000);
      return answer(await send('writes', `${base}/transactions/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    } catch { return answer({ error: 'bad request' }, 400); }
  },
};
