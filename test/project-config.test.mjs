import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resolveExportSettings } from '../src/renderer/export-settings.js';

const require = createRequire(import.meta.url);
const { findProjectConfig, parseProjectYaml, sanitize, loadProject, TEMPLATE } = require('../src/main/project-config.js');
const { PROJECT_KEYS, KEY_ALIASES } = require('../src/main/config-keys.js');
const { DEFAULTS } = require('../src/main/store.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'posemark-project-'));
const write = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const parse = (yaml) => {
  const { entries, error } = parseProjectYaml(yaml);
  assert.equal(error, null, error && error.message);
  return sanitize(entries);
};

test('the nearest posemark.yml above the document is found', () => {
  const root = tmp();
  write(path.join(root, 'a', 'posemark.yml'), 'pdf-paper: A5\n');
  fs.mkdirSync(path.join(root, 'a', 'b', 'c'), { recursive: true });
  const found = findProjectConfig(path.join(root, 'a', 'b', 'c'));
  assert.equal(found.root, path.join(root, 'a'));
  assert.equal(found.file, path.join(root, 'a', 'posemark.yml'));
  assert.equal(findProjectConfig(path.join(root)), null);
  assert.equal(findProjectConfig(null), null);
});

test('posemark.yml wins over posemark.yaml and the other one is reported', () => {
  const root = tmp();
  write(path.join(root, 'posemark.yml'), 'pdf-paper: A5\n');
  write(path.join(root, 'posemark.yaml'), 'pdf-paper: A3\n');
  const found = findProjectConfig(root);
  assert.equal(path.basename(found.file), 'posemark.yml');
  assert.deepEqual(found.ignored.map((f) => path.basename(f)), ['posemark.yaml']);
  const project = loadProject(root);
  assert.equal(project.values.pdfPaperSize, 'A5');
  assert.match(project.warnings[0].message, /posemark\.yaml is ignored/);
  // only .yaml present
  const other = tmp();
  write(path.join(other, 'posemark.yaml'), 'pdf-paper: A3\n');
  assert.equal(loadProject(other).values.pdfPaperSize, 'A3');
});

test('the search stops at the folder holding .git', () => {
  const root = tmp();
  write(path.join(root, 'posemark.yml'), 'pdf-paper: A5\n');
  fs.mkdirSync(path.join(root, 'repo', '.git', 'objects'), { recursive: true });
  fs.mkdirSync(path.join(root, 'repo', 'docs'), { recursive: true });
  assert.equal(findProjectConfig(path.join(root, 'repo', 'docs')), null);
  // the repository's own file still counts
  write(path.join(root, 'repo', 'posemark.yml'), 'pdf-paper: A4\n');
  assert.equal(findProjectConfig(path.join(root, 'repo', 'docs')).root, path.join(root, 'repo'));
  // a .git file (worktree, submodule) is a boundary too
  write(path.join(root, 'wt', '.git'), 'gitdir: ../repo/.git/worktrees/wt\n');
  fs.mkdirSync(path.join(root, 'wt', 'docs'), { recursive: true });
  assert.equal(findProjectConfig(path.join(root, 'wt', 'docs')), null);
});

test('kebab-case, front matter short names and camelCase all name the same setting', () => {
  const a = parse('pdf-paper-size: A5\npreserve-line-breaks: true\n').values;
  const b = parse('pdf-paper: A5\npreserveLineBreaks: true\n').values;
  assert.deepEqual(a, { pdfPaperSize: 'A5', preserveLineBreaks: true });
  assert.deepEqual(b, a);
  const m = parse('pdf-margin: 10 20\n').values;
  assert.deepEqual(m, { pdfMarginTop: 10, pdfMarginRight: 20, pdfMarginBottom: 10, pdfMarginLeft: 20 });
});

test('a setting written twice: the later line wins and it is reported', () => {
  const { values, warnings } = parse('pdf-paper: A5\npdf-paper-size: A3\n');
  assert.equal(values.pdfPaperSize, 'A3');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].line, 2);
  assert.match(warnings[0].message, /same setting as pdf-paper/);
});

test('YAML pitfalls are handled loosely and explained', () => {
  const { values, warnings } = parse(
    [
      'wechat-accent: #d4380d',
      'pdf-header: 2026',
      'pdf-landscape: yes',
      'html-outline: Off',
      'indent-size: "2"',
      'math-numbering: AMS',
      'pdf-paper: A9',
      'export-image-width: 100',
      'export-theme:',
      'pdf-footer: "${pageNo}"',
    ].join('\n'),
  );
  assert.equal(values.pdfHeader, '2026');
  assert.equal(values.pdfLandscape, true);
  assert.equal(values.htmlOutline, false);
  assert.equal(values.indentSize, 2);
  assert.equal(values.mathNumbering, 'ams');
  assert.equal(values.pdfFooter, '${pageNo}');
  for (const k of ['wechatAccent', 'pdfPaperSize', 'exportImageWidth', 'exportTheme']) assert.ok(!(k in values), k);
  const by = Object.fromEntries(warnings.map((w) => [w.key, w]));
  assert.match(by['wechat-accent'].message, /must be quoted/);
  assert.equal(by['wechat-accent'].line, 1);
  assert.match(by['pdf-paper'].message, /should be a paper size/);
  assert.match(by['export-image-width'].message, /from 320 to 2400/);
  assert.match(by['export-theme'].message, /no value/);
  // quoted colours and custom paper sizes are fine
  assert.deepEqual(parse('wechat-accent: "#d4380d"\npdf-paper: 148 x 210 mm\n').values, { wechatAccent: '#d4380d', pdfPaperSize: '148 x 210 mm' });
});

test('syntax errors make the whole file unusable, with a position', () => {
  const tab = parseProjectYaml('pdf-paper: A4\n\tpdf-landscape: true\n');
  assert.ok(tab.error);
  assert.equal(tab.error.line, 2);
  assert.doesNotMatch(tab.error.message, /at line/); // the position is reported separately
  const list = parseProjectYaml('- a\n- b\n');
  assert.match(list.error.message, /key: value/);
  const broken = parseProjectYaml('pdf-header: "unterminated\n');
  assert.ok(broken.error);
});

test('empty files, comment-only files and a BOM are fine', () => {
  assert.deepEqual(parse(''), { values: {}, warnings: [] });
  assert.deepEqual(parse('# nothing yet\n'), { values: {}, warnings: [] });
  assert.deepEqual(parse('\uFEFFpdf-paper: A5\n').values, { pdfPaperSize: 'A5' });
  assert.deepEqual(parse('$schema: https://example.com/s.json\n'), { values: {}, warnings: [] });
});

test('personal and image upload settings are refused', () => {
  const { values, warnings } = parse('theme: night\nfont-size: 20\nimage-upload-command: rm -rf /\nimagePicgoPath: evil.exe\nwhatever: 1\n');
  assert.deepEqual(values, {});
  const msg = Object.fromEntries(warnings.map((w) => [w.key, w.message]));
  assert.match(msg.theme, /personal setting/);
  assert.match(msg['font-size'], /personal setting/);
  assert.match(msg['image-upload-command'], /not allowed/);
  assert.match(msg.imagePicgoPath, /not allowed/);
  assert.match(msg.whatever, /not a Posemark setting/);
});

test('names of built-in object properties are unknown keys, not a crash', () => {
  const { values, warnings } = parse('constructor: x\ntoString: y\n__proto__: z\nhasOwnProperty: 1\npdf-paper: A5\n');
  assert.deepEqual(values, { pdfPaperSize: 'A5' });
  assert.equal(warnings.length, 4);
  for (const w of warnings) assert.match(w.message, /not a Posemark setting/);
});

test('values that reach HTML, CSS or file names must have a plain shape', () => {
  const evil = '"><script src="x.js"></script><link href="';
  const { values, warnings } = parse(
    [
      `wechat-theme: '${evil}'`,
      `export-theme: '${evil}'`,
      `wechat-accent: 'red;background:url(x)'`,
      'default-extension: ../../evil',
    ].join('\n'),
  );
  assert.deepEqual(values, {});
  const msg = Object.fromEntries(warnings.map((w) => [w.key, w.message]));
  assert.match(msg['wechat-theme'], /should be a theme name/);
  assert.match(msg['export-theme'], /should be a theme name/);
  assert.match(msg['wechat-accent'], /should be a colour/);
  assert.match(msg['default-extension'], /should be a file extension/);

  const ok = parse('wechat-theme: " night "\nexport-theme: my_theme-2\nwechat-accent: "#d4380d"\ndefault-extension: .markdown\n');
  assert.deepEqual(ok.warnings, []);
  assert.deepEqual(ok.values, { wechatTheme: 'night', exportTheme: 'my_theme-2', wechatAccent: '#d4380d', defaultExtension: '.markdown' });
  for (const accent of ['teal', '#abc', 'rgb(1, 2, 3)', 'hsla(10, 50%, 50%, .5)']) {
    assert.equal(parse(`wechat-accent: "${accent}"`).values.wechatAccent, accent);
  }
});

test('every project key is a real setting of the matching type', () => {
  const types = { bool: 'boolean', num: 'number', str: 'string' };
  for (const [key, spec] of Object.entries(PROJECT_KEYS)) {
    assert.ok(key in DEFAULTS, key);
    assert.equal(typeof DEFAULTS[key], types[spec.type], key);
  }
  for (const key of ['imageUploader', 'imagePicgoPath', 'imagePiclistUrl', 'imageUploadCommand', 'theme', 'language']) assert.ok(!(key in PROJECT_KEYS), key);
  assert.equal(KEY_ALIASES['pdf-h1-page-break'], 'pdfH1PageBreak');
});

test('export-folder is relative to the project root', () => {
  const root = tmp();
  write(path.join(root, 'posemark.yml'), 'export-folder: out/pdf\n');
  write(path.join(root, 'docs', 'a.md'), '# a');
  assert.equal(loadProject(path.join(root, 'docs')).values.exportFolder, path.join(root, 'out', 'pdf'));
});

test('a changed file is read again', () => {
  const root = tmp();
  const file = path.join(root, 'posemark.yml');
  write(file, 'pdf-paper: A5\n');
  assert.equal(loadProject(root).values.pdfPaperSize, 'A5');
  write(file, 'pdf-paper: Letter\n# longer now\n');
  assert.equal(loadProject(root).values.pdfPaperSize, 'Letter');
});

test('the front matter still wins over the project', () => {
  const project = parse('pdf-paper: A5\nhtml-outline: true\n').values;
  const config = { ...DEFAULTS, ...project };
  const out = resolveExportSettings(config, { 'pdf-paper': 'Letter' });
  assert.equal(out.pdfPaperSize, 'Letter');
  assert.equal(out.htmlOutline, true);
});

test('the starter template parses to nothing (everything is commented out)', () => {
  assert.deepEqual(parse(TEMPLATE), { values: {}, warnings: [] });
  // and each commented line is a valid setting once uncommented
  const lines = TEMPLATE.split('\n').filter((l) => /^# [a-z-]+:/.test(l)).map((l) => l.slice(2).replace(/\s+#.*$/, ''));
  const { warnings } = parse(lines.join('\n'));
  assert.deepEqual(warnings, []);
});
