# Talos

A voice-and-text assistant that runs in Chrome on a Chromebook. Grok (xAI) does the thinking and searching, Fish Audio does the voice, and your own artwork is the interface. There is nothing to build.

> **Never commit API keys.** Enter them only in the app's Settings panel. `.env*` is git-ignored.

## Run it

Chrome only allows the microphone on `https://` or `localhost`, so opening `index.html` as a file will not work.

### Option 1: host it, then install it (recommended)

1. Put this folder in a GitHub repository.
2. On GitHub: **Settings > Pages > Deploy from a branch**, choose `main` and `/ (root)`, then **Save**.
3. Open the `https://<you>.github.io/<repo>/` address it gives you in Chrome.
4. Click the install icon in the address bar (or **⋮ > Cast, save and share > Install page as app**).
5. Right-click Talos on the shelf and choose **Pin**.

Netlify also works: sign in at app.netlify.com/drop and drag this folder in.

The page is public, but your keys are not in it. Each visitor must enter their own.

### Option 2: run it on the Chromebook with Linux

1. Turn on Linux: **Settings > About ChromeOS > Developers > Linux development environment**.
2. Copy this folder into **Linux files**, then in the Terminal:

   ```bash
   cd ~/talos && python3 -m http.server 8000
   ```

3. Open <http://localhost:8000> in Chrome.

## Enter your keys

Settings opens by itself the first time. Later, use the gear at the top right or the Control icon.

| Field | Where to get it |
| --- | --- |
| Grok API key | console.x.ai > API Keys. The account needs credit. |
| Model | Leave as `grok-4.7` unless xAI recommends a newer one. |
| Fish API key | fish.audio/app/api-keys |
| Voice model ID | Open a voice on fish.audio and paste the page link; Talos extracts the ID. |
| Speech engine | S3 Pro free tier costs nothing within fair use. The paid version starts speaking sooner. |

Press **Test Grok** and **Test voice**, then **Save**.

Keys are stored unencrypted in this browser's `localStorage`, so use Talos on your own ChromeOS account and set a spending limit with each provider.

## Use it

| Do this | To |
| --- | --- |
| Hold Space, or tap Space, the waveform or the core | Talk |
| Esc, the square button, or tap the core | Stop |
| `/` | Type |
| Microphone button, top right | Turn "Hey Talos" on or off |
| Speaker button | Mute or unmute spoken replies |
| Tap Active Processes, Memory Summary or the Memory icon | Edit tasks, notes and memory |
| Tap a news, insight or prediction panel | Fetch fresh headlines (one paid Grok search) |

Things to try:

- "Talos, what's the latest on tonight's game?"
- "Set a 25 minute focus timer."
- "Explain this ChromeOS error."
- "Quiz me on photosynthesis."
- "Give me my daily briefing."
- "Remember that I follow the Bengals."

## Good to know

- **Timers and reminders only sound while Talos is open.** Missed ones appear when you reopen it.
- **Speech recognition is Chrome's.** It sends microphone audio to Google. "Hey Talos" mode keeps the mic open while Talos is on screen.
- **Costs:** Grok bills for tokens and for each search. "Low" thinking effort is the cheapest and quickest.
- The Performance panel shows real figures a web page can read: frame rate, battery, app memory and network. The small charts are part of the artwork and carry no data.

## Adjust the look

Every overlay position is in `js/ui/ui-map.js`, in percentages of the photo. Open the app with `?debug` to switch animation states without keys.

## Troubleshooting

- **"I could not reach Grok"** while online: a school or work network, or an extension, is probably blocking `api.x.ai`. The same goes for Fish Audio and `api.fish.audio`.
- **No voice, only Chrome's:** open Settings and press **Test voice**; it says what Fish Audio objected to.
- **Mic blocked:** click the icon left of the address bar and allow the microphone.
- No proxy or server is needed. Both services accept requests straight from the browser.

## Test

```bash
npm test
```

```bash
npm run test:e2e
```

The second needs Playwright. It uses stand-ins for both APIs and spends nothing.
