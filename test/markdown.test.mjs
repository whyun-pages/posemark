import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, splitFrontMatter, extractFootnotes, renderFragment, buildStandaloneHtml } from '../src/renderer/markdown.js';
import { highlightCode } from '../src/renderer/syntax.js';

test('slugify', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
  assert.equal(slugify('你好 世界!'), '你好-世界');
  assert.equal(slugify('Title {#Custom-ID}'), 'custom-id');
  assert.equal(slugify('<b>Bold</b> text'), 'bold-text');
});

test('splitFrontMatter', () => {
  const { body, meta } = splitFrontMatter('---\ntitle: "Hi"\nTags: a\n---\n# Body');
  assert.equal(body, '# Body');
  assert.deepEqual(meta, { title: 'Hi', tags: 'a' });
  assert.deepEqual(splitFrontMatter('# No meta'), { body: '# No meta', meta: null });
});

test('extractFootnotes pulls definitions out of the body', () => {
  const { body, defs } = extractFootnotes('Text[^1]\n\n[^1]: The note');
  assert.ok(!body.includes('[^1]:'));
  assert.equal(defs.get('1'), 'The note');
});

test('renderFragment renders headings with ids', () => {
  const html = renderFragment('# Hello World\n\n## Custom {#my-id}');
  assert.match(html, /<h1 id="hello-world">Hello World<\/h1>/);
  assert.match(html, /<h2 id="my-id">Custom<\/h2>/);
});

test('renderFragment strips front matter', () => {
  const html = renderFragment('---\ntitle: x\n---\nbody');
  assert.equal(html.trim(), '<p>body</p>');
});

test('renderFragment renders math with KaTeX', () => {
  assert.match(renderFragment('$x^2$'), /class="katex"/);
  assert.match(renderFragment('$$\nE=mc^2\n$$'), /katex-display/);
});

test('renderFragment highlights fenced code', () => {
  const html = renderFragment('```js\nconst a = 1;\n```');
  assert.match(html, /^<pre class="code-block" data-lang="js"><code class="hljs language-js">/);
  assert.match(html, /<span class="hljs-keyword">const<\/span> a = <span class="hljs-number">1<\/span>;/);
  // Shiki styles are mapped onto the theme's hljs classes, never inlined
  assert.doesNotMatch(html, /style=/);
});

test('renderFragment highlights the lines named in a fence meta', () => {
  const html = renderFragment('```ts {1,3-4}\nconst a = 1;\nconst b = 2;\n\nconst d = 4;\nconst e = 5;\n```');
  const lines = [...html.matchAll(/<span class="(line[^"]*)">/g)].map((m) => m[1]);
  assert.deepEqual(lines, ['line highlighted', 'line', 'line highlighted', 'line highlighted', 'line']);
  // the meta is not part of the language
  assert.match(html, /data-lang="ts"><code class="hljs language-ts">/);
});

test('renderFragment keeps an unknown or missing fence language as plain lines', () => {
  const unknown = renderFragment('```nosuchlang {1}\na <b>\n```');
  assert.match(unknown, /data-lang="nosuchlang"><code class="hljs language-nosuchlang"><span class="line highlighted">a &#x3C;b><\/span>/);
  const bare = renderFragment('```\nplain\n```');
  assert.match(bare, /^<pre class="code-block"><code class="hljs"><span class="line">plain<\/span><\/code><\/pre>/);
});

test('fence grammars are registered on first use, aliases included', () => {
  assert.match(renderFragment('```sh\necho "$HOME"\n```'), /<span class="hljs-variable">\$HOME<\/span>/);
  assert.match(renderFragment('```py\ndef f(): pass\n```'), /<span class="hljs-keyword">def<\/span>/);
  assert.match(renderFragment('```objc\n#import <Foundation/Foundation.h>\n```'), /hljs-meta|hljs-keyword/);
});

test('highlightCode returns the code lines for the editor widgets', () => {
  assert.equal(
    highlightCode('a\n\nb', 'text {2}', { lineClass: 'md-code-line' }),
    '<span class="line md-code-line">a</span>\n<span class="line highlighted md-code-line"></span>\n<span class="line md-code-line">b</span>',
  );
  // the widget body already lacks the closing fence's newline: a trailing "\n" is a blank last line
  assert.equal(highlightCode('a\n', 'text {2}'), '<span class="line">a</span>\n<span class="line highlighted"></span>');
});

test('renderFragment applies image size and resolves the source', () => {
  const html = renderFragment('![shot|240x120](img/a.png)', { docPath: 'C:/d/doc.md' });
  assert.match(html, /src="file:\/\/\/C:\/d\/img\/a\.png"/);
  assert.match(html, /width="240"/);
  assert.match(html, /height="120"/);
  assert.match(html, /alt="shot"/);
});

test('renderFragment appends numbered footnotes', () => {
  const html = renderFragment('A[^n] B\n\n[^n]: Note text');
  assert.match(html, /<section class="footnotes">/);
  assert.match(html, /<li id="fn-1"><p>Note text/);
});

test('buildStandaloneHtml escapes the title', () => {
  const html = buildStandaloneHtml({ title: '<x>', bodyHtml: '<p>b</p>', css: 'p{}' });
  assert.match(html, /<title>&lt;x&gt;<\/title>/);
  assert.ok(html.includes('<p>b</p>'));
});

test('renderFragment turns emoji shortcodes into characters', () => {
  assert.match(renderFragment('hi :smile: :tada:'), /😄 🎉/);
  assert.match(renderFragment('`:smile:`'), /:smile:/);
});

test('renderFragment renders GitHub-style alerts', () => {
  const html = renderFragment('> [!WARNING]\n> Mind the gap\n\n> plain quote');
  assert.match(html, /<div class="markdown-alert markdown-alert-warning">/);
  assert.match(html, /<p class="markdown-alert-title">Warning<\/p>/);
  assert.match(html, /<p>Mind the gap<\/p>\s*<\/div>/);
  assert.match(html, /<blockquote>\s*<p>plain quote<\/p>/);
  // the marker alone becomes the title, with no empty paragraph left behind
  assert.doesNotMatch(renderFragment('> [!note]\n> body'), /<p><\/p>/);
});

test('renderFragment resolves reference-style links', () => {
  const html = renderFragment('see [docs][d] and [d]\n\n[d]: https://example.com "Ex"');
  assert.match(html, /<a href="https:\/\/example.com" title="Ex">docs<\/a>/);
  assert.match(html, /<a href="https:\/\/example.com" title="Ex">d<\/a>/);
});

test('strict mode off accepts #Title without a space', async () => {
  const { ctx } = await import('../src/renderer/paths.js');
  assert.match(renderFragment('#Tight'), /<p>#Tight<\/p>/);
  ctx.config.strictMode = false;
  try {
    assert.match(renderFragment('#Tight ##'), /<h1 id="tight">Tight<\/h1>/);
    assert.match(renderFragment('###Deep'), /<h3 id="deep">Deep<\/h3>/);
  } finally {
    ctx.config.strictMode = true;
  }
});

test('preserveLineBreaks keeps single line breaks on export', async () => {
  const { ctx } = await import('../src/renderer/paths.js');
  assert.doesNotMatch(renderFragment('a\nb'), /<br>/);
  ctx.config.preserveLineBreaks = true;
  try {
    assert.match(renderFragment('a\nb'), /a<br>\nb/);
  } finally {
    ctx.config.preserveLineBreaks = false;
  }
});

test('images in the editor preview carry the reload version; exports keep plain URLs', async () => {
  const { bumpImageVersion, imagesEpoch } = await import('../src/renderer/paths.js');
  const { mdit } = await import('../src/renderer/markdown.js');
  const table = '| a |\n| --- |\n| ![x](tbl/pic.png) <img src="tbl/pic.png" width="40"> |';
  const env = { docPath: 'C:/t/doc.md' };
  const before = imagesEpoch();
  bumpImageVersion('C:/t/tbl/pic.png');
  assert.equal(imagesEpoch(), before + 1);
  const preview = mdit.render(table, { ...env, preview: true });
  assert.equal((preview.match(/src="file:\/\/\/C:\/t\/tbl\/pic\.png\?v=1"/g) || []).length, 2);
  assert.match(mdit.renderInline('![x](tbl/pic.png)', { ...env, preview: true }), /pic\.png\?v=1/);
  // export / copy rendering never sees the version
  assert.doesNotMatch(mdit.render(table, { ...env }), /\?v=/);
  assert.doesNotMatch(renderFragment(table, env), /\?v=/);
});
