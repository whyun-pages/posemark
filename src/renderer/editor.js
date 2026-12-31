// CodeMirror 6 editor setup, Typora-ish commands and editor-level state.
import { EditorState, Compartment, EditorSelection, Prec, ChangeSet, StateEffect, StateField } from '@codemirror/state';
import {
  EditorView,
  ViewPlugin,
  Decoration,
  keymap,
  drawSelection,
  dropCursor,
  highlightActiveLineGutter,
  placeholder,
  lineNumbers,
} from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { syntaxHighlighting, HighlightStyle, LanguageDescription, syntaxTree } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { fitDelimiters, isDelimiterMarker } from './emphasis.js';
import { fenceOpenerEdit } from './fence-input.js';
import { inCodeAt } from './code-scope.js';
import { search, searchKeymap, openSearchPanel } from '@codemirror/search';
import { autocompletion } from '@codemirror/autocomplete';
import { livePreview, focusMode, setFocusMode } from './live-preview.js';
import { emojiCompletion } from './emoji.js';
import { tableJumps } from './blocks.js';
import { ctx } from './paths.js';

const mdHighlight = HighlightStyle.define([
  { tag: tags.strong, fontWeight: '650' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--link)' },
  { tag: tags.url, color: 'var(--fg-muted)' },
  { tag: tags.monospace, fontFamily: 'var(--mono)' },
  { tag: tags.processingInstruction, color: 'var(--fg-muted)' },
  { tag: tags.contentSeparator, color: 'var(--fg-muted)' },
  // fenced-code content while the caret is inside the block (codeLanguages below)
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--hl-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--hl-string)' },
  { tag: [tags.comment, tags.blockComment, tags.lineComment], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--hl-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.variableName)], color: 'var(--hl-title)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--hl-builtin)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--hl-variable)' },
]);

// Languages highlighted while editing a fence. Anything else falls back to plain text;
// the rendered (non-editing) view still uses Shiki (syntax.js) for the long tail.
// (A `LanguageDescription` list rather than a function: the function form of
// `codeLanguages` does not get mounted by @lezer/markdown here.)
const CODE_LANGS = [
  LanguageDescription.of({ name: 'js', alias: ['javascript', 'jsx', 'mjs', 'cjs'], support: javascript() }),
  LanguageDescription.of({ name: 'ts', alias: ['typescript', 'tsx'], support: javascript({ typescript: true }) }),
  LanguageDescription.of({ name: 'python', alias: ['py'], support: python() }),
  LanguageDescription.of({ name: 'json', alias: ['jsonc', 'json5'], support: json() }),
];

// ---------------------------------------------------------------------------
// source code mode highlighting: inline tokens get classes (styled in editor.css under
// `.cm-source`), and a view plugin marks whole lines for headings, fenced code, quotes
// and HTML blocks so a block reads as a block even with every marker visible.
// ---------------------------------------------------------------------------
const srcHighlight = HighlightStyle.define([
  { tag: tags.monospace, class: 'cm-src-code' },
  { tag: tags.labelName, class: 'cm-src-label' },
  { tag: tags.heading, class: 'cm-src-th' },
  { tag: tags.atom, class: 'cm-src-atom' },
  { tag: tags.escape, class: 'cm-src-escape' },
  { tag: tags.character, class: 'cm-src-escape' },
  { tag: tags.string, class: 'cm-src-title' },
  { tag: [tags.comment, tags.blockComment], class: 'cm-src-comment' },
]);

const LINE_CLASS = {
  ATXHeading1: 'cm-src-h cm-src-h1',
  ATXHeading2: 'cm-src-h cm-src-h2',
  ATXHeading3: 'cm-src-h cm-src-h3',
  ATXHeading4: 'cm-src-h cm-src-h4',
  ATXHeading5: 'cm-src-h cm-src-h5',
  ATXHeading6: 'cm-src-h cm-src-h6',
  SetextHeading1: 'cm-src-h cm-src-h1',
  SetextHeading2: 'cm-src-h cm-src-h2',
  FencedCode: 'cm-src-fence',
  CodeBlock: 'cm-src-fence',
  Blockquote: 'cm-src-quote',
  HTMLBlock: 'cm-src-html',
  Table: 'cm-src-table',
};

const sourceLines = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = this.build(view);
    }

    update(u) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
    }

    build(view) {
      const { state } = view;
      const lines = new Map(); // line start -> class list
      // YAML front matter is not Markdown: the parser would read `title: x` + `---` as a
      // setext heading, so those lines get their own class and no block classes.
      let metaEnd = 0;
      if (state.doc.lines > 1 && /^---\s*$/.test(state.doc.line(1).text)) {
        for (let n = 2; n <= Math.min(state.doc.lines, 60); n++) {
          if (/^(---|\.\.\.)\s*$/.test(state.doc.line(n).text)) {
            metaEnd = state.doc.line(n).to;
            for (let k = 1; k <= n; k++) lines.set(state.doc.line(k).from, 'cm-src-meta');
            break;
          }
        }
      }
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
          from,
          to,
          enter: (node) => {
            const cls = LINE_CLASS[node.name];
            if (!cls || node.from < metaEnd) return;
            const first = state.doc.lineAt(node.from).number;
            const last = state.doc.lineAt(Math.max(node.from, node.to - 1)).number;
            for (let n = first; n <= last; n++) {
              const line = state.doc.line(n);
              if (line.to < from || line.from > to) continue;
              const prev = lines.get(line.from);
              if (!prev) lines.set(line.from, cls);
              else if (!prev.includes(cls)) lines.set(line.from, `${prev} ${cls}`);
            }
          },
        });
      }
      const builder = new RangeSetBuilder();
      for (const pos of [...lines.keys()].sort((a, b) => a - b)) builder.add(pos, pos, Decoration.line({ class: lines.get(pos) }));
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// The `cm-source` class goes through editorAttributes: CodeMirror rewrites the editor's class
// attribute on every focus change, so a class added by hand vanishes on the first click.
const sourceHighlighting = [sourceLines, syntaxHighlighting(srcHighlight), EditorView.editorAttributes.of({ class: 'cm-source' })];

const tabSize = new Compartment();
const spellcheckAttr = new Compartment();
// Live preview can be swapped out at runtime to get "source code mode".
export const sourceMode = new Compartment();
// What kind of file is open: a Markdown document, or a posemark.yml edited as plain YAML. The
// language and the Markdown-only typing helpers (auto pairs, smart quotes, emoji, table keys)
// sit in compartments and are swapped together with the kind (setDocKind).
const docLanguage = new Compartment();
const docKeys = new Compartment();
const docTyping = new Compartment();
let docKind = 'markdown';

// ---------------------------------------------------------------------------
// line diagnostics (posemark.yml): a tinted line with the message as its tooltip
// ---------------------------------------------------------------------------
const setDiagnosticsEffect = StateEffect.define();
const diagnosticsField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDiagnosticsEffect)) deco = e.value;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// [{ line, severity: 'error' | 'warning', message }] → one decoration per line (an error wins)
export function setDiagnostics(view, list = []) {
  const byLine = new Map();
  for (const d of list) {
    if (!d.line || d.line > view.state.doc.lines) continue;
    const prev = byLine.get(d.line);
    if (!prev) byLine.set(d.line, { severity: d.severity, messages: [d.message] });
    else {
      prev.messages.push(d.message);
      if (d.severity === 'error') prev.severity = 'error';
    }
  }
  const builder = new RangeSetBuilder();
  for (const n of [...byLine.keys()].sort((a, b) => a - b)) {
    const { severity, messages } = byLine.get(n);
    const line = view.state.doc.line(n);
    builder.add(line.from, line.from, Decoration.line({ class: `cm-diag cm-diag-${severity}`, attributes: { title: messages.join('\n') } }));
  }
  view.dispatch({ effects: setDiagnosticsEffect.of(builder.finish()) });
}

// ---------------------------------------------------------------------------
// smart typography: -- -> em dash, ... -> ellipsis, straight quotes -> curly
// ---------------------------------------------------------------------------
const WORD = /[\p{L}\p{N}]/u;
// CJK letters and full-width punctuation
const CJK = /[\u2e80-\u2fff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

export { inCodeAt };

export const smartTypography = EditorView.inputHandler.of((view, from, to, text) => {
  if (ctx.config.smartTypography === false) return false;
  if (!text || text.length !== 1) return false;
  if (to !== from) return false;
  const state = view.state;
  const doc = state.doc;
  if (inCodeAt(state, from)) return false;

  const prev1 = from > 0 ? doc.sliceString(from - 1, from) : '';
  const prev2 = from > 1 ? doc.sliceString(from - 2, from - 1) : '';
  const next1 = doc.sliceString(to, to + 1);
  const line = doc.lineAt(from);

  let start = from;
  let replacement = '';

  if (text === '.' && prev1 === '.' && prev2 === '.') {
    start = from - 2;
    replacement = '\u2026';
  } else if (text === '-' && prev1 === '-') {
    // keep `---` usable as front matter / horizontal rule: never convert at line start
    const beforePair = from > 1 ? doc.sliceString(from - 2, from - 1) : '';
    if (beforePair === '-' || from - 1 <= line.from) return false;
    const before = line.text.slice(0, from - line.from);
    // a table delimiter row (`| --- | :--: |`) or an HTML comment (`<!--`, `-->`)
    if (/^[\s|:-]*$/.test(before) && /[|:]/.test(before)) return false;
    if (before.lastIndexOf('<!-') > before.lastIndexOf('-->')) return false;
    start = from - 1;
    replacement = '\u2014';
  } else if ((text === '"' || text === "'") && CJK.test(prev1)) {
    // Chinese puts no space before an opening quote: open one unless one is already open on the line
    const [open, close] = text === '"' ? ['\u201c', '\u201d'] : ['\u2018', '\u2019'];
    const before = line.text.slice(0, from - line.from);
    replacement = before.split(open).length > before.split(close).length ? close : open;
  } else if (text === "'") {
    replacement = WORD.test(prev1) ? '\u2019' : WORD.test(next1) ? '\u2018' : '\u2019';
  } else if (text === '"') {
    replacement = !prev1 || /[\s([{<\u2014\u2013-]/.test(prev1) ? '\u201c' : '\u201d';
  } else {
    return false;
  }

  view.dispatch({
    changes: { from: start, to, insert: replacement },
    selection: { anchor: start + replacement.length },
    userEvent: 'input.type',
    scrollIntoView: true,
  });
  return true;
});

// ---------------------------------------------------------------------------
// auto pair: brackets/quotes like a code editor, plus the Markdown markers Typora pairs
// (`*`, `_`, `` ` ``, `$`). `~`, `=` and `^` only wrap a selection, they never auto-close.
// ---------------------------------------------------------------------------
const BRACKETS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
const MD_PAIRS = { '*': '*', _: '_', '`': '`', '~': '~', '=': '=', $: '$', '^': '^' };
const WRAP_ONLY = new Set(['~', '=', '^']);
const CLOSERS = new Set(Object.values(BRACKETS));
// characters a pair may be typed in front of without looking like it splits a word
const AFTER_OK = /[\s)\]}>.,;:!?'"、。，：；！？）》」]/;

// characters a just-opened pair of markers may follow
const OPEN_OK = /[\s([{<"'\u201c\u2018\uff08\u3010\u300a\u300c\u300e]/;

// how many `ch` there are in a row from `pos` going backwards (dir -1) or forwards (dir 1)
function markerRun(doc, pos, dir, ch) {
  let n = 0;
  while (dir < 0 ? pos - n > 0 && doc.sliceString(pos - n - 1, pos - n) === ch : doc.sliceString(pos + n, pos + n + 1) === ch) n++;
  return n;
}

// Is `pos` right before the closing backtick run of an inline code span?
function closesInlineCode(state, pos) {
  const node = syntaxTree(state).resolveInner(pos, 1);
  return node.name === 'CodeMark' && node.from === pos && node.parent?.name === 'InlineCode' && node.from > node.parent.from;
}

function pairFor(text) {
  if (text in BRACKETS) return ctx.config.autoPairBrackets === false ? null : BRACKETS[text];
  if (text in MD_PAIRS) return ctx.config.autoPairMarkdown === false ? null : MD_PAIRS[text];
  return null;
}

export const autoPair = EditorView.inputHandler.of((view, from, to, text) => {
  if (!text || text.length !== 1) return false;
  const { state } = view;
  const doc = state.doc;
  const close = pairFor(text);

  // typing a closing bracket right before the same bracket: step over it
  if (close === null) {
    if (CLOSERS.has(text) && ctx.config.autoPairBrackets !== false && from === to && doc.sliceString(to, to + 1) === text) {
      view.dispatch({ selection: { anchor: to + 1 }, userEvent: 'input.type', scrollIntoView: true });
      return true;
    }
    return false;
  }

  // a selection gets wrapped, `**` around a word for example
  if (state.selection.ranges.some((r) => !r.empty)) {
    view.dispatch(
      state.changeByRange((r) => ({
        changes: [
          { from: r.from, insert: text },
          { from: r.to, insert: close },
        ],
        range: EditorSelection.range(r.from + 1, r.to + 1),
      })),
      { userEvent: 'input.type', scrollIntoView: true },
    );
    return true;
  }
  if (from !== to) return false;

  const prev = from > 0 ? doc.sliceString(from - 1, from) : '';
  const next = doc.sliceString(to, to + 1);
  const isMd = text in MD_PAIRS;

  if (isMd) {
    if (WRAP_ONLY.has(text)) return false;
    // the third backtick at the start of a line opens a fenced code block, not a pair of ``` runs.
    // Checked before inCodeAt: the paired ``|`` already parses as a fence opening on this line
    // (an indented code block opening there still blocks it).
    const line = doc.lineAt(from);
    if (text === '`' && !inCodeAt(state, from, line.from)) {
      const fence = fenceOpenerEdit(line.text.slice(0, from - line.from), line.text.slice(to - line.from));
      if (fence) {
        view.dispatch({
          changes: { from: line.from + fence.from, to: line.from + fence.to, insert: fence.insert },
          selection: { anchor: line.from + fence.caret },
          userEvent: 'input.type',
          scrollIntoView: true,
        });
        return true;
      }
    }
    // the closing backtick of an inline code span: step over the one already there
    if (text === '`' && next === '`' && closesInlineCode(state, from)) {
      view.dispatch({ selection: { anchor: to + 1 }, userEvent: 'input.type', scrollIntoView: true });
      return true;
    }
    if (inCodeAt(state, from)) return false;
    if (text === '$' && ctx.config.inlineMath === false) return false;
    // `*|*` + `*` -> `**|**` (second marker of a bold pair). Only for a pair just opened, with
    // as many markers on each side and nothing but space or an opening bracket before them:
    // `**bold*|*` is the closing pair being typed, which steps over below.
    if (prev === text && next === text) {
      const runBefore = markerRun(doc, from, -1, text);
      const runAfter = markerRun(doc, to, 1, text);
      const lead = from - runBefore > 0 ? doc.sliceString(from - runBefore - 1, from - runBefore) : '';
      if (runBefore === runAfter && (!lead || OPEN_OK.test(lead))) {
        view.dispatch({ changes: { from, insert: text + text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
        return true;
      }
    }
  } else if (text === '"' || text === "'") {
    if (ctx.config.smartTypography !== false) return false; // curly quotes take over
    if (WORD.test(prev)) return false;
  }
  // the closer is already there: step over it
  if (close === text && next === text) {
    view.dispatch({ selection: { anchor: to + 1 }, userEvent: 'input.type', scrollIntoView: true });
    return true;
  }
  // no pair after a letter (`a*b`, 中文*斜体*), nor for the second marker of a run that was
  // not paired (`这是**`: the first `*` followed a letter)
  if (isMd && (WORD.test(prev) || prev === text)) return false;
  if (next && !AFTER_OK.test(next)) return false;

  view.dispatch({
    changes: { from, to, insert: text + close },
    selection: { anchor: from + 1 },
    userEvent: 'input.type',
    scrollIntoView: true,
  });
  return true;
});

// Backspace between an empty pair removes both halves.
function deleteEmptyPair(view) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || r.from === 0) return false;
  const prev = state.doc.sliceString(r.from - 1, r.from);
  const close = pairFor(prev);
  if (close === null || state.doc.sliceString(r.from, r.from + 1) !== close) return false;
  view.dispatch({ changes: { from: r.from - 1, to: r.from + 1 }, userEvent: 'delete.backward' });
  return true;
}

export const autoPairKeymap = keymap.of([{ key: 'Backspace', run: deleteEmptyPair }]);

// ---------------------------------------------------------------------------
// lists and quotes: Enter and Tab the way Typora does them
// ---------------------------------------------------------------------------
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)/;
const indentOf = (text) => /^\s*/.exec(text)[0].length;

// Enter on an empty top-level list item or quote line, right under its content, ends the
// block at once: the marker goes and the caret lands on a new paragraph after a blank line
// (CodeMirror would first make the list loose, or add another `>` line).
function exitEmptyBlock(view) {
  const { state } = view;
  const r = state.selection.main;
  if (state.selection.ranges.length > 1 || !r.empty) return false;
  const line = state.doc.lineAt(r.from);
  if (r.from !== line.to || line.number === 1 || inCodeAt(state, r.from)) return false;
  const isItem = /^([-*+]|\d+[.)])( +\[[ xX]\])? *$/.test(line.text) && line.text.length > 0;
  const isQuote = /^> *$/.test(line.text);
  if (!isItem && !isQuote) return false;
  // only a real marker: `2020.`, a setext `-` or a lazy line after an item are paragraph text
  const mark = syntaxTree(state).resolveInner(line.from, 1);
  if (mark.from !== line.from || mark.name !== (isItem ? 'ListMark' : 'QuoteMark')) return false;
  if (!state.doc.line(line.number - 1).text.trim()) return false;
  if (isItem && line.number < state.doc.lines && LIST_ITEM.test(state.doc.line(line.number + 1).text)) return false;
  view.dispatch({
    changes: { from: line.from, to: line.to, insert: state.lineBreak },
    selection: { anchor: line.from + state.lineBreak.length },
    userEvent: 'input',
    scrollIntoView: true,
  });
  return true;
}

// Renumber the ordered items of the list at `indent` that line `lineNo` belongs to, counting on
// from its first item's number (or from `start`). Returns changes against `doc`.
function renumberRun(doc, lineNo, indent, start) {
  const ordered = (text) => {
    const p = LIST_ITEM.exec(text);
    return p && p[1].length === indent && /\d/.test(p[2]) ? p : null;
  };
  let first = 0;
  for (let n = lineNo; n >= 1; n--) {
    const text = doc.line(n).text;
    if (!text.trim()) continue;
    const ind = indentOf(text);
    if (ind > indent) continue;
    if (ind < indent || !ordered(text)) break;
    first = n;
  }
  if (!first) return [];
  const changes = [];
  let count = start ?? parseInt(ordered(doc.line(first).text)[2], 10);
  for (let n = first; n <= doc.lines; n++) {
    const l = doc.line(n);
    if (!l.text.trim()) continue;
    const ind = indentOf(l.text);
    if (ind > indent) continue;
    const p = ind === indent && ordered(l.text);
    if (!p) break;
    const num = String(count++);
    const old = p[2].slice(0, -1);
    const at = l.from + p[1].length;
    if (old !== num) changes.push({ from: at, to: at + old.length, insert: num });
  }
  return changes;
}

// Move the item on the caret's line (with the lines that belong to it) to `indent`, renumbering
// an ordered marker to `number`. `runs(doc)` names the lists to renumber afterwards, as
// { line, indent, start? } in the moved document (moving changes no line numbers).
function moveListItem(view, line, m, indent, number, runs = () => []) {
  const { state } = view;
  const delta = indent - m[1].length;
  const changes = [{ from: line.from, to: line.from + m[1].length, insert: ' '.repeat(indent) }];
  if (number != null && /\d/.test(m[2])) {
    const at = line.from + m[1].length;
    changes.push({ from: at, to: at + m[2].length - 1, insert: String(number) });
  }
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (!l.text.trim()) continue;
    const ind = indentOf(l.text);
    if (ind <= m[1].length) break;
    if (delta > 0) changes.push({ from: l.from, insert: ' '.repeat(delta) });
    else changes.push({ from: l.from, to: l.from + Math.min(-delta, ind) });
  }
  // the item left one list and joined another: number both again
  const moved = state.changes(changes);
  const doc = moved.apply(state.doc);
  const renumber = [];
  for (const run of runs(doc)) if (run) renumber.push(...renumberRun(doc, run.line, run.indent, run.start));
  view.dispatch({ changes: moved.compose(ChangeSet.of(renumber, doc.length)), userEvent: 'input.indent', scrollIntoView: true });
  return true;
}

function listItemAtCaret(state) {
  const r = state.selection.main;
  if (state.selection.ranges.length > 1) return null;
  const line = state.doc.lineAt(r.from);
  if (state.doc.lineAt(r.to).number !== line.number || inCodeAt(state, r.from)) return null;
  const m = LIST_ITEM.exec(line.text);
  return m ? { line, m } : null;
}

// Tab nests the item under the one above it, as deep as that item's text starts
// (3 spaces under `1. `, 2 under `- `); the first item of a list has nothing to nest under.
function nestListItem(view) {
  const { state } = view;
  const at = listItemAtCaret(state);
  if (!at) return false;
  const indent = at.m[1].length;
  // the nearest item seen at each deeper indent: the item becomes the next one after it
  const nearest = new Map();
  for (let n = at.line.number - 1; n >= 1; n--) {
    const text = state.doc.line(n).text;
    if (!text.trim()) continue;
    const p = LIST_ITEM.exec(text);
    const ind = indentOf(text);
    if (p && ind === indent) {
      const target = ind + p[2].length + p[3].length;
      const prev = nearest.get(target);
      // the list it left closes up behind it; the one it joins counts it in
      return moveListItem(view, at.line, at.m, target, prev != null && !Number.isNaN(prev) ? prev + 1 : 1, () => [
        { line: n, indent },
        { line: at.line.number, indent: target },
      ]);
    }
    if (ind < indent || (!p && ind === indent)) return false;
    if (p && !nearest.has(ind)) nearest.set(ind, parseInt(p[2], 10));
  }
  return false;
}

// The first item at `indent` after line `lineNo`, before the text drops to `floor` or less.
function nextAtIndent(doc, lineNo, indent, floor) {
  for (let n = lineNo + 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (!text.trim()) continue;
    const ind = indentOf(text);
    if (ind <= floor) return null;
    if (ind === indent && LIST_ITEM.test(text)) return { line: n, indent, start: 1 };
  }
  return null;
}

// Shift+Tab lifts a nested item to its parent's level.
function liftListItem(view) {
  const { state } = view;
  const at = listItemAtCaret(state);
  if (!at) return false;
  const indent = at.m[1].length;
  if (!indent) return false;
  for (let n = at.line.number - 1; n >= 1; n--) {
    const text = state.doc.line(n).text;
    if (!text.trim()) continue;
    const ind = indentOf(text);
    if (ind >= indent) continue;
    const p = LIST_ITEM.exec(text);
    if (!p) return false;
    // its parent's list counts it in; the items that followed it at its old level are now its
    // children and number from 1
    return moveListItem(view, at.line, at.m, ind, /\d/.test(p[2]) ? parseInt(p[2], 10) + 1 : null, (doc) => [
      { line: at.line.number, indent: ind },
      nextAtIndent(doc, at.line.number, indent, ind),
    ]);
  }
  return false;
}

const markdownKeys = Prec.high(
  keymap.of([
    { key: 'Enter', run: (view) => exitEmptyBlock(view) || insertNewlineContinueMarkupCommand({ nonTightLists: false })(view) },
    { key: 'Backspace', run: deleteMarkupBackward },
    { key: 'Tab', run: nestListItem },
    { key: 'Shift-Tab', run: liftListItem },
  ]),
);

// CodeMirror paints the selection on a layer behind the text, so an inline background (inline
// code, ==highlight==) covers it and the selected words look unselected. Like Typora's native
// selection, wrap the selected text in a span that paints the selection colour over them.
const selectedText = Decoration.mark({ class: 'md-selected' });
const selectionPaint = Prec.highest(
  ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = this.build(view);
      }
      update(u) {
        if (u.selectionSet || u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
      }
      build(view) {
        const b = new RangeSetBuilder();
        for (const r of view.state.selection.ranges) {
          if (r.empty) continue;
          for (const v of view.visibleRanges) {
            const from = Math.max(r.from, v.from);
            const to = Math.min(r.to, v.to);
            if (from < to) b.add(from, to, selectedText);
          }
        }
        return b.finish();
      }
    },
    { decorations: (p) => p.decorations },
  ),
);

// A triple click selects a whole line, and CodeMirror takes the line break with it: the selection
// ends at the start of the next line and paints a sliver in that line's left padding. Like Typora
// and Word, a line selected by triple click (or dragged from one) stops at the end of its text.
let lineClick = false;
const lineSelectionTrim = [
  EditorView.domEventHandlers({
    mousedown: (e) => {
      lineClick = e.detail >= 3;
      return false;
    },
  }),
  EditorState.transactionFilter.of((tr) => {
    if (!lineClick || !tr.selection || tr.docChanged || !tr.isUserEvent('select.pointer')) return tr;
    const doc = tr.newDoc;
    let trimmed = false;
    const ranges = tr.selection.ranges.map((r) => {
      if (r.empty || doc.lineAt(r.to).from !== r.to) return r;
      trimmed = true;
      return r.head > r.anchor ? EditorSelection.range(r.from, r.to - 1) : EditorSelection.range(r.to - 1, r.from);
    });
    return trimmed ? [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex) }] : tr;
  }),
];

const markdownLanguageParts = () => [markdown({ base: markdownLanguage, addKeymap: false, codeLanguages: CODE_LANGS }), markdownKeys];
const markdownTypingParts = () => [
  autocompletion({ override: [emojiCompletion(inCodeAt)], icons: false, activateOnTyping: true, maxRenderedOptions: 40 }),
  autoPair,
  smartTypography,
];
// posemark.yml: YAML highlighting with line numbers (warnings name lines), monospace like source
// mode, and none of the Markdown helpers: curly quotes or auto pairs would break the YAML.
const yamlParts = [yaml(), lineNumbers(), EditorView.editorAttributes.of({ class: 'cm-source cm-yaml' })];

export function createEditor({ parent, doc = '', onChange, onCursor, onScroll }) {
  const state = EditorState.create({
    doc,
    extensions: [
      history(),
      drawSelection(),
      selectionPaint,
      lineSelectionTrim,
      dropCursor(),
      EditorView.lineWrapping,
      placeholder('Start writing… Markdown syntax is rendered as you type.'),
      docLanguage.of(markdownLanguageParts()),
      syntaxHighlighting(mdHighlight),
      search({ top: true }),
      docKeys.of(autoPairKeymap),
      keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
      docTyping.of(markdownTypingParts()),
      tabSize.of(EditorState.tabSize.of(4)),
      spellcheckAttr.of(EditorView.contentAttributes.of({ spellcheck: 'true' })),
      sourceMode.of(livePreview),
      focusMode,
      tableJumps,
      diagnosticsField,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChange?.(u);
        if (u.selectionSet || u.docChanged) onCursor?.(u.state);
        if (u.docChanged) {
          const el = u.view.scrollDOM;
          onScroll?.(el.scrollTop);
        }
      }),
      EditorView.domEventHandlers({
        scroll: (_e, view) => {
          onScroll?.(view.scrollDOM.scrollTop);
        },
      }),
    ],
  });

  const view = new EditorView({ state, parent });
  return view;
}

// ---------------------------------------------------------------------------
// document helpers
// ---------------------------------------------------------------------------
export function setDoc(view, text, { preserveView = false } = {}) {
  const scroll = view.scrollDOM.scrollTop;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: 0 },
  });
  if (!preserveView) view.scrollDOM.scrollTop = 0;
  else view.scrollDOM.scrollTop = scroll;
}

const selectedLines = (view) => {
  const { state } = view;
  const out = [];
  for (const range of state.selection.ranges) {
    const from = state.doc.lineAt(range.from).number;
    const to = state.doc.lineAt(range.to).number;
    for (let n = from; n <= to; n++) out.push(state.doc.line(n));
  }
  return out;
};

function applyLineChanger(view, changer) {
  const { state } = view;
  const changes = [];
  const seen = new Set();
  for (const line of selectedLines(view)) {
    if (seen.has(line.number)) continue;
    seen.add(line.number);
    const next = changer(line.text, line.number);
    if (next !== null && next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
  }
  if (changes.length) view.dispatch({ changes });
  return changes.length > 0;
}

// Are `before`/`after` right outside the range, as whole markers? For a marker of one repeated
// character the runs on both sides must match it: `*` italic is not taken out of `**bold**`,
// but `***both***` counts as bold and italic.
function markersAround(state, range, before, after) {
  if (before !== after || !before || /[^*_~=`$^]/.test(before) || new Set(before).size !== 1) return false;
  const ch = before[0];
  const left = markerRun(state.doc, range.from, -1, ch);
  const right = markerRun(state.doc, range.to, 1, ch);
  if (left !== right) return false;
  return left === before.length || ((ch === '*' || ch === '_') && left === 3);
}

function wrapSelection(view, before, after = before, { placeholder: ph } = {}) {
  const { state } = view;
  const changes = [];
  const ranges = [];
  for (const range of state.selection.ranges) {
    const sel = state.sliceDoc(range.from, range.to);
    if (markersAround(state, range, before, after)) {
      // the markers sit just outside the selection (where the command left it): unwrap
      changes.push({ from: range.from - before.length, to: range.from }, { from: range.to, to: range.to + after.length });
      ranges.push(EditorSelection.range(range.from - before.length, range.to - before.length));
    } else if (sel.startsWith(before) && sel.endsWith(after) && sel.length >= before.length + after.length) {
      const inner = sel.slice(before.length, sel.length - after.length);
      changes.push({ from: range.from, to: range.to, insert: inner });
      ranges.push(EditorSelection.range(range.from, range.from + inner.length));
    } else if (sel && before === after && isDelimiterMarker(before)) {
      // Keep the markers flanking (CJK punctuation like 「」 at the edges would break them).
      const line = state.doc.lineAt(range.from);
      const endLine = state.doc.lineAt(range.to);
      const { start, end } = fitDelimiters(
        state.sliceDoc(line.from, range.from),
        sel,
        state.sliceDoc(range.to, endLine.to),
      );
      const inner = sel.slice(start, end);
      changes.push({
        from: range.from,
        to: range.to,
        insert: sel.slice(0, start) + before + inner + after + sel.slice(end),
      });
      const s = range.from + start + before.length;
      ranges.push(EditorSelection.range(s, s + inner.length));
    } else {
      const inner = sel || ph || '';
      changes.push({ from: range.from, to: range.to, insert: before + inner + after });
      const start = range.from + before.length;
      ranges.push(EditorSelection.range(start, start + inner.length));
    }
  }
  view.dispatch({ changes, selection: EditorSelection.create(ranges, 0), userEvent: 'input.format' });
  view.focus();
}

export function toggleWrap(view, before, after = before, opts) {
  wrapSelection(view, before, after, opts);
}

// ---------------------------------------------------------------------------
// paragraph commands
// ---------------------------------------------------------------------------
export function setHeading(view, level) {
  applyLineChanger(view, (text) => {
    const stripped = text.replace(/^(\s*)(#{1,6}\s+)?/, '$1');
    if (!level) return stripped;
    return `${stripped.replace(/^\s*/, '')}`.replace(/^(.*)$/, `${'#'.repeat(level)} $1`);
  });
}

// delta -1 raises the level (H2 → H1; a paragraph becomes H6), +1 lowers it (H6 → paragraph)
export function stepHeading(view, delta) {
  applyLineChanger(view, (text) => {
    const m = /^(\s*)(#{1,6})\s+(.*)$/.exec(text);
    if (!m) return delta < 0 && text.trim() ? `###### ${text.replace(/^\s+/, '')}` : null;
    const level = m[2].length + delta;
    if (level > 6) return m[3];
    return `${m[1]}${'#'.repeat(Math.max(1, level))} ${m[3]}`;
  });
}

export function togglePrefix(view, prefix, detect) {
  const re = detect || new RegExp(`^\\s*${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  applyLineChanger(view, (text) => {
    const m = /^(\s*)(.*)$/.exec(text);
    if (re.test(text)) return m[1] + m[2].replace(re, '').replace(/^\s+/, '');
    return `${m[1]}${prefix}${m[2]}`;
  });
}

export function toggleQuote(view) {
  applyLineChanger(view, (text) => {
    const m = /^(\s*)>\s?/.exec(text);
    if (m) return m[1] + text.slice(m[0].length);
    return `> ${text}`;
  });
}

// GitHub-style alert: the selected lines become a quote headed by `[!NOTE]` (or tip/important/…).
export function insertAlert(view, type = 'note') {
  const kind = String(type || 'note').toUpperCase();
  const { state } = view;
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from);
  const last = state.doc.lineAt(range.to);
  const lines = [];
  for (let n = first.number; n <= last.number; n++) {
    const text = state.doc.line(n).text.replace(/^\s*>\s?/, '');
    if (/^\s*\[![a-z]+\]\s*$/i.test(text)) continue; // already an alert heading
    lines.push(text);
  }
  const body = lines.length && lines.some((l) => l.trim()) ? lines.map((l) => `> ${l}`.replace(/\s+$/, '')).join('\n') : '> ';
  const insert = `> [!${kind}]\n${body}`;
  view.dispatch({
    changes: { from: first.from, to: last.to, insert },
    selection: { anchor: first.from + insert.length },
    userEvent: 'input.format',
  });
  view.focus();
}

export function toggleList(view, marker) {
  const isOrdered = marker !== '- ';
  // number from 1, or carry on from an ordered item right above the selection
  const above = view.state.doc.lineAt(view.state.selection.main.from).number - 1;
  const prevItem = above >= 1 ? /^\s*(\d+)[.)]\s/.exec(view.state.doc.line(above).text) : null;
  let n = prevItem ? Number(prevItem[1]) : 0;
  applyLineChanger(view, (text) => {
    n++;
    const existing = /^(\s*)([-*+]|\d+[.)])\s+/.exec(text);
    const body = existing ? text.slice(existing[0].length) : text;
    if (existing && (isOrdered ? /\d/.test(existing[2]) : /[-*+]/.test(existing[2]))) {
      return body;
    }
    const order = isOrdered ? `${n}. ` : '- ';
    return `${existing ? existing[1] : ''}${order}${body}`;
  });
}

export function toggleTask(view) {
  applyLineChanger(view, (text) => {
    if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(text)) return text.replace(/^(\s*[-*+]\s+)\[[ xX]\]\s+/, '$1');
    const m = /^(\s*)([-*+]\s+)?(.*)$/.exec(text);
    return `${m[1]}- [ ] ${m[3]}`;
  });
}

export function indentLines(view, dir = 1) {
  const size = ctx.config.indentSize || 4;
  applyLineChanger(view, (text) => {
    if (dir > 0) return ' '.repeat(size) + text;
    return text.replace(new RegExp(`^ {1,${size}}`), '');
  });
}

export function insertBlock(view, text, cursorOffset = null) {
  const { state } = view;
  const range = state.selection.main;
  const before = state.doc.sliceString(0, range.to);
  const after = state.doc.sliceString(range.to);
  const prefix = before.length && !before.endsWith('\n') ? '\n' : '';
  const suffix = after.length && !after.startsWith('\n') ? '\n' : '';
  const insert = prefix + text + suffix;
  const end = range.to + insert.length;
  const caret = cursorOffset === null ? end - suffix.length : range.to + prefix.length + cursorOffset;
  view.dispatch({
    changes: { from: range.to, to: range.to, insert },
    selection: { anchor: caret },
  });
  view.focus();
}

// A table of `cols` columns with `rows` empty rows under its header.
export function insertTable(view, cols = 3, rows = 2) {
  const line = (cell) => `| ${Array.from({ length: Math.max(1, cols) }, (_, i) => cell(i)).join(' | ')} |`;
  const lines = [line((i) => `Column ${i + 1}`), line(() => '---')];
  for (let r = 0; r < Math.max(1, rows); r++) lines.push(line(() => ''));
  insertBlock(view, lines.join('\n'));
}

export function insertCodeFence(view, lang = '') {
  const { state } = view;
  const sel = state.sliceDoc(state.selection.main.from, state.selection.main.to);
  insertBlock(view, `\`\`\`${lang}\n${sel}\n\`\`\`\n`);
}

export function insertMathBlock(view) {
  insertBlock(view, '$$\n\n$$\n', 3);
}

export function insertRule(view) {
  insertBlock(view, '---\n');
}

export function insertLink(view) {
  const { state } = view;
  const sel = state.sliceDoc(state.selection.main.from, state.selection.main.to);
  if (/^https?:\/\//i.test(sel)) {
    insertBlock(view, `[](${sel})`);
    const pos = state.selection.main.to + 2;
    view.dispatch({ selection: { anchor: pos } });
    return;
  }
  wrapSelection(view, '[', '](https://)', { placeholder: sel || 'text' });
  const { from } = view.state.selection.main;
  const end = view.state.doc.lineAt(from).to;
  view.dispatch({ selection: { anchor: end - 1, head: end - 1 } });
}

export function insertImage(view, src = '') {
  insertBlock(view, `![](${src})`, 4);
}

export function clearStyle(view) {
  const { state } = view;
  const changes = [];
  for (const range of state.selection.ranges) {
    if (range.empty) continue;
    const text = state.sliceDoc(range.from, range.to);
    const plain = text
      .replace(/(\*\*|__|~~|==|`|\*|_)/g, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '');
    changes.push({ from: range.from, to: range.to, insert: plain });
  }
  if (changes.length) view.dispatch({ changes });
  view.focus();
}

// ---------------------------------------------------------------------------
// modes
// ---------------------------------------------------------------------------
export const markCompartment = tabSize;

export function setSourceMode(view, on) {
  if (docKind !== 'markdown') return; // a posemark.yml has no live preview to switch
  view.dispatch({ effects: sourceMode.reconfigure(on ? sourceHighlighting : livePreview) });
}

// 'markdown' | 'yaml': swap the language, the typing helpers and the preview together.
export function setDocKind(view, kind, { sourceOn = false } = {}) {
  if (kind === docKind) return;
  docKind = kind;
  const md = kind === 'markdown';
  view.dispatch({
    effects: [
      docLanguage.reconfigure(md ? markdownLanguageParts() : yamlParts),
      docKeys.reconfigure(md ? autoPairKeymap : []),
      docTyping.reconfigure(md ? markdownTypingParts() : []),
      sourceMode.reconfigure(md ? (sourceOn ? sourceHighlighting : livePreview) : []),
      setDiagnosticsEffect.of(Decoration.none),
    ],
  });
}

export function setSpellcheck(view, on) {
  view.dispatch({ effects: spellcheckAttr.reconfigure(EditorView.contentAttributes.of({ spellcheck: on ? 'true' : 'false' })) });
}

export function enableFocusMode(view, on) {
  setFocusMode(view, on);
}

export function scrollCaretToCenter(view) {
  const head = view.state.selection.main.head;
  view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
}

export function gotoLine(view, n) {
  const { doc } = view.state;
  const line = doc.line(Math.max(1, Math.min(doc.lines, n)));
  view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
  view.focus();
}

export function openFind(view) {
  openSearchPanel(view);
}

export function docStats(text) {
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]/g) || []).length;
  const words = (text.match(/[A-Za-z0-9_'\u00c0-\u024f]+/g) || []).length;
  const lines = text ? text.split('\n').length : 0;
  return { words: cjk + words, chars: text.replace(/\s/g, '').length, lines };
}

export { ctx };
