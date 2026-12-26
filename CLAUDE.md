# Talos

Static PWA: plain HTML, CSS and ES modules, no build step and no runtime dependencies.

## Rules
- **Use the photo, don't recreate it.** `assets/interface.webp` is the interface. Never redraw its panels in HTML, CSS or SVG. Overlays only add light, or mask the sample text baked into the photo with live text.
- All overlay positions live in `js/ui/ui-map.js` as percentages of the photo (`at()` converts photo pixels).
- **Secrets:** keys live in `localStorage` only. Never log them, put them in URLs, source or commits.
- Panels must show real data or say there is none. Never add made-up figures.
- Model output is untrusted: render it as text nodes, link only http(s), validate tool arguments.
- When adding a JS file, add it to `SHELL` in `sw.js`. Bump `CACHE` there when removing files.

## Layout
- `js/main.js`: wiring, app state (idle, listening, thinking, speaking), keyboard
- `js/ui/`: `ui-map`, `stage` (places overlays), `animation` (canvas), `chat`, `panels`, `settings-panel`, `drawer`
- `js/ai/`: `grok` (Responses API and SSE), `agent` (tool loop), `prompt`, `feeds` (headline panels), `errors`
- `js/voice/`: `tts` (Fish queue and browser fallback), `mic` (push-to-talk, wake word), `speech-text` (sentence splitting), `audio`
- `js/tools/`: `index` (tool schemas and handlers), `alarms` (timers, reminders)
- `js/storage/`: `settings` (localStorage), `db` (IndexedDB), `memory` (history, about me)
- `js/net/endpoints.js`: where API requests go and with which credentials

## APIs
- xAI: `POST /v1/responses`, streamed, `store: false`. Search is `{type:'web_search'}` and `{type:'x_search'}`. Function calls go back with all output items plus `function_call_output`. Schema reference: npm `@grok/sdk` types.
- Fish Audio: `POST /v1/tts`, engine in the `model` header, voice in `reference_id`. Reference: github.com/fishaudio/docs. An unknown engine name is silently billed as `s3-pro`.

- **CORS:** both APIs accept direct browser calls (checked 2026-12-26 in Chromium 159), so there is no proxy. xAI allows headers with `*`, which the Fetch spec says should not cover `Authorization`. If Chrome ever enforces that, Grok calls will fail as "unreachable" and a proxy becomes necessary; route it through `js/net/endpoints.js`. The CSP in `index.html` permits only these two hosts.

## Run and test
- `npm start`, then http://localhost:8000 (add `?debug` for a state switcher)
- `npm test` (unit), `npm run test:e2e` (Playwright, mocked APIs, screenshots in `test-output/`)
