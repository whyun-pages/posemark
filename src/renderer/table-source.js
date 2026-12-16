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
  return { header: pad(header), aligns: pad(aligns), rows: rows.map(pad) };
}

const escapeCell = (c) => c.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
const rowSource = (cells) => '| ' + cells.map(escapeCell).join(' | ') + ' |';

function delimiterSource(aligns) {
  const delim = aligns.map((a) =>
    a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---',
  );
  return '| ' + delim.join(' | ') + ' |';
}

export function serializeTable(model) {
  return [rowSource(model.header), delimiterSource(model.aligns), ...model.rows.map(rowSource)].join('\n');
}

/** Rows `from`…`to` as Markdown. Row -1 is the header, which brings its delimiter row along. */
export function serializeRows(model, from, to) {
  const out = [];
  if (from < 0) out.push(rowSource(model.header), delimiterSource(model.aligns));
  for (let r = Math.max(0, from); r <= to; r++) out.push(rowSource(model.rows[r]));
  return out.join('\n');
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
