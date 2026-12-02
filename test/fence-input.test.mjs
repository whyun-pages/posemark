import { test } from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import { EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { fenceOpenerEdit } from '../src/renderer/fence-input.js';
import { inCodeAt } from '../src/renderer/code-scope.js';

const md = new MarkdownIt();

// The editor's guard before the third backtick: is the caret at `|` (with the auto-paired
// backticks still around it) inside code that rules out opening a fence?
function blocked(doc) {
  const at = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.slice(0, at) + doc.slice(at + 1), extensions: markdown({ base: markdownLanguage }) });
  return inCodeAt(state, at, state.doc.lineAt(at).from);
}

// Type the third backtick at `|` in `line` and return the line with the caret marked.
function type(line) {
  const at = line.indexOf('|');
  const before = line.slice(0, at);
  const after = line.slice(at + 1);
  const edit = fenceOpenerEdit(before, after);
  if (!edit) return null;
  const text = before + after;
  const out = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  const caret = edit.caret;
  return out.slice(0, caret) + '|' + out.slice(caret);
}

test('the third auto-paired backtick opens a fence with a matching closer', () => {
  assert.equal(type('``|``'), '```|\n```');
  assert.equal(type('``|'), '```|\n```');
});

test('the fence keeps blockquote and list context', () => {
  assert.equal(type('  ``|``'), '  ```|\n  ```');
  assert.equal(type('> ``|``'), '> ```|\n> ```');
  assert.equal(type('- ``|``'), '- ```|\n  ```');
  assert.equal(type('10. ``|``'), '10. ```|\n    ```');
});

test('backticks inside text stay ordinary pairs', () => {
  assert.equal(type('a ``|``'), null);
  assert.equal(type('``|`` b'), null);
  assert.equal(type('`|`'), null);
  assert.equal(type('```|```'), null);
});

test('the typed fence renders as a closed code block that ends where it should', () => {
  const doc = (body) => body.replace('|', 'js\nconst a = 1;') + '\n\nafter';
  const html = md.render(doc(type('``|``')));
  assert.match(html, /<pre><code class="language-js">const a = 1;\n<\/code><\/pre>/);
  assert.match(html, /<p>after<\/p>/);
});

test('a fence opens where Markdown allows one, not in an indented code block', () => {
  assert.equal(blocked('para\n\n``|``'), false);
  assert.equal(blocked('- item\n\n    ``|``'), false); // fence nested in a list item
  assert.equal(blocked('para\n\n    ``|``'), true); // first line of an indented code block
  assert.equal(blocked('```\ncode\n``|``'), true); // inside an open fence
});

test('a backtick fence info string cannot contain backticks', () => {
  // what auto pairing used to leave behind: inline code, not a fence that swallows the rest
  assert.doesNotMatch(md.render('```js```\n\nafter'), /<pre>/);
});
