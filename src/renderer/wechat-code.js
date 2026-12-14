// Code blocks for "Copy for WeChat".
//
// The 公众号 editor does not honour `white-space:pre`: when an article is pasted (and again
// when it is shown on a phone) runs of spaces collapse and line breaks disappear, so code
// loses its indentation and runs together. Spell the layout out instead: every space
// becomes a no-break space (tabs expanded to the next 4-column stop) and every line
// break a <br>.

const NBSP = ' ';
const TAB = 4;

/**
 * Rewrites one text run of a code block. `col` is the column the run starts at (tabs
 * expand to the next stop from there). Returns the pieces, where `null` stands for a
 * line break, and the column after the run.
 */
export function hardenCodeText(text, col = 0) {
  const parts = [];
  let buf = '';
  for (const ch of text) {
    if (ch === '\n') {
      parts.push(buf, null);
      buf = '';
      col = 0;
    } else if (ch === '\t') {
      const n = TAB - (col % TAB);
      buf += NBSP.repeat(n);
      col += n;
    } else {
      buf += ch === ' ' ? NBSP : ch;
      col++;
    }
  }
  parts.push(buf);
  return { parts: parts.filter((p) => p !== ''), col };
}

/** Applies hardenCodeText() to every text node of a <pre>, leaving `skip` elements alone. */
export function hardenCodeBlock(pre, skip = '.wx-lang') {
  const doc = pre.ownerDocument;
  // an empty line would otherwise have no line box (and a highlighted one no band)
  for (const line of pre.querySelectorAll('.line:empty')) line.textContent = NBSP;
  const texts = [];
  const walker = doc.createTreeWalker(pre, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement.closest(skip)) texts.push(node);
  }
  let col = 0;
  for (const node of texts) {
    const run = hardenCodeText(node.data, col);
    col = run.col;
    node.replaceWith(...run.parts.map((p) => (p === null ? doc.createElement('br') : p)));
  }
}
