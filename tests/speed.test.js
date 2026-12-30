import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.window ??= globalThis;
const { verdict } = await import('../js/voice/speed.js');
const t = (s, more) => ({ s, ...more });
const quickTrip = t(0.2);

test('names the right cause of a slow voice', () => {
  const cases = [
    [{ trip: t(1, { problem: 'x' }), mine: [], plain: null }, /network is the problem/],
    [{ trip: t(45, { late: true }), mine: [], plain: null }, /network is the problem/],
    [{ trip: t(3), mine: [t(4), t(4)], plain: t(4) }, /connection to Fish is slow/],
    [{ trip: quickTrip, mine: [t(9), t(8)], plain: t(0.8) }, /voice you picked/],
    [{ trip: quickTrip, mine: [t(9), t(45, { late: true })], plain: t(7) }, /free engine is slow/],
    [{ trip: quickTrip, mine: [t(9), t(8)], plain: t(7), paid: true }, /even on the paid engine/],
    [{ trip: quickTrip, mine: [t(9), t(1)], plain: t(1) }, /hit and miss/],
    [{ trip: quickTrip, mine: [t(1), t(1)], plain: t(1) }, /quick right now/],
    [{ trip: quickTrip, mine: [t(0.3, { problem: 'Fish Audio rejected the API key.' })], plain: null }, /rejected the API key/],
  ];
  for (const [input, want] of cases) assert.match(verdict(input), want);
});
