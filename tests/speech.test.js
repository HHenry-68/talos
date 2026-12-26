import test from 'node:test';
import assert from 'node:assert/strict';
import { SentenceSplitter, toSpeech } from '../js/voice/speech-text.js';

function split(text, size = 3) {
  const out = [];
  const splitter = new SentenceSplitter((s) => out.push(s));
  for (let i = 0; i < text.length; i += size) splitter.push(text.slice(i, i + size));
  splitter.end();
  return out;
}

test('splits sentences whatever the chunk size', () => {
  const text = 'Good evening. Dr. Smith said the U.S. rate is 3.5 percent, vs. 4.1 last year, which is a notable fall. Anything else?';
  const want = ['Good evening.', 'Dr. Smith said the U.S. rate is 3.5 percent, vs. 4.1 last year, which is a notable fall.', 'Anything else?'];
  for (const size of [1, 3, 7, 500]) assert.deepEqual(split(text, size), want);
});

test('never speaks citations, links, code, markdown or emoji', () => {
  const text = '**Chiefs** won 27-20. [[1]](https://a.com/x?y=1.2) See [the recap](https://b.com/z). 🏈\n\n```js\nalert("no. really.")\n```\n- First item\n- Second item\n1. Step https://c.com/q\n';
  for (const size of [1, 4, 999]) {
    const spoken = split(text, size).join(' ');
    assert.doesNotMatch(spoken, /http|\[|\]|\*|alert|🏈|```|\(/);
    for (const words of ['Chiefs won 27-20.', 'the recap', 'First item.', 'Second item.']) assert.ok(spoken.includes(words), `${words} in ${spoken}`);
  }
});

test('leaves ordinary text alone', () => {
  assert.equal(toSpeech('Use snake_case_names and 2 * 3.'), 'Use snake_case_names and 2 3.');
});

test('starts a long opening sentence at its first comma', () => {
  const text = 'The council approved the new budget late on Friday, which means that several road projects can now begin in the spring as planned.';
  assert.deepEqual(split(text), ['The council approved the new budget late on Friday,', 'which means that several road projects can now begin in the spring as planned.']);
});
