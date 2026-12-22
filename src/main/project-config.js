'use strict';
// Project settings: a `posemark.yml` (or `posemark.yaml`) in a folder applies to every document
// under it. Its keys are the front matter's (`pdf-paper: A4`), so the file reads like a default
// front matter for the whole project. Layering: DEFAULTS → user config → posemark.yml → the
// document's front matter → command line. See docs/project-config-plan.md.
//
// Only settings listed in config-keys.js are taken; everything else is reported and ignored. The
// file comes with whatever folder the user opened (a cloned repository, say), so nothing in it may
// run a program: the image uploader settings are refused on purpose.
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const { PROJECT_KEYS, KEY_ALIASES, kebab, parseMargins } = require('./config-keys');
const { DEFAULTS } = require('./store');

const FILE_NAMES = ['posemark.yml', 'posemark.yaml'];
const SECURITY_KEYS = new Set(['imageUploader', 'imagePicgoPath', 'imagePiclistUrl', 'imageUploadCommand']);

// every spelling of a user-config key that posemark.yml may not set → that key
const GLOBAL_ONLY = Object.create(null); // null prototype, like KEY_ALIASES
for (const key of Object.keys(DEFAULTS)) {
  if (PROJECT_KEYS[key]) continue;
  GLOBAL_ONLY[kebab(key)] = key;
  GLOBAL_ONLY[key.toLowerCase()] = key;
}

const isConfigName = (name) => FILE_NAMES.includes(String(name).toLowerCase());

// Walk up from `startDir` to the first folder holding a posemark.yml. A folder with `.git` (a
// directory, or a file in worktrees and submodules) is the last one looked at, so a stray file
// above the repository never leaks in.
function findProjectConfig(startDir, { exists = fs.existsSync } = {}) {
  if (!startDir) return null;
  let dir = path.resolve(startDir);
  for (;;) {
    const found = FILE_NAMES.map((n) => path.join(dir, n)).filter((f) => exists(f));
    if (found.length) return { root: dir, file: found[0], ignored: found.slice(1) };
    if (exists(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// YAML text → { entries: [{ key, value, line }], error }. Entries keep the file's order, so a key
// written twice can be reported; `error` (with line / col) means the whole file is unusable.
function parseProjectYaml(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const lineCounter = new YAML.LineCounter();
  let doc;
  try {
    doc = YAML.parseDocument(src, { lineCounter, uniqueKeys: false, prettyErrors: true });
  } catch (err) {
    return { entries: [], error: { message: String(err.message || err), line: 1, col: 1 } };
  }
  if (doc.errors.length) {
    const e = doc.errors[0];
    const pos = (e.linePos && e.linePos[0]) || { line: 1, col: 1 };
    // the first line of a pretty error is the message, the rest is a source excerpt
    const message = String(e.message).split('\n')[0].replace(/\s+at line \d+, column \d+:?\s*$/, '');
    return { entries: [], error: { message, line: pos.line, col: pos.col } };
  }
  const root = doc.contents;
  if (root == null || (YAML.isScalar(root) && root.value == null)) return { entries: [], error: null };
  if (!YAML.isMap(root)) {
    const pos = root.range ? lineCounter.linePos(root.range[0]) : { line: 1, col: 1 };
    return { entries: [], error: { message: 'posemark.yml must be a list of "key: value" lines', line: pos.line, col: pos.col } };
  }
  const entries = [];
  for (const pair of root.items) {
    const keyNode = pair.key;
    const key = YAML.isScalar(keyNode) ? String(keyNode.value) : String(keyNode);
    const line = keyNode && keyNode.range ? lineCounter.linePos(keyNode.range[0]).line : 0;
    const value = pair.value == null ? null : YAML.isNode(pair.value) ? pair.value.toJSON() : pair.value;
    entries.push({ key, value, line });
  }
  // `accent: #d4380d` is a key with an empty value and a comment; remember which keys look like that
  const hashLines = new Set();
  src.split(/\r?\n/).forEach((l, i) => {
    if (/^[^#\s][^:#]*:\s+#/.test(l)) hashLines.add(i + 1);
  });
  for (const e of entries) e.hashComment = e.value == null && hashLines.has(e.line);
  return { entries, error: null };
}

// One value against its spec → the value to use, or undefined. Loose like the front matter:
// yes/no for booleans, numbers for text, numeric text for numbers.
function coerce(value, spec) {
  if (value == null) return undefined;
  if (spec.type === 'bool') {
    if (typeof value === 'boolean') return value;
    const s = String(value).trim().toLowerCase();
    if (['true', 'yes', 'on'].includes(s)) return true;
    if (['false', 'no', 'off'].includes(s)) return false;
    return undefined;
  }
  if (spec.type === 'num') {
    if (typeof value === 'object') return undefined;
    const n = typeof value === 'number' ? value : String(value).trim() === '' ? NaN : Number(value);
    if (!Number.isFinite(n) || n < spec.min || n > spec.max) return undefined;
    return n;
  }
  if (typeof value === 'object') return undefined;
  const s = String(value);
  if (spec.values && !spec.values.includes(s)) {
    // enum values are matched case-insensitively ("AMS" → "ams")
    const hit = spec.values.find((v) => v.toLowerCase() === s.trim().toLowerCase());
    return hit;
  }
  if (spec.check) return spec.check(s.trim()) ? s.trim() : undefined;
  return s;
}

const describe = (spec) => {
  if (spec.hint) return spec.hint;
  if (spec.values) return `one of ${spec.values.join(', ')}`;
  if (spec.type === 'bool') return 'true or false';
  if (spec.type === 'num') return spec.max === Infinity ? `a number ≥ ${spec.min}` : `a number from ${spec.min} to ${spec.max}`;
  return 'text';
};

// entries → { values: { configKey: value }, warnings: [{ key, line, message }] }
function sanitize(entries) {
  const values = {};
  const warnings = [];
  const seen = new Map(); // config key → the spelling that set it
  const warn = (e, message) => warnings.push({ key: e.key, line: e.line, message });
  const set = (e, key, value) => {
    if (seen.has(key)) warn(e, `${e.key} sets the same setting as ${seen.get(key)} above; the later line wins`);
    seen.set(key, e.key);
    values[key] = value;
  };
  for (const e of entries) {
    const lk = e.key.trim().toLowerCase();
    if (lk === '$schema') continue;
    if (lk === 'pdf-margin') {
      const m = e.value == null ? null : parseMargins(e.value);
      if (!m) warn(e, `${e.key} needs 1 to 4 margins in mm, e.g. "18" or "18 16"`);
      else for (const [k, v] of Object.entries(m)) set(e, k, v);
      continue;
    }
    const key = KEY_ALIASES[lk];
    if (!key) {
      const global = GLOBAL_ONLY[lk];
      if (global && SECURITY_KEYS.has(global)) warn(e, `${e.key} is not allowed in posemark.yml: image upload settings can only be set in Preferences`);
      else if (global) warn(e, `${e.key} is a personal setting and can only be set in Preferences`);
      else warn(e, `${e.key} is not a Posemark setting`);
      continue;
    }
    const spec = PROJECT_KEYS[key];
    if (e.value == null) {
      warn(e, e.hashComment ? `${e.key} is empty: a value starting with # must be quoted, e.g. "#d4380d" (# starts a comment in YAML)` : `${e.key} has no value`);
      continue;
    }
    const value = coerce(e.value, spec);
    if (value === undefined) {
      warn(e, `${e.key} should be ${describe(spec)}`);
      continue;
    }
    set(e, key, value);
  }
  return { values, warnings };
}

// Settings whose value is a path relative to the project root.
function resolvePaths(values, root) {
  if (values.exportFolder && !path.isAbsolute(values.exportFolder)) values.exportFolder = path.resolve(root, values.exportFolder);
  return values;
}

// The project for a document / folder → { root, file, values, warnings, error }, or an empty
// result without `file` when there is none. Parsed files are cached by path + mtime + size.
const cache = new Map();
function loadProject(startDir, { fsImpl = fs } = {}) {
  const found = findProjectConfig(startDir, { exists: (p) => fsImpl.existsSync(p) });
  if (!found) return { root: null, file: null, values: {}, warnings: [], error: null };
  let stat;
  let text;
  try {
    stat = fsImpl.statSync(found.file);
    const hit = cache.get(found.file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.result;
    text = fsImpl.readFileSync(found.file, 'utf8');
  } catch (err) {
    return { root: found.root, file: found.file, values: {}, warnings: [], error: { message: `cannot read ${path.basename(found.file)}: ${err.message}`, line: 0, col: 0 } };
  }
  const parsed = parseProjectYaml(text);
  const { values, warnings } = parsed.error ? { values: {}, warnings: [] } : sanitize(parsed.entries);
  for (const other of found.ignored) warnings.unshift({ key: '', line: 0, message: `${path.basename(other)} is ignored: ${path.basename(found.file)} is used` });
  const result = { root: found.root, file: found.file, values: resolvePaths(values, found.root), warnings, error: parsed.error };
  cache.set(found.file, { mtimeMs: stat.mtimeMs, size: stat.size, result });
  return result;
}

// A starter posemark.yml: every common key, commented out.
const TEMPLATE = `# Posemark project settings — apply to every document in this folder and below.
# A document's own front matter still wins. Keys are the front matter's: pdf-paper, export-theme, …
# Colours must be quoted ("#d4380d"): an unquoted # starts a comment.

# --- export
# export-theme: night          # any theme id, or "current" for the editor's theme
# export-folder: dist          # default folder of the save dialog; relative to this file

# --- PDF
# pdf-paper: A4                # A3 A4 A5 B5 Letter Legal Tabloid, or 148x210 (mm)
# pdf-landscape: false
# pdf-margin: 18 16            # mm: "all", "top/bottom left/right" or "top right bottom left"
# pdf-header: "\${title}"
# pdf-footer: "\${pageNo} / \${pageCount}"
# pdf-h1-page-break: false

# --- HTML
# html-outline: false

# --- writing
# preserve-line-breaks: false
# math-numbering: none         # none | ams | all

# --- images
# image-folder: assets         # relative to the document; \${filename} = document name
# image-insert: copy           # copy | keep | upload

# --- Copy for WeChat
# wechat-accent: "#d4380d"
# wechat-heading-style: bar    # bar | underline | badge | plain

# --- Copy as UBB (forum BBCode)
# ubb-dialect: discuz          # discuz | bbcode (phpBB and other boards)
# ubb-image-base: https://example.com/images/   # local pictures below this folder go under this address
`;

module.exports = { FILE_NAMES, isConfigName, findProjectConfig, parseProjectYaml, sanitize, coerce, loadProject, TEMPLATE };
