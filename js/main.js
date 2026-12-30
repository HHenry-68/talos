import { buildStage, el } from './ui/stage.js';
import { Animation } from './ui/animation.js';
import { Chat } from './ui/chat.js';
import { Desk, windowCommand } from './ui/windows.js';
import { Panels } from './ui/panels.js';
import { initSettings, openSettings } from './ui/settings-panel.js';
import { initDrawer } from './ui/drawer.js';
import { settings, saveSettings } from './storage/settings.js';
import { history } from './storage/memory.js';
import { get } from './storage/db.js';
import { ask } from './ai/agent.js';
import { refreshFeeds, refreshSports } from './ai/feeds.js';
import { explain } from './ai/errors.js';
import { isReady } from './net/endpoints.js';
import { bronze, startBronze } from './voice/bronze.js';
import { Speaker, prepare } from './voice/tts.js';
import { Mic } from './voice/mic.js';
import { SentenceSplitter } from './voice/speech-text.js';
import { audioContext, chime } from './voice/audio.js';
import { startLive } from './tools/live.js';
import { startAlarms, notify } from './tools/alarms.js';

const LABELS = { idle: 'STANDING BY', listening: 'LISTENING', thinking: 'ANALYZING', speaking: 'SPEAKING' };
const $ = (id) => document.getElementById(id);

const stage = buildStage();
const prompt = $('prompt');
const animation = new Animation($('fx'));
const desk = new Desk();
const chat = new Chat(desk);
const panels = new Panels(animation, () => desk.open('active'));
let activity = LABELS.thinking; // what to show while an answer is on its way
let turn = null; // AbortController for the request in flight

function setState(state, source = null, label = LABELS[state]) {
  stage.dataset.state = state;
  if (el.coreStatus.textContent !== label) el.coreStatus.textContent = label;
  animation.setState(state);
  animation.setSource(source);
}

function toast(message, { ms = 6000 } = {}) {
  const node = Object.assign(document.createElement('div'), { className: 'toast' });
  const close = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Dismiss', onclick: () => node.remove() });
  node.append(message, close);
  $('toasts').append(node);
  setTimeout(() => node.remove(), ms);
}

const speaker = new Speaker({
  onStart: (source) => setState('speaking', source),
  onWaiting: () => { if (turn) setState('thinking', null, activity); }, // caught up with the answer so far
  onIdle: () => { if (!turn && stage.dataset.state !== 'listening') setState('idle'); },
  onNotice: (message) => toast(message),
});

const mic = new Mic({
  onStart: (source) => { halt(); setState('listening', source ?? null); },
  onInterim: (text) => { prompt.value = text; },
  onFinal: (text) => { prompt.value = ''; send(text); },
  onEnd: () => { prompt.value = ''; if (stage.dataset.state === 'listening') setState('idle'); },
  onProblem: (message, wakeOff) => { toast(message); if (wakeOff) saveSettings({ wakeOn: false }); },
  onWake: () => { halt(); setState('listening'); },
});

// Stops speech and any request in flight.
function halt() {
  turn?.abort();
  turn = null;
  speaker.stop();
}
function stopAll() {
  halt();
  mic.cancel();
  setState('idle');
}

// A short instant reply: shown, and spoken once the microphone is out of the way.
const DONE = { tidy: 'Done. Everything is tidy.', clear: 'Done. The screen is clear.', none: 'There are no windows open.' };
let latest = 0;
async function acknowledge(line) {
  toast(settings().voiceOn ? line : `${line} (Voice replies are off. The speaker button turns them on.)`, { ms: 4000 });
  if (!settings().voiceOn) return;
  const mine = ++latest;
  await mic.closed();
  if (mine !== latest || turn || speaker.busy || stage.dataset.state !== 'idle') return;
  speaker.begin();
  speaker.say(line, { stock: true, lead: 0.25 });
  speaker.finish();
}

async function send(text) {
  latest++;
  text = text.trim();
  if (!text) return;
  halt();
  if (/^(stop|cancel|never ?mind|be quiet|shut up)[.!]?$/i.test(text)) return setState('idle');
  const command = windowCommand(text);
  if (command) {
    const any = desk.showing().length > 0;
    desk[command]();
    setState('idle');
    return acknowledge(any ? DONE[command] : DONE.none);
  }
  if (!(await isReady('grok'))) {
    toast(explain({ kind: 'nokey' }));
    prompt.value = text; // keep what they typed
    setState('idle');
    return openSettings();
  }

  const mine = (turn = new AbortController());
  const view = chat.turn(text);
  activity = LABELS.thinking;
  setState('thinking');
  const aloud = settings().voiceOn;
  if (aloud) speaker.begin();
  let splitter = new SentenceSplitter((sentence) => speaker.say(sentence));
  try {
    const { sources, latency } = await ask(text, {
      signal: mine.signal,
      onText(delta) {
        if (turn !== mine) return;
        view.push(delta);
        if (aloud) splitter.push(delta);
      },
      onRestart() {
        if (turn !== mine) return;
        view.reset();
        if (aloud) { speaker.begin(); splitter = new SentenceSplitter((sentence) => speaker.say(sentence)); }
        setState('thinking');
      },
      // Searches take a few seconds, so say so out loud rather than leave a silence.
      onLookup() { if (turn === mine && aloud) speaker.say(LOOKUPS[lookups++ % LOOKUPS.length], { stock: true }); },
      onActivity(type) {
        if (turn !== mine) return;
        activity = /search|browser|custom_tool/.test(type) ? 'SEARCHING' : LABELS.thinking;
        view.note(activity === LABELS.thinking ? 'Thinking…' : 'Searching…');
        if (stage.dataset.state === 'thinking') setState('thinking', null, activity);
      },
    });
    view.finish(sources);
    if (turn !== mine) return;
    panels.setLatency(latency);
    turn = null;
    if (aloud) { splitter.end(); speaker.finish(); }
    else setState('idle');
  } catch (error) {
    if (mine.signal.aborted || error.name === 'AbortError') return view.discard();
    turn = null;
    view.fail(explain(error));
    speaker.stop();
    setState('idle');
  }
}

const LOOKUPS = ['Let me check.', 'Looking that up.', 'One moment.'];
let lookups = 0;
// Have the stock phrases recorded before they are needed, and again after a change of voice.
let preparing;
function prepareVoice() {
  clearTimeout(preparing);
  preparing = setTimeout(() => { if (settings().voiceOn) prepare([...Object.values(DONE), ...LOOKUPS]); }, 3000);
}
addEventListener('talos:settings', prepareVoice);
prepareVoice();

// Talos's own voice loads in the background. The old one speaks until it is ready.
let announced = false;
async function loadBronze() {
  const outcome = await startBronze();
  if (bronze.state === 'ready') prepareVoice();
  if (outcome === 'new') toast('Bronze is ready. Talos will use his new voice from now on.', { ms: 10000 });
  if (outcome === 'slow') toast('This device is too slow for the Bronze voice, so Talos will keep using the other one. You can choose in Settings.', { ms: 12000 });
  if (outcome === 'failed') toast('The Bronze voice could not load. Talos will use the other one and try again next time.', { ms: 10000 });
}
addEventListener('talos:bronze', () => {
  panels.tick();
  if (bronze.state !== 'downloading' || announced) return;
  announced = true;
  toast("Downloading Talos's new voice, Bronze (110 MB, once). The System window shows how far along it is.", { ms: 12000 });
});
addEventListener('talos:settings', loadBronze);
setTimeout(loadBronze, 1500);
addEventListener('talos:voice', ({ detail }) => panels.setVoice(detail));
addEventListener('talos:wait', ({ detail }) => toast(`The AI service's usage limit was reached. Continuing in ${detail} seconds.`, { ms: detail * 1000 }));

let refreshing = false;
async function updateFeeds() {
  if (refreshing) return;
  if (!(await isReady('grok'))) return openSettings();
  refreshing = true;
  panels.feeds(null, true);
  try { await refreshFeeds(); }
  catch (error) { toast(explain(error)); }
  finally { refreshing = false; panels.feeds(await get('feeds')); }
}

const updateSports = () => refreshSports().catch(() => toast('The scoreboard is not answering. Try again shortly.'));

function fill(text) {
  prompt.value = text;
  prompt.focus();
}
const talk = () => (stage.dataset.state === 'listening' ? mic.release() : mic.start());
const actions = {
  mic: talk,
  core: () => (speaker.busy || turn ? stopAll() : talk()),
  send: submit,
  search: () => fill('Search the web for '),
  analyze: () => fill('Analyze the matchup: '),
  strategy: () => fill('Give me fantasy football strategy for '),
  world: updateFeeds,
  sports: updateSports,
};
$('hotspots').addEventListener('click', (event) => actions[event.target.dataset.hotspot]?.());
stage.addEventListener('click', (event) => actions[event.target.closest('[data-action]')?.dataset.action]?.());

function submit() {
  const text = prompt.value;
  prompt.value = '';
  send(text);
}
$('composer').addEventListener('submit', (event) => { event.preventDefault(); submit(); });
$('stop-btn').onclick = stopAll;
$('settings-btn').onclick = openSettings;
$('voice-btn').onclick = () => {
  saveSettings({ voiceOn: !settings().voiceOn });
  if (!settings().voiceOn) { speaker.stop(); if (!turn) setState('idle'); }
};
$('wake-btn').onclick = () => saveSettings({ wakeOn: !settings().wakeOn });

function applySettings() {
  $('voice-btn').setAttribute('aria-pressed', settings().voiceOn);
  $('wake-btn').setAttribute('aria-pressed', settings().wakeOn);
  mic.setWake(settings().wakeOn);
}
addEventListener('talos:settings', applySettings);
document.addEventListener('visibilitychange', () => (document.hidden ? mic.pauseWake() : mic.resumeWake()));

// Space = talk (tap to toggle, or hold), Esc = stop, / = type.
let spaceDown = 0;
const typing = (event) => event.target.closest?.('input, textarea, select, button, a, dialog, .win-head');
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) return stopAll();
  if (event.ctrlKey || event.altKey || event.metaKey || typing(event)) return;
  if (event.key === '/') { event.preventDefault(); prompt.focus(); }
  if (event.code === 'Space') {
    event.preventDefault();
    if (event.repeat || spaceDown) return;
    if (stage.dataset.state === 'listening') return mic.release();
    spaceDown = performance.now();
    mic.start({ hold: true });
  }
});
addEventListener('keyup', (event) => {
  if (event.code !== 'Space' || !spaceDown) return;
  const held = performance.now() - spaceDown;
  spaceDown = 0;
  if (held > 350) mic.release();
});
addEventListener('blur', () => { if (spaceDown) { spaceDown = 0; mic.release(); } });
// Chrome only lets audio start after a user gesture; unlock it on the first one.
addEventListener('pointerdown', () => audioContext(), { once: true });
addEventListener('keydown', () => audioContext(), { once: true });

initSettings();
initDrawer(() => { stopAll(); chat.clear(); });
applySettings();
setState('idle');

startAlarms((alarm, late) => {
  const line = late ? `While I was away: ${alarm.label}` : alarm.kind === 'timer' ? `Time's up: ${alarm.label}` : `Reminder: ${alarm.label}`;
  chat.tell(alarm.kind === 'timer' ? 'Timer' : 'Reminder', line, { alert: true });
  notify('Talos', line);
  chime();
  if (settings().voiceOn && !late && !turn && !speaker.busy && stage.dataset.state === 'idle') {
    setTimeout(() => {
      if (turn || speaker.busy || stage.dataset.state !== 'idle') return;
      speaker.begin();
      speaker.say(line);
      speaker.finish();
    }, 2200);
  }
});

// Live game updates wait their turn: never over the user, a reply, or other speech.
const waiting = [];
function sayUpdates() {
  if (!waiting.length || turn || speaker.busy || stage.dataset.state !== 'idle') return;
  const lines = waiting.splice(0).slice(-4);
  chat.tell('Live game updates', lines.join('\n\n'), { id: 'live' });
  if (!settings().voiceOn) return;
  speaker.begin();
  for (const line of lines) speaker.say(line);
  speaker.finish();
}
startLive((lines) => { waiting.push(...lines); sayUpdates(); });
setInterval(sayUpdates, 1000);

refreshSports().catch(() => {}); // free, and keeps old scores from lingering
setInterval(() => { if (!document.hidden && navigator.onLine) refreshSports().catch(() => {}); }, 5 * 60_000);
history().then((messages) => chat.load(messages));
isReady('grok').then((ready) => { if (!ready && !new URLSearchParams(location.search).has('debug')) openSettings(); });

// ?debug adds a state switcher for checking the animations without any API keys.
if (new URLSearchParams(location.search).has('debug')) {
  const box = $('debug');
  box.hidden = false;
  const fake = {
    level: () => 0.35 + 0.3 * Math.sin(performance.now() / 130) * Math.sin(performance.now() / 410),
    fill: (bins) => { for (let i = 0; i < bins.length; i++) bins[i] = Math.max(0, 230 - i * 3) * (0.55 + 0.45 * Math.sin(i * 0.9 + performance.now() / 110)); },
  };
  for (const state of Object.keys(LABELS)) {
    box.append(Object.assign(document.createElement('button'), {
      type: 'button', textContent: state,
      onclick: () => setState(state, state === 'listening' || state === 'speaking' ? fake : null),
    }));
  }
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const updates = navigator.serviceWorker;
  let installed = Boolean(updates.controller);
  updates.addEventListener('controllerchange', () => {
    if (!installed) { installed = true; return; } // first visit, nothing to replace
    const load = () => {
      const busy = stage.dataset.state !== 'idle' || turn || speaker.busy || prompt.value || document.querySelector('dialog[open]')
        || document.activeElement?.closest('[data-panel]') || desk.showing().some((win) => !win.panel);
      if (busy) return false;
      location.reload();
      return true;
    };
    if (load()) return;
    toast('A new version of Talos is ready. It loads when you close the reply windows, or when you reload.', { ms: 10000 });
    const retry = setInterval(() => { if (load()) clearInterval(retry); }, 2000);
  });
  updates.register('sw.js', { updateViaCache: 'none' }).then((registration) => {
    const check = () => registration.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 30 * 60000);
  }).catch(() => {});
}
