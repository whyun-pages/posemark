import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hardenCodeText } from '../src/renderer/wechat-code.js';

const NB = ' ';

test('hardenCodeText turns spaces into no-break spaces and newlines into breaks', () => {
  assert.deepEqual(hardenCodeText('  return a + b;'), { parts: [`${NB}${NB}return${NB}a${NB}+${NB}b;`], col: 15 });
  // the newlines between Shiki's line spans become bare breaks
  assert.deepEqual(hardenCodeText('\n'), { parts: [null], col: 0 });
  assert.deepEqual(hardenCodeText('a\n\nb'), { parts: ['a', null, null, 'b'], col: 1 });
});

test('hardenCodeText expands tabs to the next 4-column stop, across runs', () => {
  assert.deepEqual(hardenCodeText('\tx'), { parts: [`${NB.repeat(4)}x`], col: 5 });
  // a run that starts at column 2 (after an earlier token on the same line)
  assert.deepEqual(hardenCodeText('\ty', 2), { parts: [`${NB.repeat(2)}y`], col: 5 });
  assert.deepEqual(hardenCodeText('ab\n\tc'), { parts: ['ab', null, `${NB.repeat(4)}c`], col: 5 });
});

test('hardenCodeText leaves other characters alone', () => {
  assert.deepEqual(hardenCodeText('<b>你好</b>'), { parts: ['<b>你好</b>'], col: 9 });
});
