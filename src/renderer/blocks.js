// Block scanning + block-level widgets (code fences, tables, math, diagrams, images).
import { EditorView, WidgetType } from '@codemirror/view';
import { undo, redo, isolateHistory } from '@codemirror/commands';
import katex from 'katex';
import { editorMermaid } from './mermaid-render.js';
import { mdit } from './markdown.js';
import { highlightCode, isDiagramLang } from './syntax.js';
import { ctx, displaySrc, imagesEpoch, parseImageTag } from './paths.js';
import { diagramSource } from './diagrams.js';
import { renderTex, prepareTex } from './math.js';
import { tr } from './i18n.js';
import { fitDelimiters, isDelimiterMarker } from './emphasis.js';
import {
  parseTable,
  serializeTable,
  serializeRows,
  locateTableRange,
  cellRect,
  cellsIn,
  serializeCells,
  clearCells,
  pasteCells,
  formatCells,
  insertCols,
  moveRows,
  moveCols,
  moveRowsTo,
  moveColsTo,
  fitWidths,
  MIN_WIDTH,
  sortRows,
  parseCellsText,
} from './table-source.js';
import { createBlockHeader, createDiagramHeader, languageLabel, openImageViewer } from './block-header.js';

export { highlightCode, isDiagramLang };
export { ctx };

// ---------------------------------------------------------------------------
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/;
const TABLE_DELIM_RE = /^ {0,3}\|?[\s:|-]*-[\s:|-]*\|?\s*$/;
// A table body row: any non-blank line that does not start another block. markdown-it ends a
// table where a heading, fence, quote, thematic break, list item or HTML block could start (the
// blocks that may interrupt a quote), or at a line indented as code.
const TABLE_END_RE = /^ {0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|>|([-*_])(?:[ \t]*\1){2,}[ \t]*$|(?:[-*+]|\d{1,9}[.)])(?:\s|$)|<(?:!--|\?|![A-Za-z]|!\[CDATA\[|\/?(?:script|pre|style|textarea|address|article|aside|blockquote|center|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:[\s/>]|$)))/i;
const isTableRow = (text) => !!text.trim() && !/^(?: {4,}|\t)/.test(text) && !TABLE_END_RE.test(text);
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
// `#Title` without the space — accepted when Typora-style strict mode is off
const LENIENT_HEADING_RE = /^ {0,3}(#{1,6})(?![#\s])(.+?)[ \t]*#*[ \t]*$/;
const SETEXT_RE = /^ {0,3}(=+|-{2,})[ \t]*$/;

/** The `{ level, text }` of an ATX heading line, honouring the strict-mode setting. */
export function headingOf(text) {
  let m = HEADING_RE.exec(text);
  if (!m && ctx.config.strictMode === false) m = LENIENT_HEADING_RE.exec(text);
  if (!m) return null;
  return { level: m[1].length, text: m[2], marker: m[1] };
}

export function scanBlocks(doc) {
  const blocks = [];
  const headings = [];
  const n = doc.lines;
  let ln = 1;

  const pushTable = (start, end) => {
    const from = doc.line(start).from;
    const to = doc.line(end).to;
    blocks.push({ type: 'table', start, end, from, to, body: doc.sliceString(from, to) });
  };

  while (ln <= n) {
    const line = doc.line(ln);
    const text = line.text;

    // YAML front matter
    if (ln === 1 && /^---\s*$/.test(text)) {
      let end = 0;
      for (let k = 2; k <= Math.min(n, 60); k++) {
        if (/^(---|\.\.\.)\s*$/.test(doc.line(k).text)) {
          end = k;
          break;
        }
      }
      if (end) {
        const from = doc.line(1).from;
        const to = doc.line(end).to;
        blocks.push({ type: 'frontmatter', start: 1, end, from, to, body: doc.sliceString(from, to) });
        ln = end + 1;
        continue;
      }
    }

    // fenced code (a backtick fence's info string may not contain backticks, CommonMark 4.5)
    const fence = FENCE_RE.exec(text);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      const mark = fence[1];
      const info = fence[2].trim();
      let end = n;
      for (let k = ln + 1; k <= n; k++) {
        const t = doc.line(k).text;
        if (new RegExp(`^ {0,3}${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`).test(t)) {
          end = k;
          break;
        }
      }
      const bodyFrom = doc.line(ln).to + 1;
      const bodyTo = end > ln ? doc.line(end).from - 1 : doc.line(ln).to;
      const body = end > ln ? doc.sliceString(bodyFrom, Math.max(bodyFrom, bodyTo)) : '';
      const lang = info.split(/\s+/)[0].toLowerCase();
      if (lang === 'math') {
        // ```math … ``` is a display equation, same as $$ … $$
        blocks.push({ type: 'math', start: ln, end, from: doc.line(ln).from, to: doc.line(end).to, body: body.trim(), delim: 'fence', fence: mark });
      } else {
        blocks.push({
          type: isDiagramLang(info) ? 'diagram' : 'code',
          start: ln,
          end,
          from: doc.line(ln).from,
          to: doc.line(end).to,
          info,
          body,
          closed: end !== n || /^ {0,3}(`{3,}|~{3,})\s*$/.test(doc.line(n).text),
        });
      }
      ln = end + 1;
      continue;
    }

    // block math: $$ ... $$
    if (/^ {0,3}\$\$/.test(text)) {
      const open = text.trim();
      let end = 0;
      let body = '';
      if (open.length > 4 && /\$\$\s*$/.test(open.slice(2))) {
        end = ln;
        body = open.slice(2, open.lastIndexOf('$$'));
      } else {
        for (let k = ln + 1; k <= n; k++) {
          const t = doc.line(k).text;
          if (/\$\$\s*$/.test(t)) {
            end = k;
            break;
          }
        }
        if (end) {
          body = doc.sliceString(doc.line(ln).to + 1, doc.line(end).from - 1);
          if (end === ln + 1) body = '';
        }
      }
      if (end) {
        blocks.push({
          type: 'math',
          start: ln,
          end,
          from: doc.line(ln).from,
          to: doc.line(end).to,
          body: body.trim(),
          delim: 'dollar',
        });
        ln = end + 1;
        continue;
      }
    }

    // block math, LaTeX style: \[ ... \]
    if (/^ {0,3}\\\[/.test(text)) {
      const open = text.trim();
      let end = 0;
      let body = '';
      if (open.length > 4 && /\\\]\s*$/.test(open.slice(2))) {
        end = ln;
        body = open.slice(2, open.lastIndexOf('\\]'));
      } else {
        for (let k = ln + 1; k <= n; k++) {
          if (/\\\]\s*$/.test(doc.line(k).text)) {
            end = k;
            break;
          }
        }
        if (end) {
          body = doc.sliceString(doc.line(ln).to + 1, doc.line(end).from - 1);
          if (end === ln + 1) body = '';
        }
      }
      if (end) {
        blocks.push({ type: 'math', start: ln, end, from: doc.line(ln).from, to: doc.line(end).to, body: body.trim(), delim: 'bracket' });
        ln = end + 1;
        continue;
      }
    }

    // GFM table
    if (text.includes('|') && ln < n && TABLE_DELIM_RE.test(doc.line(ln + 1).text) && doc.line(ln + 1).text.includes('-')) {
      // Body rows need no pipe (as in markdown-it); a table that is only a header and its
      // delimiter row, the last lines of the document for example, ends there.
      let end = ln + 1;
      while (end < n && isTableRow(doc.line(end + 1).text)) end++;
      pushTable(ln, end);
      ln = end + 1;
      continue;
    }

    // [TOC] placeholder line
    if (/^ {0,3}\[toc\]\s*$/i.test(text)) {
      blocks.push({ type: 'toc', start: ln, end: ln, from: line.from, to: line.to });
      ln++;
      continue;
    }

    // headings (for the outline)
    const atx = headingOf(text);
    if (atx) {
      headings.push({
        level: atx.level,
        text: atx.text.replace(/[*_`$]/g, '').replace(/\s*\{#[^}]+\}\s*$/, '').trim(),
        line: ln,
        from: line.from,
      });
    } else if (ln < n && text.trim() && SETEXT_RE.test(doc.line(ln + 1).text)) {
      const marker = doc.line(ln + 1).text.trim();
      headings.push({ level: marker[0] === '=' ? 1 : 2, text: text.trim(), line: ln, from: line.from });
    }

    ln++;
  }

  for (const block of blocks) {
    if (block.type === 'toc') block.headings = headings.filter((h) => h.line !== block.start);
  }

  return { blocks, headings };
}

// ---------------------------------------------------------------------------
// widgets
// ---------------------------------------------------------------------------
function cursorInto(view, pos) {
  const target = Math.min(Math.max(pos, 0), view.state.doc.length);
  view.dispatch({ selection: { anchor: target }, scrollIntoView: true });
  view.focus();
}

function bindClick(el, view, pos) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('a, input, button')) return;
    e.preventDefault();
    cursorInto(view, pos);
  });
}

export class CodeBlockWidget extends WidgetType {
  constructor(code, info, block) {
    super();
    this.code = code;
    this.info = info;
    this.block = block;
  }

  eq(other) {
    return (
      other.code === this.code &&
      other.info === this.info &&
      other.block.from === this.block.from &&
      other.block.to === this.block.to
    );
  }

  get estimatedHeight() {
    const lines = this.code.split('\n').length + 2;
    return Math.min(lines * 20 + 24, 1000);
  }

  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'md-block md-codeblock';
    bindClick(wrap, view, this.block.start < view.state.doc.lines ? view.state.doc.line(this.block.start).to + 1 : this.block.from);

    const pre = document.createElement('pre');
    pre.className = 'md-pre' + (ctx.config.codeWrap ? ' wrap' : '');
    if (this.info) pre.dataset.lang = this.info;
    const code = document.createElement('code');
    code.className = 'hljs';
    const html = highlightCode(this.code, this.info, codeLineOptions());
    if (html !== null) code.innerHTML = html;
    else code.textContent = this.code;
    pre.appendChild(code);
    const frame = document.createElement('div');
    frame.className = 'md-code-frame';
    frame.append(createBlockHeader(this.info, this.code).header, pre);
    wrap.appendChild(frame);
    return wrap;
  }
}

// Shiki already emits one span per line; numbered lines also carry md-code-line (editor.css).
const codeLineOptions = () => ({ lineClass: ctx.config.lineNumbersInCode ? 'md-code-line' : '' });

// The source text a math block is written back as, for each of the three delimiters.
export function wrapMath(block, tex) {
  if (block && block.delim === 'bracket') return `\\[\n${tex}\n\\]`;
  if (block && block.delim === 'fence') return `${block.fence || '```'}math\n${tex}\n${block.fence || '```'}`;
  return `$$\n${tex}\n$$`;
}

export class MathBlockWidget extends WidgetType {
  constructor(tex, block, numbering = {}) {
    super();
    this.tex = tex;
    this.block = block;
    this.number = numbering.number || 0;
    this.prepared = prepareTex(tex, numbering);
  }

  eq(other) {
    return other.prepared === this.prepared && other.block.from === this.block.from;
  }

  toDOM(view) {
    const div = document.createElement('div');
    div.className = 'md-block md-mathblock';
    if (this.number) div.dataset.eq = String(this.number);
    try {
      div.innerHTML = renderTex(this.prepared, true);
    } catch (err) {
      div.textContent = String(err && err.message ? err.message : err);
      div.classList.add('error');
    }
    bindClick(div, view, this.block.from + 2);
    return div;
  }
}

// The epoch of image reloads a table was drawn at: its source is unchanged when a picture in it
// is edited on disk, so this is what makes it draw again (tables without images skip it).
const tableImagesEpoch = (source) => (/!\[|<img\b/i.test(source) ? imagesEpoch() : 0);

export class TableWidget extends WidgetType {
  constructor(source, block) {
    super();
    this.source = source;
    this.block = block;
    this.epoch = tableImagesEpoch(source);
  }

  eq(other) {
    return other.source === this.source && other.block.from === this.block.from && other.epoch === this.epoch;
  }

  toDOM(view) {
    const div = document.createElement('div');
    div.className = 'md-block md-table';
    try {
      div.innerHTML = mdit.render(this.source, { preview: true });
    } catch {
      div.textContent = this.source;
    }
    const table = div.querySelector('table');
    if (table) {
      table.classList.add('md-table-el');
      attachRowHandle(div, table);
      attachColHandle(div, table);
    }
    // remember which cell was clicked so the editable grid can open on it
    div.addEventListener(
      'mousedown',
      (e) => {
        const handle = e.target.closest ? e.target.closest('.md-row-handle') : null;
        if (handle && e.button === 0) {
          // the grid opens with this row selected, and the drag goes on in it
          pendingCell = { from: this.block.from, r: Number(handle.dataset.r), c: 0, rows: true };
          return;
        }
        const grip = e.target.closest ? e.target.closest('.md-col-handle') : null;
        if (grip && e.button === 0) {
          pendingCell = { from: this.block.from, r: -1, c: Number(grip.dataset.c), cols: true };
          return;
        }
        const cell = e.target.closest ? e.target.closest('th,td') : null;
        if (!cell || !table) {
          pendingCell = null;
          return;
        }
        const tr = cell.parentElement;
        const head = tr.parentElement && tr.parentElement.tagName === 'THEAD';
        const r = head ? -1 : Array.prototype.indexOf.call(tr.parentElement.children, tr);
        const c = Array.prototype.indexOf.call(tr.children, cell);
        // with the left button the press may go on as a drag over cells of the grid that opens
        pendingCell = { from: this.block.from, r, c, press: e.button === 0 && !e.shiftKey };
      },
      true,
    );
    bindClick(div, view, this.block.from + 1);
    return div;
  }
}

// ---------------------------------------------------------------------------
// in-place table editing
// ---------------------------------------------------------------------------

/** The table cell currently being edited; kept outside the widget so the DOM
 *  survives the decoration rebuild that every keystroke triggers. */
let tableEditing = null;
/** Cell the user clicked in the rendered table, so the editor opens on it. With `rows`, the row
 *  handle was pressed and the editor opens with that row selected, with `cols` the column handle
 *  and that column; with `press`, the left button
 *  went down on the cell and may still be held. */
let pendingCell = null;

/** Clipboard format of copied rows, so pasting them into a grid adds rows instead of text. */
const ROWS_MIME = 'application/x-posemark-table-rows';
/** Clipboard format of a copied block of cells, which pastes over the cells of a grid. */
const CELLS_MIME = 'application/x-posemark-table-cells';
/** Clipboard format of copied columns, so pasting them into a grid adds columns. */
const COLS_MIME = 'application/x-posemark-table-cols';

/**
 * A format command (bold, italic, code…) while a table is being edited as a grid: the marks go
 * around the text selected in the cell with the caret, or come off it again, as they do in the
 * text of the document. Returns false when no grid has the focus, so the command is the
 * editor's. With cells, rows or columns selected and no cell being edited, the marks go around
 * the text of each of them.
 */
export function formatTableCell(before, after = before) {
  const active = document.activeElement;
  if (!active || !active.closest || !active.closest('.md-table-edit')) return false;
  const dom = window.getSelection();
  if (!active.matches('th, td')) {
    if (tableEditing && tableEditing.wrap === active && tableEditing.formatCells) tableEditing.formatCells(before, after);
    return true;
  }
  if (!dom || !dom.rangeCount) return true;
  const range = dom.getRangeAt(0);
  if (!active.contains(range.commonAncestorContainer)) return true;
  // The cell as one string, a line break in it as one character, and where its pieces start:
  // the marks are placed by offsets in that string, so nothing between them is touched.
  const flat = () => {
    let text = '';
    const marks = [];
    (function walk(el) {
      for (const node of el.childNodes) {
        if (node.nodeType === 3) {
          marks.push({ node, from: text.length });
          text += node.nodeValue;
        } else if (node.nodeName === 'BR') {
          marks.push({ br: node, from: text.length });
          text += '\n';
        } else walk(node);
      }
    })(active);
    return { text, marks };
  };
  const offsetOf = (node, offset) => {
    const lead = document.createRange();
    lead.selectNodeContents(active);
    lead.setEnd(node, offset);
    const got = lead.cloneContents();
    return got.textContent.length + got.querySelectorAll('br').length;
  };
  // The place in the cell for an offset; where two pieces meet, `forward` takes the later one.
  const at = (offset, forward) => {
    const { marks } = flat();
    let found = null;
    for (const m of marks) {
      if (!m.node) continue;
      const end = m.from + m.node.nodeValue.length;
      if (offset < m.from || offset > end) continue;
      found = [m.node, offset - m.from];
      if (!forward || offset < end) break;
    }
    if (found) return found;
    // no text there: beside a line break, or in an empty cell
    for (const m of marks) {
      if (!m.br || (m.from !== offset && m.from + 1 !== offset)) continue;
      const i = [...m.br.parentNode.childNodes].indexOf(m.br);
      return [m.br.parentNode, m.from === offset ? i : i + 1];
    }
    return [active, active.childNodes.length];
  };
  const pick = (from, to) => dom.setBaseAndExtent(...at(from, true), ...at(to, false));
  // typed in and deleted like text, so the cell's own handling of input sees it
  const insert = (offset, text, forward) => {
    dom.collapse(...at(offset, forward));
    document.execCommand('insertText', false, text);
  };
  const remove = (from, to) => {
    pick(from, to);
    document.execCommand('delete');
  };
  const all = flat().text;
  const s = offsetOf(range.startContainer, range.startOffset);
  const e = offsetOf(range.endContainer, range.endOffset);
  const text = all.slice(s, e);
  // The marks sit right outside the selection, where the command left it: take them off. A run
  // of the same character has to be the mark itself, so `*` is not taken out of `**`.
  let around = all.slice(Math.max(0, s - before.length), s) === before && all.slice(e, e + after.length) === after;
  if (around && before === after && new Set(before).size === 1) {
    const ch = before[0];
    let left = 0;
    while (all[s - left - 1] === ch) left++;
    let right = 0;
    while (all[e + right] === ch) right++;
    around = left === right && (left === before.length || ((ch === '*' || ch === '_') && left === 3));
  }
  if (around) {
    remove(e, e + after.length);
    remove(s - before.length, s);
    pick(s - before.length, e - before.length);
    return true;
  }
  if (text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after)) {
    remove(e - after.length, e);
    remove(s, s + before.length);
    pick(s, e - before.length - after.length);
    return true;
  }
  if (!text) {
    insert(s, before + after, false);
    dom.collapse(...at(s + before.length, false));
    return true;
  }
  if (!text.trim()) return true;
  // The marks go inside spaces at the ends of the selection, and marks of emphasis inside
  // punctuation there too, where they would not work otherwise (`知道**「她」**指`).
  let from = s + text.length - text.trimStart().length;
  let to = s + text.trimEnd().length;
  if (before === after && isDelimiterMarker(before)) {
    const fit = fitDelimiters(all.slice(0, s), text, all.slice(e));
    from = s + fit.start;
    to = s + fit.end;
  }
  insert(to, after, false);
  insert(from, before, true);
  pick(from + before.length, to + before.length);
  return true;
}

/**
 * A grip at the left edge of the row under the mouse. One element serves the whole table; its
 * `data-r` is the row it stands for (-1 is the header).
 */
function attachRowHandle(wrap, table) {
  const handle = document.createElement('div');
  handle.className = 'md-row-handle';
  handle.title = tr('Select row — drag to move, Shift+click for more');
  handle.hidden = true;
  wrap.appendChild(handle);
  const show = (row) => {
    const box = row.getBoundingClientRect();
    const host = wrap.getBoundingClientRect();
    handle.dataset.r = String(row.rowIndex - 1);
    handle.style.top = box.top - host.top + 'px';
    handle.style.height = box.height + 'px';
    // beside the table, or over the first cell's padding when the table fills the column
    handle.style.left = Math.max(0, box.left - host.left + wrap.scrollLeft - 14) + 'px';
    handle.hidden = false;
  };
  wrap.addEventListener('mousemove', (e) => {
    if (handle.contains(e.target)) return;
    const row = [...table.rows].find((tr) => {
      const box = tr.getBoundingClientRect();
      return e.clientY >= box.top && e.clientY < box.bottom;
    });
    if (row) show(row);
    else handle.hidden = true;
  });
  wrap.addEventListener('mouseleave', () => {
    handle.hidden = true;
  });
  return handle;
}

/**
 * A grip above the column under the mouse, in the space the block keeps over its table. One
 * element serves the whole table; its `data-c` is the column it stands for.
 */
function attachColHandle(wrap, table) {
  const handle = document.createElement('div');
  handle.className = 'md-col-handle';
  handle.title = tr('Select column — drag to move, Shift+click for more');
  handle.hidden = true;
  wrap.appendChild(handle);
  const show = (cell) => {
    const box = cell.getBoundingClientRect();
    const host = wrap.getBoundingClientRect();
    handle.dataset.c = String(cell.cellIndex);
    handle.style.top = Math.max(0, table.getBoundingClientRect().top - host.top + wrap.scrollTop - 11) + 'px';
    handle.style.left = box.left - host.left + wrap.scrollLeft + 'px';
    handle.style.width = box.width + 'px';
    handle.hidden = false;
  };
  wrap.addEventListener('mousemove', (e) => {
    if (handle.contains(e.target)) return;
    const head = table.rows[0];
    const cell = head && [...head.cells].find((el) => {
      const box = el.getBoundingClientRect();
      return e.clientX >= box.left && e.clientX < box.right;
    });
    const box = table.getBoundingClientRect();
    if (cell && e.clientY >= box.top - 12 && e.clientY < box.bottom) show(cell);
    else handle.hidden = true;
  });
  wrap.addEventListener('mouseleave', () => {
    handle.hidden = true;
  });
  return handle;
}

/**
 * Follows selection jumps (find, folder search, go to line, outline) into the open grid: the
 * table keeps its DOM while the caret moves inside it, so the grid has to be told.
 */
export const tableJumps = EditorView.updateListener.of((u) => {
  const st = tableEditing;
  if (!st || st.view !== u.view || st.opening || !st.wrap.isConnected) return;
  // a hit found from the find panel takes the focus once the panel gives it back
  if (u.selectionSet || (u.focusChanged && u.view.hasFocus && st.hit)) st.followSelection();
});

export class EditableTableWidget extends WidgetType {
  constructor(block) {
    super();
    this.block = block;
    this.source = block.body;
    this.key = 'tbl:' + block.from;
    this.epoch = tableImagesEpoch(this.source);
  }

  get estimatedHeight() {
    return 40 + this.source.split('\n').length * 34;
  }

  eq(other) {
    if (other.key !== this.key) return false;
    const editing = !!(tableEditing && tableEditing.key === this.key);
    // a reloaded image redraws the grid, but never under the caret of a cell being edited
    if (other.epoch !== this.epoch && !editing) return false;
    if (other.source === this.source) return true;
    // our own keystroke produced this change — keep the live DOM (and the caret in it)
    return !!(editing && tableEditing.source === other.source);
  }

  ignoreEvent() {
    return true;
  }

  toDOM(view) {
    const model = parseTable(this.source);
    const colsOf = () => model.header.length;
    const key = this.key;
    const from = this.block.from;

    const wrap = document.createElement('div');
    wrap.className = 'md-block md-table md-table-edit';
    const table = document.createElement('table');
    table.className = 'md-table-el md-table-input';
    wrap.appendChild(table);

    const state = { key, from, source: this.source, model, view, wrap, last: { r: -1, c: 0 }, timer: 0, hit: null, opening: true };
    tableEditing = state;
    let opened = null; // what the user pressed in the rendered table, if anything
    // The selected cells, a rectangle: `anchor` is the cell the selection started at, `head` the
    // one it was extended to; row -1 is the header. With `rows` it stands for whole rows, taken by
    // the row handle, which are deleted and pasted as rows; with `cols` for whole columns, taken
    // by the column handle.
    let sel = null;
    let dragging = false; // the row handle is held, to move the selected rows
    let colDrag = false; // the column handle is held, to move the selected columns
    let drop = null; // the row or column the held ones would go before, once the drag says so
    let single = null; // the row or column to go back to when a press on several turns out a click
    let press = null; // the cell the left button went down in, while it is held
    let overCells = false; // that press has been dragged on to other cells
    let composing = false;
    if (pendingCell && Math.abs(pendingCell.from - from) <= 4) {
      state.last = { r: pendingCell.r, c: pendingCell.c };
      opened = pendingCell;
      if (opened.press) press = { r: opened.r, c: opened.c };
    }
    pendingCell = null;

    const serialize = () => serializeTable(model);
    // Keep the original document text until the editable table model actually changes.
    let lastSerialized = serialize();
    const commit = (spec) => {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = 0;
      }
      const src = serialize();
      if (src === lastSerialized) return;
      lastSerialized = src;
      const to = state.from + state.source.length;
      state.source = src;
      view.dispatch({ ...spec, changes: { from: state.from, to, insert: src } });
    };
    const schedule = () => {
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = 0;
        commit();
      }, 140);
    };

    const caretToEnd = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    };

    const focusCell = (r, c, toEnd = false) => {
      const el = table.querySelector(`[data-r="${r}"][data-c="${c}"]`);
      if (!el) return false;
      el.focus();
      if (toEnd) caretToEnd(el);
      state.last = { r, c };
      return true;
    };

    // ---- jumps from outside (search, go to line, outline) -------------------
    const clearHit = () => {
      if (!state.hit) return;
      const el = state.hit.el;
      state.hit = null;
      el.classList.remove('md-cell-hit');
      if (document.activeElement !== el) el.innerHTML = inlineHtml(el.rawText());
    };

    const reveal = (el) => {
      const box = el.getBoundingClientRect();
      const port = view.scrollDOM.getBoundingClientRect();
      if (box.top < port.top || box.bottom > port.bottom) el.scrollIntoView({ block: 'center', inline: 'nearest' });
      else if (box.left < port.left || box.right > port.right) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    // Puts the editor's selection into the cell it belongs to. While the user is typing in a
    // field elsewhere (the find panel), the cell only shows the match and the focus stays there.
    const showSelection = () => {
      const sel = view.state.selection.main;
      const end = state.from + state.source.length;
      if (sel.from < state.from || sel.to > end) return focusCell(state.last.r, state.last.c, true);
      const at = locateTableRange(state.source, sel.from - state.from, sel.to - state.from);
      const el = table.querySelector(`[data-r="${at.r}"][data-c="${at.c}"]`);
      if (!el) return;
      clearHit();
      clearSel();
      state.last = { r: at.r, c: at.c };
      const raw = el.rawText();
      const lead = raw.length - raw.trimStart().length; // the source has the cell trimmed
      const from = Math.min(raw.length, lead + at.start);
      const to = Math.min(raw.length, lead + at.end);
      const active = document.activeElement;
      if (active && active.closest('input, textarea, .cm-panels')) {
        state.hit = { el };
        el.classList.add('md-cell-hit');
        if (to > from) {
          const mark = document.createElement('mark');
          mark.className = 'md-cell-match';
          mark.textContent = raw.slice(from, to);
          el.replaceChildren(raw.slice(0, from), mark, raw.slice(to));
        }
      } else {
        el.focus({ preventScroll: true });
        if (el.textContent !== raw || el.firstElementChild) el.textContent = raw;
        if (to > from && el.firstChild) {
          const range = document.createRange();
          range.setStart(el.firstChild, from);
          range.setEnd(el.firstChild, to);
          const dom = window.getSelection();
          dom.removeAllRanges();
          dom.addRange(range);
        } else caretToEnd(el);
      }
      // after CodeMirror's own scroll, which only knows the table as one block
      requestAnimationFrame(() => {
        if (el.isConnected) reveal(el);
      });
    };

    state.followSelection = () => {
      requestAnimationFrame(() => {
        if (tableEditing !== state || !wrap.isConnected) return;
        const sel = view.state.selection.main;
        if (sel.from >= state.from && sel.to <= state.from + state.source.length) showSelection();
      });
    };

    const exitTable = (up) => {
      commit();
      const doc = view.state.doc;
      const line = doc.lineAt(Math.min(state.from, doc.length));
      const to = state.from + state.source.length;
      if (up) {
        const anchor = line.number > 1 ? doc.line(line.number - 1).from : 0;
        view.dispatch({ selection: { anchor }, scrollIntoView: true });
      } else {
        // Text right under a table is another row of it, so the caret lands after a blank line,
        // which is added when there is none.
        const next = to < doc.length ? doc.lineAt(to + 1) : null;
        const after = next && next.number < doc.lines ? doc.line(next.number + 1) : null;
        if (next && !next.text.trim() && after && !after.text.trim()) {
          view.dispatch({ selection: { anchor: after.from }, scrollIntoView: true });
        } else {
          const at = next && !next.text.trim() ? next.to : to;
          const insert = at === to || after ? '\n\n' : '\n';
          view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + (at === to ? 2 : 1) }, scrollIntoView: true });
        }
      }
      view.focus();
    };

    const addRow = () => {
      const n = colsOf();
      model.rows.push(new Array(n).fill(''));
      const tr = document.createElement('tr');
      for (let c = 0; c < n; c++) tr.appendChild(makeCell(model.rows.length - 1, c, false));
      tbody.appendChild(tr);
    };

    const step = (r, c, forward) => {
      const cols = colsOf();
      let nr = r;
      let nc = c + (forward ? 1 : -1);
      if (nc >= cols) {
        nc = 0;
        nr = r + 1;
      } else if (nc < 0) {
        nc = cols - 1;
        nr = r - 1;
      }
      if (nr < -1) return exitTable(true);
      if (nr >= model.rows.length) {
        if (!forward) return exitTable(false);
        addRow();
        nr = model.rows.length - 1;
        nc = 0;
        commit();
      }
      focusCell(nr, nc, true);
    };

    // Enter: the cell below in the same column. The last row gets a new row under it; Enter on
    // an empty last row drops it and leaves the table (twice at the end, like a list).
    const down = (r, c) => {
      if (r + 1 < model.rows.length) return focusCell(r + 1, c, true);
      if (r >= 0 && model.rows[r].every((x) => !String(x).trim())) {
        if (model.rows.length > 1) model.rows.pop();
        return exitTable(false);
      }
      addRow();
      commit();
      focusCell(model.rows.length - 1, c, true);
    };

    // ---- cells ------------------------------------------------------------
    const inlineHtml = (raw) => {
      const s = (raw || '').trim();
      if (!s) return '';
      try {
        return mdit.renderInline(s, { docPath: ctx.docPath, preview: true });
      } catch {
        return mdit.utils.escapeHtml(raw);
      }
    };

    // `<br>` inside a cell survives the round trip through contenteditable.
    const cellText = (el) => {
      let out = '';
      el.childNodes.forEach((node) => {
        if (node.nodeType === 3) out += node.nodeValue;
        else if (node.nodeName === 'BR') out += '<br>';
        else if (node.nodeName === 'DIV' || node.nodeName === 'P') {
          if (out && !out.endsWith('<br>')) out += '<br>';
          out += node.textContent;
        } else out += node.textContent;
      });
      return out.replace(/\u00a0/g, ' ');
    };

    const MAC = /Mac/i.test(navigator.platform);
    const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

    // Whether the moving end of the text selection in a cell has nowhere to go that way: no
    // text before or after it, or no line above or below.
    const atEdge = (cell, key) => {
      const dom = window.getSelection();
      if (!dom || !dom.focusNode || !cell.contains(dom.focusNode)) return false;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const rest = document.createRange();
        rest.selectNodeContents(cell);
        if (key === 'ArrowLeft') rest.setEnd(dom.focusNode, dom.focusOffset);
        else rest.setStart(dom.focusNode, dom.focusOffset);
        const left = rest.cloneContents();
        return !left.textContent && !left.querySelector('br');
      }
      // Against the lines of the cell's own text: a taller cell beside it makes the cell itself
      // higher than they are.
      const all = document.createRange();
      all.selectNodeContents(cell);
      const lines = [...all.getClientRects()];
      if (!lines.length) return true; // an empty cell
      const caret = document.createRange();
      caret.setStart(dom.focusNode, dom.focusOffset);
      let at = caret.getClientRects()[0];
      if (!at) {
        // A position between nodes has no box of its own. That is where the caret is put at the
        // very start or end of a cell: on the first line, or on the last.
        const before = all.cloneRange();
        before.setEnd(dom.focusNode, dom.focusOffset);
        at = before.toString() ? lines[lines.length - 1] : lines[0];
      }
      if (key === 'ArrowUp') return at.top - Math.min(...lines.map((line) => line.top)) < at.height * 0.6;
      return Math.max(...lines.map((line) => line.bottom)) - at.bottom < at.height * 0.6;
    };

    function makeCell(r, c, header) {
      const cell = document.createElement(header ? 'th' : 'td');
      cell.dataset.r = String(r);
      cell.dataset.c = String(c);
      cell.contentEditable = 'true';
      cell.spellcheck = false;
      const raw = () => ((header ? model.header : model.rows[r]) || [])[c] ?? '';
      cell.rawText = raw;
      // idle cells show their inline Markdown rendered; focusing a cell shows the source
      cell.innerHTML = inlineHtml(raw());
      if (model.aligns[c]) cell.style.textAlign = model.aligns[c];
      let clickAt = null;

      cell.addEventListener('mousedown', (e) => {
        if (e.button === 2 && cellSelected(r, c)) {
          e.preventDefault(); // keep the selection for the menu
          return;
        }
        if (e.button === 0 && e.shiftKey && !e.ctrlKey && !e.metaKey) {
          // Shift+click reaches from the cell being edited, or from where the selection started.
          // In the cell being edited itself it selects text, as ever.
          const start = sel && !sel.rows && !sel.cols ? sel.anchor : state.last;
          if (start.r !== r || start.c !== c) {
            e.preventDefault();
            select(start, { r, c });
            return;
          }
        }
        if (e.button === 0 && e.detail === 3 && !e.shiftKey) {
          e.preventDefault(); // the third click takes the cell itself, not the text in it
          select({ r, c }, { r, c });
          return;
        }
        // A drag that stays in this cell selects text; once it reaches another cell, cells.
        if (e.button === 0 && !e.shiftKey) {
          press = { r, c };
          overCells = false;
        }
        clickAt = { x: e.clientX, y: e.clientY };
      });
      cell.addEventListener('input', () => {
        const target = header ? model.header : model.rows[r];
        target[c] = cellText(cell);
        schedule();
      });
      cell.addEventListener('focus', () => {
        // While cells are dragged over, the browser goes on with the text selection the press
        // began and brings the focus back into a cell with it. The grid keeps it instead.
        if (overCells) {
          wrap.focus({ preventScroll: true });
          holdRange();
          return;
        }
        clearHit();
        clearSel();
        state.last = { r, c };
        if (cell.querySelector('*')) {
          const at = clickAt;
          cell.textContent = raw();
          if (at) {
            const range = document.caretRangeFromPoint ? document.caretRangeFromPoint(at.x, at.y) : null;
            if (range && cell.contains(range.startContainer)) {
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }
        }
        clickAt = null;
      });
      cell.addEventListener('blur', () => {
        commit();
        cell.innerHTML = inlineHtml(raw());
      });
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        commit();
        if (!cellSelected(r, c)) clearSel();
        openMenu(e.clientX, e.clientY, r, c);
      });
      const insertLineBreak = () => {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const br = document.createElement('br');
        range.insertNode(br);
        const after = document.createRange();
        after.setStartAfter(br);
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
        const target = header ? model.header : model.rows[r];
        target[c] = cellText(cell);
        schedule();
      };

      cell.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === 'Tab') {
          e.preventDefault();
          commit();
          step(r, c, !e.shiftKey);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (e.shiftKey) {
            insertLineBreak();
            return;
          }
          commit();
          down(r, c);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          exitTable(false);
        } else if (mod && !e.shiftKey && !e.altKey && (e.key === 'a' || e.key === 'A')) {
          // The first Ctrl+A takes the text of the cell; with all of it taken (or none to take),
          // the next one takes every cell of the table. Left to the browser, it would select the
          // whole document around the grid.
          e.preventDefault();
          e.stopPropagation();
          const dom = window.getSelection();
          const text = cell.textContent;
          const bare = (x) => x.replace(/\n/g, ''); // a line break in the cell is one in the selection only
          if (text && !(cell.contains(dom.anchorNode) && bare(dom.toString()) === bare(text))) {
            dom.selectAllChildren(cell);
            return;
          }
          commit();
          selectAll();
        } else if (e.altKey && !mod && !e.shiftKey && ARROWS[e.key] && !MAC) {
          // Alt+arrow moves the row of the cell up or down, or its column left or right. On a
          // Mac these keys walk the text by words and paragraphs, so there it takes the menu.
          e.preventDefault();
          commit();
          moveBy(ARROWS[e.key][0], ARROWS[e.key][1], r, c);
        } else if (!e.shiftKey && !mod && !e.altKey && ARROWS[e.key] && atEdge(cell, e.key)) {
          // An arrow with nowhere left to go in the text walks on to the next cell: sideways in
          // reading order, up and down in the column. Past the first and last row it leaves the
          // table.
          const dom = window.getSelection();
          if (dom && !dom.isCollapsed) return;
          const [dr, dc] = ARROWS[e.key];
          const cols = colsOf();
          let to = { r: r + dr, c: c + dc };
          if (to.c < 0) to = { r: r - 1, c: cols - 1 };
          else if (to.c >= cols) to = { r: r + 1, c: 0 };
          if (dc && (to.r < -1 || to.r >= model.rows.length)) return;
          e.preventDefault();
          commit();
          if (to.r < -1) exitTable(true);
          else if (to.r >= model.rows.length) exitTable(false);
          else {
            // the caret enters at the side it comes from: at the start when going right or
            // down, so the lines of a long cell are walked through and not skipped
            const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
            focusCell(to.r, to.c, back);
            if (!back) window.getSelection().collapse(document.activeElement, 0);
          }
        } else if (e.shiftKey && !mod && !e.altKey && ARROWS[e.key] && atEdge(cell, e.key)) {
          // Shift+arrow with nowhere left to go in the text reaches on to the next cell
          const to = { r: r + ARROWS[e.key][0], c: c + ARROWS[e.key][1] };
          if (to.r < -1 || to.r >= model.rows.length || to.c < 0 || to.c >= colsOf()) return;
          e.preventDefault();
          commit();
          select({ r, c }, to);
        } else if (mod && (e.key === 'z' || e.key === 'Z')) {
          e.preventDefault();
          e.stopPropagation();
          commit();
          (e.shiftKey ? redo : undo)(view);
        } else if (mod && (e.key === 'y' || e.key === 'Y')) {
          e.preventDefault();
          e.stopPropagation();
          commit();
          redo(view);
        }
      });
      cell.addEventListener('paste', (e) => {
        if (pasteRows(e, r) || pasteCols(e, c) || pasteBlock(e, { r, c })) return;
        const text = (e.clipboardData || window.clipboardData)?.getData('text/plain') || '';
        if (!text) return;
        e.preventDefault();
        const clean = text.replace(/\r?\n+/g, ' ');
        document.execCommand('insertText', false, clean);
      });
      return cell;
    }

    let tbody = null;
    const thead = document.createElement('thead');
    tbody = document.createElement('tbody');
    table.appendChild(thead);
    table.appendChild(tbody);

    // The widths the delimiter row gives the columns, as percentages of the text width: on the
    // table and its header cells, the way the rendered table has them.
    function applyWidths() {
      const widths = model.widths;
      const sum = widths ? widths.reduce((a, b) => a + b, 0) : 0;
      table.style.width = widths ? Math.min(100, sum) + '%' : '';
      table.style.tableLayout = widths ? 'fixed' : '';
      table.style.overflowWrap = widths ? 'anywhere' : '';
      const head = table.rows[0];
      if (head) [...head.cells].forEach((cell, c) => (cell.style.width = widths ? ((widths[c] || 0) / sum) * 100 + '%' : ''));
    }
    function render() {
      clearSel();
      state.hit = null;
      thead.textContent = '';
      tbody.textContent = '';
      const n = colsOf();
      const htr = document.createElement('tr');
      for (let c = 0; c < n; c++) htr.appendChild(makeCell(-1, c, true));
      thead.appendChild(htr);
      for (let r = 0; r < model.rows.length; r++) {
        const tr = document.createElement('tr');
        for (let c = 0; c < n; c++) tr.appendChild(makeCell(r, c, false));
        tbody.appendChild(tr);
      }
      applyWidths();
    }
    render();

    // ---- selected cells and rows -------------------------------------------
    const rect = () => cellRect(sel.anchor, sel.head);
    const rowRange = () => ({ from: rect().top, to: rect().bottom });
    const cellEl = (r, c) => (table.rows[r + 1] ? table.rows[r + 1].cells[c] : null);

    function cellSelected(r, c) {
      if (!sel) return false;
      const box = rect();
      return r >= box.top && r <= box.bottom && c >= box.left && c <= box.right;
    }

    const rowSelected = (r) => !!(sel && sel.rows) && cellSelected(r, 0);

    function clearSel() {
      if (!sel) return;
      sel = null;
      wrap.classList.remove('md-rows-selected', 'md-cells-selected');
      for (const row of table.rows) {
        row.classList.remove('md-row-selected');
        for (const cell of row.cells) cell.classList.remove('md-cell-selected');
      }
    }

    // A real selection over the rows keeps Copy and Cut enabled; its own colour is hidden.
    function holdRange() {
      const { from, to } = rowRange();
      const range = document.createRange();
      range.setStartBefore(table.rows[from + 1]);
      range.setEndAfter(table.rows[to + 1]);
      const dom = window.getSelection();
      dom.removeAllRanges();
      dom.addRange(range);
    }

    function select(anchor, head, rows = false, cols = false) {
      clearHit();
      // the grid itself holds the focus, so the keys reach it and no cell is being edited
      if (document.activeElement !== wrap) wrap.focus({ preventScroll: true });
      const fit = (at) => ({
        r: Math.max(-1, Math.min(at.r, model.rows.length - 1)),
        c: Math.max(0, Math.min(at.c, colsOf() - 1)),
      });
      sel = { anchor: fit(anchor), head: fit(head), rows, cols };
      state.last = { r: cols ? state.last.r : sel.head.r, c: rows ? state.last.c : sel.head.c };
      wrap.classList.toggle('md-rows-selected', rows);
      wrap.classList.toggle('md-cells-selected', !rows);
      for (const row of table.rows) {
        const r = row.rowIndex - 1;
        row.classList.toggle('md-row-selected', rowSelected(r));
        for (const cell of row.cells) cell.classList.toggle('md-cell-selected', !rows && cellSelected(r, cell.cellIndex));
      }
      holdRange();
    }

    // Every cell of the table, the header with them.
    const selectAll = () => select({ r: -1, c: 0 }, { r: model.rows.length - 1, c: colsOf() - 1 });

    // Whole rows, as the row handle takes them: -1 is the header.
    const selectRows = (anchor, head) => select({ r: anchor, c: 0 }, { r: head, c: colsOf() - 1 }, true);

    // Whole columns, as the column handle takes them.
    const selectCols = (anchor, head) => select({ r: -1, c: anchor }, { r: model.rows.length - 1, c: head }, false, true);

    // The header stays: a Markdown table cannot do without one. Nor without a body row here, so
    // deleting them all leaves an empty one.
    function deleteRows() {
      const from = Math.max(0, rowRange().from);
      const { to } = rowRange();
      if (to < 0) return;
      commit();
      model.rows.splice(from, to - from + 1);
      if (!model.rows.length) model.rows.push(new Array(colsOf()).fill(''));
      render();
      commit({ annotations: isolateHistory.of('full'), userEvent: 'delete' });
      focusCell(Math.min(from, model.rows.length - 1), state.last.c, true);
    }

    // Cells whose text was changed under them show it again; none of them is being typed in.
    const redraw = (box) => {
      for (let r = box.top; r <= box.bottom; r++) {
        for (let c = box.left; c <= box.right; c++) {
          const el = cellEl(r, c);
          if (el) el.innerHTML = inlineHtml(el.rawText());
        }
      }
    };

    // A format command on the selection: the marks go around the text of each selected cell, or
    // come off when all of them have them. The cells stay selected.
    state.formatCells = (before, after) => {
      if (!sel) return;
      const box = rect();
      commit();
      const inline = (text) => (mdit.parseInline(text, { docPath: ctx.docPath, preview: true })[0] || {}).children || [];
      if (!formatCells(model, box, before, after, inline)) return;
      redraw(box);
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.format' });
    };

    // Deleting selected cells empties them: their rows and columns stay.
    function eraseCells(userEvent = 'delete') {
      const box = rect();
      commit();
      if (!clearCells(model, box)) return;
      redraw(box);
      commit({ annotations: isolateHistory.of('full'), userEvent });
    }

    // What Delete and Cut do to the selection: rows and columns go, cells are emptied.
    const erase = (userEvent) => {
      if (sel.rows) deleteRows();
      else if (sel.cols) deleteCols(rect().left, rect().right, true);
      else eraseCells(userEvent);
    };

    const cellHtml = (raw) => {
      try {
        return mdit.renderInline(raw.trim(), { docPath: ctx.docPath });
      } catch {
        return mdit.utils.escapeHtml(raw);
      }
    };

    const tableHtml = (cells, withHeader) => {
      const line = (row, tag) => '<tr>' + row.map((raw) => `<${tag}>${cellHtml(raw)}</${tag}>`).join('') + '</tr>';
      const head = withHeader ? `<thead>${line(cells[0], 'th')}</thead>` : '';
      const body = cells.slice(withHeader ? 1 : 0).map((row) => line(row, 'td')).join('');
      return `<table>${head}${body ? `<tbody>${body}</tbody>` : ''}</table>`;
    };

    function copyRows(data) {
      const { from, to } = rowRange();
      const cells = [];
      for (let r = from; r <= to; r++) cells.push(r < 0 ? model.header : model.rows[r]);
      data.setData('text/plain', serializeRows(model, from, to));
      data.setData('text/html', tableHtml(cells, from < 0));
      data.setData(ROWS_MIME, JSON.stringify(cells));
    }

    function copyCells(data) {
      const box = rect();
      const cells = cellsIn(model, box);
      // one cell alone is its text, not a table of one cell
      const one = cells.length === 1 && cells[0].length === 1;
      data.setData('text/plain', one ? cells[0][0] : serializeCells(model, box));
      data.setData('text/html', one ? cellHtml(cells[0][0]) : tableHtml(cells, box.top < 0));
      data.setData(CELLS_MIME, JSON.stringify(cells));
    }

    // Whole columns: a table of their own as text, and columns again for a grid.
    function copyCols(data) {
      const box = rect();
      const cells = cellsIn(model, box);
      data.setData('text/plain', serializeCells(model, box));
      data.setData('text/html', tableHtml(cells, true));
      data.setData(COLS_MIME, JSON.stringify({ cells, aligns: model.aligns.slice(box.left, box.right + 1) }));
    }

    // Columns copied from a grid go in to the right of column `c`, fitted to this table's rows.
    function pasteCols(e, c) {
      let got = null;
      try {
        got = JSON.parse(e.clipboardData?.getData(COLS_MIME) || 'null');
      } catch {
        /* not ours */
      }
      if (!got || !Array.isArray(got.cells) || !got.cells.length) return false;
      e.preventDefault();
      e.stopPropagation();
      commit();
      const n = insertCols(model, c + 1, got.cells, Array.isArray(got.aligns) ? got.aligns : []);
      if (!n) return true;
      render();
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.paste' });
      selectCols(c + 1, c + n);
      return true;
    }

    // Rows copied from a grid go in under row `r`, fitted to this table's columns.
    function pasteRows(e, r) {
      let cells = null;
      try {
        cells = JSON.parse(e.clipboardData?.getData(ROWS_MIME) || 'null');
      } catch {
        /* not ours */
      }
      if (!Array.isArray(cells) || !cells.length) return false;
      e.preventDefault();
      e.stopPropagation();
      commit();
      const n = colsOf();
      const fitted = cells.map((row) => Array.from({ length: n }, (_, c) => String(row[c] ?? '')));
      model.rows.splice(r + 1, 0, ...fitted);
      render();
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.paste' });
      selectRows(r + 1, r + fitted.length);
      return true;
    }

    // The table in copied HTML, as rows of cell texts: what spreadsheets and web pages copy.
    const BREAK = '\u0001';
    const BLOCKS = 'p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, tr';
    const htmlCells = (html) => {
      if (!/<table[\s>]/i.test(html)) return null;
      const found = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
      const rows = [...(found ? found.rows : [])].map((row) =>
        [...row.cells].map((cell) => {
          // line breaks and the edges of paragraphs and other blocks are where the text breaks
          for (const br of cell.querySelectorAll('br')) br.replaceWith(BREAK);
          for (const block of cell.querySelectorAll(BLOCKS)) {
            block.before(BREAK);
            block.after(BREAK);
          }
          const lines = cell.textContent.split(BREAK).map((line) => line.replace(/\s+/g, ' ').trim());
          return lines.filter(Boolean).join('<br>');
        }),
      );
      return rows.some((row) => row.length) ? rows.filter((row) => row.length) : null;
    };

    // The cells the clipboard holds: a block copied from a grid, a table in its HTML, or text
    // that is a table. Onto selected cells (`over`) any text counts, as one cell; into a cell
    // being edited a single cell does not, it is text for the caret.
    function clipboardCells(data, over) {
      if (!data) return null;
      try {
        const own = JSON.parse(data.getData(CELLS_MIME) || 'null');
        if (Array.isArray(own) && own.length) return own;
      } catch {
        /* not ours */
      }
      const text = data.getData('text/plain') || '';
      const cells = htmlCells(data.getData('text/html') || '') || parseCellsText(text);
      if (over) return cells || (text.trim() ? [[text.trim().replace(/\s*\n\s*/g, ' ')]] : null);
      return cells && (cells.length > 1 || cells[0].length > 1) ? cells : null;
    }

    // A block of cells from the clipboard goes over the cells from `at` on, adding the rows and
    // columns it needs, and is left selected. With `fill`, the selected cells it is pasted on,
    // it is repeated to cover them.
    function pasteBlock(e, at, fill = null) {
      const cells = clipboardCells(e.clipboardData, !!fill);
      if (!cells) return false;
      e.preventDefault();
      e.stopPropagation();
      commit();
      const size = [model.rows.length, colsOf()];
      const box = pasteCells(model, at, cells, fill);
      if (!box) return true;
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.paste' });
      if (model.rows.length !== size[0] || colsOf() !== size[1]) render();
      else redraw(box);
      select({ r: box.top, c: box.left }, { r: box.bottom, c: box.right });
      return true;
    }

    wrap.tabIndex = -1;
    wrap.addEventListener('compositionstart', () => {
      composing = true;
    });
    wrap.addEventListener('compositionend', () => {
      composing = false;
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.target !== wrap || !sel) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const move = { arrowup: [-1, 0], arrowdown: [1, 0], arrowleft: [0, -1], arrowright: [0, 1] }[key];
      const rowAt = (r) => Math.max(-1, Math.min(model.rows.length - 1, r));
      if (key === 'delete' || key === 'backspace') erase();
      else if (key === 'escape' || key === 'enter') {
        clearSel();
        focusCell(state.last.r, state.last.c, true);
      } else if (move && e.altKey && !mod && !e.shiftKey) {
        // Alt+arrow moves what is selected: rows up and down, columns left and right
        if (sel.rows ? move[1] : sel.cols && move[0]) return;
        moveBy(move[0], move[1]);
      } else if (move && sel.cols) {
        if (!move[1]) return; // whole columns have no up or down
        const head = Math.max(0, Math.min(colsOf() - 1, sel.head.c + move[1]));
        selectCols(e.shiftKey ? sel.anchor.c : head, head);
        reveal(cellEl(-1, head));
      } else if (move && sel.rows) {
        if (!move[0]) return; // whole rows have no left or right
        const head = rowAt(sel.head.r + move[0]);
        selectRows(e.shiftKey ? sel.anchor.r : head, head);
        reveal(table.rows[head + 1]);
      } else if (move) {
        // Shift moves the far corner; without it the selection ends and the next cell is edited
        const to = { r: rowAt(sel.head.r + move[0]), c: Math.max(0, Math.min(colsOf() - 1, sel.head.c + move[1])) };
        if (e.shiftKey) {
          select(sel.anchor, to);
          reveal(cellEl(to.r, to.c));
        } else {
          clearSel();
          focusCell(to.r, to.c, true);
        }
      } else if (mod && key === 'a') selectAll();
      else if (mod && key === 'c') document.execCommand('copy');
      else if (mod && key === 'x') document.execCommand('copy') && erase('delete.cut');
      else if (mod && key === 'z') (e.shiftKey ? redo : undo)(view);
      else if (mod && key === 'y') redo(view);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });

    // On the document, before CodeMirror: the browser may aim these at the editor around the grid.
    const onClipboard = (e) => {
      if (!sel || document.activeElement !== wrap) return;
      if (e.type === 'paste') {
        const box = rect();
        if (pasteRows(e, box.bottom) || pasteCols(e, box.right)) return;
        pasteBlock(e, { r: box.top, c: box.left }, sel.rows || sel.cols ? null : box);
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'beforecut' || !e.clipboardData) return; // only asks whether Cut is possible
      if (sel.rows) copyRows(e.clipboardData);
      else if (sel.cols) copyCols(e.clipboardData);
      else copyCells(e.clipboardData);
      if (e.type === 'cut') erase('delete.cut');
    };

    const handle = attachRowHandle(wrap, table);
    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const r = Number(handle.dataset.r);
      if (e.shiftKey) {
        selectRows(sel && sel.rows ? sel.anchor.r : state.last.r, r);
        return;
      }
      // a press on one of several selected rows may be the start of moving them all
      if (rowSelected(r) && rowRange().to > rowRange().from) single = r;
      else selectRows(r, r);
      dragging = true;
    });
    handle.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = Number(handle.dataset.r);
      if (!rowSelected(r)) selectRows(r, r);
      openMenu(e.clientX, e.clientY, r, state.last.c);
    });
    const colHandle = attachColHandle(wrap, table);
    colHandle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const c = Number(colHandle.dataset.c);
      if (e.shiftKey) {
        selectCols(sel && sel.cols ? sel.anchor.c : state.last.c, c);
        return;
      }
      if (sel && sel.cols && cellSelected(-1, c) && rect().right > rect().left) single = c;
      else selectCols(c, c);
      colDrag = true;
    });
    colHandle.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const c = Number(colHandle.dataset.c);
      if (!(sel && sel.cols && cellSelected(-1, c))) selectCols(c, c);
      openMenu(e.clientX, e.clientY, state.last.r, c);
    });
    // The column at a place across the window; left of the table the first, right of it the last.
    const colUnder = (x) => {
      const list = [...table.rows[0].cells];
      const under = list.findIndex((cell) => x < cell.getBoundingClientRect().right);
      return under < 0 ? list.length - 1 : under;
    };
    // The row at a height of the window; above the table it is the header, below it the last row.
    const rowUnder = (y) => {
      const list = [...table.rows];
      const under = list.findIndex((row) => y < row.getBoundingClientRect().bottom);
      return list[under < 0 ? list.length - 1 : under];
    };
    // The cell at a point of the window; with `near`, the closest one when no cell is there.
    const cellAt = ({ x, y }, near) => {
      const under = document.elementFromPoint(x, y);
      let cell = under && under.closest ? under.closest('th,td') : null;
      if (cell && !table.contains(cell)) cell = null;
      if (!cell && near) {
        const cells = [...rowUnder(y).cells];
        const before = cells.findIndex((el) => x < el.getBoundingClientRect().right);
        cell = cells[before < 0 ? cells.length - 1 : before];
      }
      return cell ? { r: Number(cell.dataset.r), c: Number(cell.dataset.c) } : null;
    };
    let pointer = null; // where the mouse is, while it drags over rows, columns or cells
    let scroller = 0;
    // ---- column widths ----------------------------------------------------
    // A grip on the right edge of the column the mouse is at the edge of. Dragging it sets the
    // width of that column; the others keep theirs, so the table grows and shrinks with it.
    const resizer = document.createElement('div');
    resizer.className = 'md-col-resizer';
    resizer.hidden = true;
    wrap.appendChild(resizer);
    let resizing = null;
    const placeResizer = (c) => {
      const box = table.rows[0].cells[c].getBoundingClientRect();
      const host = wrap.getBoundingClientRect();
      const all = table.getBoundingClientRect();
      resizer.dataset.c = String(c);
      resizer.style.left = box.right - host.left + wrap.scrollLeft - 5 + 'px';
      resizer.style.top = all.top - host.top + wrap.scrollTop + 'px';
      resizer.style.height = all.height + 'px';
      resizer.hidden = false;
    };
    wrap.addEventListener('mousemove', (e) => {
      if (resizing || resizer.contains(e.target)) return;
      if (e.buttons & 1) {
        resizer.hidden = true;
        return;
      }
      const all = table.getBoundingClientRect();
      const inside = e.clientY >= all.top && e.clientY <= all.bottom;
      const c = inside ? [...table.rows[0].cells].findIndex((cell) => Math.abs(e.clientX - cell.getBoundingClientRect().right) <= 4) : -1;
      if (c < 0) resizer.hidden = true;
      else placeResizer(c);
    });
    wrap.addEventListener('mouseleave', () => {
      if (!resizing) resizer.hidden = true;
    });
    resizer.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      commit();
      const full = wrap.clientWidth;
      const all = table.getBoundingClientRect();
      const host = wrap.getBoundingClientRect();
      const sum = model.widths ? model.widths.reduce((a, b) => a + b, 0) : 0;
      // the widths the table has: those written, or else the ones it is shown at
      const start = model.widths && sum <= 100
        ? model.widths.slice()
        : [...table.rows[0].cells].map((cell) => Math.max(MIN_WIDTH, Math.round((cell.getBoundingClientRect().width / full) * 100)));
      while (start.reduce((a, b) => a + b, 0) > 100) start[start.indexOf(Math.max(...start))]--;
      resizing = {
        c: Number(resizer.dataset.c),
        x: e.clientX,
        full,
        start,
        was: model.widths,
        // a table in the middle of the text grows to both sides: its edge follows the mouse at half the pace
        pace: Math.abs(all.left - host.left - (host.right - all.right)) < 2 ? 2 : 1,
      };
      wrap.classList.add('md-resizing');
    });
    const resizeTo = (x) => {
      const { c, start, full, pace } = resizing;
      const rest = start.reduce((a, b) => a + b, 0) - start[c];
      const want = start[c] + Math.round((((x - resizing.x) * pace) / full) * 100);
      model.widths = start.slice();
      model.widths[c] = Math.max(MIN_WIDTH, Math.min(100 - rest, want));
      applyWidths();
      placeResizer(c);
    };
    const endResize = () => {
      resizing = null;
      wrap.classList.remove('md-resizing');
      resizer.hidden = true;
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.resize' });
    };
    // Back to columns as wide as their text asks.
    const resetWidths = () => {
      commit();
      model.widths = null;
      applyWidths();
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.resize' });
    };

    // A line where the rows or columns held by their handle would go.
    const dropLine = document.createElement('div');
    dropLine.className = 'md-drop-line';
    dropLine.hidden = true;
    wrap.appendChild(dropLine);
    const showDrop = (at) => {
      drop = at;
      wrap.classList.toggle('md-moving', dragging || colDrag);
      dropLine.hidden = at === null;
      if (at === null) return;
      const host = wrap.getBoundingClientRect();
      const box = table.getBoundingClientRect();
      const put = (left, top, width, height) => {
        dropLine.style.left = left - host.left + wrap.scrollLeft + 'px';
        dropLine.style.top = top - host.top + wrap.scrollTop + 'px';
        dropLine.style.width = width + 'px';
        dropLine.style.height = height + 'px';
      };
      if (colDrag) {
        const cells = table.rows[0].cells;
        const x = at < cells.length ? cells[at].getBoundingClientRect().left : cells[cells.length - 1].getBoundingClientRect().right;
        put(x - 1, box.top, 2, box.height);
      } else {
        const rows = table.tBodies[0].rows;
        const y = at < rows.length ? rows[at].getBoundingClientRect().top : rows[rows.length - 1].getBoundingClientRect().bottom;
        put(box.left, y - 1, box.width, 2);
      }
    };
    // How many of `boxes` the mouse has passed the middle of: the place it points between them.
    const gapAt = (boxes, at, side, size) => boxes.filter((el) => at > el.getBoundingClientRect()[side] + el.getBoundingClientRect()[size] / 2).length;
    // Takes the drag to the cell it has reached, or shows where the held rows or columns would go.
    const dragTo = (point) => {
      if (colDrag) {
        if (!sel || !sel.cols) return;
        const at = gapAt([...table.rows[0].cells], point.x, 'left', 'width');
        showDrop(at < rect().left || at > rect().right + 1 ? at : null);
        return;
      }
      if (dragging) {
        if (!sel || !sel.rows) return;
        const { from, to } = rowRange();
        const at = gapAt([...table.tBodies[0].rows], point.y, 'top', 'height');
        showDrop(from >= 0 && (at < from || at > to + 1) ? at : null); // the header row stays
        return;
      }
      // Inside the cell the press began in, the browser selects text. Reaching another cell turns
      // the drag into a selection of cells, and from then on the mouse may also leave the table.
      const cells = !!sel && !sel.rows && !sel.cols;
      const from = cells ? sel.head : press;
      if (!from) return;
      const at = cellAt(point, cells);
      if (!at || (at.r === from.r && at.c === from.c)) return;
      overCells = true;
      select(press, at);
    };
    // Held near an edge of what is shown of the table, a drag scrolls on to the rows and columns
    // beyond it: the faster, the further out the mouse is.
    const EDGE = 32;
    const edgeScroll = () => {
      scroller = 0;
      if (!pointer || !(dragging || colDrag || overCells)) return;
      const port = view.scrollDOM.getBoundingClientRect();
      const box = wrap.getBoundingClientRect();
      const pace = (past) => Math.min(24, Math.ceil(past / 2));
      let dy = 0;
      if (colDrag) dy = 0; // whole columns have no up or down
      else if (pointer.y < port.top + EDGE && box.top < port.top) dy = -pace(port.top + EDGE - pointer.y);
      else if (pointer.y > port.bottom - EDGE && box.bottom > port.bottom) dy = pace(pointer.y - port.bottom + EDGE);
      let dx = 0;
      const left = Math.max(box.left, port.left);
      const right = Math.min(box.right, port.right);
      if (dragging) dx = 0; // whole rows have no left or right
      else if (pointer.x < left + EDGE) dx = -pace(left + EDGE - pointer.x);
      else if (pointer.x > right - EDGE) dx = pace(pointer.x - right + EDGE);
      const was = [view.scrollDOM.scrollTop, wrap.scrollLeft];
      if (dy) view.scrollDOM.scrollTop += dy;
      if (dx) wrap.scrollLeft += dx;
      if (view.scrollDOM.scrollTop === was[0] && wrap.scrollLeft === was[1]) return;
      dragTo(pointer);
      scroller = requestAnimationFrame(edgeScroll);
    };
    const onDrag = (e) => {
      if (resizing) {
        if (e.buttons & 1) resizeTo(e.clientX);
        else endResize();
        return;
      }
      if (!dragging && !colDrag && !press) return;
      if (!(e.buttons & 1)) {
        showDrop(null);
        single = null;
        dragging = false;
        colDrag = false;
        wrap.classList.remove('md-moving');
        press = null;
        pointer = null;
        return;
      }
      if (!dragging && !colDrag && composing) return;
      pointer = { x: e.clientX, y: e.clientY };
      dragTo(pointer);
      if (!scroller) scroller = requestAnimationFrame(edgeScroll);
    };
    // The rows or columns held by their handle go where the line is; let go anywhere else, a
    // press on several of them was a click, and takes the one under it.
    const dropHeld = () => {
      const at = drop;
      const one = single;
      const cols = colDrag;
      showDrop(null);
      single = null;
      wrap.classList.remove('md-moving');
      if (!sel || !(cols ? sel.cols : sel.rows)) return;
      if (at === null) {
        if (one !== null) (cols ? selectCols : selectRows)(one, one);
        return;
      }
      const box = rect();
      commit();
      const start = cols ? moveColsTo(model, box.left, box.right, at) : moveRowsTo(model, box.top, box.bottom, at);
      if (start < 0) return;
      commit({ annotations: isolateHistory.of('full'), userEvent: 'move' }); // before the redraw, as in moveBy
      render();
      if (cols) selectCols(start, start + box.right - box.left);
      else selectRows(start, start + box.bottom - box.top);
    };
    const onDragEnd = () => {
      if (resizing) endResize();
      if (dragging || colDrag) dropHeld();
      dragging = false;
      colDrag = false;
      press = null;
      pointer = null;
      if (!overCells) return;
      // The browser ends its own drag selection after this, and may put the focus back into a
      // cell with it; the cells stay selected.
      setTimeout(() => {
        overCells = false;
        if (sel && !sel.rows && !sel.cols && document.activeElement === wrap) holdRange();
      });
    };

    // ---- structure edits -------------------------------------------------
    function insertRow(at) {
      const n = colsOf();
      const i = Math.max(0, Math.min(at, model.rows.length));
      model.rows.splice(i, 0, new Array(n).fill(''));
      render();
      commit();
      focusCell(i, state.last.c, true);
    }
    function deleteRow(r) {
      if (r < 0 || r >= model.rows.length || model.rows.length <= 1) return;
      model.rows.splice(r, 1);
      render();
      commit();
      focusCell(Math.min(r, model.rows.length - 1), state.last.c, true);
    }
    function insertCol(at) {
      const i = Math.max(0, Math.min(at, colsOf()));
      fitWidths(model, i, 1);
      model.header.splice(i, 0, '');
      model.aligns.splice(i, 0, '');
      model.rows.forEach((row) => row.splice(i, 0, ''));
      render();
      commit();
      focusCell(state.last.r, i, true);
    }
    function deleteCol(c) {
      if (colsOf() <= 1) return;
      fitWidths(model, c, -1);
      model.header.splice(c, 1);
      model.aligns.splice(c, 1);
      model.rows.forEach((row) => row.splice(c, 1));
      render();
      commit();
      focusCell(state.last.r, Math.min(c, colsOf() - 1), true);
    }
    // Columns `from`…`to`; the table keeps at least one. With `wipe`, deleting them all leaves
    // that one empty, as deleting every row leaves an empty row.
    function deleteCols(from, to, wipe = false) {
      const all = to - from + 1 >= colsOf();
      const n = Math.min(to - from + 1, colsOf() - 1);
      if (n <= 0 && !(all && wipe)) return;
      commit();
      fitWidths(model, from, -n);
      model.header.splice(from, n);
      model.aligns.splice(from, n);
      model.rows.forEach((row) => row.splice(from, n));
      if (all && wipe) {
        model.aligns[0] = '';
        clearCells(model, { top: -1, bottom: model.rows.length - 1, left: 0, right: 0 });
      }
      render();
      commit({ annotations: isolateHistory.of('full'), userEvent: 'delete' });
      focusCell(state.last.r, Math.min(from, colsOf() - 1), true);
    }
    function setAlign(c, a, to = c) {
      for (let i = c; i <= to; i++) model.aligns[i] = a;
      render();
      commit();
      focusCell(state.last.r, c, true);
    }
    // Rows one place up or down (`dr`), or columns one place left or right (`dc`): those of the
    // selection, or else the row and column of the cell. What is selected stays selected, and
    // the caret stays in its cell.
    function moveBy(dr, dc, r = state.last.r, c = state.last.c) {
      const box = sel ? rect() : null;
      const rows = box && !sel.cols ? { from: box.top, to: box.bottom } : { from: r, to: r };
      const cols = box && !sel.rows ? { from: box.left, to: box.right } : { from: c, to: c };
      commit();
      if (!(dr ? moveRows(model, rows.from, rows.to, dr) : moveCols(model, cols.from, cols.to, dc))) return;
      const held = sel;
      // written before the cells are drawn again: the cell that loses the focus there writes too,
      // and that would not be an undo step of its own
      commit({ annotations: isolateHistory.of('full'), userEvent: 'move' });
      render();
      if (!held) {
        focusCell(r + dr, c + dc, true);
        return;
      }
      // whole rows have no columns to move with, and whole columns no rows: those stay put
      const went = dr ? !held.cols : !held.rows;
      const at = (p) => (went ? { r: p.r + dr, c: p.c + dc } : p);
      state.last = { r: state.last.r + (went || held.rows ? 0 : dr), c: state.last.c + (went || held.cols ? 0 : dc) };
      select(at(held.anchor), at(held.head), held.rows, held.cols);
      reveal(dr ? table.rows[sel.head.r + 1] : cellEl(state.last.r, sel.head.c));
    }
    // The body rows in the order of column `c`, by the text its cells show. The caret goes with
    // its row; selected columns stay selected.
    function sortBy(c, desc, r = state.last.r) {
      commit();
      const probe = document.createElement('div');
      const shown = (text) => {
        probe.innerHTML = inlineHtml(text);
        return probe.textContent;
      };
      const order = sortRows(model, c, desc, shown);
      if (!order) return;
      const held = sel && sel.cols ? sel : null;
      commit({ annotations: isolateHistory.of('full'), userEvent: 'input.sort' }); // before the redraw, as in moveBy
      render();
      if (held) select(held.anchor, held.head, false, true);
      else focusCell(r < 0 ? r : order.indexOf(r), c, true);
    }

    // ---- row / column menu ----------------------------------------------
    const menu = document.createElement('div');
    menu.className = 'md-tbl-menu';
    menu.hidden = true;
    document.body.appendChild(menu);

    const closeMenu = () => {
      menu.hidden = true;
    };

    function openMenu(x, y, r, c) {
      state.last = { r, c };
      menu.textContent = '';
      const add = (label, action, disabled, on) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'md-tbl-item' + (on ? ' on' : '');
        b.textContent = tr(label);
        b.disabled = !!disabled;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => {
          closeMenu();
          action();
        });
        menu.appendChild(b);
      };
      const sep = () => {
        const s = document.createElement('div');
        s.className = 'md-tbl-sep';
        menu.appendChild(s);
      };
      // The rows and columns the entries below work on: those of the selection the menu was
      // opened in, or else the cell's own. Whole rows taken by the handle have no columns of
      // their own, so the column entries stay with the cell.
      const over = sel ? rect() : null;
      const picked = over && !sel.cols ? { from: over.top, to: over.bottom } : null;
      const cols = over && !sel.rows ? { from: over.left, to: over.right } : { from: c, to: c };
      if (sel && sel.cols) {
        add('Copy', () => document.execCommand('copy'));
        add('Cut', () => document.execCommand('copy') && erase('delete.cut'));
      } else if (sel && !sel.rows) {
        add('Copy', () => document.execCommand('copy'));
        add('Cut', () => document.execCommand('copy') && eraseCells('delete.cut'));
        add('Clear cells', () => eraseCells());
      } else if (picked) {
        add('Copy', () => document.execCommand('copy'));
        add('Cut', () => document.execCommand('copy') && deleteRows(), picked.to < 0);
      } else {
        add('Select row', () => selectRows(r, r));
        add('Select column', () => selectCols(c, c));
      }
      add('Select all cells', selectAll);
      sep();
      add('Row above', () => insertRow(Math.max(0, picked ? picked.from : r)));
      add('Row below', () => insertRow(picked ? picked.to + 1 : r + 1));
      if (picked && Math.max(0, picked.from) < picked.to) add('Delete selected rows', deleteRows);
      else if (picked) add('Delete row', deleteRows, picked.to < 0);
      else add('Delete row', () => deleteRow(r), r < 0 || model.rows.length <= 1);
      const span = picked || { from: r, to: r };
      add('Move up', () => moveBy(-1, 0, r, c), span.from < 1);
      add('Move down', () => moveBy(1, 0, r, c), span.from < 0 || span.to >= model.rows.length - 1);
      sep();
      add('Column left', () => insertCol(cols.from));
      add('Column right', () => insertCol(cols.to + 1));
      if (cols.to > cols.from) add('Delete selected columns', () => deleteCols(cols.from, cols.to), cols.to - cols.from + 1 >= colsOf());
      else add('Delete column', () => deleteCol(cols.from), colsOf() <= 1);
      add('Move left', () => moveBy(0, -1, r, c), cols.from < 1);
      add('Move right', () => moveBy(0, 1, r, c), cols.to >= colsOf() - 1);
      // by one column: several have no single order to give
      add('Sort ascending', () => sortBy(cols.from, false, r), cols.to > cols.from || model.rows.length < 2);
      add('Sort descending', () => sortBy(cols.from, true, r), cols.to > cols.from || model.rows.length < 2);
      add('Reset column widths', resetWidths, !model.widths);
      sep();
      const aligned = (a) => model.aligns.slice(cols.from, cols.to + 1).every((x) => x === a);
      add('Align left', () => setAlign(cols.from, 'left', cols.to), false, aligned('left'));
      add('Align center', () => setAlign(cols.from, 'center', cols.to), false, aligned('center'));
      add('Align right', () => setAlign(cols.from, 'right', cols.to), false, aligned('right'));
      menu.hidden = false;
      const box = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(x, window.innerWidth - box.width - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(y, window.innerHeight - box.height - 8)) + 'px';
    }

    const onDocDown = (e) => {
      if (menu.contains(e.target)) return;
      closeMenu();
      if (!wrap.contains(e.target)) clearSel();
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousemove', onDrag, true);
    document.addEventListener('mouseup', onDragEnd, true);
    const clipboardEvents = ['copy', 'cut', 'paste', 'beforecut'];
    for (const type of clipboardEvents) document.addEventListener(type, onClipboard, true);
    state.cleanup = () => {
      pointer = null;
      if (scroller) cancelAnimationFrame(scroller);
      document.removeEventListener('mousemove', onDrag, true);
      document.removeEventListener('mouseup', onDragEnd, true);
      for (const type of clipboardEvents) document.removeEventListener(type, onClipboard, true);
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      menu.remove();
    };

    const hint = document.createElement('span');
    hint.className = 'md-table-hint';
    const hintText = document.createElement('span');
    hintText.textContent = tr('Tab next cell · Enter next row · Esc done · right-click for rows/columns');
    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'md-table-menu-btn';
    menuBtn.title = tr('Rows, columns, alignment');
    menuBtn.textContent = '⋮';
    menuBtn.addEventListener('mousedown', (e) => e.preventDefault());
    menuBtn.addEventListener('click', (e) => {
      const box = menuBtn.getBoundingClientRect();
      openMenu(box.left, box.bottom + 4, state.last.r, state.last.c);
      e.stopPropagation();
    });
    hint.appendChild(hintText);
    hint.appendChild(menuBtn);
    wrap.appendChild(hint);

    // the caret is inside this block, so take the keyboard into the grid
    wrap.__inkTable = state;
    const target = state.last;
    if (opened && opened.rows) dragging = true; // the handle is still pressed
    if (opened && opened.cols) colDrag = true;
    requestAnimationFrame(() => {
      state.opening = false;
      if (tableEditing !== state) return;
      if (opened && opened.rows) selectRows(target.r, target.r);
      else if (opened && opened.cols) selectCols(target.c, target.c);
      else if (sel) return; // the press that opened the grid has already been dragged over cells
      else if (opened) focusCell(target.r, target.c, true);
      else showSelection();
    });
    return wrap;
  }

  destroy(dom) {
    const st = dom && dom.__inkTable;
    if (st && st.cleanup) st.cleanup();
  }
}

let diagramSeq = 0;

// ---------------------------------------------------------------------------
// math block as an editable field
// ---------------------------------------------------------------------------

/** Non-null while a $$ block is being edited in its own field. */
let mathEditing = null;

export class MathFieldWidget extends WidgetType {
  constructor(tex, block, numbering = {}) {
    super();
    this.tex = tex;
    this.block = block;
    this.numbering = numbering;
    this.key = 'math:' + block.from;
  }

  eq(other) {
    if (other.key !== this.key) return false;
    if (other.tex === this.tex) return true;
    // our own typing produced this change — keep the field (and its caret)
    return !!(mathEditing && mathEditing.key === this.key && mathEditing.tex === other.tex);
  }

  ignoreEvent() {
    return true;
  }

  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'md-block md-math-edit';

    const input = document.createElement('textarea');
    input.className = 'md-math-input';
    input.spellcheck = false;
    input.rows = 1;
    input.value = this.tex;

    const preview = document.createElement('div');
    preview.className = 'md-math-preview';

    const tag = document.createElement('span');
    tag.className = 'md-live-tag';
    tag.textContent = tr('math');

    wrap.appendChild(tag);
    wrap.appendChild(input);
    wrap.appendChild(preview);

    const state = { key: this.key, tex: this.tex, from: this.block.from, to: this.block.to, view, timer: 0, block: this.block, numbering: this.numbering };
    mathEditing = state;

    const renderPreview = () => {
      if (!state.tex.trim()) {
        preview.textContent = '…';
        preview.classList.add('empty');
        return;
      }
      preview.classList.remove('empty');
      try {
        preview.innerHTML = renderTex(prepareTex(state.tex, state.numbering), true);
      } catch (err) {
        preview.classList.add('error');
        preview.textContent = String(err && err.message ? err.message : err);
      }
    };

    const autosize = () => {
      input.style.height = 'auto';
      input.style.height = Math.max(28, input.scrollHeight) + 'px';
    };

    const commit = () => {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = 0;
      }
      const tex = state.tex.replace(/\s+$/, '');
      const next = wrapMath(state.block, tex);
      const doc = view.state.doc;
      const from = state.from;
      const to = Math.min(state.to, doc.length);
      if (doc.sliceString(from, to) === next) return;
      state.to = from + next.length;
      view.dispatch({ changes: { from, to, insert: next } });
    };

    const exitField = () => {
      commit();
      const doc = view.state.doc;
      const to = Math.min(state.from + wrapMath(state.block, state.tex.replace(/\s+$/, '')).length, doc.length);
      if (to >= doc.length) {
        view.dispatch({ changes: { from: to, insert: '\n' }, selection: { anchor: to + 1 }, scrollIntoView: true });
      } else {
        view.dispatch({ selection: { anchor: to + 1 }, scrollIntoView: true });
      }
      view.focus();
    };

    input.addEventListener('input', () => {
      state.tex = input.value;
      renderPreview();
      autosize();
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = 0;
        commit();
      }, 180);
    });
    input.addEventListener('blur', () => commit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        e.stopPropagation();
        exitField();
      }
    });

    renderPreview();
    requestAnimationFrame(() => {
      if (mathEditing !== state) return;
      input.focus();
      autosize();
      const n = input.value.length;
      input.setSelectionRange(n, n);
    });
    return wrap;
  }
}

// ---------------------------------------------------------------------------
// live previews shown under a block while its source is being edited
// ---------------------------------------------------------------------------

function previewShell(className, label) {
  const wrap = document.createElement('div');
  wrap.className = 'md-block md-live ' + className;
  const tag = document.createElement('span');
  tag.className = 'md-live-tag';
  tag.textContent = tr(label);
  wrap.appendChild(tag);
  const body = document.createElement('div');
  body.className = 'md-live-body';
  wrap.appendChild(body);
  return { wrap, body };
}

/** Rendered maths sitting under a $$ block while you type in it. */
export class MathLivePreviewWidget extends WidgetType {
  constructor(tex, block, numbering = {}) {
    super();
    this.tex = tex;
    this.block = block;
    this.prepared = prepareTex(tex, numbering);
  }

  eq(other) {
    return other.prepared === this.prepared && other.block.from === this.block.from;
  }

  toDOM() {
    const { wrap, body } = previewShell('md-live-math', 'preview');
    if (!this.tex.trim()) {
      body.textContent = '…';
      body.classList.add('empty');
      return wrap;
    }
    try {
      body.innerHTML = renderTex(this.prepared, true);
    } catch (err) {
      body.classList.add('error');
      body.textContent = String(err && err.message ? err.message : err);
    }
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

/** Rendered mermaid diagram sitting under a ```mermaid block while you type. */
export class DiagramLivePreviewWidget extends WidgetType {
  constructor(code, block) {
    super();
    this.code = code;
    this.block = block;
  }

  eq(other) {
    return other.code === this.code && other.block.from === this.block.from;
  }

  toDOM() {
    const { wrap, body } = previewShell('md-live-diagram', 'diagram');
    body.textContent = tr('Rendering…');
    body.classList.add('pending');
    // Re-render only after a pause: mermaid parsing is async and throws on
    // half-typed input, so keep the last good picture on screen meanwhile.
    clearTimeout(liveDiagramTimer);
    const code = diagramSource(this.block.info, this.code) ?? this.code;
    liveDiagramTimer = setTimeout(() => {
      if (!body.isConnected) return;
      editorMermaid
        .render('ink-live-' + ++diagramSeq, code)
        .then(({ svg }) => {
          body.classList.remove('pending', 'error');
          body.innerHTML = svg;
        })
        .catch((err) => {
          body.classList.remove('pending');
          body.classList.add('error');
          body.textContent = String(err && err.message ? err.message : err).slice(0, 300);
        });
    }, 260);
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

let liveDiagramTimer = 0;

/** The picture itself, shown under the ![]() source while that line is being edited. */
export class ImageLivePreviewWidget extends WidgetType {
  constructor(images) {
    super();
    this.images = images;
    // a file changed on disk gets a new URL, which re-renders the preview
    this.urls = images.map((item) => displaySrc(imageSpec(item).src));
  }

  eq(other) {
    return JSON.stringify(other.images) === JSON.stringify(this.images) && other.urls.join('\n') === this.urls.join('\n');
  }

  toDOM() {
    const { wrap, body } = previewShell('md-live-image', 'image');
    this.images.forEach((item, index) => {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      const spec = imageSpec(item);
      img.src = this.urls[index];
      img.alt = spec.label;
      applyImageSize(img, spec);
      if (spec.title) img.title = spec.title;
      img.addEventListener('error', () => {
        fig.classList.add('error');
        fig.textContent = tr(`missing: ${spec.src}`);
      });
      img.title = img.title || tr('View full size');
      img.addEventListener('mousedown', (e) => e.preventDefault()); // keep the caret in the source
      img.addEventListener('click', () => img.naturalWidth && openImageViewer(img));
      fig.appendChild(img);
      const sizeNote = spec.width ? ` · ${spec.width}px` : spec.zoom ? ` · zoom ${spec.zoom}` : '';
      if (spec.label || sizeNote) {
        const cap = document.createElement('figcaption');
        cap.textContent = spec.label + sizeNote;
        fig.appendChild(cap);
      }
      body.appendChild(fig);
    });
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

export class DiagramWidget extends WidgetType {
  constructor(code, block) {
    super();
    this.code = code;
    this.block = block;
    this.id = 'ink-mmd-' + ++diagramSeq;
  }

  eq(other) {
    return other.code === this.code && other.block.info === this.block.info && other.block.from === this.block.from && other.block.to === this.block.to;
  }

  get estimatedHeight() {
    return 220;
  }

  toDOM(view) {
    const div = document.createElement('div');
    div.className = 'md-block md-diagram';
    const frame = document.createElement('div');
    frame.className = 'md-diagram-frame';
    const holder = document.createElement('div');
    holder.className = 'md-diagram-holder';
    holder.textContent = tr('Rendering diagram…');
    const source = document.createElement('pre');
    source.className = 'md-pre md-diagram-source' + (ctx.config.codeWrap ? ' wrap' : '');
    const code = document.createElement('code');
    code.className = 'hljs';
    const html = highlightCode(this.code, this.block.info, codeLineOptions());
    if (html !== null) code.innerHTML = html;
    else code.textContent = this.code;
    source.appendChild(code);
    const { header } = createDiagramHeader({
      id: this.id, frame, holder, source, measure: () => view.requestMeasure(),
      menu: (button) => button.dispatchEvent(new CustomEvent('diagram-export', { bubbles: true, detail: { source: this.code } })),
    });
    const footer = document.createElement('div');
    footer.className = 'md-diagram-footer';
    footer.appendChild(languageLabel(this.block.info || 'mermaid'));
    frame.append(header, holder, source, footer);
    div.appendChild(frame);
    bindClick(div, view, this.block.from + 3);
    editorMermaid
      .render(this.id, diagramSource(this.block.info, this.code) ?? this.code)
      .then(({ svg }) => {
        holder.innerHTML = svg;
        view.requestMeasure();
      })
      .catch((err) => {
        holder.classList.add('error');
        holder.textContent = String(err && err.message ? err.message : err);
        try {
          const orphan = document.getElementById('d' + this.id);
          if (orphan) orphan.remove();
        } catch { /* ignore */ }
      });
    return div;
  }
}

// One description for both image syntaxes:
//   ![alt|240x160](pic.png "title")      kind 'md'   (size written by the resize handle)
//   <img src="pic.png" width="240" style="zoom:50%">   kind 'html' (Typora's other form)
export function imageSpec(item) {
  if (item.kind === 'html') {
    const t = parseImageTag(item.raw) || {};
    return {
      kind: 'html',
      raw: item.raw,
      src: t.src || '',
      label: t.alt || '',
      title: t.title || '',
      width: t.width || 0,
      height: t.height || 0,
      zoom: t.zoom || '',
    };
  }
  const size = /^(.*?)\|\s*(\d+)(?:\s*x\s*(\d+))?\s*$/.exec(item.alt || '');
  return {
    kind: 'md',
    raw: item.raw || '',
    src: item.src || '',
    label: size ? size[1] : item.alt || '',
    title: item.title || '',
    width: size ? Number(size[2]) : 0,
    height: size && size[3] ? Number(size[3]) : 0,
    zoom: '',
  };
}

function applyImageSize(img, spec) {
  if (spec.width) img.style.width = spec.width + 'px';
  if (spec.height) img.style.height = spec.height + 'px';
  if (!spec.width && !spec.height && spec.zoom) img.style.zoom = spec.zoom;
}

export class ImageWidget extends WidgetType {
  constructor(item, block) {
    super();
    const spec = imageSpec(item);
    this.spec = spec;
    this.src = spec.src;
    this.label = spec.label;
    this.title = spec.title;
    this.width = spec.width;
    this.height = spec.height;
    this.block = block;
    // the resolved URL is part of the identity: a changed typora-root-url or a file changed
    // on disk (its version is in the URL) re-renders
    this.resolved = displaySrc(spec.src);
  }

  eq(other) {
    return other.spec.raw === this.spec.raw && other.resolved === this.resolved && other.block.from === this.block.from;
  }

  toDOM(view) {
    const span = document.createElement('span');
    span.className = 'md-inline-image';
    span.dataset.src = this.src;
    span.dataset.from = String(this.block.from);
    span.dataset.to = String(this.block.to);
    span.dataset.kind = this.spec.kind;
    const img = document.createElement('img');
    img.alt = this.label;
    if (this.title) img.title = this.title;
    applyImageSize(img, this.spec);
    img.draggable = false;
    img.addEventListener('load', () => {
      // A viewBox-only SVG can load successfully but collapse in the inline widget.
      if (img.naturalWidth > 0 && img.offsetWidth === 0 && img.getClientRects().length) {
        span.classList.add('md-image-fill');
        view.requestMeasure();
      }
    });
    img.addEventListener('error', () => {
      span.classList.add('error');
      span.textContent = `🖼 ${this.label || this.src}`;
    });
    img.src = this.resolved;
    span.appendChild(img);

    const from = this.block.from;
    const to = this.block.to;
    span.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.classList.contains('md-img-handle')) return;
      e.preventDefault();
      openImageFrame(view, span, img, from, to);
    });
    span.addEventListener('dblclick', (e) => {
      e.preventDefault();
      cursorInto(view, from);
    });
    return span;
  }

  ignoreEvent() {
    return false;
  }
}

/** Rewrite `![alt](src)` → `![alt|width](src)` (or drop the width when 0).
 *  With an explicit height it becomes `![alt|widthxheight](src)`.
 *  An `<img>` tag gets `width="…"` / `height="…"` attributes instead (any zoom is dropped). */
export function writeImageWidth(view, from, to, width, height) {
  const max = view.state.doc.length;
  const end = Math.min(to, max);
  const raw = view.state.doc.sliceString(from, end);
  const next = resizedImageSource(raw, width, height);
  if (next == null || next === raw) return;
  view.dispatch({ changes: { from, to: end, insert: next } });
}

export function resizedImageSource(raw, width, height) {
  const m = /^!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)?\s*(?:"([^"]*)")?\s*\)$/.exec(raw);
  if (m) {
    const bare = m[1].replace(/\|\s*\d+(?:\s*x\s*\d+)?\s*$/, '');
    const size = width > 0 ? `|${width}${height > 0 ? `x${height}` : ''}` : '';
    return `![${bare}${size}](${m[2] || ''}${m[3] ? ` "${m[3]}"` : ''})`;
  }
  const tag = /^(\s*<img\b)([^>]*?)(\/?>\s*)$/i.exec(raw);
  if (!tag) return null;
  let attrs = tag[2]
    .replace(/\s+(width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/gi, '')
    .replace(/\s+style\s*=\s*"([^"]*)"/i, (all, style) => {
      const kept = style
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s && !/^(zoom|width|height)\s*:/i.test(s))
        .join('; ');
      return kept ? ` style="${kept}"` : '';
    });
  if (width > 0) attrs += ` width="${width}"`;
  if (height > 0) attrs += ` height="${height}"`;
  return `${tag[1]}${attrs}${tag[3]}`;
}

/** Rewrite the source path of an image (either syntax), keeping everything else. */
export function retargetedImageSource(raw, newSrc) {
  const m = /^(!\[[^\]]*\]\(\s*)(<[^>]*>|[^)\s]+)?(\s*(?:"[^"]*")?\s*\))$/.exec(raw);
  if (m) return `${m[1]}${newSrc}${m[3]}`;
  const tag = /^(\s*<(?:img|video|audio)\b[^>]*?\ssrc\s*=\s*)("[^"]*"|'[^']*')([^>]*>)/i.exec(raw);
  if (tag) return raw.replace(tag[0], `${tag[1]}"${newSrc}"${tag[3]}`);
  return null;
}

/** `<video controls src="clip.mp4"></video>` rendered in place; double-click edits the source. */
export class VideoWidget extends WidgetType {
  constructor(raw, block) {
    super();
    this.raw = raw;
    this.block = block;
    this.spec = parseImageTag(raw) || { src: '', tag: 'video', attrs: {} };
    this.resolved = displaySrc(this.spec.src);
    this.poster = this.spec.attrs.poster ? displaySrc(this.spec.attrs.poster) : '';
  }

  eq(other) {
    return other.raw === this.raw && other.resolved === this.resolved && other.poster === this.poster && other.block.from === this.block.from;
  }

  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'md-block md-video';
    const media = document.createElement(this.spec.tag === 'audio' ? 'audio' : 'video');
    media.controls = true;
    media.preload = 'metadata';
    media.src = this.resolved;
    if (this.spec.width) media.style.width = this.spec.width + 'px';
    if (this.poster) media.poster = this.poster;
    media.addEventListener('error', () => {
      wrap.classList.add('error');
      wrap.textContent = tr(`missing: ${this.spec.src}`);
    });
    wrap.appendChild(media);
    wrap.addEventListener('dblclick', (e) => {
      e.preventDefault();
      cursorInto(view, this.block.from);
    });
    return wrap;
  }

  ignoreEvent(e) {
    return e.type !== 'dblclick';
  }
}

let activeFrame = null;

function closeImageFrame() {
  if (!activeFrame) return;
  activeFrame.span.classList.remove('resizing');
  for (const el of activeFrame.span.querySelectorAll('.md-img-handle, .md-img-view')) el.remove();
  document.removeEventListener('mousedown', activeFrame.off, true);
  document.removeEventListener('keydown', activeFrame.onKey, true);
  activeFrame = null;
}

function openImageFrame(view, span, img, from, to) {
  closeImageFrame();
  span.classList.add('resizing');
  const handle = document.createElement('span');
  handle.className = 'md-img-handle';
  handle.title = tr('Drag to resize — double-click the image to edit its Markdown');
  span.appendChild(handle);

  // full-window view at the image's real resolution
  const zoom = document.createElement('button');
  zoom.type = 'button';
  zoom.className = 'md-img-view';
  zoom.title = tr('View full size');
  zoom.setAttribute('aria-label', zoom.title);
  zoom.setAttribute('aria-haspopup', 'dialog');
  zoom.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2h4v4M14 2 9 7M6 14H2v-4m0 4 5-5"/></svg>';
  zoom.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  zoom.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeImageFrame();
    openImageViewer(img);
  });
  zoom.addEventListener('dblclick', (e) => e.stopPropagation());
  span.appendChild(zoom);

  const off = (e) => {
    if (!span.contains(e.target)) closeImageFrame();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') closeImageFrame();
  };
  document.addEventListener('mousedown', off, true);
  document.addEventListener('keydown', onKey, true);
  activeFrame = { span, off, onKey };

  handle.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = img.getBoundingClientRect().width;
    const startH = img.getBoundingClientRect().height;
    const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
    // Shift unlocks the aspect ratio and writes an explicit `|WxH`
    let usedShift = !!e.shiftKey;
    document.body.classList.add('md-img-dragging');
    const move = (me) => {
      if (me.shiftKey) usedShift = true;
      const w = Math.max(40, Math.round(startW + (me.clientX - startX)));
      img.style.width = w + 'px';
      if (usedShift) {
        img.style.height = Math.max(30, Math.round(startH + (me.clientY - startY))) + 'px';
      } else {
        img.style.height = ratio ? Math.round(w / ratio) + 'px' : 'auto';
      }
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('md-img-dragging');
      const w = Math.round(parseFloat(img.style.width) || startW);
      const h = usedShift ? Math.round(parseFloat(img.style.height) || startH) : 0;
      writeImageWidth(view, from, to, w, h);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

export class TocWidget extends WidgetType {
  constructor(block) {
    super();
    this.block = block;
    this.key = (block.headings || []).map((h) => `${h.level}:${h.line}:${h.text}`).join('|');
  }

  eq(other) {
    return other.block.from === this.block.from && other.key === this.key;
  }

  toDOM(view) {
    const nav = document.createElement('nav');
    nav.className = 'md-block md-toc';
    const title = document.createElement('div');
    title.className = 'md-toc-title';
    title.textContent = tr('Table of Contents');
    nav.appendChild(title);

    const items = this.block.headings || [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'md-toc-empty';
      empty.textContent = tr('No headings yet');
      nav.appendChild(empty);
      return nav;
    }

    const list = document.createElement('div');
    list.className = 'md-toc-list';
    for (const h of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `md-toc-item md-toc-l${h.level}`;
      row.textContent = h.text || '(untitled)';
      row.style.paddingLeft = `${(h.level - 1) * 14 + 4}px`;
      row.addEventListener('mousedown', (e) => e.stopPropagation());
      row.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: h.from }, scrollIntoView: true });
        view.focus();
      });
      list.appendChild(row);
    }
    nav.appendChild(list);
    return nav;
  }

  ignoreEvent() {
    return false;
  }
}

export class TaskWidget extends WidgetType {
  constructor(checked, from, to) {
    super();
    this.checked = checked;
    this.from = from;
    this.to = to;
  }

  eq(other) {
    return other.checked === this.checked && other.from === this.from;
  }

  toDOM(view) {
    const wrap = document.createElement('span');
    wrap.className = 'md-task';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.addEventListener('mousedown', (e) => e.stopPropagation());
    box.addEventListener('change', () => {
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: box.checked ? '[x]' : '[ ]' },
      });
      view.focus();
    });
    wrap.appendChild(box);
    return wrap;
  }

  ignoreEvent() {
    return false;
  }
}
