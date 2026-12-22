import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DOMParser } from '@xmldom/xmldom';
import { buildUbb, ubbImage, ubbOptionsFrom } from '../src/renderer/ubb.js';
import { resolveExportSettings } from '../src/renderer/export-settings.js';

const require = createRequire(import.meta.url);
const { parseProjectYaml, sanitize } = require('../src/main/project-config.js');

// renderFragment runs in node; the walker gets the tree from xmldom instead of a browser
const parse = (html) => new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').documentElement;
const ubb = (md, options = {}, extra = {}) => buildUbb(md, { docPath: 'C:/site/posts/doc.md', baseDir: 'C:/site', options, parse, ...extra });
const text = (md, options) => ubb(md, options).text;

test('headings: Discuz font sizes, percent sizes for generic BBCode, bold below h3', () => {
  const md = '# One\n\n## Two\n\n### Three\n\n#### Four';
  assert.equal(text(md), '[size=6][b]One[/b][/size]\n\n[size=5][b]Two[/b][/size]\n\n[size=4][b]Three[/b][/size]\n\n[b]Four[/b]');
  assert.match(text(md, { dialect: 'bbcode' }), /^\[size=150\]\[b\]One\[\/b\]\[\/size\]/);
});

test('inline formatting per dialect', () => {
  const md = 'A **b** *i* ~~s~~ <u>u</u> ==m== `c`';
  assert.equal(text(md), 'A [b]b[/b] [i]i[/i] [s]s[/s] [u]u[/u] [backcolor=yellow]m[/backcolor] [font=Consolas]c[/font]');
  assert.equal(text(md, { dialect: 'bbcode' }), 'A [b]b[/b] [i]i[/i] [s]s[/s] [u]u[/u] [b]m[/b] `c`');
});

test('links: titled, bare, and in-page anchors reduced to their words', () => {
  assert.equal(text('[site](https://a.example/x) <https://b.example> [up](#top)'), '[url=https://a.example/x]site[/url] [url]https://b.example[/url] up');
});

test('lists: nested, ordered, task items; loose items stay one block each', () => {
  assert.equal(text('- a\n  - b\n- [x] done\n- [ ] todo'), '[list]\n[*]a\n[list]\n[*]b\n[/list]\n[*]☑ done\n[*]☐ todo\n[/list]');
  assert.equal(text('1. one\n\n2. two'), '[list=1]\n[*]one\n[*]two\n[/list]');
});

test('tables: [table] for Discuz, an aligned text table in [code] for generic BBCode', () => {
  const md = '| a | 名字 |\n|---|---|\n| 1 | x |';
  assert.equal(text(md), '[table]\n[tr][td][b]a[/b][/td][td][b]名字[/b][/td][/tr]\n[tr][td]1[/td][td]x[/td][/tr]\n[/table]');
  // CJK characters count two columns
  assert.equal(text(md, { dialect: 'bbcode' }), '[code]| a   | 名字 |\n|-----|------|\n| 1   | x    |[/code]');
});

test('text tables hold plain words: a board shows tags inside [code] as written', () => {
  const md = '| 名 | 链接 |\n|---|---|\n| **Alice** | [博客](https://a.com) |\n| ![logo](https://x.example/l.png) | ![](https://x.example/p.png) |';
  const out = ubb(md, { dialect: 'bbcode' });
  assert.match(out.text, /\n\| Alice \| 博客 \(https:\/\/a\.com\) +\|\n/);
  assert.ok(out.text.includes('\n| logo  | https://x.example/p.png |'), out.text);
  assert.doesNotMatch(out.text, /\[(b|url|img)[\]=]/);
  // widths follow the plain text: every row is as wide as the header
  const lines = out.text.replace(/^\[code\]|\[\/code\]$/g, '').split('\n');
  const width = (l) => l.length + (l.match(/[\u4e00-\u9fff]/g) || []).length; // CJK = 2 columns
  assert.equal(new Set(lines.map(width)).size, 1, out.text);
  assert.equal(out.stats.remote, 1); // only the picture written out as an address
  // Discuz keeps the formatting inside [table]
  assert.match(text(md), /\[td\]\[b\]Alice\[\/b\]\[\/td\]\[td\]\[url=https:\/\/a\.com\]博客\[\/url\]\[\/td\]/);
});

test('code blocks keep their text, blank lines and brackets; the language line is optional', () => {
  const md = '```js\nlet a = [b];\n\n\n  x()\n```';
  assert.equal(text(md), '[code]let a = [b];\n\n\n  x()[/code]');
  assert.equal(text(md, { codeLang: true }), 'js\n[code]let a = [b];\n\n\n  x()[/code]');
});

test('tag-like text gets a zero-width space so the forum shows it as written', () => {
  assert.equal(text('use [b] and [url=x] but keep [1] and [note]'), 'use [\u200bb] and [\u200burl=x] but keep [1] and [note]');
});

test('quotes and GitHub alerts', () => {
  assert.equal(text('> said\n>\n> more'), '[quote]said\n\nmore[/quote]');
  assert.equal(text('> [!WARNING]\n> careful'), '[quote][b]Warning[/b]\ncareful[/quote]');
});

test('maths as TeX, diagrams as their source', () => {
  assert.equal(text('Area $\\pi r^2$ here'), 'Area $\\pi r^2$ here');
  assert.equal(text('$$\n\\sum_i x_i\n$$'), '[code]\\sum_i x_i[/code]');
  assert.equal(text('```mermaid\ngraph TD\n  A-->B\n```'), '[code]graph TD\n  A-->B[/code]');
});

test('footnotes: [n] in the text, the notes listed at the end without back links', () => {
  assert.equal(text('Text[^a].\n\n[^a]: The note.'), 'Text[1].\n\n[hr]\n[1] The note.');
});

test('rules and spacing: no runs of blank lines, nothing around the text', () => {
  assert.equal(text('\n\nA\n\n\n\n---\n\nB\n\n'), 'A\n\n[hr]\n\nB');
  assert.equal(text('a  \nb'), 'a\nb');
});

test('images: remote kept, local ones under the URL prefix, the rest counted for upload', () => {
  const md = '![r](https://cdn.example/r.png) ![a](img/a.png) ![b](../shared/b%20c.png) ![out](D:/elsewhere/x.png)';
  const plain = ubb(md);
  assert.equal(plain.text, '[img]https://cdn.example/r.png[/img] [img]C:/site/posts/img/a.png[/img] [img]C:/site/shared/b c.png[/img] [img]D:/elsewhere/x.png[/img]');
  assert.deepEqual(plain.stats, { remote: 1, mapped: 0, local: 3, skipped: 0 });

  const mapped = ubb(md, { imageBase: 'https://img.example.com/blog/' });
  assert.equal(
    mapped.text,
    '[img]https://cdn.example/r.png[/img] [img]https://img.example.com/blog/posts/img/a.png[/img] [img]https://img.example.com/blog/shared/b%20c.png[/img] [img]D:/elsewhere/x.png[/img]',
  );
  assert.deepEqual(mapped.stats, { remote: 1, mapped: 2, local: 1, skipped: 0 });
});

test('image sizes on Discuz only; embedded data pictures are left out', () => {
  const md = '<img src="https://x.example/a.png" width="120" height="80"> <img src="data:image/png;base64,AAAA" alt="dot">';
  assert.equal(ubb(md).text, '[img=120,80]https://x.example/a.png[/img] dot');
  assert.deepEqual(ubb(md).stats, { remote: 1, mapped: 0, local: 0, skipped: 1 });
  assert.equal(ubb(md, { dialect: 'bbcode' }).text, '[img]https://x.example/a.png[/img] dot');
});

test('image addresses: a document never saved, odd prefixes, file URLs', () => {
  assert.deepEqual(ubbImage('pics/a.png', { imageBase: 'https://h.example/i' }), { url: 'https://h.example/i/pics/a.png', kind: 'mapped' });
  assert.deepEqual(ubbImage('pics/a.png', { imageBase: 'javascript:alert(1)' }), { url: 'pics/a.png', kind: 'local' });
  assert.deepEqual(ubbImage('file:///C:/site/a%20b.png?v=3', { imageBase: 'https://h.example', baseDir: 'C:/site' }), { url: 'https://h.example/a%20b.png', kind: 'mapped' });
  assert.deepEqual(ubbImage('file:///C:/site/a.png', { baseDir: 'C:/site' }), { url: 'C:/site/a.png', kind: 'local' });
});

test('image addresses: # and ? in a file name are encoded once, not twice', () => {
  const opts = { imageBase: 'https://cdn.example', baseDir: 'C:/site' };
  assert.deepEqual(ubbImage('file:///C:/site/pics/pic%23one%3F.png', opts), { url: 'https://cdn.example/pics/pic%23one%3F.png', kind: 'mapped' });
  assert.deepEqual(ubbImage('file:///C:/site/pic%23one.png', { baseDir: 'C:/site' }), { url: 'C:/site/pic#one.png', kind: 'local' });
  // a lone % is not an escape: kept as written, then encoded
  assert.deepEqual(ubbImage('pics/100%.png', opts), { url: 'https://cdn.example/pics/100%25.png', kind: 'mapped' });
});

test('settings: front matter and posemark.yml set the style, unknown values fall back', () => {
  const settings = resolveExportSettings({ ubbDialect: 'discuz', ubbImageBase: '', ubbCodeLang: false }, { 'ubb-dialect': 'bbcode', 'ubb-image-base': 'https://h.example/', 'ubb-code-lang': 'yes' });
  assert.deepEqual(ubbOptionsFrom(settings), { dialect: 'bbcode', imageBase: 'https://h.example/', codeLang: true });
  assert.equal(ubbOptionsFrom({ ubbDialect: 'nga' }).dialect, 'discuz');

  const { entries } = parseProjectYaml('ubb-dialect: bbcode\nubb-image-base: https://img.example.com/\nubb-code-lang: true\n');
  assert.deepEqual(sanitize(entries).values, { ubbDialect: 'bbcode', ubbImageBase: 'https://img.example.com/', ubbCodeLang: true });
  const bad = sanitize(parseProjectYaml('ubb-image-base: "[img]x"\n').entries);
  assert.deepEqual(bad.values, {});
  assert.match(bad.warnings[0].message, /web address/);
});
