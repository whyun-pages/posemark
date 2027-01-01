import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitTableRow,
  parseTable,
  serializeTable,
  serializeRows,
  locateTableRange,
  cellRect,
  cellsIn,
  serializeCells,
  clearCells,
  pasteCells,
  insertCols,
  moveRows,
  moveCols,
  moveRowsTo,
  moveColsTo,
  tableWidths,
  sortRows,
  formatCells,
  parseCellsText,
} from '../src/renderer/table-source.js';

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

test('two cells span a rectangle whichever way they are given', () => {
  assert.deepEqual(cellRect({ r: 2, c: 3 }, { r: 0, c: 1 }), { top: 0, bottom: 2, left: 1, right: 3 });
  assert.deepEqual(cellRect({ r: 0, c: 1 }, { r: 2, c: 3 }), { top: 0, bottom: 2, left: 1, right: 3 });
  assert.deepEqual(cellRect({ r: 1, c: 1 }, { r: 1, c: 1 }), { top: 1, bottom: 1, left: 1, right: 1 });
  assert.deepEqual(cellRect({ r: 1, c: 0 }, { r: -1, c: 2 }), { top: -1, bottom: 1, left: 0, right: 2 });
});

test('a rectangle of cells is written as Markdown rows', () => {
  const model = parseTable('| a | b | c |\n| :-- | --- | --: |\n| 1 | x\\|y | **z** |\n| 3 | 4<br>5 | 6 |');
  assert.equal(serializeCells(model, { top: 0, bottom: 1, left: 1, right: 2 }), '| x\\|y | **z** |\n| 4<br>5 | 6 |');
  assert.equal(serializeCells(model, { top: 1, bottom: 1, left: 0, right: 0 }), '| 3 |');
  // the header takes the delimiter of its own columns with it
  assert.equal(serializeCells(model, { top: -1, bottom: 0, left: 1, right: 2 }), '| b | c |\n| --- | ---: |\n| x\\|y | **z** |');
  assert.equal(serializeCells(model, { top: -1, bottom: 1, left: 0, right: 2 }), serializeTable(model));
  assert.deepEqual(cellsIn(model, { top: -1, bottom: 0, left: 1, right: 2 }), [['b', 'c'], ['x|y', '**z**']]);
});

test('clearing a rectangle empties its cells only', () => {
  const model = parseTable('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |');
  assert.equal(clearCells(model, { top: -1, bottom: 0, left: 1, right: 1 }), true);
  assert.equal(serializeTable(model), '| a |  |\n| --- | --- |\n| 1 |  |\n| 3 | 4 |');
  assert.equal(clearCells(model, { top: -1, bottom: 0, left: 1, right: 1 }), false);
});

test('whole columns go in before a column, fitted to the rows of the table', () => {
  const source = '| a | b |\n| --- | :---: |\n| 1 | 2 |\n| 3 | 4 |';
  let model = parseTable(source);
  assert.equal(insertCols(model, 1, [['x', 'y'], ['p', 'q'], ['r', 's']], ['right', 'bogus']), 2);
  assert.equal(serializeTable(model), '| a | x | y | b |\n| --- | ---: | --- | :---: |\n| 1 | p | q | 2 |\n| 3 | r | s | 4 |');
  // fewer rows than the table leave empty cells, more are left out; at the end is allowed
  model = parseTable(source);
  assert.equal(insertCols(model, 2, [['x'], ['p']]), 1);
  assert.equal(serializeTable(model), '| a | b | x |\n| --- | :---: | --- |\n| 1 | 2 | p |\n| 3 | 4 |  |');
  model = parseTable(source);
  assert.equal(insertCols(model, 0, [['x'], ['p'], ['q'], ['gone']]), 1);
  assert.equal(serializeTable(model), '| x | a | b |\n| --- | --- | :---: |\n| p | 1 | 2 |\n| q | 3 | 4 |');
  model = parseTable(source);
  assert.equal(insertCols(model, 3, [['x']]), 0);
  assert.equal(insertCols(model, 0, []), 0);
  assert.equal(insertCols(model, 0, 'nope'), 0);
  assert.equal(serializeTable(model), source);
});

test('rows and columns move one place over, and stay when there is nowhere to go', () => {
  const source = '| a | b | c |\n| --- | :---: | ---: |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |';
  const body = (model) => model.rows.map((row) => row.join('')).join(' ');
  let model = parseTable(source);
  assert.equal(moveRows(model, 1, 1, -1), true);
  assert.equal(body(model), '456 123 789');
  assert.equal(moveRows(model, 0, 0, -1), false); // the first row does not change places with the header
  assert.equal(moveRows(model, 0, 1, 1), true); // two rows go past the one below them
  assert.equal(body(model), '789 456 123');
  assert.equal(moveRows(model, 1, 2, 1), false);
  assert.equal(moveRows(model, -1, 0, 1), false); // nor does the header move
  assert.equal(moveRows(model, 0, 3, -1), false);
  assert.equal(moveRows(model, 1, 1, 0), false);
  assert.equal(body(model), '789 456 123');
  assert.deepEqual(model.header, ['a', 'b', 'c']);

  model = parseTable(source);
  assert.equal(moveCols(model, 1, 1, 1), true); // the alignment goes with its column
  assert.equal(serializeTable(model), '| a | c | b |\n| --- | ---: | :---: |\n| 1 | 3 | 2 |\n| 4 | 6 | 5 |\n| 7 | 9 | 8 |');
  assert.equal(moveCols(model, 1, 2, -1), true);
  assert.equal(serializeTable(model), '| c | b | a |\n| ---: | :---: | --- |\n| 3 | 2 | 1 |\n| 6 | 5 | 4 |\n| 9 | 8 | 7 |');
  assert.equal(moveCols(model, 0, 1, -1), false);
  assert.equal(moveCols(model, 2, 2, 1), false);
  assert.equal(moveCols(model, 0, 2, 1), false);
  assert.equal(serializeTable(model), '| c | b | a |\n| ---: | :---: | --- |\n| 3 | 2 | 1 |\n| 6 | 5 | 4 |\n| 9 | 8 | 7 |');
});

test('rows and columns go to stand before another one', () => {
  const source = '| a | b | c |\n| --- | :---: | ---: |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n| x | y | z |';
  const body = (model) => model.rows.map((row) => row.join('')).join(' ');
  let model = parseTable(source);
  assert.equal(moveRowsTo(model, 0, 0, 3), 2); // down past two rows
  assert.equal(body(model), '456 789 123 xyz');
  assert.equal(moveRowsTo(model, 2, 3, 0), 0); // two rows to the top
  assert.equal(body(model), '123 xyz 456 789');
  assert.equal(moveRowsTo(model, 0, 1, 4), 2); // and to the end
  assert.equal(body(model), '456 789 123 xyz');
  for (const at of [1, 2, 3]) assert.equal(moveRowsTo(model, 1, 2, at), -1); // where they are
  assert.equal(moveRowsTo(model, -1, 0, 3), -1); // the header row does not move
  assert.equal(moveRowsTo(model, 0, 0, 5), -1);
  assert.equal(moveRowsTo(model, 0, 4, 0), -1);
  assert.equal(body(model), '456 789 123 xyz');

  model = parseTable(source);
  assert.equal(moveColsTo(model, 0, 0, 3), 2);
  assert.equal(serializeTable(model), '| b | c | a |\n| :---: | ---: | --- |\n| 2 | 3 | 1 |\n| 5 | 6 | 4 |\n| 8 | 9 | 7 |\n| y | z | x |');
  assert.equal(moveColsTo(model, 1, 2, 0), 0);
  assert.equal(serializeTable(model), '| c | a | b |\n| ---: | --- | :---: |\n| 3 | 1 | 2 |\n| 6 | 4 | 5 |\n| 9 | 7 | 8 |\n| z | x | y |');
  assert.equal(moveColsTo(model, 1, 1, 2), -1);
  assert.equal(moveColsTo(model, 0, 0, 4), -1);
});

test('the dashes of the delimiter row give column widths, unless the table is only drawn that way', async () => {
  const lines = (source) => source.split('\n');
  assert.equal(tableWidths(lines('| a | b |\n| --- | --- |\n| 1 | 2 |')), null);
  assert.equal(tableWidths(lines('| a | b |\n| :--- | ---: |\n| 1 | 2 |')), null); // colons are not width
  assert.deepEqual(tableWidths(lines('| a | b |\n| ---------- | :--------------------: |\n| 1 | 2 |')), [10, 20]);
  assert.deepEqual(tableWidths(lines('a | b\n-----|---\n1 | 2')), [5, 3]);
  // pipes under each other: the dashes follow the text, as a formatter leaves them
  assert.equal(tableWidths(lines('| name   | n   |\n| ------ | --- |\n| pear   | 10  |')), null);
  assert.equal(tableWidths(lines('| 名称 | n   |\n| ---- | --- |\n| 梨   | 10  |')), null);
  // but one row out of line is enough to read the dashes
  assert.deepEqual(tableWidths(lines('| name   | n   |\n| ------ | --- |\n| pear | 10 |')), [6, 3]);

  // a model keeps its widths through writing and reading
  const source = '| a | b | c |\n| ---------- | :--------------------: | -----: |\n| 1 | 2 | 3 |';
  let model = parseTable(source);
  assert.deepEqual(model.widths, [10, 20, 5]);
  assert.equal(serializeTable(model), source);
  assert.equal(parseTable('| a | b |\n| --- | --- |\n| 1 | 2 |').widths, null);
  // the columns take their widths with them, and a new one gets the mean
  moveColsTo(model, 0, 0, 3);
  assert.deepEqual(model.widths, [20, 5, 10]);
  moveCols(model, 2, 2, -1);
  assert.deepEqual(model.widths, [20, 10, 5]);
  insertCols(model, 1, [['x'], ['y']]);
  assert.deepEqual(model.widths, [20, 12, 10, 5]);
  assert.equal(serializeTable(model).split('\n')[1], `| :${'-'.repeat(20)}: | ${'-'.repeat(12)} | ${'-'.repeat(10)} | ${'-'.repeat(5)}: |`);
  // copied rows and cells that take the header along take the widths of their columns too
  assert.equal(serializeRows(model, -1, 0), serializeTable({ ...model, rows: model.rows.slice(0, 1) }));
  assert.deepEqual(parseTable(serializeRows(model, -1, model.rows.length - 1)).widths, model.widths);
  assert.deepEqual(parseTable(serializeCells(model, { top: -1, bottom: 0, left: 1, right: 2 })).widths, model.widths.slice(1, 3));
  assert.doesNotMatch(serializeCells(model, { top: 0, bottom: 0, left: 0, right: 1 }), /---/);
  // widths that would put the pipes under each other are written one dash off, so they read back
  model = parseTable('| abcd | efgh |\n| --- | --- |\n| ijkl | mnop |');
  model.widths = [4, 4];
  const written = serializeTable(model);
  assert.equal(written.split('\n')[1], '| ---- | ----- |');
  assert.deepEqual(parseTable(written).widths, [4, 5]);

  // rendered: the table as wide as the sum, the header cells sharing it
  const { mdit } = await import('../src/renderer/markdown.js');
  const html = mdit.render(source);
  assert.match(html, /<table style="width:35%;table-layout:fixed;overflow-wrap:anywhere">/);
  assert.match(html, /<th style="width:28\.57%">a<\/th>/);
  assert.match(html, /<th style="text-align:center;width:57\.14%">b<\/th>/);
  assert.doesNotMatch(mdit.render('| a | b |\n| --- | --- |\n| 1 | 2 |'), /width/);
  // more than the text width fills it in proportion; a quoted table reads the same
  assert.match(mdit.render(`| a | b |\n| ${'-'.repeat(90)} | ${'-'.repeat(30)} |\n| 1 | 2 |`), /<table style="width:100%;[^"]*">\s*<thead>\s*<tr>\s*<th style="width:75%">/);
  assert.match(mdit.render('> | a | b |\n> | ---------- | --- |\n> | 1 | 2 |'), /<table style="width:13%;/);
  // and in a list item, where the mark of the item stands before the header only
  assert.doesNotMatch(mdit.render('- | name   | n   |\n  | ------ | --- |\n  | pear   | 10  |'), /width/);
  assert.doesNotMatch(mdit.render('1. > | name   | n   |\n   > | ------ | --- |\n   > | pear   | 10  |'), /width/);
  assert.match(mdit.render('- | a | b |\n  | ---------- | --- |\n  | 1 | 2 |'), /<table style="width:13%;/);
});

test('rows sort by a column: numbers as numbers, empty cells last, equal rows in their order', () => {
  const table = (...cells) => parseTable(`| k | n |\n| --- | --- |\n${cells.map((cell, i) => `| ${cell} | r${i} |`).join('\n')}`);
  const col = (model, c = 0) => model.rows.map((row) => row[c]).join(' ');
  let model = table('10', '9', '100', '-2.5', '1,200');
  assert.deepEqual(sortRows(model, 0), [3, 1, 0, 2, 4]);
  assert.equal(col(model), '-2.5 9 10 100 1,200');
  assert.equal(col(model, 1), 'r3 r1 r0 r2 r4'); // whole rows move
  assert.equal(sortRows(model, 0), null); // already in order
  assert.ok(sortRows(model, 0, true));
  assert.equal(col(model), '1,200 100 10 9 -2.5');
  assert.deepEqual(model.header, ['k', 'n']);

  // numbers before text, empty cells last in both directions
  model = table('pear', '', '3', 'Apple', '20%', 'apple');
  sortRows(model, 0);
  assert.equal(model.rows.map((row) => row[0] || '-').join(' '), '3 20% Apple apple pear -');
  sortRows(model, 0, true);
  assert.equal(model.rows.map((row) => row[0] || '-').join(' '), '20% 3 pear Apple apple -');
  // text with digits in it reads the digits as a number
  model = table('item 10', 'item 9', 'item 1');
  sortRows(model, 0);
  assert.equal(col(model), 'item 1 item 9 item 10');
  // equal keys keep their order, descending too
  model = table('b', 'a', 'b', 'a');
  sortRows(model, 0);
  assert.equal(col(model, 1), 'r1 r3 r0 r2');
  model = table('b', 'a', 'b', 'a');
  sortRows(model, 0, true);
  assert.equal(col(model, 1), 'r0 r2 r1 r3');
  // compared by what `shown` makes of the cell
  model = table('**b**', '*a*', 'c');
  sortRows(model, 0, false, (text) => text.replace(/\*/g, ''));
  assert.equal(col(model), '*a* **b** c');
  assert.equal(sortRows(model, 5), null);
  assert.equal(sortRows(model, -1), null);
});

test('a format command marks every selected cell that has text, and takes the marks off again', async () => {
  const { mdit } = await import('../src/renderer/markdown.js');
  const inline = (text) => (mdit.parseInline(text, {})[0] || {}).children || [];
  const format = (model, rect, before, after = before) => formatCells(model, rect, before, after, inline);
  // one cell through a list of commands
  const cell = (text, ...marks) => {
    const model = parseTable(`| ${text} |\n| --- |\n| x |`);
    for (const mark of marks) format(model, { top: -1, bottom: -1, left: 0, right: 0 }, ...[].concat(mark));
    return model.header[0];
  };
  const source = '| a | b |\n| --- | --- |\n| 1 |  |\n| **3** | 「她」 |';
  const model = parseTable(source);
  assert.equal(format(model, { top: -1, bottom: 1, left: 0, right: 1 }, '**'), true);
  // the empty cell stays empty, the bold one is left
  assert.equal(serializeTable(model), '| **a** | **b** |\n| --- | --- |\n| **1** |  |\n| **3** | **「她」** |');
  // all of them are bold now: the marks come off
  assert.equal(format(model, { top: -1, bottom: 1, left: 0, right: 1 }, '**'), true);
  assert.equal(serializeTable(model), '| a | b |\n| --- | --- |\n| 1 |  |\n| 3 | 「她」 |');
  assert.equal(format(model, { top: 0, bottom: 0, left: 1, right: 1 }, '**'), false); // nothing but an empty cell

  // each format comes off on its own, whatever else is around the same text
  assert.equal(cell('**x**', '*'), '***x***');
  assert.equal(cell('**x**', '*', '*'), '**x**');
  assert.equal(cell('*y*', '**', '*'), '**y**');
  assert.equal(cell('*y*', '**', '**'), '*y*');
  assert.equal(cell('x', ['<u>', '</u>']), '<u>x</u>');
  assert.equal(cell('x', ['<u>', '</u>'], ['<u>', '</u>']), 'x');
  // a format inside the marks of another is not looked for: the command goes around all of it,
  // and comes off again
  assert.equal(cell('x', '~~', '**', '~~'), '~~**~~x~~**~~');
  assert.equal(cell('x', '~~', '**', '~~', '~~'), '**~~x~~**');
  // what highlight holds is shown as it is written, so its asterisks are text and stay
  for (const text of ['==**x**==', '^**x**^']) {
    assert.ok(cell(text, '**').includes(text), text);
    assert.equal(cell(text, '**', '**'), text);
  }
  // code written with more marks than one loses all of them
  assert.equal(cell('``a`b``', '`'), 'a`b');
  assert.equal(cell('a`b', '`'), 'a`b');
  assert.equal(cell('*c2*', '`'), '`*c2*`');
  assert.equal(cell('*c2*', '`', '`'), '*c2*');
  // a format on part of the text is not the format of the cell
  assert.equal(cell('*first* second', '**'), '***first* second**');
  assert.equal(cell('*first* second', '**', '**'), '*first* second');
  assert.equal(cell('first *second*', '**', '**'), 'first *second*');
  assert.equal(cell('**a** and **b**', '**', '**'), '**a** and **b**');
  assert.equal(cell('**a**b**c**', '**', '**'), '**a**b**c**');
  assert.equal(cell('one<br>two', '**'), '**one<br>two**');
  assert.equal(cell('one<br>two', '**', '**'), 'one<br>two');
});

test('pasted cells overwrite from their corner, and the table grows to hold them', () => {
  const source = '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |';
  let model = parseTable(source);
  assert.deepEqual(pasteCells(model, { r: 0, c: 1 }, [['x', 'y'], ['z']]), { top: 0, bottom: 1, left: 1, right: 2 });
  assert.equal(serializeTable(model), '| a | b | c |\n| --- | --- | --- |\n| 1 | x | y |\n| 4 | z |  |');
  // too wide and too tall: the table grows by a column and a row
  model = parseTable(source);
  assert.deepEqual(pasteCells(model, { r: 1, c: 2 }, [['x', 'y'], ['z', 'w']]), { top: 1, bottom: 2, left: 2, right: 3 });
  assert.equal(serializeTable(model), '| a | b | c |  |\n| --- | --- | --- | --- |\n| 1 | 2 | 3 |  |\n| 4 | 5 | x | y |\n|  |  | z | w |');
  // into the header
  model = parseTable(source);
  assert.deepEqual(pasteCells(model, { r: -1, c: 0 }, [['h'], ['i']]), { top: -1, bottom: 0, left: 0, right: 0 });
  assert.equal(serializeTable(model), '| h | b | c |\n| --- | --- | --- |\n| i | 2 | 3 |\n| 4 | 5 | 6 |');
  model = parseTable(source);
  assert.equal(pasteCells(model, { r: 0, c: 0 }, []), null);
  assert.equal(pasteCells(model, { r: 0, c: 0 }, 'nope'), null);
  assert.equal(serializeTable(model), source);
});

test('a block pasted on a larger selection is repeated to fill it', () => {
  const source = '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |';
  let model = parseTable(source);
  // one cell over a rectangle
  assert.deepEqual(pasteCells(model, null, [['x']], { top: 0, bottom: 1, left: 1, right: 2 }), { top: 0, bottom: 1, left: 1, right: 2 });
  assert.equal(serializeTable(model), '| a | b | c |\n| --- | --- | --- |\n| 1 | x | x |\n| 4 | x | x |\n| 7 | 8 | 9 |');
  // two cells side by side, down three rows and on into a third column
  model = parseTable(source);
  assert.deepEqual(pasteCells(model, null, [['x', 'y']], { top: 0, bottom: 2, left: 0, right: 2 }), { top: 0, bottom: 2, left: 0, right: 2 });
  assert.equal(serializeTable(model), '| a | b | c |\n| --- | --- | --- |\n| x | y | x |\n| x | y | x |\n| x | y | x |');
  // a block larger than the selection goes in whole, from the selection's corner
  model = parseTable(source);
  assert.deepEqual(pasteCells(model, null, [['x', 'y'], ['z', 'w']], { top: 2, bottom: 2, left: 1, right: 1 }), { top: 2, bottom: 3, left: 1, right: 2 });
  assert.equal(serializeTable(model), '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | x | y |\n|  | z | w |');
});

test('clipboard text that is a table becomes rows of cells', () => {
  // a spreadsheet: tabs between cells, a line break after the last row
  assert.deepEqual(parseCellsText('a\tb\r\n1\t2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCellsText('a\t\tc\n\t2'), [['a', '', 'c'], ['', '2']]);
  // Markdown rows; the delimiter row is not a row of cells
  assert.deepEqual(parseCellsText('| a | b\\|c |\n| --- | :-: |\n| 1 | 2 |'), [['a', 'b|c'], ['1', '2']]);
  assert.deepEqual(parseCellsText('| a | b |'), [['a', 'b']]);
  assert.equal(parseCellsText('just a line'), null);
  assert.equal(parseCellsText('a | b'), null);
  assert.equal(parseCellsText('| a | b |\nand text'), null);
  assert.equal(parseCellsText(''), null);
  // only the row under the header is the delimiter row: dashes further down are data
  assert.deepEqual(parseCellsText('| a | b |\n| --- | --- |\n| - | - |\n| 1 | 2 |'), [['a', 'b'], ['-', '-'], ['1', '2']]);
  assert.deepEqual(parseCellsText('| a | b |\n| 1 | 2 |\n| --- | --- |'), [['a', 'b'], ['1', '2'], ['---', '---']]);
});

test('a quoted spreadsheet cell keeps its line breaks, tabs and quotes', () => {
  assert.deepEqual(parseCellsText('"first\nsecond"\t42\r\nnext\t7\r\n'), [['first<br>second', '42'], ['next', '7']]);
  assert.deepEqual(parseCellsText('a\t"say ""hi"""\n"x\ty"\tb'), [['a', 'say "hi"'], ['x\ty', 'b']]);
  // quotes that do not wrap the whole cell, or never close, are text
  assert.deepEqual(parseCellsText('"a" b\tc'), [['"a" b', 'c']]);
  assert.deepEqual(parseCellsText('"open\tc\nd\te'), [['"open', 'c'], ['d', 'e']]);
  assert.deepEqual(parseCellsText('a\t\n\tb'), [['a', ''], ['', 'b']]);
});
