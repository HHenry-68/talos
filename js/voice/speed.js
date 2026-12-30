// Finds out why the voice is slow: the network, the chosen voice, or the service's own queue.
import { settings } from '../storage/settings.js';
import { endpoint } from '../net/endpoints.js';
import { get, set } from '../storage/db.js';
import { synthesize, services, explainVoice } from './tts.js';

const LIMIT = 45; // seconds before a test gives up
const SLOW = 2.5; // seconds to first sound that feels late
const LINES = ['The first test is running now.', 'Here is the second test for you.', 'And this one is the third test.'];

const waitsFor = (service) => (service === 'deepgram' ? 'deepgramWaits' : 'fishWaits');

// The last 20 waits in real replies, so an occasional slow spell shows up too.
export async function noteWait({ ms, gaveUp }) {
  const list = waitsFor(services()[0]);
  const waits = (await get(list).catch(() => null)) ?? [];
  await set(list, [...waits, { s: ms / 1000, gaveUp }].slice(-20)).catch(() => {});
}

async function time(action) {
  const began = performance.now();
  try {
    const value = await action(AbortSignal.timeout(LIMIT * 1000));
    return { s: (performance.now() - began) / 1000, value };
  } catch (error) {
    const late = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const lost = !late && (error?.kind === 'unreachable' || error instanceof TypeError); // no usable answer came back
    return { s: (performance.now() - began) / 1000, late, lost, problem: late || lost ? '' : explainVoice(error) };
  }
}

const speech = (line, service, voice) => time(async (signal) => {
  const clip = await synthesize(line, signal, { service, voice });
  if (signal.aborted) throw signal.reason;
  return clip;
});

// Any answer at all shows how long the trip takes. The balance is a bonus.
const reach = () => time(async (signal) => {
  const { url, headers } = await endpoint('fish', '/wallet/self/api-credit');
  const response = await fetch(url, { headers, signal });
  const { available_credit: left, credit } = response.ok ? await response.json() : {};
  return response.ok ? Number(left ?? credit) || 0 : undefined;
});

// The speech address itself, without a key: a quick "no" proves the network lets speech requests through.
const knock = (service) => time(async (signal) => {
  const { url } = await endpoint(service, service === 'deepgram' ? '/v1/speak?model=aura-2-draco-en' : '/v1/tts');
  await fetch(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...(service === 'fish' && { model: 's3-pro-free' }) }, body: '{"text":"hi"}' });
});

const down = (t) => Boolean(t.late || t.lost);

export function verdict({ trip, door, mine, plain, paid, name = 'Fish' }) {
  const tests = [...mine, plain].filter(Boolean);
  const engine = paid || name !== 'Fish' ? name : "Fish's free engine";
  if (down(trip) || trip.problem || down(door)) return `**Your network is the problem.** This Chromebook can't reach ${name} properly. A school or work filter could be blocking or slowing it.`;
  const refused = tests.find((t) => t.problem);
  if (refused) return `**${name} refused a test.** ${refused.problem}`;
  if (door.s > 1.5 && trip.s > 1.5) return `**Your connection to ${name} is slow.** Just reaching it took ${trip.s.toFixed(1)}s, before any speech was made. Try another Wi-Fi network if you can.`;
  const slow = (t) => down(t) || t.s > SLOW;
  if (mine.every(slow) && plain && !slow(plain)) return "**The voice you picked is the slow part.** Fish's standard voice was quick just now, so a different Fish voice should help.";
  if (tests.every(slow)) return `**${engine} is ${tests.some(down) ? 'stuck' : 'slow'} right now.** ${name} answers this Chromebook quickly until it has to make speech, so the wait is most likely on ${name}'s side.`;
  if (tests.some(slow)) return `**${name} is hit and miss.** Some tests were quick and some were slow, which points to ${engine} being busy, not your Chromebook.`;
  return `**${name} is quick right now.** If he was slow earlier, it comes and goes, so run this again while he is being slow.`;
}

export async function checkSpeed(onStep) {
  const [service] = services();
  if (!service) return 'Add a voice key in Settings first.';
  const name = service === 'fish' ? 'Fish' : 'Deepgram';
  const { fishVoice, fishModel } = settings();
  onStep(`Testing the connection to ${name}…`);
  const visit = service === 'fish' ? reach : () => knock(service); // Deepgram's account pages don't accept browsers
  await visit(); // the first trip also opens the connection
  const trip = await visit();
  const door = await knock(service);
  const mine = [];
  let plain = null;
  if (![trip, door].some((t) => t.problem || down(t))) {
    onStep('Testing your voice…');
    mine.push(await speech(LINES[0], service));
    if (!mine[0].problem) {
      onStep('Testing your voice again…');
      mine.push(await speech(LINES[1], service));
      if (service === 'fish' && fishVoice) { onStep("Testing Fish's standard voice…"); plain = await speech(LINES[2], service, ''); }
    }
  }
  const paid = service === 'fish' && fishModel !== 's3-pro-free';
  const say = (t) => (t.problem ? 'refused' : t.lost ? `connection dropped after ${t.s.toFixed(1)}s` : t.late ? `gave up after ${LIMIT}s` : `${t.s.toFixed(1)}s`);
  const lines = [verdict({ trip, door, mine, plain, paid, name }), '', `- Reaching ${name}: ${say(trip)}`, `- Reaching its speech service: ${say(door)}`];
  if (mine.length) lines.push(`- Your voice: ${mine.map(say).join(', then ')}`);
  if (plain) lines.push(`- Fish's standard voice: ${say(plain)}`);
  const waits = (await get(waitsFor(service)).catch(() => null)) ?? [];
  if (waits.length) {
    const sorted = waits.map((w) => w.s).sort((a, b) => a - b);
    const gaveUp = waits.filter((w) => w.gaveUp).length;
    lines.push(`- Last ${waits.length} sentences: usually ${sorted[Math.floor(sorted.length / 2)].toFixed(1)}s, slowest ${sorted.at(-1).toFixed(1)}s${gaveUp ? `, handed to Chrome ${gaveUp} time${gaveUp > 1 ? 's' : ''}` : ''}`);
  }
  if (service === 'fish' && !paid && trip.value !== undefined) lines.push(trip.value > 0 ? `- Fish credit on your account: $${trip.value.toFixed(2)}. The faster engine, S3 Pro, would use it.` : '- Fish credit on your account: none');
  return lines.join('\n');
}
