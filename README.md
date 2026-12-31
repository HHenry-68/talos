# Talos

A voice-and-text assistant that runs in Chrome on a Chromebook. Grok (xAI) or Groq does the thinking and searching, Fish Audio or Deepgram does the voice, and your own artwork is the interface. There is nothing to build.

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
| API key | A **Groq** key (`gsk_…`, from console.groq.com/keys) or a **Grok** key (`xai-…`, from console.x.ai, needs credit). Talos tells them apart. |
| Model | Leave blank for the default: `openai/gpt-oss-120b` on Groq, `grok-4.7` on Grok. |
| Talos speaks with | Fish Audio or Deepgram. If the chosen one fails and the other has a key, the other takes over. |
| Deepgram API key | console.deepgram.com. New accounts get $200 of credit that doesn't expire, with no card. Account holders must be 18 or older. |
| Fish API key | fish.audio/app/api-keys |
| Voice model ID | Open a voice on fish.audio and paste the page link; Talos extracts the ID. |
| Speech engine | S3 Pro free tier costs nothing within fair use. The paid version starts speaking sooner. |

Press **Test key** and **Test voice**, then **Save**.

Keys are stored unencrypted in this browser's `localStorage`, so use Talos on your own ChromeOS account and set a spending limit with each provider.

## Use it

| Do this | To |
| --- | --- |
| Hold Space, or tap Space, the waveform or the core | Talk |
| Esc, the square button, or tap the core | Stop |
| `/` | Type |
| Microphone button | Turn "Hey Talos" on or off |
| Speaker button | Mute or unmute spoken replies |
| Drag a window's title bar | Move it |
| Drag any edge or corner | Resize it |
| Drag it most of the way off a side, flick it at an edge, or press – | Slide it away |
| Tap its name at the bottom | Bring it back |
| × | Close it. Replies stay in History |
| Double-click a title bar | Fill the panel, or go back |
| Tidy, Clear (or say "Tidy up" or "Clear the screen") | Arrange the open windows in a grid, or slide them all away |
| Sports, News, Active, Tasks, Notes, Memory, History, System | Open that window |
| Update, in News | Fetch fresh headlines (one search on your AI key) |
| Update, in Sports | Refresh from ESPN's scoreboard (free, no key) |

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
- **Groq's free plan is small:** as of December 2026, 10 requests a minute, 100 a day, and 8,000 tokens a minute for the default model. Web searches use a lot of that. Talos waits out short limits and tells you about long ones. Upgrading at console.groq.com raises them.
- **Groq has no X (Twitter) search.**
- **Scores come from ESPN's public scoreboard, never from the AI**, which can invent them. The feed is unofficial and could change or stop. Covered: NFL, college football, NBA, WNBA, men's college basketball, MLB, NHL, Premier League, MLS.
- **Live games:** say "Follow the Bengals game" and Talos announces scores, period ends and the final by itself (for basketball: lead changes, quarter ends and close finishes). "What's happening in the Bengals game?" gives the score and last play; "Stop following" ends it. One game at a time, and only while Talos is open. Chrome slows hidden tabs, so updates can be up to a minute late there.
- **Sports news** ("Any NBA news?", "What's the latest on the Bengals?") lists real headlines from ESPN and Bleacher Report. A scheduled GitHub job saves the Bleacher Report ones about every 30 minutes, so they can lag. For live ones, deploy `relay/worker.js` as a free Cloudflare Worker, then put its address in `RELAY` in `js/tools/news.js` and in the `connect-src` list in `index.html`. GitHub pauses scheduled jobs in repositories with no activity for 60 days; turn it back on in the Actions tab under "Headlines".
- **News, prices and similar questions need proof of a search.** If the AI service has no record of one, Talos says it couldn't confirm the answer. A searched answer can still be wrong, so check the linked sources when it matters.
- **Pictures:** "Show me pictures of a red panda" finds real photos from Wikipedia, Wikimedia Commons and Openverse, plus ESPN for athletes. Tap one to enlarge it; "show me more" gets others. Every picture must name what you asked for, so Talos may show few or none rather than a wrong one. ESPN's photos are copyrighted: fine to look at, not to reuse. Talos can't generate pictures.
- **Graphs:** "Graph the population of Japan and Germany since 1990", "Graph the Bengals' points this season", "Make a bar chart of the tallest buildings", or give your own numbers. The AI only chooses the data; every number is read straight from ESPN, the World Bank or a Wikipedia table, with a link and a "Show the numbers" list. If there is no such table, Talos says so. The AI can still choose a table that isn't quite what you meant, so check the title and source.
- **The win chance** is worked out from betting odds. It is not a prediction by Talos.
- **Speed:** ordinary answers and simple scores start speaking within about a second or two on a good connection. News needs a real web search, so Talos says "Let me check" first and answers a few seconds later.
- **Voice delays:** Fish Audio's free engine has no speed guarantee. If a sentence takes more than 4 seconds, with either service, Chrome's voice takes over for 5 minutes, then Talos tries again. The System window shows the last wait, and its "Check voice speed" button tests whether the network, the chosen voice or Fish's free queue is to blame.
- **Costs:** Grok bills for tokens and for each search. "Low" thinking effort is the cheapest and quickest.
- **Windows:** each reply opens its own. After four, the oldest one you haven't moved slides away by itself. Sports, Notes and the other built-in windows remember their place; reply windows close on reload, but History keeps the conversation.
- The System window shows real figures a web page can read: frame rate, battery, app memory and network.

## Adjust the look

Every overlay position is in `js/ui/ui-map.js`, in percentages of the photo. Open the app with `?debug` to switch animation states without keys.

## Troubleshooting

- **"I could not reach Groq"** (or Grok) while online: a school or work network, or an extension, is probably blocking `api.groq.com` or `api.x.ai`. The same goes for Fish Audio (`api.fish.audio`) and Deepgram (`api.deepgram.com`).
- **Updates** load by themselves within a few seconds of opening Talos, once no reply windows are open. The System window shows the version number.
- **No voice, only Chrome's:** open Settings and press **Test voice**; it says what the voice service objected to.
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
