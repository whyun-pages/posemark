import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTableRow, parseTable, serializeTable, serializeRows, locateTableRange } from '../src/renderer/table-source.js';

// The cell holding `needle` in `source`, with the text its start/end offsets cover.
function find(source, needle, nth = 0) {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = source.indexOf(needle, at + 1);
  const { r, c, start, end } = locateTableRange(source, at, at + needle.length);
  const model = parseTable(source);
  return { r, c, text: (r < 0 ? model.header : model.rows[r])[c].slice(start, end) };
}

test('table rows split into trimmed, unescaped cells', () => {
  assert.deepEqual(splitTableRow('| a | b\\|c |  |'), ['a', 'b|c', '']);
  assert.deepEqual(splitTableRow('  a | b'), ['a', 'b']);
  assert.deepEqual(splitTableRow('| a | b\\|'), ['a', 'b|']);
  assert.deepEqual(splitTableRow('|'), ['']);
  assert.deepEqual(splitTableRow('||'), ['']);
});

test('a source range leads to its cell', () => {
  const source = '| head | two |\n| --- | :-: |\n| one | fox |\n| **fox** x | end |';
  assert.deepEqual(find(source, 'two'), { r: -1, c: 1, text: 'two' });
  assert.deepEqual(find(source, 'fox'), { r: 0, c: 1, text: 'fox' });
  assert.deepEqual(find(source, 'fox', 1), { r: 1, c: 0, text: 'fox' });
  assert.deepEqual(find(source, 'end'), { r: 1, c: 1, text: 'end' });
});

test('escaped pipes, padding and missing outer pipes keep the offsets right', () => {
  assert.deepEqual(find('| a |\n| --- |\n|    x\\|y fox   |', 'fox'), { r: 0, c: 0, text: 'fox' });
  assert.deepEqual(find('| a |\n| --- |\n| x\\|y |', 'x\\|y'), { r: 0, c: 0, text: 'x|y' });
  assert.deepEqual(find('a | b\n--- | ---\n1 | fox', 'fox'), { r: 0, c: 1, text: 'fox' });
});

test('a match starting or ending inside an escaped pipe takes the whole pipe', () => {
  const source = '| a |\n| --- |\n| x\\|y |';
  assert.deepEqual(find(source, '|y'), { r: 0, c: 0, text: '|y' });
  assert.deepEqual(find(source, '\\|'), { r: 0, c: 0, text: '|' });
  assert.deepEqual(find(source, '\\'), { r: 0, c: 0, text: '|' });
  assert.deepEqual(find(source, 'x\\'), { r: 0, c: 0, text: 'x|' });
  assert.deepEqual(find(source, 'x'), { r: 0, c: 0, text: 'x' });
  const pipe = source.indexOf('\\|') + 1;
  assert.deepEqual(locateTableRange(source, pipe, pipe + 1), { r: 0, c: 0, start: 1, end: 2 });
  // a bare caret there selects nothing
  assert.deepEqual(locateTableRange(source, pipe), { r: 0, c: 0, start: 1, end: 1 });
});

test('positions outside a cell text still lead somewhere sensible', () => {
  const source = '| a | b |\n| --- | --- |\n| 1 | 2 |';
  assert.deepEqual(locateTableRange(source, 0), { r: -1, c: 0, start: 0, end: 0 });
  assert.deepEqual(locateTableRange(source, source.length), { r: 0, c: 1, start: 1, end: 1 });
  assert.deepEqual(locateTableRange(source, source.indexOf('---')), { r: -1, c: 0, start: 0, end: 0 });
  // a match reaching into the next cell is cut at the end of the first
  const from = source.indexOf('1 | 2');
  assert.deepEqual(locateTableRange(source, from, from + 5), { r: 0, c: 0, start: 0, end: 1 });
});

test('rows are written as Markdown, the header with its delimiter row', () => {
  const model = parseTable('| a | b |\n| :-- | --- |\n| 1 | x\\|y |\n| 3 | 4 |');
  assert.equal(serializeRows(model, 0, 0), '| 1 | x\\|y |');
  assert.equal(serializeRows(model, 0, 1), '| 1 | x\\|y |\n| 3 | 4 |');
  assert.equal(serializeRows(model, -1, -1), '| a | b |\n| :--- | --- |');
  assert.equal(serializeRows(model, -1, 1), serializeTable(model));
});
