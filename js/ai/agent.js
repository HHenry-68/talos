// One user turn. Questions about live facts take a checked path: the data is fetched first, and the
// reply is shown only if it rests on that data. Everything else streams, with local tools available.
import { streamResponse, ServiceError } from './grok.js';
import { systemPrompt } from './prompt.js';
import { verifiedSearch } from './search.js';
import { route, claimsScore, isPast } from './verify.js';
import { toolSchemas, runTool } from '../tools/index.js';
import { scoreTool, fetchScores, describeGames, planScores } from '../tools/scores.js';
import { planNews, fetchNews, describeNews } from '../tools/news.js';
import { planPictures, fetchPictures, describePictures } from '../tools/pictures.js';
import { wantsChart, fetchChart, describeChart, NO_DATA } from '../tools/charts.js';
import { planLive, runLive, following } from '../tools/live.js';
import { aboutMe, history, recentHistory, remember } from '../storage/memory.js';
import { provider, activeModel } from './providers.js';
import { isReady } from '../net/endpoints.js';

const MAX_ROUNDS = 5;
const cacheKey = `talos-${crypto.randomUUID()}`;
export const UNVERIFIED = "I couldn't confirm that with a live source, so I won't guess. Try again in a minute, or ask it another way.";

class NeedsChecking extends Error {}

export async function ask(text, { signal, onText, onActivity, onRestart, onLookup, onCard } = {}) {
  if (!(await isReady('grok'))) throw new ServiceError('nokey');
  const started = performance.now();
  const sources = new Map();
  const search = provider().searchTools(activeModel());
  const input = [
    { role: 'system', content: systemPrompt({ about: await aboutMe(), search: search[0]?.type }) },
    ...(await recentHistory()).map(({ role, content }) => ({ role, content })),
    { role: 'user', content: text },
  ];
  let latency = 0;
  const show = (delta) => { latency ||= Math.round(performance.now() - started); onText?.(delta); };

  const call = (request, stream) => streamResponse({ prompt_cache_key: cacheKey, max_turns: 6, ...request }, {
    signal,
    onText: stream,
    onItem(item, phase) {
      if (phase === 'added') onActivity?.(item.type);
      for (const part of item.content ?? []) {
        for (const note of part.annotations ?? []) {
          if (note.type === 'url_citation') sources.set(note.url, note.title);
        }
      }
    },
  });

  let told = false;
  const lookingUp = () => { if (!told) { told = true; onLookup?.(); } };

  // Web search is mandatory here. Without the provider's record of a search, there is no answer.
  async function live(messages = input, { allowScores = true } = {}) {
    if (!search.length) return { reply: UNVERIFIED };
    onActivity?.('web_search');
    lookingUp();
    // Text arrives here only once a search is on record. Without a scoreboard, hold it to check for scores.
    const found = await verifiedSearch({ input: messages, signal, ...(allowScores && { onText: show }) });
    if (!found.searched || !found.text.trim() || (!allowScores && claimsScore(found.text))) return { reply: UNVERIFIED };
    for (const [url, title] of found.sources) sources.set(url, title);
    return { reply: found.text, verified: true, shown: allowScores };
  }

  // Plain questions go straight to the feed. For the rest, the model picks the league, team and dates.
  // Either way the scores are worded from the feed itself.
  async function scores() {
    onActivity?.('web_search');
    const plan = planScores(text);
    if (plan) {
      try {
        const data = await fetchScores(plan, signal);
        if (data.games.length) {
          sources.set(data.source, 'ESPN');
          return { reply: describeGames(data), verified: true };
        }
      } catch (error) { if (signal?.aborted) throw error; }
    }
    lookingUp();
    const items = await call({ input, tools: [scoreTool], tool_choice: 'required' });
    const request = items.find((item) => item.type === 'function_call');
    let data;
    try { data = await fetchScores(JSON.parse(request.arguments), signal); }
    catch (error) {
      if (signal?.aborted) throw error;
      return live(input, { allowScores: false }); // no scoreboard, so no scores
    }
    if (!data.games.length) return live();
    sources.set(data.source, 'ESPN');
    return { reply: describeGames(data), verified: true };
  }

  // Sports news comes straight from ESPN and Bleacher Report. If neither has anything, search the web.
  async function news(plan) {
    onActivity?.('web_search');
    let stories = [];
    try { stories = await fetchNews(plan, signal, { live: true }); } catch (error) { if (signal?.aborted) throw error; }
    if (!stories.length) return live();
    for (const { url, title } of stories) sources.set(url, title);
    return { reply: describeNews(stories, plan), verified: true };
  }

  async function open() {
    const messages = [...input];
    let reply = '';
    let doubtful = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let roundText = '';
      const output = await call({
        input: messages, tools: [...search, ...toolSchemas], ...(round === MAX_ROUNDS - 1 && { tool_choice: 'none' }),
      }, (delta) => {
        const joined = !roundText && reply ? `\n\n${delta}` : delta;
        roundText += delta;
        reply += joined;
        // Nothing more is shown or spoken once a score turns up in an unplanned answer.
        doubtful ||= claimsScore(reply);
        if (!doubtful) show(joined);
      });
      // Look it up instead: old games by search, the rest on the scoreboard. The full reply says which.
      if (doubtful) throw new NeedsChecking(isPast(`${text} ${reply}`) ? 'live' : 'scores');
      const calls = output.filter((item) => item.type === 'function_call');
      if (!calls.length) break;
      messages.push(...provider().replay(output));
      for (const { name, arguments: args, call_id } of calls) {
        messages.push({ type: 'function_call_output', call_id, output: JSON.stringify(await runTool(name, args)) });
      }
      signal?.throwIfAborted();
      if (calls.some((c) => c.name === 'daily_briefing')) return { ...(await live(messages)), kind: 'live' };
    }
    return { reply, shown: true };
  }

  // Pictures and graphs. The words and every figure come from the data, never from the model.
  async function showing() {
    const wanted = planPictures(text);
    if (wanted) {
      onActivity?.('web_search');
      const found = await fetchPictures(wanted, signal);
      if (found.pictures?.length) onCard?.(found);
      return describePictures(found, wanted.subject);
    }
    if (!wantsChart(text)) return null;
    onActivity?.('web_search');
    lookingUp();
    const recent = input.slice(1);
    // The AI fills in one tool: which data to use. It is never asked for a number.
    const choose = async (tool, prompt) => {
      const items = await call({ input: [{ role: 'system', content: prompt }, ...recent], tools: [tool], tool_choice: 'required', max_output_tokens: 1500 });
      const args = JSON.parse(items.find((item) => item.type === 'function_call')?.arguments ?? 'null');
      if (!args || typeof args !== 'object') throw new Error('no choice');
      return args;
    };
    try {
      const chart = await fetchChart(text, choose, signal);
      onCard?.(chart);
      return describeChart(chart);
    } catch (error) {
      if (signal?.aborted || error instanceof ServiceError) throw error;
      return NO_DATA;
    }
  }
  let caption;
  try { caption = await showing(); } catch (error) {
    if (signal?.aborted || error instanceof ServiceError) throw error;
    caption = "I couldn't reach the picture library. A school or work filter may be blocking it, or it may be down for a moment.";
  }
  if (caption) {
    show(caption);
    await remember(text, caption, { kind: 'open', verified: true });
    return { reply: caption, sources, latency };
  }

  const livePlan = planLive(text, Boolean(following()));
  if (livePlan) {
    onActivity?.('web_search');
    const reply = await runLive(livePlan, text, signal);
    if (reply) {
      show(reply);
      await remember(text, reply, { kind: 'scores', verified: true });
      return { reply, sources, latency };
    }
  }

  const newsPlan = planNews(text);
  let kind = newsPlan ? 'live' : route(text, (await history()).at(-1)?.kind);
  let result;
  if (kind === 'open') {
    try { result = await open(); } catch (error) {
      if (!(error instanceof NeedsChecking)) throw error;
      onRestart?.();
      kind = error.message;
    }
  }
  if (newsPlan) result = await news(newsPlan);
  if (!result) result = kind === 'scores' ? await scores() : await live();
  const { reply, verified = false, shown } = result;
  if (!reply.trim()) throw new ServiceError('interrupted');
  if (!shown) show(reply);
  await remember(text, reply, { kind: result.kind ?? kind, verified });
  return { reply, sources, latency };
}
