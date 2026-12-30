# Talos

Static PWA: plain HTML, CSS and ES modules, no build step and no runtime dependencies.

## Rules
- **Use the photo, don't recreate it.** `assets/workspace.webp` is the interface. Never redraw its frames in HTML, CSS or SVG. Overlays add light, mask the sample text baked into the photo, or are windows inside the big empty panel.
- All overlay positions live in `js/ui/ui-map.js` as percentages of the photo (`at()` converts photo pixels).
- **Secrets:** keys live in `localStorage` only. Never log them, put them in URLs, source or commits.
- A window's content is a `[data-panel]` element in `index.html`; its dock button is `[data-open]`. Boxes are percentages of the desk. Panel layouts persist in `localStorage` (`talos.windows`); reply windows don't.
- Panels must show real data or say there is none. Never add made-up figures.
- Model output is untrusted: render it as text nodes, link only http(s), validate tool arguments.
- When adding a JS file, add it to `SHELL` in `sw.js`. **Bump `CACHE` in every release:** pages only update when it changes.

## Layout
- `js/main.js`: wiring, app state (idle, listening, thinking, speaking), keyboard
- `js/ui/`: `ui-map`, `stage` (places overlays), `animation` (canvas), `windows` (`Desk`: the movable windows, dock and tray), `chat` (a window per reply, plus the History log), `panels` (sports, news, activity, system), `drawer` (tasks, notes, memory), `settings-panel`
- `js/ai/`: `providers` (Grok or Groq), `grok` (Responses API client and SSE, used for both), `agent` (tool loop), `prompt`, `feeds` (headline panels), `errors`
- `js/ai/verify.js` decides which questions need a lookup; `js/ai/search.js` runs searches and checks the provider's record that one happened; `js/tools/scores.js` reads ESPN and words the result
- `js/tools/news.js`: sports headlines from ESPN and Bleacher Report, listed without the AI
- `relay/worker.js`: Cloudflare Worker that passes Bleacher Report's feed through live. Deployed by hand in the owner's Cloudflare account; its address goes in `RELAY` in `news.js` and in the CSP (exact host, no wildcard). The saved copy is the fallback
- `js/tools/live.js`: follows one game (ESPN `summary?event=`), polled every 12 seconds; `whatsNew` decides what is worth saying. No AI
- `scripts/headlines.mjs`: run by `.github/workflows/headlines.yml` every 30 minutes; force-pushes Bleacher Report headlines to the one-commit `headlines` branch, since that feed sends no CORS header
- `voice/`: the Bronze voice models and ONNX Runtime Web (vendored). Keep `LICENSE` and `NOTICE.md` with them. If a model file changes, bump `STORE` in `bronze.js`
- `js/voice/`: `tts` (speech queue: Bronze, then Fish, then the browser), `bronze` (downloads and runs the on-device voice), `bronze-worker` (the models), `mic` (push-to-talk, wake word), `speech-text` (sentence splitting), `audio`
- `js/tools/`: `index` (tool schemas and handlers), `alarms` (timers, reminders)
- `js/storage/`: `settings` (localStorage), `db` (IndexedDB), `memory` (history, about me)
- `js/net/endpoints.js`: where API requests go and with which credentials

## APIs
- xAI: `POST /v1/responses`, streamed, `store: false`. Search is `{type:'web_search'}` and `{type:'x_search'}`. Function calls go back with all output items plus `function_call_output`. Schema reference: npm `@grok/sdk` types.
- **Two AI providers**, chosen by key prefix in `js/ai/providers.js` (`gsk_` is Groq, anything else xAI). Never send a key to the other company. The setting is still called `grokKey`.
- Groq: same Responses API at `api.groq.com/openai/v1`, without `store`, `include`, `prompt_cache_key` or `max_turns`. Search is `{type:'browser_search'}`, gpt-oss models only, and can't be combined with structured output. Free tier: 8K tokens a minute, so keep prompts, tools and history small. Docs: console.groq.com/docs (append `.md`).
- Fish Audio: `POST /v1/tts`, engine in the `model` header, voice in `reference_id`. Reference: github.com/fishaudio/docs. An unknown engine name is silently billed as `s3-pro`.

- **No made-up facts:** the model never writes a score (`describeGame` does), and live questions are shown only after `verifiedSearch` returns `searched: true`. Links or citation marks in a reply are not proof. Groq searches use `/chat/completions` because it documents `executed_tools`; its contents for `browser_search` are undocumented, and a missing record means refusing.
- ESPN: `site.api.espn.com`, unofficial, no key. `dates` accepts a day or month; ranges return 400. Its bot filter gives headless Chromium a 403, so don't test it live with Playwright; use curl data.
- **Speed to first sound matters.** Speech is streamed as 24 kHz PCM and plays from its first chunk (`playClip`). Simple score questions skip the AI (`planScores`). Stock phrases are recorded ahead of time by `prepare` and kept in IndexedDB, so give fixed replies `stock: true` and add them there. Searches announce themselves with one, and `Gate` in `search.js` releases text only after a search is on record.
- **CORS:** all three APIs accept direct browser calls (checked 2026-12-26 in Chromium 159), so there is no proxy. xAI allows headers with `*`, which the Fetch spec says should not cover `Authorization`. If Chrome ever enforces that, Grok calls will fail as "unreachable" and a proxy becomes necessary; route it through `js/net/endpoints.js`. The CSP in `index.html` permits only these hosts, ESPN and `raw.githubusercontent.com` (the `headlines` branch).

- **Bronze** needs `'wasm-unsafe-eval'` in the CSP, and several cores only work with the COOP/COEP headers `sw.js` adds, so the first visit runs on one core. Those headers mean every cross-origin request must use CORS.

## Run and test
- `npm start`, then http://localhost:8000 (add `?debug` for a state switcher)
- `npm run test:bronze`: the real on-device voice, plus its failure cases. Run it alone, since it times itself
- `npm test` (unit), `npm run test:e2e` (Playwright, mocked APIs, screenshots in `test-output/`)
