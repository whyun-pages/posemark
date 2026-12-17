// Shared syntax helpers (Shiki highlighting + diagram language detection).
//
// Code is tokenised by Shiki (TextMate grammars) but coloured by the themes' existing
// `hljs-*` palette: the `posemark` Shiki theme below gives every scope group a sentinel
// colour, and the `hljsClasses` transformer swaps that colour for the matching class.
// Theme CSS, user themes and the WeChat inliner (wechat.js) keep working unchanged.
//
// Highlighting itself is synchronous, so the markdown-it fence rule and the editor widgets
// stay synchronous; grammars are registered lazily, the first time a language is used.
// Regexes run on Oniguruma (wasm, the engine VS Code uses): a grammar is compiled the first
// time its language shows up, blocking the window, and Oniguruma does that much faster for the
// big grammars (C++ ~0.9 s -> ~0.3 s). Its wasm loads asynchronously (the page CSP allows it
// with 'wasm-unsafe-eval'); until `syntaxReady` settles, and for good should it fail, the
// JavaScript regex engine stands in.
import { createHighlighterCoreSync, hastToHtml } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';
import { transformerMetaHighlight } from '@shikijs/transformers';
import bat from 'shiki/langs/bat.mjs';
import c from 'shiki/langs/c.mjs';
import cpp from 'shiki/langs/cpp.mjs';
import csharp from 'shiki/langs/csharp.mjs';
import css from 'shiki/langs/css.mjs';
import diff from 'shiki/langs/diff.mjs';
import dockerfile from 'shiki/langs/dockerfile.mjs';
import go from 'shiki/langs/go.mjs';
import graphql from 'shiki/langs/graphql.mjs';
import html from 'shiki/langs/html.mjs';
import ini from 'shiki/langs/ini.mjs';
import java from 'shiki/langs/java.mjs';
import javascript from 'shiki/langs/javascript.mjs';
import json from 'shiki/langs/json.mjs';
import jsonc from 'shiki/langs/jsonc.mjs';
import jsx from 'shiki/langs/jsx.mjs';
import kotlin from 'shiki/langs/kotlin.mjs';
import less from 'shiki/langs/less.mjs';
import lua from 'shiki/langs/lua.mjs';
import make from 'shiki/langs/make.mjs';
import markdown from 'shiki/langs/markdown.mjs';
import objectiveC from 'shiki/langs/objective-c.mjs';
import perl from 'shiki/langs/perl.mjs';
import php from 'shiki/langs/php.mjs';
import powershell from 'shiki/langs/powershell.mjs';
import python from 'shiki/langs/python.mjs';
import r from 'shiki/langs/r.mjs';
import ruby from 'shiki/langs/ruby.mjs';
import rust from 'shiki/langs/rust.mjs';
import scss from 'shiki/langs/scss.mjs';
import shellscript from 'shiki/langs/shellscript.mjs';
import sql from 'shiki/langs/sql.mjs';
import swift from 'shiki/langs/swift.mjs';
import toml from 'shiki/langs/toml.mjs';
import tsx from 'shiki/langs/tsx.mjs';
import typescript from 'shiki/langs/typescript.mjs';
import vb from 'shiki/langs/vb.mjs';
import xml from 'shiki/langs/xml.mjs';
import yaml from 'shiki/langs/yaml.mjs';

// hljs class -> the TextMate scopes it stands for. A more specific scope wins over a
// shorter one regardless of order (e.g. `keyword.operator.new` over `keyword.operator`).
const PALETTE = [
  ['hljs-comment', ['comment', 'punctuation.definition.comment']],
  ['hljs-doctag', ['storage.type.class.jsdoc', 'storage.type.class.doxygen']],
  [
    'hljs-keyword',
    [
      'keyword',
      'storage',
      'keyword.operator.new',
      'keyword.operator.expression',
      'keyword.operator.word',
      'keyword.operator.logical.python',
      'keyword.operator.sizeof',
      'keyword.operator.cast',
    ],
  ],
  ['hljs-literal', ['constant.language']],
  ['hljs-number', ['constant.numeric', 'keyword.other.unit']],
  ['hljs-string', ['string', 'punctuation.definition.string', 'constant.character.escape']],
  ['hljs-regexp', ['string.regexp']],
  ['hljs-symbol', ['constant.other.symbol']],
  ['hljs-title function_', ['entity.name.function']],
  ['hljs-title class_', ['entity.name.type', 'entity.name.class', 'entity.other.inherited-class']],
  ['hljs-built_in', ['support.function', 'support.class', 'support.type', 'support.constant', 'support.variable']],
  ['hljs-attr', ['support.type.property-name', 'entity.other.attribute-name', 'meta.object-literal.key']],
  ['hljs-attribute', ['support.type.property-name.css', 'support.type.vendored.property-name.css']],
  ['hljs-name', ['entity.name.tag']],
  ['hljs-selector-tag', ['entity.name.tag.css']],
  ['hljs-selector-class', ['entity.other.attribute-name.class.css', 'entity.other.attribute-name.id.css']],
  [
    'hljs-variable',
    [
      'variable.language',
      'variable.other.normal.shell',
      'variable.other.positional.shell',
      'variable.other.special.shell',
      'punctuation.definition.variable',
      'variable.other.php',
    ],
  ],
  ['hljs-params', ['variable.parameter']],
  [
    'hljs-meta',
    [
      'meta.preprocessor',
      'keyword.control.directive',
      'punctuation.definition.directive',
      'meta.decorator',
      'punctuation.decorator',
      'entity.name.function.decorator',
      'comment.line.shebang',
      'meta.tag.sgml.doctype',
      'meta.diff.header',
      'meta.diff.range',
    ],
  ],
  ['hljs-section', ['markup.heading', 'entity.name.section']],
  ['hljs-strong', ['markup.bold']],
  ['hljs-emphasis', ['markup.italic']],
  ['hljs-addition', ['markup.inserted']],
  ['hljs-deletion', ['markup.deleted']],
  ['hljs-bullet', ['punctuation.definition.list.begin.markdown']],
  ['hljs-code', ['markup.inline.raw']],
  ['hljs-link', ['markup.underline.link']],
];

// Left in the default colour, like highlight.js does: operators, `=>`, bare shell arguments,
// and the code inside a template string's `${…}` (which would otherwise inherit the string colour).
const PLAIN_SCOPES = ['keyword.operator', 'storage.type.function.arrow', 'string.unquoted.argument', 'meta.template.expression'];

const FG = '#100000';
const sentinel = (i) => `#${(0x100001 + i).toString(16)}`;
const CLASS_OF = new Map(PALETTE.map(([cls], i) => [sentinel(i), cls]));

const theme = {
  name: 'posemark',
  type: 'light',
  fg: FG,
  bg: '#ffffff',
  settings: [
    { settings: { foreground: FG, background: '#ffffff' } },
    ...PALETTE.map(([, scope], i) => ({ scope, settings: { foreground: sentinel(i) } })),
    { scope: PLAIN_SCOPES, settings: { foreground: FG } },
  ],
};

// Each module is `[...embedded grammars, grammar]`. Registering all of them up front costs
// ~0.4 s of blocking startup, so the highlighter starts empty and a grammar (with the ones
// it embeds) is registered the first time a fence uses it — see shikiLang().
const GRAMMARS = [
  bat, c, cpp, csharp, css, diff, dockerfile, go, graphql, html, ini, java, javascript, json, jsonc, jsx,
  kotlin, less, lua, make, markdown, objectiveC, perl, php, powershell, python, r, ruby, rust, scss,
  shellscript, sql, swift, toml, tsx, typescript, vb, xml, yaml,
];
// language name or alias (`js`, `sh`, `objc` …) -> its module
const GRAMMAR_OF = new Map();
for (const module of GRAMMARS) {
  const main = module[module.length - 1];
  for (const id of [main.name, ...(main.aliases || [])]) GRAMMAR_OF.set(id, module);
}

const createHighlighter = (engine) => createHighlighterCoreSync({ themes: [theme], langs: [], engine });
let active = createHighlighter(createJavaScriptRegexEngine());
let loaded = new Set();

/** Resolves once Oniguruma has taken over (or failed to load); boot waits for it. */
export const syntaxReady = createOnigurumaEngine(import('shiki/wasm')).then(
  (engine) => {
    active = createHighlighter(engine);
    loaded = new Set();
  },
  (err) => console.warn('Oniguruma unavailable, highlighting with the JavaScript regex engine', err),
);

// The highlighter in use. Callers (e.g. the markdown-it plugin) keep this object, so it
// forwards to whichever engine is current.
export const highlighter = new Proxy(
  {},
  {
    get(_, key) {
      const value = active[key];
      return typeof value === 'function' ? value.bind(active) : value;
    },
  },
);

/** Splits a fence info string into its language and the rest (the meta, e.g. `{2,4-6}`). */
export function parseInfo(info) {
  const text = (info || '').trim();
  const m = /^(\S*)\s*(.*)$/s.exec(text);
  return { lang: m[1].toLowerCase(), meta: m[2] };
}

/**
 * The Shiki grammar to use for a fence language, registering it on first use; unknown
 * ones render as plain text.
 */
export function shikiLang(lang) {
  if (!lang || !GRAMMAR_OF.has(lang)) return 'text';
  if (!loaded.has(lang)) {
    highlighter.loadLanguageSync(GRAMMAR_OF.get(lang));
    loaded = new Set(highlighter.getLoadedLanguages());
    // Shiki gives each line 500 ms and leaves the rest of a slower line uncoloured. A grammar's
    // regexes compile on first use, inside that budget, so on a busy machine the first line of
    // its first block came out half coloured. Compile its top-level patterns now, on a one-char
    // line that no pattern can get stuck on, so real lines keep the limit for themselves.
    highlighter.codeToTokensBase('x', { lang, theme: 'posemark', tokenizeTimeLimit: 0 });
  }
  return lang;
}

// Turns Shiki's coloured output into posemark's markup: `<pre class="code-block"><code
// class="hljs">` with `hljs-*` spans and one `<span class="line">` per source line.
// Uncoloured tokens are unwrapped to plain text, as highlight.js leaves them.
function hljsClasses(lineClass) {
  return {
    name: 'posemark:hljs-classes',
    pre(node) {
      node.properties = { class: 'code-block' };
    },
    code(node) {
      node.properties.class = 'hljs';
    },
    span(node) {
      const m = /color:\s*(#[0-9a-f]{6})/i.exec(String(node.properties.style || ''));
      delete node.properties.style;
      const cls = m && CLASS_OF.get(m[1].toLowerCase());
      if (cls) node.properties.class = cls;
    },
    line(node) {
      node.children = node.children.flatMap((child) =>
        child.type === 'element' && child.tagName === 'span' && !child.properties.class ? child.children : [child],
      );
      if (lineClass) this.addClassToHast(node, lineClass);
    },
  };
}

/** Options shared by every Shiki render (also handed to @shikijs/markdown-it). */
export function shikiOptions({ lineClass } = {}) {
  return {
    theme: 'posemark',
    // keep leading spaces out of the coloured spans, as highlight.js does
    mergeWhitespaces: false,
    transformers: [transformerMetaHighlight(), hljsClasses(lineClass)],
  };
}

/**
 * The inner HTML of `<code>` for a fenced block: one `<span class="line">` per line, the
 * lines named by a `{1,3-5}` meta also get `highlighted`. `info` is the whole info string.
 * `code` is the editor's block body, which already excludes the newline before the closing
 * fence, so a trailing `\n` is a real blank last line and is kept.
 */
export function highlightCode(code, info, { lineClass } = {}) {
  const { lang, meta } = parseInfo(info);
  const hast = highlighter.codeToHast(code, { ...shikiOptions({ lineClass }), lang: shikiLang(lang), meta: { __raw: meta } });
  const pre = hast.children.find((n) => n.type === 'element' && n.tagName === 'pre');
  const codeEl = pre && pre.children.find((n) => n.type === 'element' && n.tagName === 'code');
  return codeEl ? hastToHtml({ type: 'root', children: codeEl.children }) : null;
}

export function isDiagramLang(lang) {
  return /^(mermaid|flow|flowchart|sequence)$/i.test((lang || '').trim());
}

export const knownLanguages = () => [...GRAMMAR_OF.keys()];
