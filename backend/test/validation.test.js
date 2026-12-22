const test = require('node:test');
const assert = require('node:assert/strict');
const { isText } = require('../src/controllers/review.validation');

test('single-line fields reject controls and multilingual text keeps valid characters', () => {
  for (let n = 0; n < 160; n++) {
    const char = String.fromCharCode(n);
    const printable = n >= 32 && n < 127;
    assert.equal(isText('a' + char + 'b', 10), printable);
    assert.equal(isText('a' + char + 'b', 10, { multiline: true }), printable || [9, 10, 13].includes(n));
  }
  assert.equal(isText('Pune · पुणे · 🏔️', 80), true);
  for (const char of ['\ud800', '\udfff', '\u202a', '\u202e', '\u2066', '\u2069']) {
    assert.equal(isText('A' + char, 10, { multiline: true }), false);
  }
});
