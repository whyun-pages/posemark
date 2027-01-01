// The Markdown source of a GFM table: splitting it into cells, writing it back, and finding the
// cell a document position belongs to. No DOM here, so it can be tested on its own.

/**
 * The cells of one table line: `text` is the cell with `\|` unescaped and the padding trimmed,
 * `map[i]` the offset in the line of its i-th character, `end` the offset of the pipe (or line
 * end) that closes it.
 */
function scanRow(line) {
  let i = line.length - line.trimStart().length;
  let stop = Math.max(i, line.trimEnd().length);
  if (line[i] === '|' && i < stop) i++;
  if (stop > i && line[stop - 1] === '|' && line[stop - 2] !== '\\') stop--;
  const cells = [];
  let text = '';
  let map = [];
  const close = (end) => {
    const lead = text.length - text.trimStart().length;
    const trimmed = text.trim();
    cells.push({ text: trimmed, map: map.slice(lead, lead + trimmed.length), end });
    text = '';
    map = [];
  };
  for (; i < stop; i++) {
    if (line[i] === '|') {
      close(i);
      continue;
    }
    map.push(i);
    if (line[i] === '\\' && line[i + 1] === '|') i++;
    text += line[i];
  }
  close(stop);
  return cells;
}

export function splitTableRow(line) {
  return scanRow(line).map((cell) => cell.text);
}

// Where the pipes of a row stand: counted in characters, and in the columns a monospaced font
// gives them (East Asian characters take two).
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
function pipesOf(line) {
  const text = line.trim();
  const at = [];
  const wide = [];
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      w += 2;
      continue;
    }
    if (text[i] === '|') {
      at.push(i);
      wide.push(w);
    }
    w += WIDE.test(text[i]) ? 2 : 1;
  }
  return { at: at.join(), wide: wide.join() };
}

/**
 * The column widths a table's delimiter row asks for, from its lines (header, delimiter, rows):
 * one number per column, the count of its dashes, read as a percentage of the text width. More
 * than 100 in all fills the width in those proportions. Pandoc reads the dashes the same way.
 *
 * null when the row asks for nothing: it has the usual three dashes or fewer everywhere, or the
 * table is drawn with its pipes under each other, where the dashes only follow the text.
 */
export function tableWidths(lines) {
  const dashes = splitTableRow(lines[1] || '').map((cell) => (cell.match(/-/g) || []).length);
  if (!dashes.length || Math.max(...dashes) <= 3) return null;
  const ruler = pipesOf(lines[1]);
  if (lines.every((line) => pipesOf(line).at === ruler.at) || lines.every((line) => pipesOf(line).wide === ruler.wide)) return null;
  return dashes.map((n) => Math.max(1, n));
}

/** The least a column can be given: one dash more than a delimiter row has without widths. */
export const MIN_WIDTH = 4;

/** Keeps the widths in step with `n` columns put in at `at`, or `-n` taken out there. */
export function fitWidths(model, at, n) {
  if (!model.widths) return;
  if (n < 0) {
    model.widths.splice(at, -n);
    return;
  }
  const mean = Math.round(model.widths.reduce((a, b) => a + b, 0) / Math.max(1, model.widths.length));
  model.widths.splice(at, 0, ...new Array(n).fill(Math.max(MIN_WIDTH, mean)));
}

export function parseTable(source) {
  const lines = source.split('\n').filter((l) => l.trim());
  const header = splitTableRow(lines[0] || '');
  const aligns = splitTableRow(lines[1] || '').map((c) => {
    const l = c.startsWith(':');
    const r = c.endsWith(':');
    return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
  });
  const rows = lines.slice(2).map(splitTableRow);
  const cols = Math.max(header.length, aligns.length, ...rows.map((r) => r.length), 1);
  const pad = (arr) => {
    const a = arr.slice(0, cols);
    while (a.length < cols) a.push('');
    return a;
  };
  const model = { header: pad(header), aligns: pad(aligns), rows: rows.map(pad), widths: tableWidths(lines) };
  if (model.widths) {
    const had = model.widths.length;
    model.widths.length = Math.min(had, cols);
    fitWidths(model, model.widths.length, cols - model.widths.length);
  }
  return model;
}

const escapeCell = (c) => c.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
const rowSource = (cells) => '| ' + cells.map(escapeCell).join(' | ') + ' |';

function delimiterSource(aligns, widths = null) {
  const delim = aligns.map((a, i) => {
    const dashes = '-'.repeat(widths ? Math.max(3, widths[i] || 0) : 3);
    return a === 'center' ? `:${dashes}:` : a === 'right' ? `${dashes}:` : a === 'left' ? `:${dashes}` : dashes;
  });
  return '| ' + delim.join(' | ') + ' |';
}

/** The lines of a table: its header, a delimiter row that carries the widths, and its rows. */
function tableLines(header, aligns, widths, body) {
  const head = rowSource(header);
  const rows = body.map(rowSource);
  let delim = delimiterSource(aligns, widths);
  if (widths && !tableWidths([head, delim, ...rows])) {
    // the pipes happen to stand under each other, which reads as a table drawn that way: one
    // dash more or less keeps the widths readable
    widths = widths.slice();
    const last = widths.length - 1;
    widths[last] = Math.max(MIN_WIDTH, widths[last]) + (widths.reduce((a, b) => a + b, 0) < 100 ? 1 : -1);
    if (widths[last] < MIN_WIDTH) widths[last] = MIN_WIDTH + 1;
    delim = delimiterSource(aligns, widths);
  }
  return [head, delim, ...rows];
}

export function serializeTable(model) {
  return tableLines(model.header, model.aligns, model.widths || null, model.rows).join('\n');
}

/** Rows `from`…`to` as Markdown. Row -1 is the header, which brings its delimiter row along. */
export function serializeRows(model, from, to) {
  const body = model.rows.slice(Math.max(0, from), to + 1);
  if (from < 0) return tableLines(model.header, model.aligns, model.widths || null, body).join('\n');
  return body.map(rowSource).join('\n');
}

/** The rectangle two cells span: rows `top`…`bottom` (-1 is the header), columns `left`…`right`. */
export function cellRect(anchor, head) {
  return {
    top: Math.min(anchor.r, head.r),
    bottom: Math.max(anchor.r, head.r),
    left: Math.min(anchor.c, head.c),
    right: Math.max(anchor.c, head.c),
  };
}

const rowOf = (model, r) => (r < 0 ? model.header : model.rows[r]);

/** The cells of a rectangle, row by row. */
export function cellsIn(model, rect) {
  const out = [];
  for (let r = rect.top; r <= rect.bottom; r++) out.push(rowOf(model, r).slice(rect.left, rect.right + 1));
  return out;
}

/** A rectangle of cells as Markdown rows; the header in it brings its delimiter row along. */
export function serializeCells(model, rect) {
  const cut = (list) => list.slice(rect.left, rect.right + 1);
  const body = model.rows.slice(Math.max(0, rect.top), rect.bottom + 1).map(cut);
  if (rect.top < 0) return tableLines(cut(model.header), cut(model.aligns), model.widths ? cut(model.widths) : null, body).join('\n');
  return body.map(rowSource).join('\n');
}

/** Empties the cells of a rectangle; false when they were empty already. */
export function clearCells(model, rect) {
  let changed = false;
  for (let r = rect.top; r <= rect.bottom; r++) {
    const row = rowOf(model, r);
    for (let c = rect.left; c <= rect.right; c++) {
      if (row[c] === '') continue;
      row[c] = '';
      changed = true;
    }
  }
  return changed;
}

// The inline tokens of a Markdown parser as what opens, closes and fills: a format is `key`
// with `nesting` 1 where it starts and -1 where it ends, everything else is content.
const pieces = (tokens) =>
  tokens
    .filter((t) => t.type !== 'text' || t.content)
    .map((t) => {
      if (t.type === 'html_inline') {
        const m = /^<(\/?)([a-z][\w-]*)[^>]*>$/i.exec(t.content.trim());
        if (!m || /\/>$/.test(t.content.trim()) || /^(br|img|hr|wbr|input)$/i.test(m[2])) return { key: 'html', nesting: 0 };
        return { key: 'html:' + m[2].toLowerCase(), nesting: m[1] ? -1 : 1 };
      }
      return { key: t.type.replace(/_(open|close)$/, ''), nesting: t.nesting, content: t.content };
    });

// The text of a cell without the format, when all of it has it as the parser reads it (`inline`
// gives the inline tokens of a text); null when it has not. The marks are the ones at the two
// ends of the text. Other formats may share those ends (`***both***`, `***first* second**` for
// bold), but marks that only happen to stand there do not count (`**a** and **b**`), and a
// format inside the marks of another one is not looked for.
function unmarked(text, before, after, inline) {
  if (text.length < before.length + after.length || !text.startsWith(before) || !text.endsWith(after)) return null;
  const inner = text.slice(before.length, text.length - after.length);
  const probe = pieces(inline(before + 'x' + after));
  const got = pieces(inline(text));
  const last = probe[probe.length - 1];
  if (probe.length > 1 && probe[0].nesting === 1 && last.nesting === -1 && probe[0].key === last.key) {
    // a format that opens and closes: one of those opening before any content has to be closed
    // only after all of it
    const { key } = last;
    for (let i = 0; i < got.length && got[i].nesting === 1; i++) {
      const j = got.length - 1 - i;
      if (got[i].key !== key || j <= i || got[j].key !== key || !got.slice(j).every((p) => p.nesting === -1)) continue;
      let depth = 0;
      let whole = true;
      for (let k = 0; k < j && whole; k++) {
        depth += got[k].nesting;
        if (k >= i && depth <= i) whole = false;
      }
      if (whole) return inner;
    }
    return null;
  }
  // a format that is one piece, like code: what is in it is its text, however many marks the
  // piece was written with (``a`b``)
  if (probe.length === 1 && probe[0].key !== 'text') {
    if (got.length !== 1 || got[0].key !== probe[0].key) return null;
    return typeof got[0].content === 'string' && got[0].content ? got[0].content : inner;
  }
  // marks the parser does not read: they are text
  return inner.includes(before) || inner.includes(after) ? null : inner;
}

/**
 * A format command on a rectangle of cells: the marks go around the text of every cell that
 * has text, or come off when all of those have them already. Empty cells stay empty, and so
 * does a cell the marks would not format (the parser, `inline`, is asked). Returns whether
 * anything changed.
 */
export function formatCells(model, rect, before, after, inline) {
  const cells = [];
  for (let r = rect.top; r <= rect.bottom; r++) {
    const row = rowOf(model, r);
    for (let c = rect.left; c <= rect.right; c++) {
      const text = String(row[c] ?? '').trim();
      if (text) cells.push({ row, c, text, bare: unmarked(text, before, after, inline) });
    }
  }
  const off = cells.length > 0 && cells.every((cell) => cell.bare !== null);
  let changed = false;
  for (const { row, c, text, bare } of cells) {
    if (off) row[c] = bare;
    else if (bare !== null) continue;
    else {
      // only what comes off again the same way goes on
      const next = before + text + after;
      if (unmarked(next, before, after, inline) === null) continue;
      row[c] = next;
    }
    changed = true;
  }
  return changed;
}

/**
 * Writes `cells` (rows of cell texts) over the table with their top left corner at `at`. The
 * table gets the rows and columns it lacks for them. With `fill`, a rectangle of selected cells,
 * the block starts at its corner and is repeated until it covers the rectangle. Returns the
 * rectangle written, null for none.
 */
export function pasteCells(model, at, cells, fill = null) {
  const rows = Array.isArray(cells) ? cells.filter(Array.isArray) : [];
  const start = fill ? { r: fill.top, c: fill.left } : at;
  const tall = rows.length;
  const wide = Math.max(0, ...rows.map((row) => row.length));
  if (!tall || !wide || start.r < -1 || start.c < 0) return null;
  const height = Math.max(tall, fill ? fill.bottom - fill.top + 1 : 0);
  const width = Math.max(wide, fill ? fill.right - fill.left + 1 : 0);
  while (model.header.length < start.c + width) {
    fitWidths(model, model.header.length, 1);
    model.header.push('');
    model.aligns.push('');
    for (const row of model.rows) row.push('');
  }
  while (model.rows.length < start.r + height) model.rows.push(new Array(model.header.length).fill(''));
  for (let i = 0; i < height; i++) {
    const row = rowOf(model, start.r + i);
    for (let j = 0; j < width; j++) row[start.c + j] = String(rows[i % tall][j % wide] ?? '');
  }
  return { top: start.r, bottom: start.r + height - 1, left: start.c, right: start.c + width - 1 };
}

/**
 * Puts whole columns into the table before column `at`. `cells` are their rows, the header row
 * first; a table with more rows than they have gets empty cells there, and rows it lacks are
 * left out. Returns how many columns went in.
 */
export function insertCols(model, at, cells, aligns = []) {
  const rows = Array.isArray(cells) ? cells.filter(Array.isArray) : [];
  const wide = Math.max(0, ...rows.map((row) => row.length));
  if (!wide || at < 0 || at > model.header.length) return 0;
  const line = (i) => Array.from({ length: wide }, (_, j) => String((rows[i] || [])[j] ?? ''));
  fitWidths(model, at, wide);
  model.header.splice(at, 0, ...line(0));
  model.aligns.splice(at, 0, ...Array.from({ length: wide }, (_, j) => (['left', 'center', 'right'].includes(aligns[j]) ? aligns[j] : '')));
  model.rows.forEach((row, i) => row.splice(at, 0, ...line(i + 1)));
  return wide;
}

// `list[from..to]` changes places with the item before it (`by` < 0) or after it.
function shift(list, from, to, by) {
  if (by < 0) list.splice(to, 0, list.splice(from - 1, 1)[0]);
  else list.splice(from, 0, list.splice(to + 1, 1)[0]);
}

/**
 * Moves body rows `from`…`to` one place up (`by` < 0) or down. The header row stays where it
 * is, and so does a row with nowhere to go. Returns whether the rows moved.
 */
export function moveRows(model, from, to, by) {
  if (!by || from < 0 || to < from || to >= model.rows.length) return false;
  if (by < 0 ? from < 1 : to > model.rows.length - 2) return false;
  shift(model.rows, from, to, by);
  return true;
}

/**
 * Moves columns `from`…`to` one place left (`by` < 0) or right, their header cells and
 * alignment with them. Returns whether the columns moved.
 */
export function moveCols(model, from, to, by) {
  const n = model.header.length;
  if (!by || from < 0 || to < from || to >= n) return false;
  if (by < 0 ? from < 1 : to > n - 2) return false;
  for (const list of [model.header, model.aligns, ...(model.widths ? [model.widths] : []), ...model.rows]) shift(list, from, to, by);
  return true;
}

// `list[from..to]` goes to stand before what is now item `at`. Returns where it begins then,
// or -1 when that is where it stands already.
function carry(list, from, to, at) {
  if (at >= from && at <= to + 1) return -1;
  const n = to - from + 1;
  const start = at > to ? at - n : at;
  list.splice(start, 0, ...list.splice(from, n));
  return start;
}

/**
 * Takes body rows `from`…`to` to stand before row `at` (the number of rows puts them last).
 * The header row is not among them. Returns the row they begin at then, or -1 when nothing moved.
 */
export function moveRowsTo(model, from, to, at) {
  if (from < 0 || to < from || to >= model.rows.length || at < 0 || at > model.rows.length) return -1;
  return carry(model.rows, from, to, at);
}

/**
 * Takes columns `from`…`to` to stand before column `at` (the number of columns puts them
 * last), their header cells and alignment with them. Returns the column they begin at then, or
 * -1 when nothing moved.
 */
export function moveColsTo(model, from, to, at) {
  const n = model.header.length;
  if (from < 0 || to < from || to >= n || at < 0 || at > n) return -1;
  let start = -1;
  for (const list of [model.header, model.aligns, ...(model.widths ? [model.widths] : []), ...model.rows]) start = carry(list, from, to, at);
  return start;
}

// A cell that reads as a number: digits with or without thousands separators, a decimal part,
// a sign, a currency sign before it or a percent sign after it.
const NUMBER = /^[-+]?[$¥€£]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$|^[-+]?[$¥€£]?\.\d+%?$/;

function numberOf(text) {
  if (!NUMBER.test(text)) return null;
  return Number(text.replace(/[,$¥€£%]/g, ''));
}

/**
 * Sorts the body rows by column `col`, ascending or with `desc` descending. Numbers compare as
 * numbers and come before text, text compares the way the reader's language orders it, and
 * empty cells go last either way. Rows that compare equal keep their order. `shown` gives the
 * text a cell is compared by (its text without the Markdown marks, say). Returns where each
 * row came from, or null when the rows were in that order already.
 */
export function sortRows(model, col, desc = false, shown = (text) => text) {
  if (col < 0 || col >= model.header.length) return null;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const keys = model.rows.map((row, i) => {
    const text = String(shown(String(row[col] ?? '')) ?? '').trim();
    return { i, text, number: numberOf(text) };
  });
  const rank = (k) => (k.text === '' ? 2 : k.number === null ? 1 : 0);
  keys.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b); // not turned round by `desc`: empty stays last
    let d = 0;
    if (rank(a) === 0) d = a.number - b.number;
    else if (rank(a) === 1) d = collator.compare(a.text, b.text);
    return (desc ? -d : d) || a.i - b.i;
  });
  const order = keys.map((k) => k.i);
  if (order.every((from, i) => from === i)) return null;
  model.rows = order.map((from) => model.rows[from]);
  return order;
}

const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const PIPE_ROW = /^\s*\|.*\|\s*$/;

/**
 * Tab-separated text as rows of cells, the way spreadsheets write it: a cell holding a line
 * break or a tab is in double quotes, with a quote in it doubled. A line break in a cell comes
 * out as `<br>`.
 */
function splitTabbed(text) {
  const rows = [[]];
  let i = 0;
  for (;;) {
    let cell = '';
    if (text[i] === '"') {
      let j = i + 1;
      let quoted = '';
      let closed = false;
      while (j < text.length && !closed) {
        if (text[j] !== '"') quoted += text[j++];
        else if (text[j + 1] === '"') {
          quoted += '"';
          j += 2;
        } else {
          closed = true;
          j++;
        }
      }
      // quotes that do not wrap the whole cell are just text
      if (closed && (j >= text.length || text[j] === '\t' || text[j] === '\n')) {
        cell = quoted.trim().replace(/\s*\n\s*/g, '<br>');
        i = j;
      }
    }
    while (i < text.length && text[i] !== '\t' && text[i] !== '\n') cell += text[i++];
    rows[rows.length - 1].push(cell.trim());
    if (i >= text.length) return rows;
    if (text[i] === '\n') rows.push([]);
    i++;
  }
}

/**
 * Text from the clipboard as rows of cells, when it is a table: lines of tab-separated cells, as
 * spreadsheets copy them, or the rows of a Markdown table. Null for any other text.
 */
export function parseCellsText(text) {
  const source = String(text || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (source.includes('\t')) return splitTabbed(source);
  const rows = source.split('\n').filter((line) => line.trim());
  if (!rows.length || !rows.every((line) => PIPE_ROW.test(line) && line.trim().length > 1)) return null;
  // the delimiter row is the one under the header; a row of dashes further down is data
  return rows.filter((line, n) => n !== 1 || !DELIMITER_ROW.test(line)).map(splitTableRow);
}

/**
 * The cell holding the source range `from`…`to` (offsets into `source`), as
 * `{ r, c, start, end }`: r is -1 for the header, start/end are offsets in the cell's text. A
 * range running past its first cell is cut at that cell's end; the delimiter row has no cells, so
 * it leads to the header.
 */
export function locateTableRange(source, from, to = from) {
  const lines = source.split('\n');
  let index = -1; // of the line among the non-blank ones, as in parseTable
  let base = 0;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (line.trim()) index++;
    if (from > base + line.length && n < lines.length - 1) {
      base += line.length + 1;
      continue;
    }
    const cells = scanRow(line);
    const at = cells.findIndex((cell) => from - base <= cell.end);
    const c = at < 0 ? cells.length - 1 : at;
    if (index === 1) return { r: -1, c, start: 0, end: 0 };
    const { text, map } = cells[c];
    const offset = (hit) => {
      const i = map.findIndex(hit);
      return i < 0 ? text.length : i;
    };
    // `\|` is one character of the text, so a range starting or ending inside it takes all of it
    const last = (m) => (line[m] === '\\' && line[m + 1] === '|' ? m + 1 : m);
    const start = offset((m) => last(m) >= from - base);
    const end = to > from ? Math.max(start, offset((m) => m >= to - base)) : start;
    return { r: index < 1 ? -1 : index - 2, c, start, end };
  }
  return { r: -1, c: 0, start: 0, end: 0 };
}
