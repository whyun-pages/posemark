import { test } from 'node:test';
import assert from 'node:assert/strict';
import { styleFor } from '../src/renderer/wechat.js';

const el = (tag, cls = '') => ({ tagName: tag.toUpperCase(), getAttribute: (n) => (n === 'class' ? cls : null) });
const T = {};
const O = { fontSize: 16, paragraphSpacing: 16 };

// The 公众号 article body is justified: a wrapped long code line would stretch its
// no-break spaces into wide gaps unless the code block opts out with text-align:left.
test('code blocks copied for WeChat are left-aligned, not justified', () => {
  assert.match(styleFor(el('pre'), T, false, O), /(^|;)text-align:left(;|$)/);
  assert.match(styleFor(el('code'), T, true, O), /(^|;)text-align:left(;|$)/);
});

test('the language label of a code block stays right-aligned', () => {
  assert.match(styleFor(el('div', 'wx-lang'), T, false, O), /(^|;)text-align:right(;|$)/);
});
