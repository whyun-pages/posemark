// Interaction tests for everyday writing in the editor: the real app (own profile, so a running
// Posemark is left alone) gets real keyboard, mouse and clipboard events, and each case compares
// the document and caret afterwards.
//
//   pnpm test:interaction            all cases
//   pnpm test:interaction -- list    only cases whose id or area contains "list"
//
// In the case docs, ‸ marks the caret and ⟦ … ⟧ a selection (anchor at ⟦, head at ⟧).
// A case with `known` documents a bug that is not fixed yet: it is reported, but does not fail
// the run; once it passes, the run fails so the marker gets removed.
'use strict';
const { app, BrowserWindow, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const work = path.join(root, 'tmp', `editor-interaction-${process.pid}`);
fs.mkdirSync(path.join(work, 'profile'), { recursive: true });
const docPath = path.join(work, 'notes.md');
fs.writeFileSync(docPath, '');
// a picture far larger than the editor column, for the full-size image view
fs.writeFileSync(path.join(work, 'big.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600" viewBox="0 0 2400 1600"><rect width="2400" height="1600" fill="#cde"/><text x="20" y="40" font-size="24">small print</text></svg>');
// a real raster picture (the crash below needs one; an SVG does not trigger it)
fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(work, 'pic.png'));
app.setPath('userData', path.join(work, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');

// the filter is ours; take it out so the app does not try to open it as a file
const filter = process.argv.slice(2).find((a) => !a.startsWith('-') && !/\.(c?js|md)$/i.test(a) && a !== '.');
process.argv = process.argv.filter((a) => a !== filter && a !== '--');
process.argv.push(docPath); // the app opens it like a file given on the command line

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CARET = '‸';
const SEL_START = '⟦';
const SEL_END = '⟧';

// ---------------------------------------------------------------------------
// cases
// ---------------------------------------------------------------------------
const NAV_DOC = [
  '# Notes',
  '',
  'First paragraph with **bold** and `code`.',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '![missing](nowhere.png)',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> B',
  '```',
  '',
  '---',
  '',
  '- one',
  '- two',
  '',
  'Last line.',
].join('\n');

const ROWS_DOC = '| h0 | h1 |\n| --- | --- |\n| r0c0 | r0c1 |\n| r1c0 | r1c1 |\n| r2c0 | r2c1 |\n| a\\|b fox | **r3** |';

const CELLS_DOC = '| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a2 |\n| b0 | b1 | b2 |\n| c0 | c1 | c2 |';

const same = (actual, expected) => ({ ok: JSON.stringify(actual) === JSON.stringify(expected), actual: JSON.stringify(actual), expected: JSON.stringify(expected) });

const SELECT_ALL_DOC = [
  '# Notes',
  '',
  'Opening words.',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  `Closing words.${CARET}`,
].join('\n');

const cases = [
  // lists ------------------------------------------------------------------
  { id: 'list-enter-bullet', area: 'list', name: 'Enter continues a bullet list', doc: '- apple‸', steps: [['key', 'Enter']], expect: '- apple\n- ‸' },
  {
    id: 'list-enter-empty-ends',
    area: 'list',
    name: 'Enter on an empty last item ends the list (text typed next is a new paragraph)',
    doc: '- apple\n- ‸',
    steps: [['key', 'Enter'], ['type', 'after']],
    expect: '- apple\n\nafter‸',
  },
  { id: 'list-enter-empty-ordered', area: 'list', name: 'Enter on an empty last ordered item ends the list', doc: '1. one\n2. ‸', steps: [['key', 'Enter']], expect: '1. one\n\n‸' },
  { id: 'list-enter-empty-nested', area: 'list', name: 'Enter on an empty nested item lifts it one level', doc: '- a\n  - ‸', steps: [['key', 'Enter']], expect: '- a\n- ‸' },
  { id: 'list-enter-number-paragraph', area: 'list', name: 'Enter after a line that is only "2020." (paragraph text, not a list) keeps it', doc: 'Intro\n2020.‸', steps: [['key', 'Enter']], expect: 'Intro\n2020.\n‸' },
  { id: 'list-enter-setext', area: 'list', name: 'Enter after a setext heading underline "-" keeps it', doc: 'Title\n-‸', steps: [['key', 'Enter']], expect: 'Title\n-\n‸' },
  { id: 'list-enter-lazy-line', area: 'list', name: 'Enter after "1." continuing an item\u2019s paragraph keeps it', doc: '- a\n1.‸', steps: [['key', 'Enter']], check: (t) => t.doc.startsWith('- a\n1.'), expected: 'the "1." line is kept' },
  { id: 'list-enter-ordered', area: 'list', name: 'Enter continues an ordered list', doc: '1. one‸', steps: [['key', 'Enter']], expect: '1. one\n2. ‸' },
  { id: 'list-enter-renumber', area: 'list', name: 'Enter in the middle of an ordered list renumbers the rest', doc: '1. one‸\n2. two', steps: [['key', 'Enter']], expect: '1. one\n2. ‸\n3. two' },
  { id: 'list-enter-task', area: 'list', name: 'Enter continues a task list with an unchecked box', doc: '- [x] done‸', steps: [['key', 'Enter']], expect: '- [x] done\n- [ ] ‸' },
  { id: 'list-enter-split', area: 'list', name: 'Enter in the middle of an item splits it', doc: '- ab‸cd', steps: [['key', 'Enter']], expect: '- ab\n- ‸cd' },
  {
    id: 'list-tab-bullet',
    area: 'list',
    name: 'Tab nests a bullet item under the previous one',
    doc: '- a\n- ‸b',
    steps: [['key', 'Tab']],
    check: (t) => /^- a\n {2,4}- ‸b$/.test(t.text),
    expected: '- a\n  - ‸b (nested)',
  },
  {
    id: 'list-tab-ordered',
    area: 'list',
    name: 'Tab nests an ordered item (needs at least 3 spaces to nest under "1. ")',
    doc: '1. a\n2. ‸b',
    steps: [['key', 'Tab']],
    expect: '1. a\n   1. ‸b',
  },
  { id: 'list-tab-ordered-next', area: 'list', name: 'Tab under an existing child continues its numbering', doc: '1. a\n   1. x\n2. ‸b', steps: [['key', 'Tab']], expect: '1. a\n   1. x\n   2. ‸b' },
  { id: 'list-tab-children', area: 'list', name: 'Tab moves the item’s own children along with it', doc: '- a\n- ‸b\n  - c', steps: [['key', 'Tab']], expect: '- a\n  - ‸b\n    - c' },
  { id: 'list-shift-tab-ordered', area: 'list', name: 'Shift+Tab lifts a nested ordered item and numbers it after its parent', doc: '1. a\n   1. ‸b', steps: [['key', 'Shift+Tab']], expect: '1. a\n2. ‸b' },
  { id: 'list-shift-tab', area: 'list', name: 'Shift+Tab lifts a nested item back out', doc: '- a\n  - ‸b', steps: [['key', 'Shift+Tab']], expect: '- a\n- ‸b' },
  { id: 'list-tab-renumber-rest', area: 'list', name: 'Tab on an ordered item renumbers the items after it', doc: '1. a\n2. ‸b\n3. c', steps: [['key', 'Tab']], expect: '1. a\n   1. ‸b\n2. c' },
  { id: 'list-shift-tab-renumber', area: 'list', name: 'Shift+Tab renumbers the parent list and makes the items after it its children from 1', doc: '1. a\n   1. x\n   2. ‸y\n   3. z\n2. b', steps: [['key', 'Shift+Tab']], expect: '1. a\n   1. x\n2. ‸y\n   1. z\n3. b' },
  { id: 'list-backspace-marker', area: 'list', name: 'Backspace at the start of an item removes the marker', doc: '- ‸a', steps: [['key', 'Backspace']], expect: '‸a' },
  {
    id: 'list-menu-ordered-numbering',
    area: 'list',
    name: 'Paragraph › Ordered List numbers the selected lines from 1',
    doc: 'Intro\n\n⟦apple\npear⟧',
    steps: [['run', 'para:ol']],
    expectDoc: 'Intro\n\n1. apple\n2. pear',
  },
  { id: 'list-menu-ordered-continue', area: 'list', name: 'Ordered List right under an ordered item carries on its numbering', doc: '1. one\n⟦two⟧', steps: [['run', 'para:ol']], expectDoc: '1. one\n2. two' },

  // quotes -----------------------------------------------------------------
  { id: 'quote-enter', area: 'quote', name: 'Enter continues a quote', doc: '> quote‸', steps: [['key', 'Enter']], expect: '> quote\n> ‸' },
  {
    id: 'quote-enter-empty-ends',
    area: 'quote',
    name: 'Enter on an empty quote line ends the quote',
    doc: '> quote\n> ‸',
    steps: [['key', 'Enter'], ['type', 'after']],
    expect: '> quote\n\nafter‸',
  },

  // headings ---------------------------------------------------------------
  { id: 'heading-enter-end', area: 'heading', name: 'Enter at the end of a heading starts a plain line', doc: '# Title‸', steps: [['key', 'Enter']], expect: '# Title\n‸' },
  { id: 'heading-enter-start', area: 'heading', name: 'Enter at the start of a heading pushes it down', doc: '‸# Title', steps: [['key', 'Enter']], expect: '\n‸# Title' },
  { id: 'heading-menu-h1', area: 'heading', name: 'Heading 1 turns an H2 into an H1', doc: '## Ti‸tle', steps: [['run', 'para:h1']], expectDoc: '# Title' },
  { id: 'heading-menu-paragraph', area: 'heading', name: 'Paragraph removes the heading marker', doc: '## Ti‸tle', steps: [['run', 'para:p']], expectDoc: 'Title' },
  { id: 'heading-step-down', area: 'heading', name: 'Decrease Heading Level: H2 → H3', doc: '## Ti‸tle', steps: [['run', 'para:headingDown']], expectDoc: '### Title' },
  { id: 'heading-step-up', area: 'heading', name: 'Increase Heading Level: H2 → H1', doc: '## Ti‸tle', steps: [['run', 'para:headingUp']], expectDoc: '# Title' },
  {
    id: 'heading-step-down-paragraph',
    area: 'heading',
    name: 'Decrease Heading Level on a plain paragraph leaves it alone',
    doc: 'Just text‸',
    steps: [['run', 'para:headingDown']],
    expectDoc: 'Just text',
  },
  { id: 'heading-step-up-paragraph', area: 'heading', name: 'Increase Heading Level on a paragraph makes the smallest heading', doc: 'Just text‸', steps: [['run', 'para:headingUp']], expectDoc: '###### Just text' },
  { id: 'heading-step-down-h6', area: 'heading', name: 'Decrease Heading Level on an H6 makes it a paragraph', doc: '###### Ti‸tle', steps: [['run', 'para:headingDown']], expectDoc: 'Title' },

  // inline formatting ------------------------------------------------------
  { id: 'fmt-bold-selection', area: 'format', name: 'Bold wraps the selection', doc: 'say ⟦hi⟧', steps: [['run', 'fmt:bold']], expectDoc: 'say **hi**' },
  { id: 'fmt-bold-toggle-off', area: 'format', name: 'Bold again on the bolded word removes it', doc: 'say ⟦hi⟧', steps: [['run', 'fmt:bold'], ['run', 'fmt:bold']], expectDoc: 'say hi' },
  { id: 'fmt-bold-empty', area: 'format', name: 'Bold with no selection leaves the caret between the markers', doc: 'x ‸', steps: [['run', 'fmt:bold']], expect: 'x **‸**' },
  { id: 'fmt-code-toggle-off', area: 'format', name: 'Inline code again on the same word removes it', doc: 'a ⟦b⟧', steps: [['run', 'fmt:code'], ['run', 'fmt:code']], expectDoc: 'a b' },
  { id: 'fmt-italic-in-bold', area: 'format', name: 'Italic on a bold word adds italic instead of taking a * from the bold', doc: 'say **⟦hi⟧**', steps: [['run', 'fmt:italic']], expectDoc: 'say ***hi***' },
  { id: 'fmt-italic-off-bold-italic', area: 'format', name: 'Italic on a bold italic word leaves it bold', doc: 'say ***⟦hi⟧***', steps: [['run', 'fmt:italic']], expectDoc: 'say **hi**' },
  { id: 'fmt-link', area: 'format', name: 'Hyperlink wraps the selected text', doc: 'see ⟦docs⟧', steps: [['run', 'fmt:link']], expectDoc: 'see [docs](https://)' },

  // typing with auto pairing -----------------------------------------------
  { id: 'pair-paren', area: 'typing', name: '( pairs and ) steps over the closer', doc: 'x ‸', steps: [['type', '(a)']], expect: 'x (a)‸' },
  { id: 'pair-backspace', area: 'typing', name: 'Backspace inside an empty pair removes both halves', doc: 'x ‸', steps: [['type', '('], ['key', 'Backspace']], expect: 'x ‸' },
  { id: 'pair-bold-ascii', area: 'typing', name: 'Typing **bold** after a space gives exactly that', doc: 'a ‸', steps: [['type', '**bold**']], expect: 'a **bold**‸' },
  { id: 'pair-bold-line-start', area: 'typing', name: 'Typing **bold** at the start of a line', doc: '‸', steps: [['type', '**b**']], expect: '**b**‸' },
  { id: 'pair-bold-cjk', area: 'typing', name: 'Typing **重点** right after Chinese text', doc: '这是‸', steps: [['type', '**重点**']], expect: '这是**重点**‸' },
  { id: 'pair-italic-cjk', area: 'typing', name: 'Typing *斜体* right after Chinese text', doc: '中文‸', steps: [['type', '*斜体*']], expect: '中文*斜体*‸' },
  { id: 'pair-code-inline', area: 'typing', name: 'Typing `code` gives one pair of backticks', doc: 'x ‸', steps: [['type', '`c`']], expect: 'x `c`‸' },
  { id: 'pair-bold-open', area: 'typing', name: 'Typing ** after a space still opens a bold pair', doc: 'a ‸', steps: [['type', '**']], expect: 'a **‸**' },
  { id: 'pair-bold-punct', area: 'typing', name: 'Closing ** after punctuation steps over the pair', doc: 'a ‸', steps: [['type', '**注意！**']], expect: 'a **注意！**‸' },
  { id: 'pair-bold-twice', area: 'typing', name: 'Two bold words in a row', doc: '‸', steps: [['type', '**a** and **b**']], expect: '**a** and **b**‸' },

  // smart typography -------------------------------------------------------
  { id: 'smart-table-rule', area: 'typing', name: 'Typing a table delimiter row keeps the dashes', doc: '| a | b |\n‸', steps: [['type', '| --- | --- |']], expect: '| a | b |\n| --- | --- |‸' },
  { id: 'smart-html-comment', area: 'typing', name: 'Typing an HTML comment keeps <!-- -->', doc: '‸', steps: [['type', '<!-- note -->']], expect: '<!-- note -->‸' },
  { id: 'smart-quotes-cjk', area: 'typing', name: 'Quotes typed after Chinese text open and close correctly', doc: '他说‸', steps: [['type', '"好"']], expect: '他说“好”‸' },
  { id: 'smart-quotes-cjk-colon', area: 'typing', name: 'Quotes after a Chinese colon open', doc: '他说：‸', steps: [['type', '"好"。']], expect: '他说：“好”。‸' },
  { id: 'smart-dash', area: 'typing', name: '-- between words still becomes an em dash', doc: 'a‸', steps: [['type', '--b']], expect: 'a—b‸' },
  { id: 'smart-quotes-ascii', area: 'typing', name: 'Quotes typed after a space open and close correctly', doc: 'say ‸', steps: [['type', '"hi"']], expect: 'say “hi”‸' },

  // code blocks ------------------------------------------------------------
  { id: 'code-enter-indent', area: 'code', name: 'Enter inside a code block keeps the indentation', doc: '```js\nif (a) {\n  x‸\n```', steps: [['key', 'Enter']], expect: '```js\nif (a) {\n  x\n  ‸\n```' },
  { id: 'code-fence-typing', area: 'code', name: 'Typing ``` at the start of a line opens a closed fence', doc: 'text\n‸', steps: [['type', '```']], check: (t) => /^text\n```‸\n```$/.test(t.text), expected: 'text\n```‸\n```' },

  // undo -------------------------------------------------------------------
  { id: 'undo-typing', area: 'undo', name: 'Ctrl+Z undoes a burst of typing', doc: 'x ‸', fresh: true, steps: [['type', 'hello'], ['key', 'Ctrl+Z']], expect: 'x ‸' },
  { id: 'undo-pair', area: 'undo', name: 'Ctrl+Z after an auto pair removes both halves', doc: 'x ‸', fresh: true, steps: [['type', '('], ['key', 'Ctrl+Z']], expect: 'x ‸' },
  { id: 'undo-list-enter', area: 'undo', name: 'Ctrl+Z after Enter in a list restores the item', doc: '- a‸', fresh: true, steps: [['key', 'Enter'], ['key', 'Ctrl+Z']], expect: '- a‸' },
  { id: 'redo', area: 'undo', name: 'Ctrl+Y redoes', doc: 'x ‸', fresh: true, steps: [['type', 'hi'], ['key', 'Ctrl+Z'], ['key', 'Ctrl+Y']], expect: 'x hi‸' },

  // paste ------------------------------------------------------------------
  { id: 'paste-plain', area: 'paste', name: 'Pasting plain text inserts it as is', doc: 'a ‸', steps: [['paste', { text: 'one\ntwo' }]], expect: 'a one\ntwo‸' },
  { id: 'paste-html', area: 'paste', name: 'Pasting rich text converts it to Markdown', doc: '‸', steps: [['paste', { html: '<p><b>bold</b> and <a href="https://example.com">link</a></p>', text: 'bold and link' }]], check: (t) => /\*\*bold\*\* and \[link\]\(https:\/\/example\.com\)/.test(t.doc), expected: '**bold** and [link](https://example.com)' },
  { id: 'paste-in-code', area: 'paste', name: 'Rich text pasted inside a code block stays plain', doc: '```\n‸\n```', steps: [['paste', { html: '<b>x</b> y', text: 'x y' }]], expectDoc: '```\nx y\n```' },

  // caret movement around rendered blocks ----------------------------------
  {
    id: 'nav-down-through-blocks',
    area: 'navigation',
    name: 'ArrowDown walks from the top to the end through math, table, image, diagram and rule',
    doc: '‸' + NAV_DOC,
    run: async (t) => {
      const heads = [await t.head()];
      for (let i = 0; i < 60; i++) {
        await t.key('ArrowDown');
        heads.push(await t.head());
        if (heads.at(-1) >= NAV_DOC.lastIndexOf('\n') + 1) break;
      }
      const lastLine = NAV_DOC.lastIndexOf('\n') + 1;
      const stuck = heads.findIndex((h, i) => i > 0 && h < heads[i - 1]);
      const reached = heads.at(-1) >= lastLine;
      return { ok: reached && stuck < 0, actual: `lines visited: ${(await t.linesOf(heads)).join(' → ')}`, expected: `reaches line ${NAV_DOC.split('\n').length} without moving backwards` };
    },
  },
  {
    id: 'nav-up-through-blocks',
    area: 'navigation',
    name: 'ArrowUp walks from the end back to the top',
    doc: NAV_DOC + '‸',
    run: async (t) => {
      const heads = [await t.head()];
      for (let i = 0; i < 60 && heads.at(-1) > 0; i++) {
        await t.key('ArrowUp');
        heads.push(await t.head());
        if (heads.at(-1) === heads.at(-2) && heads.at(-1) > 0 && i > 2 && heads.at(-3) === heads.at(-1)) break;
      }
      const back = heads.findIndex((h, i) => i > 0 && h > heads[i - 1]);
      return { ok: heads.at(-1) <= 7 && back < 0, actual: `lines visited: ${(await t.linesOf(heads)).join(' → ')}`, expected: 'reaches line 1 without moving forwards' };
    },
  },
  {
    id: 'nav-backspace-after-table',
    area: 'navigation',
    name: 'Backspace at the start of the paragraph after a table leaves the table intact',
    doc: 'before\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸after',
    steps: [['key', 'Backspace']],
    check: (t) => t.doc.includes('| a | b |\n| --- | --- |\n| 1 | 2 |') && t.doc.includes('after'),
    expected: 'the table rows unchanged, only the blank line removed',
  },

  // mouse ------------------------------------------------------------------
  {
    id: 'click-heading',
    area: 'mouse',
    name: 'Clicking a rendered heading puts the caret in that heading',
    doc: '# Title here\n\nBody text.‸',
    steps: [['clickText', 'here']],
    check: (t) => t.line === 1,
    expected: 'caret on line 1',
  },
  {
    id: 'click-triple-line',
    area: 'mouse',
    name: 'Triple-clicking a line selects its text, not the line break into the next line',
    doc: `First line here.\n\nSecond paragraph.${CARET}`,
    steps: [['clickText', 'line here', 3]],
    expect: `${SEL_START}First line here.${SEL_END}\n\nSecond paragraph.`,
  },
  {
    id: 'click-double-word',
    area: 'mouse',
    name: 'Double-clicking a word still selects just that word',
    doc: `First line here.\n\nSecond paragraph.${CARET}`,
    steps: [['clickText', 'line here', 2]],
    expect: `First ${SEL_START}line${SEL_END} here.\n\nSecond paragraph.`,
  },
  {
    id: 'click-below-end',
    area: 'mouse',
    name: 'Clicking the empty space below the text puts the caret at the end',
    doc: '‸First line.\n\nSecond line.',
    steps: [['clickBelow']],
    check: (t) => t.head === t.doc.length,
    expected: 'caret at the end of the document',
  },

  // Select All in a document with a table and a $$ block: those open as a grid / a field that
  // takes the focus, which must not happen for a selection reaching in from outside
  {
    id: 'select-all-copy',
    area: 'selection',
    name: 'Select All then Ctrl+C copies the whole document when it has a table and a formula',
    doc: SELECT_ALL_DOC,
    run: async (t) => {
      await t.key('Ctrl+A');
      await sleep(250);
      clipboard.writeText('(nothing copied)');
      await t.key('Ctrl+C');
      await sleep(200);
      const copied = String(await clipboard.readText()); // readText may hand back a Promise
      return { ok: copied === SELECT_ALL_DOC.replace(CARET, ''), actual: copied, expected: 'the whole document' };
    },
  },
  {
    id: 'select-all-type',
    area: 'selection',
    name: 'Select All then typing replaces the whole document when it has a table and a formula',
    doc: SELECT_ALL_DOC,
    steps: [['key', 'Ctrl+A'], ['type', 'x']],
    expect: `x${CARET}`,
  },
  {
    id: 'select-all-right-click',
    area: 'selection',
    name: 'Right-clicking the text after Select All keeps the selection when the document has a table',
    doc: SELECT_ALL_DOC,
    run: async (t) => {
      await t.key('Ctrl+A');
      await sleep(250);
      const at = await js(`(() => {
        const v = window.__ink.view();
        const c = v.coordsAtPos(v.state.doc.toString().indexOf('Closing words') + 3);
        return { x: c.left, y: (c.top + c.bottom) / 2 };
      })()`);
      // the native menu would block the run; only the selection matters here
      const { Menu } = require('electron');
      const popup = Menu.prototype.popup;
      Menu.prototype.popup = () => {};
      try {
        for (const type of ['mouseDown', 'mouseUp']) {
          win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
          await sleep(80);
        }
        await sleep(200);
      } finally {
        Menu.prototype.popup = popup;
      }
      const st = await t.state();
      return { ok: st.text === `${SEL_START}${st.doc}${SEL_END}`, actual: st.text, expected: 'the whole document still selected' };
    },
  },

  // tables -----------------------------------------------------------------
  {
    id: 'table-type-tab',
    area: 'table',
    name: 'Typing in a table cell and Tab to the next cell updates the Markdown',
    doc: 'x‸\n\n| a | b |\n| --- | --- |\n|  |  |',
    steps: [['clickCell', 0, 0], ['type', 'p'], ['key', 'Tab'], ['type', 'q'], ['key', 'Escape']],
    check: (t) => /\|\s*p\s*\|\s*q\s*\|/.test(t.doc),
    expected: '| p | q |',
  },
  {
    id: 'table-enter-down',
    area: 'table',
    name: 'Enter in a table cell goes to the cell below, not the one to the right',
    doc: 'x‸\n\n| a | b |\n| --- | --- |\n|  |  |\n|  |  |',
    steps: [['clickCell', 0, 1], ['type', 'p'], ['key', 'Enter'], ['type', 'q'], ['key', 'Escape']],
    check: (t) => /\|\s*\|\s*p\s*\|\n\|\s*\|\s*q\s*\|\n*$/.test(t.doc),
    expected: '|  | p |\n|  | q |',
  },
  {
    id: 'table-enter-new-row',
    area: 'table',
    name: 'Enter in the last row adds a row and stays in the same column',
    doc: 'x‸\n\n| a | b |\n| --- | --- |\n|  |  |',
    steps: [['clickCell', 0, 1], ['type', 'p'], ['key', 'Enter'], ['type', 'q'], ['key', 'Escape']],
    check: (t) => /\|\s*\|\s*p\s*\|\n\|\s*\|\s*q\s*\|\n*$/.test(t.doc),
    expected: '|  | p |\n|  | q |',
  },
  {
    id: 'table-enter-leave',
    area: 'table',
    name: 'Enter on an empty last row drops it and leaves the table, a blank line under it',
    doc: 'x‸\n\n| a | b |\n| --- | --- |\n| p |  |',
    steps: [['clickCell', 0, 0], ['key', 'Enter'], ['key', 'Enter'], ['type', 'after']],
    check: (t) => /\|\s*p\s*\|\s*\|\n\nafter$/.test(t.doc) && t.doc.split('\n').length === 7,
    expected: '| p |  |\n\nafter',
  },
  {
    id: 'table-pipe',
    area: 'table',
    name: 'A | typed in a table cell is escaped instead of splitting the cell',
    doc: 'x‸\n\n| a | b |\n| --- | --- |\n|  |  |',
    steps: [['clickCell', 0, 0], ['type', 'a|b'], ['key', 'Escape']],
    check: (t) => /\|\s*a\\\|b\s*\|\s*\|/.test(t.doc),
    expected: '| a\\|b |  |',
  },
  {
    id: 'table-ends-at-block',
    area: 'table',
    name: 'A table ends at a heading or list right under it; a plain line without pipes is still a row',
    doc: '| a | b |\n| --- | --- |\n| 1 | 2 |\nplain\n# Next\n\n| c | d |\n| --- | --- |\n| 3 | 4 |\n- item\n\nend‸',
    run: async () => {
      await sleep(200);
      const got = await js(`(() => {
        const rows = [...document.querySelectorAll('.cm-content .md-table')].map((t) => t.querySelectorAll('tbody tr').length);
        const heading = [...document.querySelectorAll('.cm-content .cm-line')].some((l) => /Next/.test(l.textContent) && !l.closest('.md-table'));
        return { rows, heading };
      })()`);
      const ok = JSON.stringify(got.rows) === '[2,1]' && got.heading;
      return { ok, actual: JSON.stringify(got), expected: 'two tables with 2 and 1 body rows, the heading outside' };
    },
  },
  {
    id: 'table-header-only',
    area: 'table',
    name: 'A table with only its header and delimiter row at the end of the document renders',
    doc: 'Intro\n\n| a | b |\n| --- | --- |‸',
    run: async (t) => {
      const before = errors.length;
      await t.key('ArrowUp');
      await t.key('ArrowUp');
      await sleep(200);
      const rendered = await js(`!!document.querySelector('.cm-content .md-table')`);
      const failed = errors.slice(before).filter((e) => /live preview failed/.test(e));
      return { ok: rendered && !failed.length, actual: failed.length ? failed[0] : `table rendered: ${rendered}`, expected: 'the table renders, no live preview error' };
    },
  },

  // ---- jumps into a table
  {
    id: 'table-search-jump',
    area: 'table',
    name: 'A folder-search hit in a table selects the match in its cell; a second one moves there',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      const got = [];
      for (const hit of ['r2c1', 'r0c0', 'h1', 'a|b fox']) {
        await t.jump(hit.replace('|', '\\|'));
        got.push(await t.cell());
      }
      return same(got, [['2,1', 'r2c1'], ['0,0', 'r0c0'], ['-1,1', 'h1'], ['3,0', 'a|b fox']]);
    },
  },
  {
    id: 'table-search-jump-type',
    area: 'table',
    name: 'Typing after a jump into a formatted cell replaces the match',
    doc: `intro${CARET}\n\n| a | b |\n| --- | --- |\n| 1 | **bold** fox |\n\nend`,
    run: async (t) => {
      await t.jump('fox');
      await t.type('cat');
      await sleep(250);
      return same((await t.state()).doc.split('\n')[4], '| 1 | **bold** cat |');
    },
  },
  {
    id: 'table-search-long',
    area: 'table',
    name: 'A hit far down a long table scrolls to its row',
    doc: `intro${CARET}\n\n${'line\n\n'.repeat(60)}| a | b |\n| --- | --- |\n${Array.from({ length: 120 }, (_, i) => `| x${i} | y${i}. |`).join('\n')}\n\nend`,
    run: async (t) => {
      const got = [];
      for (const hit of ['y100.', 'y3.', 'y119.']) {
        await t.jump(hit);
        await sleep(200);
        got.push([...(await t.cell()), await js(`(() => {
          const b = document.activeElement.getBoundingClientRect();
          const p = window.__ink.view().scrollDOM.getBoundingClientRect();
          return b.top >= p.top && b.bottom <= p.bottom;
        })()`)]);
      }
      return same(got, [['100,1', 'y100.', true], ['3,1', 'y3.', true], ['119,1', 'y119.', true]]);
    },
  },
  {
    id: 'table-find-keeps-focus',
    area: 'table',
    name: 'Enter in the find panel walks the hits in a table; the panel keeps the focus until Esc',
    doc: `intro${CARET}\n\n| a | b |\n| --- | --- |\n| fox | 2 |\n| 3 | **x** fox |\n\nfox`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await t.run('edit:find');
      await t.type('fox');
      await t.key('End'); // the panel reads its field on key up
      const got = [];
      for (let i = 0; i < 4; i++) {
        await t.key('Enter');
        await sleep(150);
        got.push(await js(`(() => {
          const hit = document.querySelector('.md-cell-hit');
          return [!!document.activeElement.closest('.cm-search'), hit && hit.dataset.r + ',' + hit.dataset.c, hit && hit.querySelector('mark').textContent];
        })()`));
      }
      await t.key('Enter');
      await t.key('Escape');
      await sleep(200);
      got.push(await t.cell(), (await t.state()).doc === doc);
      return same(got, [[true, '0,0', 'fox'], [true, '1,1', 'fox'], [true, null, null], [true, '0,0', 'fox'], ['1,1', 'fox'], true]);
    },
  },
  // ---- whole rows
  {
    id: 'table-rows-drag-delete',
    area: 'table',
    name: 'Dragging the row handle selects rows, Delete removes them, one Undo brings them back',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await t.handle(0);
      await t.handle(1, { shift: true });
      const picked = await t.rows();
      await t.key('Delete');
      await sleep(100);
      const after = (await t.state()).doc;
      await t.key('Ctrl+Z');
      await sleep(150);
      return same([picked, after, (await t.state()).doc === doc], [[0, 1], doc.replace('| r0c0 | r0c1 |\n| r1c0 | r1c1 |\n', ''), true]);
    },
  },
  {
    id: 'table-rows-shift-click',
    area: 'table',
    name: 'Shift+click extends the selection, arrows move it, Esc goes back to a cell',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      const got = [];
      await t.handle(1);
      got.push(await t.rows());
      await t.handle(3, { shift: true });
      got.push(await t.rows());
      await t.key('ArrowUp');
      got.push(await t.rows());
      await t.key('Shift+ArrowUp');
      got.push(await t.rows());
      await t.key('Escape');
      got.push(await t.rows(), (await t.cell())[0]);
      return same(got, [[1], [1, 2, 3], [2], [1, 2], [], '1,0']);
    },
  },
  {
    id: 'table-rows-copy',
    area: 'table',
    name: 'Copying rows gives Markdown rows and an HTML table, and leaves the document alone',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      clipboard.clear();
      await t.handle(2);
      await t.handle(3, { shift: true });
      await t.key('Ctrl+C');
      await sleep(150);
      const html = await js(`(() => {
        const dt = new DataTransfer();
        document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
        return dt.getData('text/html');
      })()`);
      const keys = [(await clipboard.readText()).replace(/\r\n/g, '\n'), /<td>a\|b fox<\/td><td><strong>r3<\/strong><\/td>/.test(html), (html.match(/<tr>/g) || []).length];
      clipboard.clear();
      win.webContents.copy(); // Edit › Copy
      await sleep(150);
      return same([...keys, (await clipboard.readText()).split('\n').length, (await t.state()).doc === doc], ['| r2c0 | r2c1 |\n| a\\|b fox | **r3** |', true, 2, 2, true]);
    },
  },
  {
    id: 'table-rows-cut-paste',
    area: 'table',
    name: 'Cut rows paste back as rows, under the selected ones',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      await t.handle(0);
      await t.key('Ctrl+X');
      await sleep(150);
      const cut = (await t.state()).doc;
      await t.handle(1);
      win.webContents.paste();
      await sleep(200);
      const rows = (d) => d.split('\n').filter((l) => /^\| [ra]/.test(l)).map((l) => l.slice(2, 4));
      return same([rows(cut), rows((await t.state()).doc), await t.rows()], [['r1', 'r2', 'a\\'], ['r1', 'r2', 'r0', 'a\\'], [2]]);
    },
  },
  {
    id: 'table-rows-cut-menu',
    area: 'table',
    name: 'Edit › Cut takes the selected rows',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      clipboard.clear();
      await t.handle(1);
      win.webContents.cut();
      await sleep(200);
      return same([await clipboard.readText(), (await t.state()).doc.includes('r1c0')], ['| r1c0 | r1c1 |', false]);
    },
  },
  {
    id: 'table-rows-header',
    area: 'table',
    name: 'The header can be selected but not deleted; deleting every row leaves an empty one',
    doc: `intro${CARET}\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await t.handle(-1);
      const picked = await t.rows();
      await t.key('Delete');
      const kept = (await t.state()).doc === doc;
      await t.handle(-1);
      await t.handle(1, { shift: true });
      const all = await t.rows();
      await t.key('Delete');
      await sleep(100);
      return same([picked, kept, all, (await t.state()).doc], [[-1], true, [-1, 0, 1], 'intro\n\n| a | b |\n| --- | --- |\n|  |  |\n\nend']);
    },
  },
  {
    id: 'table-rows-menu',
    area: 'table',
    name: 'Select row in the cell menu, then Delete selected rows on several',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 1, 0]);
      const menu = async (r, ...labels) => {
        const at = await centreOf(`.cm-content [data-r="${r}"][data-c="0"]`);
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
        await sleep(150);
        await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ${JSON.stringify(labels)}.includes(b.textContent)).click()`);
        await sleep(150);
      };
      await menu(1, 'Select row', '选择行');
      const one = await t.rows();
      await t.key('Shift+ArrowDown');
      await menu(2, 'Delete selected rows', '删除选中的行');
      const doc = (await t.state()).doc;
      return same([one, doc.includes('r1c0'), doc.includes('r2c0'), doc.includes('r0c0')], [[1], false, false, true]);
    },
  },
  {
    id: 'table-rows-cell-click',
    area: 'table',
    name: 'Clicking a cell ends the row selection and edits the cell',
    doc: `intro${CARET}\n\n${ROWS_DOC}\n\nend`,
    run: async (t) => {
      await t.handle(0);
      await t.handle(2, { shift: true });
      await step(['clickCell', 1, 1]);
      const got = [await t.rows(), (await t.cell())[0]];
      await t.key('End');
      await t.type('!');
      await sleep(250);
      return same([...got, (await t.state()).doc.includes('| r1c0 | r1c1! |')], [[], '1,1', true]);
    },
  },

  // ---- whole columns
  {
    id: 'table-cols-drag-delete',
    area: 'table',
    name: 'Dragging the column handle selects columns, Delete removes them, one Undo brings them back',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await t.colHandle(1);
      await t.colHandle(2, { shift: true });
      const picked = await t.cols();
      await t.key('Delete');
      await sleep(150);
      const after = (await t.state()).doc;
      await t.key('Ctrl+Z');
      await sleep(200);
      return same([picked, after, (await t.state()).doc === doc], [[[1, 2], 8], 'intro\n\n| h0 |\n| --- |\n| a0 |\n| b0 |\n| c0 |\n\nend', true]);
    },
  },
  {
    id: 'table-cols-shift-keys',
    area: 'table',
    name: 'Shift+click extends the columns, arrows move them, Esc goes back to a cell',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const got = [];
      await t.colHandle(0);
      got.push((await t.cols())[0]);
      await t.colHandle(2, { shift: true });
      got.push((await t.cols())[0]);
      await t.key('ArrowLeft');
      got.push((await t.cols())[0]);
      await t.key('Shift+ArrowRight');
      got.push((await t.cols())[0]);
      await t.key('ArrowDown'); // whole columns have no up or down
      got.push((await t.cols())[0]);
      await t.key('Escape');
      got.push((await t.cols())[0], (await t.cell())[0]);
      return same(got, [[0], [0, 1, 2], [1], [1, 2], [1, 2], [], '-1,2']);
    },
  },
  {
    id: 'table-cols-copy-paste',
    area: 'table',
    name: 'Copied and cut columns paste back as columns, to the right of the selected column or the cell',
    doc: `intro${CARET}\n\n| h0 | h1 | h2 |\n| --- | :---: | --- |\n| a0 | a1 | a2 |\n| b0 | b1 | b2 |\n\nend`,
    run: async (t) => {
      const table = async () => (await t.state()).doc.split('\n').slice(2, 6);
      clipboard.clear();
      await t.colHandle(1);
      await t.key('Ctrl+C');
      await sleep(150);
      const text = (await clipboard.readText()).replace(/\r\n/g, '\n');
      await t.colHandle(2);
      win.webContents.paste();
      await sleep(250);
      const pasted = [await table(), (await t.cols())[0]];
      await t.colHandle(0);
      await t.key('Ctrl+X');
      await sleep(200);
      const cut = await table();
      await step(['clickCell', 0, 1]);
      win.webContents.paste();
      await sleep(250);
      return same(
        [text, ...pasted, cut, await table(), (await t.cols())[0]],
        [
          '| h1 |\n| :---: |\n| a1 |\n| b1 |',
          ['| h0 | h1 | h2 | h1 |', '| --- | :---: | --- | :---: |', '| a0 | a1 | a2 | a1 |', '| b0 | b1 | b2 | b1 |'],
          [3],
          ['| h1 | h2 | h1 |', '| :---: | --- | :---: |', '| a1 | a2 | a1 |', '| b1 | b2 | b1 |'],
          ['| h1 | h2 | h0 | h1 |', '| :---: | --- | --- | :---: |', '| a1 | a2 | a0 | a1 |', '| b1 | b2 | b0 | b1 |'],
          [2],
        ],
      );
    },
  },
  {
    id: 'table-cols-all',
    area: 'table',
    name: 'Deleting every column leaves one empty column',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await t.colHandle(0);
      await t.colHandle(2, { shift: true });
      const picked = await t.cols();
      await t.key('Delete');
      await sleep(150);
      return same([picked, (await t.state()).doc], [[[0, 1, 2], 12], 'intro\n\n|  |\n| --- |\n|  |\n|  |\n|  |\n\nend']);
    },
  },
  {
    id: 'table-cols-menu',
    area: 'table',
    name: 'Select column in the cell menu, then the menu works on the selected columns',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 1, 1]);
      const menu = async (cell, labels) => {
        const at = await t.cellCentre(cell);
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
        await sleep(150);
        const shown = await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].map((b) => b.textContent)`);
        await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ${JSON.stringify(labels)}.includes(b.textContent)).click()`);
        await sleep(200);
        return shown;
      };
      await menu([1, 1], ['Select column', '选择列']);
      const one = await t.cols();
      await t.key('Shift+ArrowRight');
      const shown = await menu([2, 2], ['Align center', '居中']);
      const aligned = (await t.state()).doc.split('\n')[3];
      await t.colHandle(1);
      await t.colHandle(2, { shift: true });
      await menu([0, 1], ['Delete selected columns', '删除选中的列']);
      const rowsOffered = shown.some((x) => ['Delete selected rows', '删除选中的行'].includes(x));
      return same([one, rowsOffered, aligned, (await t.state()).doc], [[[1], 4], false, '| --- | :---: | :---: |', 'intro\n\n| h0 |\n| --- |\n| a0 |\n| b0 |\n| c0 |\n\nend']);
    },
  },

  // ---- table: moving rows and columns
  {
    id: 'table-move-keys',
    area: 'table',
    name: 'Alt+arrow in a cell moves its row or column one place, the caret with it',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const table = async () => (await t.state()).doc.split('\n').slice(2, 7).join('\n');
      const at = () => js(`[document.activeElement.dataset.r + ',' + document.activeElement.dataset.c, document.activeElement.textContent]`);
      await step(['clickCell', 1, 1]);
      await t.key('Alt+ArrowUp');
      const up = [await table(), await at()];
      await t.key('Alt+ArrowUp'); // the first row stays under the header
      const top = await table();
      await t.key('Alt+ArrowRight');
      const right = [await table(), await at()];
      await t.key('Alt+ArrowRight'); // the last column has nowhere to go
      const edge = await table();
      await t.key('Ctrl+Z'); // one move back, not both
      await sleep(200);
      const undone = await table();
      const rows = '| h0 | h1 | h2 |\n| --- | --- | --- |\n| b0 | b1 | b2 |\n| a0 | a1 | a2 |\n| c0 | c1 | c2 |';
      const cols = '| h0 | h2 | h1 |\n| --- | --- | --- |\n| b0 | b2 | b1 |\n| a0 | a2 | a1 |\n| c0 | c2 | c1 |';
      return same([up, top, right, edge, undone], [[rows, ['0,1', 'b1']], rows, [cols, ['0,2', 'b1']], cols, rows]);
    },
  },
  {
    id: 'table-move-selection',
    area: 'table',
    name: 'Alt+arrow moves the selected rows and columns, and they stay selected',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const table = async () => (await t.state()).doc.split('\n').slice(2, 7).join('\n');
      const at = () => js(`[document.activeElement.dataset.r + ',' + document.activeElement.dataset.c, document.activeElement.textContent]`);
      await step(['clickCell', 1, 1]);
      await t.handle(0);
      await t.handle(1, { shift: true });
      await t.key('Alt+ArrowDown');
      const down = [await table(), await t.rows()];
      await t.key('Alt+ArrowDown');
      await t.key('Alt+ArrowRight'); // whole rows have no left or right
      const stay = [await table(), await t.rows()];
      await t.colHandle(0);
      await t.key('Alt+ArrowRight');
      const right = [await table(), await t.cols()];
      await t.key('Delete'); // the column that moved is the one still selected
      const rows = '| h0 | h1 | h2 |\n| --- | --- | --- |\n| c0 | c1 | c2 |\n| a0 | a1 | a2 |\n| b0 | b1 | b2 |';
      const cols = '| h1 | h0 | h2 |\n| --- | --- | --- |\n| c1 | c0 | c2 |\n| a1 | a0 | a2 |\n| b1 | b0 | b2 |';
      return same([down, stay, right, await table()], [[rows, [1, 2]], [rows, [1, 2]], [cols, [[1], 4]], '| h1 | h2 |\n| --- | --- |\n| c1 | c2 |\n| a1 | a2 |\n| b1 | b2 |']);
    },
  },
  {
    id: 'table-move-menu',
    area: 'table',
    name: 'Move up, down, left and right in the cell menu, greyed out where there is nowhere to go',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const table = async () => (await t.state()).doc.split('\n').slice(2, 7).join('\n');
      const at = () => js(`[document.activeElement.dataset.r + ',' + document.activeElement.dataset.c, document.activeElement.textContent]`);
      await step(['clickCell', 1, 1]);
      const MOVES = [['Move up', '上移'], ['Move down', '下移'], ['Move left', '左移'], ['Move right', '右移']];
      // opens the menu on a cell, says which of the four are greyed out, then clicks one
      const menu = async (cell, pick) => {
        const at = await t.cellCentre(cell);
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
        await sleep(150);
        const off = await js(`(() => {
          const items = [...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')];
          return ${JSON.stringify(MOVES)}.map((names) => items.find((b) => names.includes(b.textContent)).disabled);
        })()`);
        await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ${JSON.stringify(MOVES[pick])}.includes(b.textContent)).click()`);
        await sleep(200);
        return off;
      };
      const corner = await menu([0, 0], 1); // the first row goes down
      const down = [await table(), await at()];
      const last = await menu([2, 2], 2); // the last column goes left
      const left = [await table(), await at()];
      const rows = '| h0 | h1 | h2 |\n| --- | --- | --- |\n| b0 | b1 | b2 |\n| a0 | a1 | a2 |\n| c0 | c1 | c2 |';
      const cols = '| h0 | h2 | h1 |\n| --- | --- | --- |\n| b0 | b2 | b1 |\n| a0 | a2 | a1 |\n| c0 | c2 | c1 |';
      return same([corner, down, last, left], [[true, false, true, false], [rows, ['1,0', 'a0']], [false, true, false, true], [cols, ['2,1', 'c2']]]);
    },
  },

  // ---- table: the size of a new table
  {
    id: 'table-insert-size-keys',
    area: 'table',
    name: 'The Table command asks for a size: Esc inserts nothing, arrows change it, Enter inserts the table',
    doc: `intro\n\n${CARET}`,
    run: async (t) => {
      const shown = () => js(`[!document.querySelector('#table-size').hidden, document.querySelector('#table-size-label').textContent, document.querySelectorAll('#table-size-grid .on').length]`);
      await t.run('para:table');
      await sleep(150);
      const first = await shown();
      await t.key('Escape');
      await sleep(100);
      const escaped = [(await shown())[0], (await t.state()).doc];
      await t.run('para:table');
      await sleep(150);
      await t.key('ArrowRight');
      await t.key('ArrowDown');
      await t.key('ArrowUp');
      await t.key('ArrowUp');
      await t.key('ArrowUp'); // one row under the header is the least
      const sized = await shown();
      await t.key('Enter');
      await sleep(200);
      return same(
        [first, escaped, sized, (await shown())[0], (await t.state()).doc],
        [[true, '3 × 2', 9], [false, 'intro\n\n'], [true, '4 × 1', 8], false, 'intro\n\n| Column 1 | Column 2 | Column 3 | Column 4 |\n| --- | --- | --- | --- |\n|  |  |  |  |'],
      );
    },
  },
  {
    id: 'table-insert-size-click',
    area: 'table',
    name: 'Pointing at the grid shows the size, a click inserts a table of it',
    doc: `intro\n\n${CARET}`,
    run: async (t) => {
      await t.run('para:table');
      await sleep(150);
      const at = await centreOf('#table-size-grid [data-r="3"][data-c="1"]');
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x), y: Math.round(at.y) });
      await sleep(120);
      const label = await js(`document.querySelector('#table-size-label').textContent`);
      await t.click(at.x, at.y);
      await sleep(200);
      const open = await js(`!document.querySelector('#table-size').hidden`);
      return same([label, open, (await t.state()).doc], ['2 × 3', false, 'intro\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n|  |  |\n|  |  |']);
    },
  },

  // ---- table: dragging rows and columns by their handle
  {
    id: 'table-rows-drag-move',
    area: 'table',
    name: 'Dragging the row handle moves the row, or all the selected rows; the header row stays',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const body = async () => (await t.state()).doc.split('\n').slice(2, 7).map((line) => line.split('|')[1].trim()).join(' ');
      await step(['clickCell', 1, 1]);
      await t.handle(0, { to: 2 });
      const one = [await body(), await t.rows()];
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = await body();
      await t.handle(0, { to: 2 });
      await t.handle(0);
      await t.handle(1, { shift: true });
      await t.handle(1, { to: 2 }); // held by one of the two selected rows
      const two = [await body(), await t.rows()];
      await t.handle(2); // a click on one of several takes that one
      const clicked = await t.rows();
      await t.handle(-1, { to: 1 });
      const header = [await body(), await t.rows()];
      await t.handle(1, { to: 2 });
      await sleep(50);
      return same(
        [one, undone, two, clicked, header, await body()],
        [['h0 --- b0 c0 a0', [2]], 'h0 --- a0 b0 c0', ['h0 --- a0 b0 c0', [1, 2]], [2], ['h0 --- a0 b0 c0', [-1]], 'h0 --- a0 c0 b0'],
      );
    },
  },
  {
    id: 'table-cols-drag-move',
    area: 'table',
    name: 'Dragging the column handle moves the column, and it stays selected',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const head = async () => (await t.state()).doc.split('\n')[2];
      const line = () => js(`(() => { const el = document.querySelector('.cm-content .md-drop-line'); return !!el && !el.hidden; })()`);
      await step(['clickCell', 1, 1]);
      await t.colHandle(0, { to: 2 });
      const right = [await head(), await t.cols(), await line()];
      await t.colHandle(2, { to: 0 });
      const back = [await head(), await t.cols()];
      await t.colHandle(1, { to: 1 });
      return same([right, back, await head(), (await t.state()).doc.split('\n')[4]], [['| h1 | h2 | h0 |', [[2], 4], false], ['| h0 | h1 | h2 |', [[0], 4]], '| h0 | h1 | h2 |', '| a0 | a1 | a2 |']);
    },
  },

  // ---- table: column widths
  {
    id: 'table-col-resize',
    area: 'table',
    name: 'Dragging the edge of a column writes its width into the delimiter row; the rendered table shows it, Reset takes it away',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const delim = async () => (await t.state()).doc.split('\n')[3];
      const dashes = (line) => line.split('|').slice(1, -1).map((cell) => (cell.match(/-/g) || []).length);
      const shape = () => js(`(() => {
        const table = document.querySelector('.cm-content .md-table table');
        const host = table.closest('.md-table');
        return { full: host.clientWidth, cols: [...table.rows[0].cells].map((c) => c.getBoundingClientRect().width), right: table.rows[0].cells[0].getBoundingClientRect().right, y: table.rows[1].getBoundingClientRect().top + 8 };
      })()`);
      await step(['clickCell', 1, 1]);
      const before = await shape();
      const send = async (type, x, extra = {}) => {
        win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(before.y), ...extra });
        await sleep(70);
      };
      const held = { modifiers: ['leftButtonDown'], button: 'left' };
      await send('mouseMove', before.right - 12);
      await send('mouseMove', before.right);
      const offered = await js(`!document.querySelector('.cm-content .md-col-resizer').hidden`);
      await send('mouseDown', before.right, { button: 'left', clickCount: 1 });
      await send('mouseMove', before.right + 30, held);
      await send('mouseMove', before.right + 60, held);
      await send('mouseUp', before.right + 60, { button: 'left', clickCount: 1 });
      await sleep(200);
      const wide = dashes(await delim());
      const grid = await shape();
      // the first column is wider by what the mouse moved (the table is centred, so twice that), the others as they were
      const pct = (px) => Math.round((px / before.full) * 100);
      const want = [pct(before.cols[0]) + Math.round((120 / before.full) * 100), pct(before.cols[1]), pct(before.cols[2])];
      const near = (a, b, by) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= by);
      await t.key('Escape'); // out of the grid: the rendered table
      await sleep(250);
      const shown = await shape();
      await step(['clickCell', 1, 1]);
      const p = await t.cellCentre([1, 1]);
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'right', clickCount: 1 });
      await sleep(150);
      await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ['Reset column widths', '恢复默认列宽'].includes(b.textContent)).click()`);
      await sleep(200);
      const reset = await delim();
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = dashes(await delim());
      return same(
        [offered, near(wide, want, 1), near(grid.cols, shown.cols, 2), grid.cols[0] - before.cols[0] > 90, reset, undone],
        [true, true, true, true, '| --- | --- | --- |', wide],
      ).ok
        ? same(1, 1)
        : same({ offered, wide, want, grid: grid.cols, shown: shown.cols, before: before.cols, reset, undone }, 'see above');
    },
  },

  // ---- table: sorting by a column
  {
    id: 'table-sort-menu',
    area: 'table',
    name: 'Sort ascending and descending in the cell menu order the rows by that column, one undo step each',
    doc: `intro${CARET}\n\n| name | n |\n| --- | ---: |\n| **pear** | 10 |\n| apple | 9 |\n| fig |  |\n| *kiwi* | 100 |\n\nend`,
    run: async (t) => {
      const rows = async () => (await t.state()).doc.split('\n').slice(4, 8).map((line) => line.split('|')[1].trim()).join(' ');
      const at = () => js(`[document.activeElement.dataset.r + ',' + document.activeElement.dataset.c, document.activeElement.textContent]`);
      await step(['clickCell', 1, 1]);
      const menu = async (cell, labels) => {
        const p = await t.cellCentre(cell);
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'right', clickCount: 1 });
        await sleep(150);
        await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ${JSON.stringify(labels)}.includes(b.textContent)).click()`);
        await sleep(200);
      };
      await menu([0, 1], ['Sort ascending', '升序排序']); // numbers as numbers, the empty cell last
      const up = [await rows(), await at()];
      await menu([0, 1], ['Sort descending', '降序排序']);
      const down = await rows();
      await menu([3, 0], ['Sort ascending', '升序排序']); // by the text, not by its marks
      const names = [await rows(), await at()];
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = await rows();
      const head = (await t.state()).doc.split('\n').slice(2, 4).join('\n');
      return same(
        [up, down, names, undone, head],
        [['apple **pear** *kiwi* fig', ['1,1', '10']], '*kiwi* **pear** apple fig', ['apple fig *kiwi* **pear**', ['1,0', 'fig']], '*kiwi* **pear** apple fig', '| name | n |\n| --- | ---: |'],
      );
    },
  },

  // ---- table: formatting the text of a cell
  {
    id: 'table-cell-format-keys',
    area: 'table',
    name: 'Bold and Italic in a cell wrap the text selected in it, and take the marks off again',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const row = async () => (await sleep(300), (await t.state()).doc.split('\n')[5]);
      await step(['clickCell', 1, 1]);
      await t.key('Ctrl+A');
      await t.run('fmt:bold');
      const got = [await row(), await t.cell()];
      await t.run('fmt:bold');
      got.push(await row(), await t.cell());
      await t.run('fmt:italic');
      got.push(await row(), (await t.state()).doc.startsWith('intro\n\n| h0'));
      return same(got, ['| b0 | **b1** | b2 |', ['1,1', 'b1'], '| b0 | b1 | b2 |', ['1,1', 'b1'], '| b0 | *b1* | b2 |', true]);
    },
  },
  {
    id: 'table-cell-format-part',
    area: 'table',
    name: 'A format command works on part of a cell, and with nothing selected leaves the caret between the marks',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const row = async () => (await sleep(300), (await t.state()).doc.split('\n')[5]);
      await step(['clickCell', 1, 1]);
      await t.key('End');
      await t.key('Shift+ArrowLeft');
      await t.run('fmt:strike');
      const got = [await row(), await t.cell()];
      await t.key('End');
      await t.run('fmt:code');
      await t.type('x');
      got.push(await row());
      await t.key('Home');
      await t.key('Shift+ArrowRight');
      await t.run('fmt:underline');
      got.push(await row());
      await t.run('fmt:underline');
      got.push(await row());
      return same(got, ['| b0 | b~~1~~ | b2 |', ['1,1', '1'], '| b0 | b~~1~~`x` | b2 |', '| b0 | <u>b</u>~~1~~`x` | b2 |', '| b0 | b~~1~~`x` | b2 |']);
    },
  },
  {
    id: 'table-cell-format-break',
    area: 'table',
    name: 'Marks around a selection that spans a line break of the cell keep the break',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const row = async () => (await sleep(300), (await t.state()).doc.split('\n')[5]);
      await step(['clickCell', 1, 1]);
      await t.key('Home');
      await t.key('ArrowRight');
      await t.key('Shift+Enter');
      await t.key('Ctrl+A');
      await t.run('fmt:bold');
      const got = [await row()];
      await t.run('fmt:bold');
      got.push(await row());
      await t.key('End');
      await t.key('Shift+ArrowLeft');
      await t.run('fmt:code');
      got.push(await row());
      return same(got, ['| b0 | **b<br>1** | b2 |', '| b0 | b<br>1 | b2 |', '| b0 | b<br>`1` | b2 |']);
    },
  },
  {
    id: 'table-cell-format-punct',
    area: 'table',
    name: 'Bold on a selection edged by punctuation puts the marks inside it, where they work',
    doc: `intro${CARET}\n\n| h0 | h1 |\n| --- | --- |\n| 知道「她」指 | a1 |\n\nend`,
    run: async (t) => {
      const row = async () => (await sleep(300), (await t.state()).doc.split('\n')[4]);
      await step(['clickCell', 0, 0]);
      await t.key('Home');
      await t.key('ArrowRight');
      await t.key('ArrowRight');
      for (let i = 0; i < 3; i++) await t.key('Shift+ArrowRight');
      const picked = (await t.cell())[1];
      await t.run('fmt:bold');
      const got = [picked, await row(), (await t.cell())[1]];
      await t.run('fmt:bold');
      got.push(await row());
      return same(got, ['「她」', '| 知道「**她**」指 | a1 |', '她', '| 知道「她」指 | a1 |']);
    },
  },
  {
    id: 'table-cell-format-empty',
    area: 'table',
    name: 'A format command twice with nothing selected takes its marks away again',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const row = async () => (await sleep(300), (await t.state()).doc.split('\n')[5]);
      await step(['clickCell', 1, 1]);
      await t.key('End');
      await t.run('fmt:bold');
      const got = [await row()];
      await t.run('fmt:bold');
      got.push(await row());
      await t.type('x');
      got.push(await row());
      return same(got, ['| b0 | b1**** | b2 |', '| b0 | b1 | b2 |', '| b0 | b1x | b2 |']);
    },
  },
  {
    id: 'table-cells-format',
    area: 'table',
    name: 'A format command on selected cells marks each of them, again takes the marks off, one Undo each',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      const doc = (await t.state()).doc;
      const body = async () => (await sleep(300), (await t.state()).doc.split('\n').slice(2, 7).join('\n'));
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [1, 1]);
      await t.run('fmt:bold');
      const got = [await body(), (await t.cells()).length, (await t.cell())[0].includes('md-table-edit')];
      await t.run('fmt:bold');
      got.push((await body(), (await t.state()).doc === doc));
      await t.run('fmt:strike');
      await sleep(700);
      await t.key('Ctrl+Z');
      await sleep(300);
      got.push((await t.state()).doc === doc);
      await t.colHandle(2);
      await t.run('fmt:italic');
      got.push(await body());
      await t.handle(2);
      await t.run('fmt:code');
      got.push((await body()).split('\n')[4]);
      return same(got, [
        '| h0 | h1 | h2 |\n| --- | --- | --- |\n| **a0** | **a1** | a2 |\n| **b0** | **b1** | b2 |\n| c0 | c1 | c2 |',
        4,
        true,
        true,
        true,
        '| h0 | h1 | *h2* |\n| --- | --- | --- |\n| a0 | a1 | *a2* |\n| b0 | b1 | *b2* |\n| c0 | c1 | *c2* |',
        '| `c0` | `c1` | `*c2*` |',
      ]);
    },
  },

  // ---- table: a block of cells
  {
    id: 'table-cells-drag',
    area: 'table',
    name: 'Dragging from one cell to another selects the cells between them, not rows',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [1, 1]);
      const down = await t.cells();
      await t.dragCells([2, 2], [1, 1]);
      return same([down, await t.cells(), await t.rows(), (await t.state()).doc === doc], [['0,0', '0,1', '1,0', '1,1'], ['1,1', '1,2', '2,1', '2,2'], [], true]);
    },
  },
  {
    id: 'table-cells-text',
    area: 'table',
    name: 'A drag that stays inside one cell still selects its text',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 1, 1]);
      const box = await js(`(() => {
        const b = document.querySelector('.cm-content .md-table-edit [data-r="1"][data-c="1"]').getBoundingClientRect();
        return { left: b.left, right: b.right, y: b.top + b.height / 2 };
      })()`);
      const send = async (type, x, extra) => {
        win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(box.y), ...extra });
        await sleep(60);
      };
      const held = { modifiers: ['leftButtonDown'], button: 'left' };
      await send('mouseDown', box.left + 3, { button: 'left', clickCount: 1 });
      await send('mouseMove', (box.left + box.right) / 2, held);
      await send('mouseMove', box.right - 3, held);
      await send('mouseUp', box.right - 3, { button: 'left', clickCount: 1 });
      await sleep(100);
      return same([await t.cells(), await t.cell()], [[], ['1,1', 'b1']]);
    },
  },
  {
    id: 'table-cells-back',
    area: 'table',
    name: 'Dragged out and back, the first cell stays selected as a cell',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      await t.dragCells([1, 1], [1, 2], { back: true });
      return same(await t.cells(), ['1,1']);
    },
  },
  {
    id: 'table-cells-closed',
    area: 'table',
    name: 'A press on a table that is not being edited goes on as a drag over its cells',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await t.dragCells([0, 1], [2, 2]);
      return same(await t.cells(), ['0,1', '0,2', '1,1', '1,2', '2,1', '2,2']);
    },
  },
  {
    id: 'table-cells-delete',
    area: 'table',
    name: 'Delete empties the selected cells and keeps the rows; one Undo brings the text back',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 1], [1, 2]);
      await t.key('Delete');
      await sleep(150);
      const after = (await t.state()).doc;
      const kept = await t.cells();
      await t.key('Ctrl+Z');
      await sleep(150);
      return same(
        [after, kept, (await t.state()).doc === doc],
        ['intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 |  |  |\n| b0 |  |  |\n| c0 | c1 | c2 |\n\nend', ['0,1', '0,2', '1,1', '1,2'], true],
      );
    },
  },
  {
    id: 'table-cells-header',
    area: 'table',
    name: 'The header can be part of the selection and is emptied like any cell',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      await t.dragCells([-1, 1], [0, 1]);
      const picked = await t.cells();
      await t.key('Backspace');
      await sleep(150);
      return same([picked, (await t.state()).doc], [['-1,1', '0,1'], 'intro\n\n| h0 |  | h2 |\n| --- | --- | --- |\n| a0 |  | a2 |\n| b0 | b1 | b2 |\n| c0 | c1 | c2 |\n\nend']);
    },
  },
  {
    id: 'table-cells-copy-paste',
    area: 'table',
    name: 'Copied cells are Markdown rows and an HTML table; pasted, they add the rows and columns they lack',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      clipboard.clear();
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [1, 1]);
      await t.key('Ctrl+C');
      await sleep(150);
      const html = await js(`(() => {
        const dt = new DataTransfer();
        document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
        return dt.getData('text/html');
      })()`);
      const text = (await clipboard.readText()).replace(/\r\n/g, '\n');
      // into the cell being edited: the block starts there, and the table grows for it
      await step(['clickCell', 2, 2]);
      win.webContents.paste();
      await sleep(250);
      const edge = [(await t.state()).doc, await t.cells()];
      // one Undo takes the pasted cells and the row and column added for them away again
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = (await t.state()).doc;
      await t.key('Ctrl+Y');
      await sleep(200);
      // onto a selection: from its top left corner
      await t.dragCells([1, 1], [1, 2]);
      win.webContents.paste();
      await sleep(250);
      return same(
        [text, html, ...edge, undone, (await t.state()).doc, await t.cells()],
        [
          '| a0 | a1 |\n| b0 | b1 |',
          '<table><tbody><tr><td>a0</td><td>a1</td></tr><tr><td>b0</td><td>b1</td></tr></tbody></table>',
          'intro\n\n| h0 | h1 | h2 |  |\n| --- | --- | --- | --- |\n| a0 | a1 | a2 |  |\n| b0 | b1 | b2 |  |\n| c0 | c1 | a0 | a1 |\n|  |  | b0 | b1 |\n\nend',
          ['2,2', '2,3', '3,2', '3,3'],
          'intro\n\n' + CELLS_DOC + '\n\nend',
          'intro\n\n| h0 | h1 | h2 |  |\n| --- | --- | --- | --- |\n| a0 | a1 | a2 |  |\n| b0 | a0 | a1 |  |\n| c0 | b0 | b1 | a1 |\n|  |  | b0 | b1 |\n\nend',
          ['1,1', '1,2', '2,1', '2,2'],
        ],
      );
    },
  },
  {
    id: 'table-cells-cut',
    area: 'table',
    name: 'Ctrl+X and Edit › Cut take the text of the selected cells and leave them empty',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      clipboard.clear();
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [0, 1]);
      await t.key('Ctrl+X');
      await sleep(150);
      const keys = await clipboard.readText();
      await t.dragCells([2, 1], [2, 2]);
      win.webContents.cut();
      await sleep(200);
      return same(
        [keys, await clipboard.readText(), (await t.state()).doc],
        ['| a0 | a1 |', '| c1 | c2 |', 'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n|  |  | a2 |\n| b0 | b1 | b2 |\n| c0 |  |  |\n\nend'],
      );
    },
  },
  {
    id: 'table-cells-keys',
    area: 'table',
    name: 'Shift+click and Shift+arrows extend the cells, an arrow or Esc goes back to one cell',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await step(['clickCell', 0, 0]);
      await t.clickCellWith(1, 1, ['shift']);
      const clicked = await t.cells();
      await t.key('Shift+ArrowRight');
      await t.key('Shift+ArrowDown');
      const grown = await t.cells();
      await t.clickCellWith(0, 1, ['shift']);
      const shrunk = await t.cells();
      await t.key('ArrowDown');
      const moved = [await t.cells(), (await t.cell())[0]];
      await t.dragCells([0, 0], [1, 0]);
      await t.key('Escape');
      return same(
        [clicked, grown.length, shrunk, ...moved, await t.cells(), (await t.cell())[0], (await t.state()).doc === doc],
        [['0,0', '0,1', '1,0', '1,1'], 9, ['0,0', '0,1'], [], '1,1', [], '1,0', true],
      );
    },
  },
  {
    id: 'table-cells-menu',
    area: 'table',
    name: 'A right-click inside the selected cells keeps them and offers Clear cells',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      await t.dragCells([1, 0], [2, 1]);
      const at = await centreOf('.cm-content .md-table-edit [data-r="2"][data-c="0"]');
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
      await sleep(150);
      const kept = await t.cells();
      const labels = await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].slice(0, 3).map((b) => b.textContent)`);
      await js(`[...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((b) => ['Clear cells', '清空单元格'].includes(b.textContent)).click()`);
      await sleep(150);
      return same(
        [kept, labels.length, (await t.state()).doc],
        [['1,0', '1,1', '2,0', '2,1'], 3, 'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a2 |\n|  |  | b2 |\n|  |  | c2 |\n\nend'],
      );
    },
  },
  {
    id: 'table-cells-paste-fill',
    area: 'table',
    name: 'Text pasted on selected cells fills them all; copied cells are repeated over a larger selection',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [1, 1]);
      await t.paste({ text: 'x' });
      const filled = [(await t.state()).doc, await t.cells()];
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = (await t.state()).doc;
      // the two cells of a row, copied and pasted over three rows of three
      await t.dragCells([0, 0], [0, 1]);
      await t.key('Ctrl+C');
      await sleep(150);
      await t.dragCells([0, 0], [2, 2]);
      win.webContents.paste();
      await sleep(250);
      return same(
        [...filled, undone, (await t.state()).doc],
        [
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| x | x | a2 |\n| x | x | b2 |\n| c0 | c1 | c2 |\n\nend',
          ['0,0', '0,1', '1,0', '1,1'],
          'intro\n\n' + CELLS_DOC + '\n\nend',
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a0 |\n| a0 | a1 | a0 |\n| a0 | a1 | a0 |\n\nend',
        ],
      );
    },
  },
  {
    id: 'table-cells-paste-sheet',
    area: 'table',
    name: 'A table from a spreadsheet, a web page or Markdown source pastes cell by cell; one cell stays text',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      // tab-separated text, into the cell being edited
      await step(['clickCell', 1, 1]);
      await t.paste({ text: 'x\ty\r\n1\t2\r\n' });
      const tabs = [(await t.state()).doc, await t.cells()];
      // an HTML table wins over the text beside it, and brings a row along
      await step(['clickCell', 2, 0]);
      await t.paste({ text: 'no', html: '<table><tr><th>p</th><td>q<br>r</td></tr><tr><td>s</td><td> t|u </td></tr></table>' });
      const web = (await t.state()).doc;
      // Markdown rows
      await step(['clickCell', 0, 0]);
      await t.paste({ text: '| m | n |\n| --- | --- |\n| o | p |' });
      const md = (await t.state()).doc;
      // a single cell from a spreadsheet goes in at the caret, like any text
      await step(['clickCell', 0, 2]);
      await t.key('End');
      await t.paste({ text: 'Z', html: '<table><tr><td>Z</td></tr></table>' });
      await sleep(250);
      return same(
        [...tabs, web, md, (await t.state()).doc, await t.cells()],
        [
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a2 |\n| b0 | x | y |\n| c0 | 1 | 2 |\n\nend',
          ['1,1', '1,2', '2,1', '2,2'],
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a2 |\n| b0 | x | y |\n| p | q<br>r | 2 |\n| s | t\\|u |  |\n\nend',
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| m | n | a2 |\n| o | p | y |\n| p | q<br>r | 2 |\n| s | t\\|u |  |\n\nend',
          'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| m | n | a2Z |\n| o | p | y |\n| p | q<br>r | 2 |\n| s | t\\|u |  |\n\nend',
          [],
        ],
      );
    },
  },
  {
    id: 'table-cells-paste-blocks',
    area: 'table',
    name: 'Paragraphs and line breaks in a pasted HTML cell stay apart as lines',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      await t.paste({ text: 'no', html: '<table><tr><td><p>first</p><p>second <b>bold</b></p></td><td><div>one</div>two<br><br></td></tr><tr><td><ul><li>x</li><li>y</li></ul></td><td>plain</td></tr></table>' });
      return same((await t.state()).doc, 'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| first<br>second bold | one<br>two | a2 |\n| x<br>y | plain | b2 |\n| c0 | c1 | c2 |\n\nend');
    },
  },
  {
    id: 'table-cells-shift-arrow-tall',
    area: 'table',
    name: 'Shift+Down and Shift+Up leave a one-line cell that a taller cell beside it has made high',
    doc: `intro${CARET}\n\n| h0 | h1 |\n| --- | --- |\n| one<br>two<br>three<br>four | a1 |\n| b0 | b1 |\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 1]);
      const high = await js(`document.activeElement.getBoundingClientRect().height > 60`);
      await t.key('Shift+ArrowDown');
      const down = await t.cells();
      await step(['clickCell', 0, 1]);
      await t.key('Shift+ArrowUp');
      return same([high, down, await t.cells()], [true, ['0,1', '1,1'], ['-1,1', '0,1']]);
    },
  },
  {
    id: 'table-cells-select-all',
    area: 'table',
    name: 'Ctrl+A takes the text of the cell, then every cell of the table; on selected cells, all at once',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await step(['clickCell', 1, 1]);
      await t.key('Ctrl+A');
      await sleep(120);
      const first = [await t.cells(), await t.cell()];
      await t.key('Ctrl+A');
      await sleep(120);
      const second = [(await t.cells()).length, (await t.cell())[0].includes('md-cells-selected')];
      await t.key('Escape');
      await t.dragCells([0, 0], [0, 1]);
      await t.key('Ctrl+A');
      await sleep(120);
      const third = (await t.cells()).length;
      // the selection is the table's, not the document's
      await t.key('Delete');
      await sleep(150);
      return same(
        [...first, ...second, third, (await t.state()).doc, doc.length > 0],
        [[], ['1,1', 'b1'], 12, true, 12, 'intro\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n|  |  |  |\n\nend', true],
      );
    },
  },
  {
    id: 'table-cells-menu-range',
    area: 'table',
    name: 'Delete rows, delete columns and alignment in the menu work on all the selected cells',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    fresh: true,
    run: async (t) => {
      const doc = (await t.state()).doc;
      const menu = async (cell, labels) => {
        const at = await t.cellCentre(cell);
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'right', clickCount: 1 });
        await sleep(150);
        const done = await js(`(() => {
          const b = [...document.querySelectorAll('.md-tbl-menu:not([hidden]) button')].find((x) => ${JSON.stringify(labels)}.includes(x.textContent));
          if (!b || b.disabled) return false;
          b.click();
          return true;
        })()`);
        await sleep(200);
        return done;
      };
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 1], [1, 2]);
      const cols = [await menu([1, 1], ['Delete selected columns', '删除选中的列']), (await t.state()).doc];
      await t.key('Ctrl+Z');
      await sleep(200);
      const undone = (await t.state()).doc === doc;
      await t.dragCells([0, 0], [1, 1]);
      const align = [await menu([0, 0], ['Align right', '右对齐']), (await t.state()).doc];
      await t.dragCells([0, 0], [1, 0]);
      const rows = [await menu([1, 0], ['Delete selected rows', '删除选中的行']), (await t.state()).doc];
      // every column is selected: the table has to keep one
      await t.dragCells([-1, 0], [0, 2]);
      const all = await menu([0, 1], ['Delete selected columns', '删除选中的列']);
      return same(
        [...cols, undone, ...align, ...rows, all],
        [
          true,
          'intro\n\n| h0 |\n| --- |\n| a0 |\n| b0 |\n| c0 |\n\nend',
          true,
          true,
          'intro\n\n| h0 | h1 | h2 |\n| ---: | ---: | --- |\n| a0 | a1 | a2 |\n| b0 | b1 | b2 |\n| c0 | c1 | c2 |\n\nend',
          true,
          'intro\n\n| h0 | h1 | h2 |\n| ---: | ---: | --- |\n| c0 | c1 | c2 |\n\nend',
          false,
        ],
      );
    },
  },
  {
    id: 'table-arrow-keys',
    area: 'table',
    name: 'An arrow at the end of a cell\'s text walks on to the next cell, and out of the table above the header',
    doc: `intro\n\n${CELLS_DOC}\n\nend${CARET}`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      const at = async () => (await t.cell())[0];
      await step(['clickCell', 0, 0]);
      await t.key('Home');
      await t.key('ArrowRight');
      const inside = await at();
      await t.key('End');
      await t.key('ArrowRight');
      const right = await at();
      await t.key('ArrowDown');
      const down = await at();
      await t.key('Home');
      await t.key('ArrowLeft');
      const left = await at();
      await t.key('Home');
      await t.key('ArrowLeft');
      const wrapped = await at();
      await t.key('ArrowUp');
      const header = await at();
      await t.key('ArrowUp');
      await sleep(200);
      const st = await t.state();
      return same([inside, right, down, left, wrapped, header, st.line, st.doc === doc], ['0,0', '0,1', '1,1', '1,0', '0,2', '-1,2', 2, true]);
    },
  },
  {
    id: 'table-arrow-keys-lines',
    area: 'table',
    name: 'Arrows enter a cell of several lines at the near end and walk through its lines',
    doc: `intro${CARET}\n\n| h0 | h1 |\n| --- | --- |\n| a0 | a1 |\n| ${Array(70).fill('word').join(' ')} | b1 |\n| c0 | c1 |\n\nend`,
    run: async (t) => {
      // where the caret is: the cell, and whether it is at the start or the end of its text
      const at = () => js(`(() => {
        const el = document.activeElement;
        const s = getSelection();
        const before = document.createRange();
        before.selectNodeContents(el);
        before.setEnd(s.focusNode, s.focusOffset);
        const n = before.toString().length;
        return el.dataset.r + ',' + el.dataset.c + (n === 0 ? ' start' : n === el.textContent.length ? ' end' : ' inside');
      })()`);
      await step(['clickCell', 0, 0]);
      const lines = await js(`document.querySelector('.cm-content td[data-r="1"][data-c="0"]').getBoundingClientRect().height > 60`);
      await t.key('ArrowDown');
      const entered = await at();
      await t.key('ArrowDown');
      const second = await at();
      await step(['clickCell', 2, 0]);
      await t.key('ArrowUp');
      const fromBelow = await at();
      await t.key('ArrowUp');
      return same([lines, entered, second, fromBelow, await at()], [true, '1,0 start', '1,0 inside', '1,0 end', '1,0 inside']);
    },
  },
  {
    id: 'table-cells-triple',
    area: 'table',
    name: 'A triple click selects the cell itself, which copies as its text',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      clipboard.clear();
      await step(['clickCell', 0, 0]);
      const at = await t.cellCentre([1, 1]);
      await t.click(at.x, at.y, 3);
      const picked = [await t.cells(), (await t.cell())[0]];
      await t.key('Ctrl+C');
      await sleep(150);
      const text = await clipboard.readText();
      await t.key('Delete');
      await sleep(150);
      return same(
        [...picked, text, (await t.state()).doc],
        [['1,1'], 'md-block md-table md-table-edit md-cells-selected', 'b1', 'intro\n\n| h0 | h1 | h2 |\n| --- | --- | --- |\n| a0 | a1 | a2 |\n| b0 |  | b2 |\n| c0 | c1 | c2 |\n\nend'],
      );
    },
  },
  {
    id: 'table-cells-shift-arrow',
    area: 'table',
    name: 'Shift+arrow selects text inside a cell and, at the end of it, goes on to the next cell',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      const doc = (await t.state()).doc;
      await step(['clickCell', 1, 1]);
      await t.key('End');
      await t.key('Shift+ArrowLeft');
      const inside = [await t.cells(), await t.cell()];
      await t.key('ArrowRight');
      await t.key('Shift+ArrowRight');
      const right = await t.cells();
      await t.key('Shift+ArrowDown');
      const down = await t.cells();
      // upwards from a caret: the cell has one line, so there is no line above to go to
      await step(['clickCell', 0, 2]);
      await t.key('Shift+ArrowUp');
      const up = await t.cells();
      // at the last column there is no next cell
      await step(['clickCell', 2, 2]);
      await t.key('End');
      await t.key('Shift+ArrowRight');
      return same(
        [...inside, right, down, up, await t.cells(), (await t.cell())[0], (await t.state()).doc === doc],
        [[], ['1,1', '1'], ['1,1', '1,2'], ['1,1', '1,2', '2,1', '2,2'], ['-1,2', '0,2'], [], '2,2', true],
      );
    },
  },
  {
    id: 'table-cells-autoscroll',
    area: 'table',
    name: 'Held at the bottom edge, a drag over cells scrolls on and takes the rows that come into view',
    doc: `intro${CARET}\n\n| n | v |\n| --- | --- |\n${Array.from({ length: 80 }, (_, i) => `| r${i} | v${i} |`).join('\n')}\n\nend`,
    run: async (t) => {
      await step(['clickCell', 0, 0]);
      const send = async (type, at, extra = {}) => {
        win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), ...extra });
        await sleep(60);
      };
      const held = { modifiers: ['leftButtonDown'], button: 'left' };
      const a = await t.cellCentre([0, 0]);
      const b = await t.cellCentre([1, 1]);
      const edge = await js(`(() => {
        const port = window.__ink.view().scrollDOM.getBoundingClientRect();
        return { y: port.bottom - 6, top: window.__ink.view().scrollDOM.scrollTop };
      })()`);
      await send('mouseDown', a, { button: 'left', clickCount: 1 });
      await send('mouseMove', b, held);
      const before = (await t.cells()).length;
      await send('mouseMove', { x: b.x, y: edge.y }, held);
      const reached = (await t.cells()).length;
      await sleep(900); // the mouse does not move: the table scrolls under it
      await send('mouseUp', { x: b.x, y: edge.y }, { button: 'left', clickCount: 1 });
      await sleep(150);
      const after = await js('window.__ink.view().scrollDOM.scrollTop');
      const cells = await t.cells();
      return same(
        [before, reached > before, after > edge.top + 100, cells.length > reached + 8, cells[0], (await t.cell())[0].includes('md-cells-selected')],
        [4, true, true, true, '0,0', true],
      );
    },
  },
  {
    id: 'table-cells-click-away',
    area: 'table',
    name: 'A click outside the table ends the selection of cells without an error',
    doc: `intro${CARET}\n\n${CELLS_DOC}\n\nend`,
    run: async (t) => {
      await js(`(() => {
        window.__tableErrors = [];
        window.addEventListener('error', (e) => window.__tableErrors.push(e.message));
      })()`);
      await step(['clickCell', 0, 0]);
      await t.dragCells([0, 0], [1, 1]);
      const picked = (await t.cells()).length;
      await step(['clickText', 'intro']);
      return same([picked, await t.cells(), await js('window.__tableErrors')], [4, [], []]);
    },
  },

  // ---- images
  {
    id: 'image-view-button',
    area: 'image',
    name: 'A selected image has a button that opens it full size; 0 shows real pixels, Esc closes',
    doc: 'Intro\n\n![big](big.svg)\n\nafter‸',
    run: async (t) => {
      await sleep(300);
      const pic = await centreOf('.cm-content .md-inline-image img');
      if (!pic) return { ok: false, actual: 'image not rendered', expected: 'the image renders' };
      await t.click(pic.x, pic.y);
      const btn = await centreOf('.cm-content .md-inline-image .md-img-view');
      if (!btn) return { ok: false, actual: 'no view button on the selected image', expected: 'a view button' };
      await t.click(btn.x, btn.y);
      return checkImageView(t, 'Intro\n\n![big](big.svg)\n\nafter');
    },
  },
  {
    id: 'image-view-menu',
    area: 'image',
    name: 'View Full Size in the image right-click menu opens the full-size view',
    doc: 'Intro\n\n![big](big.svg)\n\nafter‸',
    run: async (t) => {
      await sleep(300);
      const pic = await centreOf('.cm-content .md-inline-image img');
      if (!pic) return { ok: false, actual: 'image not rendered', expected: 'the image renders' };
      await js(`document.querySelector('.cm-content .md-inline-image img').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${pic.x}, clientY: ${pic.y} }))`);
      await sleep(150);
      const item = await centreOf('.ctx-menu .ctx-item');
      if (!item) return { ok: false, actual: 'no image menu', expected: 'the image menu' };
      await t.click(item.x, item.y);
      return checkImageView(t, 'Intro\n\n![big](big.svg)\n\nafter');
    },
  },
  {
    id: 'image-view-live',
    area: 'image',
    name: 'Clicking the picture under the image source being edited opens it full size',
    doc: 'Intro\n\n![big](big.svg)‸',
    run: async (t) => {
      await sleep(300);
      const pic = await centreOf('.cm-content .md-live-image img');
      if (!pic) return { ok: false, actual: 'no picture under the source', expected: 'the picture under the source' };
      await t.click(pic.x, pic.y);
      const res = await checkImageView(t, 'Intro\n\n![big](big.svg)');
      const st = await t.state();
      if (res.ok && st.line !== 3) return { ok: false, actual: `caret moved to line ${st.line}`, expected: 'caret stays on the image line' };
      return res;
    },
  },
  {
    id: 'image-in-table-drag',
    area: 'image',
    name: 'Pressing a picture in an open table grid and moving a little does not crash the page',
    doc: 'x\u2038\n\n| a | b |\n| --- | --- |\n| ![](pic.png) | ![](pic.png) |\n\nafter',
    run: async (t) => {
      await sleep(300);
      // opening a cell swaps its <img> for the source; a drag starting from that picture crashed
      // the renderer (Chromium's DragImageForImage on an image without layout)
      const press = async () => {
        const at = await js(`(() => { const im = document.querySelector('.cm-content .md-table img'); if (!im) return null; const b = im.getBoundingClientRect(); return { x: b.left + Math.min(b.width, innerWidth - b.left) / 2, y: (Math.max(b.top, 0) + Math.min(b.bottom, innerHeight)) / 2 }; })()`);
        if (!at) return false;
        const send = async (type, x, y, extra = {}) => {
          win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra });
          await sleep(40);
        };
        await send('mouseMove', at.x, at.y);
        await send('mouseDown', at.x, at.y, { button: 'left', clickCount: 1 });
        await sleep(100);
        for (let k = 1; k <= 8; k++) await send('mouseMove', at.x + k * 3, at.y + k * 2, { button: 'left', modifiers: ['leftButtonDown'] });
        await send('mouseUp', at.x + 24, at.y + 16, { button: 'left', clickCount: 1 });
        await sleep(400);
        return true;
      };
      const pressed = [await press(), await press()];
      const alive = !win.webContents.isCrashed() && (await js('true').catch(() => false));
      return { ok: alive && pressed.every(Boolean), actual: JSON.stringify({ pressed, alive }), expected: 'both presses land on a picture and the page stays alive' };
    },
  },
  {
    id: 'diagram-view',
    area: 'image',
    name: 'Expand on a Mermaid diagram opens the zoom view and Esc puts the diagram back',
    doc: 'Intro\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nafter‸',
    run: async (t) => {
      await sleep(1500); // Mermaid renders asynchronously
      const btn = await centreOf('.cm-content .md-diagram-frame button[aria-haspopup="dialog"]');
      if (!btn) return { ok: false, actual: 'no expand button', expected: 'the diagram renders with an expand button' };
      await t.click(btn.x, btn.y);
      await sleep(250);
      const opened = await js(`!!document.querySelector('dialog.md-diagram-dialog[open] .md-diagram-viewport > svg')`);
      await t.key('Escape');
      await sleep(250);
      const back = await js(`!document.querySelector('dialog.md-diagram-dialog') && !!document.querySelector('.cm-content .md-diagram-holder > svg')`);
      return { ok: opened && back, actual: JSON.stringify({ opened, back }), expected: 'opens with the diagram, Esc puts it back in the document' };
    },
  },
  {
    id: 'project-yaml',
    area: 'project',
    name: 'posemark.yml opens as YAML: line numbers, plain quotes, problems on their lines, no Markdown commands; a .md switches back',
    doc: '‸',
    run: async (t) => {
      const yml = path.join(work, 'posemark.yml');
      fs.writeFileSync(yml, 'pdf-paper: A9\n\nfont-size: 20\n'); // two blocks, so focus mode would dim one
      // front matter the Markdown document must still have read after the round trip
      await js(`(() => { const v = window.__ink.view(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: '---\\ntypora-root-url: pics\\n---\\n\\n# One\\n\\nTwo\\n' } }); })()`);
      await t.run('file:save'); // the scratch document, so switching files asks nothing
      await t.run('view:focusMode'); // on in Markdown, suspended in YAML
      await js(`window.__ink.openPath(${JSON.stringify(yml)})`);
      await sleep(400);
      const opened = await js(`({
        body: document.body.classList.contains('doc-yaml'),
        yaml: !!document.querySelector('.cm-editor.cm-yaml .cm-lineNumbers'),
        outline: document.querySelector('#outline').textContent.trim(),
        dimmed: !!document.querySelector('.cm-focus-dim'),
      })`);
      // a picture dragged over the YAML leaves no "drop to insert" overlay behind
      opened.dropHint = await js(`(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])], 'a.png', { type: 'image/png' }));
        const host = document.querySelector('#editor .cm-content');
        for (const type of ['dragover', 'drop']) host.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
        return document.querySelector('.drop-hint').hidden;
      })()`);
      await js(`(() => { const v = window.__ink.view(); v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); })()`);
      await t.type('wechat-accent: "#d4380d"');
      await t.run('fmt:bold'); // not for YAML: nothing happens
      await sleep(600); // the check runs 300 ms after typing
      const after = await js(`({
        doc: window.__ink.view().state.doc.toString(),
        marks: [...document.querySelectorAll('.cm-content .cm-diag')].map((l) => l.className.includes('warning') ? 'w' : 'e'),
        tip: document.querySelector('.cm-content .cm-diag')?.title || '',
      })`);
      await t.run('file:save');
      await js(`window.__ink.openPath(${JSON.stringify(docPath)})`);
      await sleep(300);
      const back = await js(`({
        markdown: !document.body.classList.contains('doc-yaml') && !document.querySelector('.cm-lineNumbers') && !document.querySelector('.cm-diag'),
        rootUrl: window.__ink.state.docMeta.rootUrl,
        dimmed: !!document.querySelector('.cm-focus-dim'),
      })`);
      await t.run('view:focusMode'); // off again for whatever runs next
      const ok =
        opened.body && opened.yaml && /posemark\.yml/.test(opened.outline) && !opened.dimmed && opened.dropHint &&
        after.doc === 'pdf-paper: A9\n\nfont-size: 20\nwechat-accent: "#d4380d"' &&
        after.marks.join('') === 'ww' && /paper size|纸张/.test(after.tip) &&
        back.markdown && /\/pics$/.test(back.rootUrl) && back.dimmed;
      return { ok, actual: JSON.stringify({ opened, after, back }), expected: 'YAML mode (focus mode suspended, no drop overlay), straight quotes, two warned lines (A9, font-size); Markdown again after with its front matter read and focus mode back' };
    },
  },
  {
    id: 'copy-ubb',
    area: 'export',
    name: 'Copy as UBB puts forum BBCode on the clipboard, formulas as TeX',
    doc: '# Title\n\nSay **hi** to $x^2$ and [them](https://example.com)‸',
    run: async (t) => {
      clipboard.writeText('(nothing copied)');
      await t.run('export:copyUbb');
      await sleep(400);
      const copied = String(await clipboard.readText()).replace(/\r\n/g, '\n');
      const flash = await js(`document.querySelector('#flash')?.textContent || ''`);
      const want = '[size=6][b]Title[/b][/size]\n\nSay [b]hi[/b] to $x^2$ and [url=https://example.com]them[/url]';
      return { ok: copied === want && /UBB/.test(flash), actual: JSON.stringify({ copied, flash }), expected: want };
    },
  },
];

// Bugs found by this suite and not fixed yet. id -> what goes wrong.
const KNOWN = {
};

// ---------------------------------------------------------------------------
// driver
// ---------------------------------------------------------------------------
let win;
let current = '(startup)';
const errors = [];
const js = (source) => win.webContents.executeJavaScript(source, true);

function centreOf(sel) {
  return js(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
}

// The full-size view is open on the 2400px fixture: it starts fitted to the window (below 100%),
// 0 shows it at its real width, Esc closes it, and the document is untouched.
async function checkImageView(t, doc) {
  await sleep(250);
  const opened = await js(`(() => {
    const d = document.querySelector('dialog.md-diagram-dialog[open]');
    const img = d && d.querySelector('.md-diagram-viewport > img');
    return img && { label: d.querySelector('.md-diagram-zoom-label').textContent, complete: img.complete };
  })()`);
  await t.key('0');
  await sleep(150);
  const width = await js(`(() => {
    const img = document.querySelector('dialog[open] .md-diagram-viewport > img');
    return img && Math.round(img.getBoundingClientRect().width);
  })()`);
  await t.key('Escape');
  await sleep(250);
  const closed = await js(`!document.querySelector('dialog.md-diagram-dialog')`);
  const st = await t.state();
  const ok = !!opened && parseInt(opened.label, 10) < 100 && width === 2400 && closed && st.doc === doc;
  return { ok, actual: JSON.stringify({ opened, width, closed, doc: st.doc }), expected: 'opens fitted (<100%), 0 gives 2400px, Esc closes, document unchanged' };
}

function parseMarked(marked) {
  let doc = '';
  let anchor = null;
  let head = null;
  for (const ch of marked) {
    if (ch === CARET) anchor = head = doc.length;
    else if (ch === SEL_START) anchor = doc.length;
    else if (ch === SEL_END) head = doc.length;
    else doc += ch;
  }
  if (anchor == null) anchor = head = doc.length;
  if (head == null) head = anchor;
  return { doc, anchor, head };
}

const t = {
  async setDoc(marked, { fresh = false } = {}) {
    const { doc, anchor, head } = parseMarked(marked);
    await js(`(() => {
      const v = window.__ink.view();
      const T = v.state.update({}).constructor;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify(doc)} },
        selection: { anchor: ${anchor}, head: ${head} }, annotations: T.addToHistory.of(false) });
      v.focus();
    })()`);
    await sleep(fresh ? 650 : 120); // past the history grouping delay when undo is tested
  },
  async state() {
    return js(`(() => {
      const s = window.__ink.view().state;
      const d = s.doc.toString();
      const r = s.selection.main;
      const text = r.empty ? d.slice(0, r.head) + '${CARET}' + d.slice(r.head)
        : d.slice(0, r.from) + '${SEL_START}' + d.slice(r.from, r.to) + '${SEL_END}' + d.slice(r.to);
      return { doc: d, text, head: r.head, line: s.doc.lineAt(r.head).number };
    })()`);
  },
  head: () => js('window.__ink.view().state.selection.main.head'),
  linesOf: (heads) => js(`(${JSON.stringify(heads)}).map((h) => window.__ink.view().state.doc.lineAt(h).number)`),
  async key(spec) {
    const parts = spec.split('+');
    const name = parts.pop();
    const keyCode = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }[name] || name;
    const modifiers = parts.map((m) => ({ Ctrl: 'control', Shift: 'shift', Alt: 'alt' })[m]);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(70);
  },
  async type(text) {
    for (const ch of text) {
      win.webContents.sendInputEvent({ type: 'char', keyCode: ch });
      await sleep(35);
    }
    await sleep(60);
  },
  async click(x, y, count = 1) {
    // a double or triple click is the same press repeated with a growing click count
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      for (const type of ['mouseDown', 'mouseUp']) {
        win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount });
        await sleep(30);
      }
    }
    await sleep(150);
  },
  // Plain text goes through the real clipboard and Paste; rich text is handed to the page as a
  // paste event carrying both flavours, like a copy from a browser would.
  async paste({ text = '', html = '' }) {
    if (!html) {
      clipboard.writeText(text);
      win.webContents.paste();
    } else {
      await js(`(() => {
        const dt = new DataTransfer();
        dt.setData('text/plain', ${JSON.stringify(text)});
        dt.setData('text/html', ${JSON.stringify(html)});
        const target = document.activeElement || window.__ink.view().contentDOM;
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      })()`);
    }
    await sleep(250);
  },
  // What a click on a folder-search result does.
  async jump(needle) {
    await js(`(() => {
      const v = window.__ink.view();
      const at = v.state.doc.toString().indexOf(${JSON.stringify(needle)});
      const { EditorView } = { EditorView: v.constructor };
      v.dispatch({ selection: { anchor: at, head: at + ${needle.length} }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
      v.focus();
    })()`);
    await sleep(250);
  },
  // The focused table cell and the text selected in it.
  cell: () => js(`(() => {
    const el = document.activeElement;
    return [el.dataset.r === undefined ? el.className : el.dataset.r + ',' + el.dataset.c, getSelection().toString()];
  })()`),
  rows: () => js(`[...document.querySelectorAll('.cm-content .md-row-selected')].map((tr) => tr.rowIndex - 1)`),
  // Presses the handle of row `r` (-1 is the header), dragging to row `to`.
  async handle(r, { to = r, shift = false } = {}) {
    const modifiers = shift ? ['shift'] : [];
    const send = async (type, at, extra = {}) => {
      win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), modifiers, ...extra });
      await sleep(60);
    };
    const row = (n) => centreOf(n < 0 ? '.cm-content .md-table thead tr' : `.cm-content .md-table tbody tr:nth-child(${n + 1})`);
    await send('mouseMove', await row(r));
    const grip = await centreOf('.cm-content .md-row-handle:not([hidden])');
    if (!grip) throw Error('no row handle');
    await send('mouseMove', grip);
    await send('mouseDown', grip, { button: 'left', clickCount: 1 });
    await sleep(120);
    if (to !== r) {
      const held = { modifiers: [...modifiers, 'leftButtonDown'], button: 'left' };
      // past the middle of the row dragged to, so the held rows go beyond it
      const end = (await row(to)).y + (to > r ? 5 : -5);
      await send('mouseMove', { x: grip.x, y: (grip.y + end) / 2 }, held);
      await send('mouseMove', { x: grip.x, y: end }, held);
      await send('mouseUp', { x: grip.x, y: end }, { button: 'left', clickCount: 1 });
      await sleep(100);
      return;
    }
    await send('mouseUp', grip, { button: 'left', clickCount: 1 });
    await sleep(100);
  },
  // The columns selected as a whole, and how many cells that is.
  cols: () => js(`[[...document.querySelectorAll('.cm-content thead .md-cell-selected')].map((el) => Number(el.dataset.c)), document.querySelectorAll('.cm-content .md-cell-selected').length]`),
  // Presses the handle of column `c`, dragging to column `to`.
  async colHandle(c, { to = c, shift = false } = {}) {
    const modifiers = shift ? ['shift'] : [];
    const send = async (type, at, extra = {}) => {
      win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), modifiers, ...extra });
      await sleep(60);
    };
    await send('mouseMove', await t.cellCentre([-1, c]));
    const grip = await centreOf('.cm-content .md-col-handle:not([hidden])');
    if (!grip) throw Error('no column handle');
    await send('mouseMove', grip);
    await send('mouseDown', grip, { button: 'left', clickCount: 1 });
    await sleep(200); // a table that was only shown opens for editing under the press
    let end = grip;
    if (to !== c) {
      const held = { modifiers: [...modifiers, 'leftButtonDown'], button: 'left' };
      end = { x: (await t.cellCentre([-1, to])).x + (to > c ? 6 : -6), y: grip.y }; // past the middle of that column
      await send('mouseMove', { x: (grip.x + end.x) / 2, y: grip.y }, held);
      await send('mouseMove', end, held);
    }
    await send('mouseUp', end, { button: 'left', clickCount: 1 });
    await sleep(100);
  },
  // The cells selected as a block, as "row,column" (-1 is the header row).
  cells: () => js(`[...document.querySelectorAll('.cm-content .md-cell-selected')].map((el) => el.dataset.r + ',' + el.dataset.c)`),
  // The middle of cell [r, c], in the grid being edited or else in the table as it is shown.
  cellCentre: async ([r, c]) =>
    (await centreOf(`.cm-content .md-table-edit [data-r="${r}"][data-c="${c}"]`)) ||
    centreOf(r < 0 ? `.cm-content .md-table thead th:nth-child(${c + 1})` : `.cm-content .md-table tbody tr:nth-child(${r + 1}) td:nth-child(${c + 1})`),
  // Presses the left button in cell `from` and drags to cell `to`; with `back`, on to `from` again.
  async dragCells(from, to, { back = false } = {}) {
    const send = async (type, at, extra = {}) => {
      win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), ...extra });
      await sleep(60);
    };
    const held = { modifiers: ['leftButtonDown'], button: 'left' };
    const start = await t.cellCentre(from);
    if (!start) throw Error('no cell to press');
    await send('mouseMove', start);
    await send('mouseDown', start, { button: 'left', clickCount: 1 });
    await sleep(200); // a table that was only shown opens for editing under the press
    const a = await t.cellCentre(from);
    const b = await t.cellCentre(to);
    await send('mouseMove', { x: a.x + 2, y: a.y + 1 }, held);
    await send('mouseMove', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, held);
    await send('mouseMove', b, held);
    if (back) {
      await send('mouseMove', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, held);
      await send('mouseMove', a, held);
    }
    await send('mouseUp', back ? a : b, { button: 'left', clickCount: 1 });
    await sleep(120);
  },
  async clickCellWith(r, c, modifiers) {
    const at = await t.cellCentre([r, c]);
    for (const type of ['mouseDown', 'mouseUp']) {
      win.webContents.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1, modifiers });
      await sleep(30);
    }
    await sleep(120);
  },
  async run(id) {
    await js(`window.__ink.run(${JSON.stringify(id)})`);
    await sleep(100);
  },
};

async function step([kind, ...args]) {
  if (kind === 'key') return t.key(args[0]);
  if (kind === 'type') return t.type(args[0]);
  if (kind === 'run') return t.run(args[0]);
  if (kind === 'paste') return t.paste(args[0]);
  if (kind === 'clickText') {
    const at = await js(`(() => {
      const v = window.__ink.view();
      const i = v.state.doc.toString().indexOf(${JSON.stringify(args[0])});
      const c = i < 0 ? null : v.coordsAtPos(i + 1);
      return c && { x: c.left + 1, y: (c.top + c.bottom) / 2 };
    })()`);
    if (!at) throw Error('text not on screen: ' + args[0]);
    return t.click(at.x, at.y, args[1]);
  }
  if (kind === 'clickBelow') {
    const at = await js(`(() => {
      const v = window.__ink.view();
      const last = v.coordsAtPos(v.state.doc.length);
      const box = v.scrollDOM.getBoundingClientRect();
      return { x: last.left + 40, y: Math.min(box.bottom - 10, last.bottom + 120) };
    })()`);
    return t.click(at.x, at.y);
  }
  if (kind === 'clickCell') {
    // a table shows rendered until clicked; the click opens the editable grid, a second one
    // lands in the cell
    const [r, c] = args;
    const centre = (sel) => js(`(() => {
      const cell = document.querySelector(${JSON.stringify(sel)});
      if (!cell) return null;
      const b = cell.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    const edit = `.cm-content td[data-r="${r}"][data-c="${c}"]`;
    let at = await centre(edit);
    if (!at) {
      const shown = await centre(`.cm-content .md-table tbody tr:nth-child(${r + 1}) td:nth-child(${c + 1})`);
      if (!shown) throw Error('table not rendered');
      await t.click(shown.x, shown.y);
      await sleep(200);
      at = await centre(edit);
    }
    if (!at) throw Error('table did not open for editing');
    return t.click(at.x, at.y);
  }
  if (kind === 'wait') return sleep(args[0]);
  throw Error('unknown step ' + kind);
}

async function runCase(c) {
  await t.setDoc(c.doc, { fresh: c.fresh });
  if (c.run) return c.run(t);
  for (const s of c.steps) await step(s);
  await sleep(120);
  const st = await t.state();
  if (c.expect != null) return { ok: st.text === c.expect, actual: st.text, expected: c.expect };
  if (c.expectDoc != null) return { ok: st.doc === c.expectDoc, actual: st.doc, expected: c.expectDoc };
  return { ok: !!c.check(st), actual: st.text, expected: c.expected };
}

const show = (s) => JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"');

async function main() {
  win = await new Promise((resolve) => {
    const pick = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('index.html'));
    const timer = setInterval(() => {
      const w = pick();
      if (w) {
        clearInterval(timer);
        resolve(w);
      }
    }, 100);
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 3) errors.push(`${current}: ${e.message}`);
  });
  for (let i = 0; i < 100; i++) {
    if (await js('!!(window.__ink && window.__ink.view())').catch(() => false)) break;
    await sleep(100);
  }
  await sleep(800);
  win.show();
  win.focus();
  win.webContents.focus();

  const selected = cases.filter((c) => !filter || c.id.includes(filter) || c.area.includes(filter));
  const results = [];
  for (const c of selected) {
    let r;
    current = c.id;
    try {
      r = await runCase(c);
    } catch (err) {
      r = { ok: false, actual: 'error: ' + (err && err.message), expected: c.expected || c.expect || c.expectDoc || c.name };
    }
    const known = KNOWN[c.id];
    const status = r.ok ? (known ? 'FIXED' : 'pass') : known ? 'known' : 'FAIL';
    results.push({ ...c, ...r, status, known });
    const mark = { pass: '✓', FAIL: '✗', known: '•', FIXED: '!' }[status];
    console.log(`${mark} [${c.area}] ${c.id}: ${c.name}`);
    if (status !== 'pass') {
      if (known) console.log(`    known bug: ${known}`);
      console.log(`    expected: ${show(r.expected)}`);
      console.log(`    actual:   ${show(r.actual)}`);
    }
  }

  const count = (s) => results.filter((r) => r.status === s).length;
  console.log(`\n${results.length} cases: ${count('pass')} pass, ${count('FAIL')} fail, ${count('known')} known bugs, ${count('FIXED')} fixed (remove from KNOWN)`);
  if (errors.length) console.log(`renderer errors:\n  ${[...new Set(errors)].join('\n  ')}`);
  return count('FAIL') + count('FIXED') ? 1 : 0;
}

setTimeout(() => {
  console.error('editor interaction tests: deadline exceeded');
  app.exit(2);
}, 240000);

app.whenReady().then(() =>
  main()
    .then((code) => app.exit(code))
    .catch((err) => {
      console.error(err);
      app.exit(2);
    })
    .finally(() => {
      try {
        fs.rmSync(work, { recursive: true, force: true });
      } catch {
        /* the profile may still be locked; tmp/ is ignored anyway */
      }
    }),
);

require('../src/main/main.js');
