// Push-to-talk and "Hey Talos" listening on the Web Speech API.
import { audioContext, makeAnalyser, meter } from './audio.js';

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
export const micSupported = Boolean(Recognition);
const WAKE = /\b(?:hey|hay|hi|ok|okay)[\s,]+(?:talos|talus|tallis|talis|tallos|taylos|talas|thalos|palos)\b[\s,.!?]*/i;

const PROBLEMS = {
  'not-allowed': 'The microphone is blocked. Click the icon left of the address bar and allow it.',
  'service-not-allowed': 'Speech recognition is turned off in this browser.',
  'audio-capture': 'I cannot find a microphone.',
  network: 'Speech recognition needs an internet connection.',
};

export function findWake(text) {
  const match = text.match(WAKE);
  return match ? text.slice(match.index + match[0].length).trim() : null;
}

export class Mic {
  constructor({ onStart, onInterim, onFinal, onEnd, onProblem, onWake }) {
    Object.assign(this, { onStart, onInterim, onFinal, onEnd, onProblem, onWake });
    this.active = null; // the push-to-talk session, if any
    this.wake = null;
    this.wakeWanted = false;
  }

  // hold: keep listening through pauses until release().
  start({ hold = false } = {}) {
    if (!Recognition) return this.onProblem?.('Voice input needs Chrome. You can type to me instead.');
    if (this.active) return;
    this.pauseWake();
    const session = new Recognition();
    this.active = session;
    session.lang = navigator.language || 'en-US';
    session.interimResults = true;
    session.continuous = hold;
    let final = '';
    let interim = '';
    let sent = false;
    session.onresult = (event) => {
      final = '';
      interim = '';
      for (const result of event.results) {
        if (result.isFinal) final += result[0].transcript;
        else interim += result[0].transcript;
      }
      this.onInterim?.(`${final}${interim}`.trim());
      // Chrome can take a while to close the session; the final words are enough to go on.
      if (!hold && final.trim() && !interim && !sent && !session.cancelled) {
        sent = session.finished = true;
        this.stopMeter();
        this.onFinal?.(final.trim());
        session.stop();
      }
    };
    session.onerror = (event) => {
      if (PROBLEMS[event.error]) this.onProblem?.(PROBLEMS[event.error]);
    };
    session.onend = () => {
      if (this.active !== session) return;
      this.active = null;
      this.stopMeter();
      const text = `${final}${interim}`.trim();
      if (sent) { /* already on its way */ }
      else if (text && !session.cancelled) this.onFinal?.(text);
      else this.onEnd?.();
      this.resumeWake();
    };
    try { session.start(); } catch { this.active = null; return; }
    this.onStart?.();
    this.startMeter(session);
  }

  // Resolves once push-to-talk has let go of the microphone. Sound played before that can be swallowed.
  async closed() {
    for (let i = 0; this.active && i < 30; i++) await new Promise((resolve) => setTimeout(resolve, 50));
  }

  release() { this.active?.stop(); }
  cancel() {
    if (!this.active) return;
    this.active.cancelled = true;
    this.active.abort();
  }

  async startMeter(session) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      // Too late to matter, and starting now would cut off the reply.
      if (this.active !== session || session.finished) return stream.getTracks().forEach((t) => t.stop());
      const analyser = makeAnalyser();
      const source = audioContext().createMediaStreamSource(stream);
      source.connect(analyser);
      this.live = { stream, source };
      this.onStart?.(meter(analyser, 5));
    } catch { /* the meter is decoration; recognition reports real problems */ }
  }

  stopMeter() {
    this.live?.source.disconnect();
    this.live?.stream.getTracks().forEach((t) => t.stop());
    this.live = null;
  }

  setWake(on) {
    this.wakeWanted = on && micSupported;
    if (this.wakeWanted) this.resumeWake();
    else this.pauseWake();
  }

  pauseWake() {
    const session = this.wake;
    this.wake = null;
    session?.abort();
  }

  resumeWake() {
    if (!this.wakeWanted || this.wake || this.active || document.hidden) return;
    const session = new Recognition();
    this.wake = session;
    session.lang = navigator.language || 'en-US';
    session.continuous = true;
    session.interimResults = true;
    const born = Date.now();
    let heard = false;
    session.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      const command = findWake(result[0].transcript);
      if (command === null) return;
      if (!heard) { heard = true; this.onWake?.(); } // barge in as soon as the name is heard
      if (!result.isFinal) { if (command) this.onInterim?.(command); return; }
      heard = false;
      if (command) this.onFinal?.(command);
      else this.start();
    };
    session.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.wakeWanted = false;
        this.onProblem?.(PROBLEMS[event.error], true);
      }
    };
    // Chrome ends continuous sessions regularly; restart, backing off if they end at once.
    session.onend = () => {
      if (this.wake !== session) return;
      this.wake = null;
      if (heard) this.onEnd?.();
      setTimeout(() => this.resumeWake(), Date.now() - born < 1500 ? 3000 : 250);
    };
    try { session.start(); } catch { this.wake = null; }
  }
}
