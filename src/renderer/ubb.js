// "Copy as UBB" / Export › UBB — the document as forum BBCode (Discuz! style by default).
//
// Same route as the WeChat copy: the Markdown is rendered by renderFragment() and the resulting
// tree is walked once. Alerts, footnotes, task lists, tables, maths and inline HTML therefore come
// out the way they look in the editor without a second Markdown renderer.
//
// The walker only uses nodeType / nodeName / getAttribute / childNodes / textContent, so the tests
// can feed it a tree parsed in node (test/ubb.test.mjs).
import { renderFragment } from './markdown.js';
import { relativePath } from './paths.js';

export const UBB_DEFAULTS = {
  dialect: 'discuz', // 'discuz' | 'bbcode' (phpBB and other generic boards)
  imageBase: '', // web address local pictures are uploaded under; '' = leave them local
  codeLang: false, // a line with the language above each code block
};

// What each dialect can show. Anything missing falls back as noted in the walker.
const DIALECTS = {
  discuz: {
    headingSize: { 1: 6, 2: 5, 3: 4 }, // [size=1..7]
    table: true,
    hr: '[hr]',
    mark: ['[backcolor=yellow]', '[/backcolor]'],
    inlineCode: ['[font=Consolas]', '[/font]'],
    imageSize: true,
  },
  bbcode: {
    headingSize: { 1: 150, 2: 130, 3: 115 }, // phpBB: [size=percent]
    table: false,
    hr: '—'.repeat(16),
    mark: ['[b]', '[/b]'],
    inlineCode: ['`', '`'],
    imageSize: false,
  },
};

// Tag names a board would act on; the same text in the document gets a zero-width space after
// its `[` so it shows as written.
const TAG_LIKE = /\[(\/?)(b|i|u|s|url|img|quote|code|list|size|color|font|backcolor|table|tr|td|th|hr|align|email|indent|sup|sub|\*)(?=[\]=])/gi;
const escapeText = (s) => s.replace(TAG_LIKE, '[\u200b$1$2');

const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'figure', 'figcaption', 'details', 'summary', 'address', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const SKIP = new Set(['script', 'style', 'template', 'head', 'title', 'button', 'svg']);

const tagOf = (n) => String(n.localName || n.nodeName || '').toLowerCase();
const kids = (n) => Array.from(n.childNodes || []);
const attr = (n, name) => (n.getAttribute ? n.getAttribute(name) : null) || '';
const hasClass = (n, cls) => attr(n, 'class').split(/\s+/).includes(cls);

// Where a local picture goes: under `imageBase` when it lives below `baseDir` (the project root,
// else the document's folder), otherwise it stays a local path the user has to upload by hand.
// → { url, kind: 'remote' | 'mapped' | 'local' | 'inline' }
export function ubbImage(src, { imageBase = '', baseDir = '' } = {}) {
  const raw = String(src || '').trim();
  if (/^https?:\/\//i.test(raw)) return { url: raw, kind: 'remote' };
  if (/^(data|blob):/i.test(raw)) return { url: '', kind: 'inline' };
  let file = raw.replace(/[?#].*$/, '');
  if (/^file:/i.test(file)) {
    file = file.replace(/^file:\/*/i, '');
    if (!/^[A-Za-z]:/.test(file)) file = '/' + file;
  }
  // each segment fully (decodeURI would leave %23 / %3F, which then get encoded twice);
  // a segment that is not valid percent-encoding (`100%.png`) stays as written
  file = file
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join('/');
  const base = /^https?:\/\/\S+$/i.test(imageBase) ? imageBase.replace(/\/+$/, '') : '';
  if (base) {
    const absolute = /^[A-Za-z]:\//.test(file) || file.startsWith('/');
    const rel = absolute ? (baseDir ? relativePath(baseDir, file) : null) : file.replace(/^\.\//, '');
    if (rel && !rel.startsWith('../') && rel !== '..') {
      return { url: `${base}/${rel.split('/').map(encodeURIComponent).join('/')}`, kind: 'mapped' };
    }
  }
  return { url: file, kind: 'local' };
}

// Display width of a table cell: CJK and full-width characters take two columns.
const cellWidth = (s) => [...s].reduce((w, ch) => w + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);

// root: an element whose children are the rendered document.
// → { text, stats: { remote, mapped, local, skipped } }
export function htmlToUbb(root, options = {}) {
  const O = { ...UBB_DEFAULTS, ...options };
  const D = DIALECTS[O.dialect] || DIALECTS.discuz;
  const stats = { remote: 0, mapped: 0, local: 0, skipped: 0 };
  // code keeps its blank lines and spacing: parked here until the text is tidied
  const parked = [];
  const park = (s) => `\u0000${parked.push(s) - 1}\u0000`;
  const block = (s) => `\n\n${s}\n\n`;
  // inside a list item or cell one line break separates blocks
  const tight = (s) => s.replace(/\s*\n\s*/g, '\n').trim();

  const codeBlock = (code, lang) => {
    const body = park(`[code]${code.replace(/\s+$/, '')}[/code]`);
    return block(O.codeLang && lang ? `${escapeText(lang)}\n${body}` : body);
  };

  const image = (el) => {
    const { url, kind } = ubbImage(attr(el, 'src'), O);
    if (kind === 'inline' || !url) {
      stats.skipped++;
      return escapeText(attr(el, 'alt'));
    }
    stats[kind]++;
    const w = parseInt(attr(el, 'width'), 10);
    const h = parseInt(attr(el, 'height'), 10);
    const size = D.imageSize && w > 0 && h > 0 ? `=${w},${h}` : '';
    return `[img${size}]${url.replace(/\[/g, '%5B').replace(/\]/g, '%5D')}[/img]`;
  };

  const link = (el) => {
    const href = attr(el, 'href').trim();
    const inner = walkKids(el);
    // in-page jumps (table of contents, footnote marks) mean nothing on a forum
    if (!href || href.startsWith('#')) return inner;
    const url = href.replace(/\[/g, '%5B').replace(/\]/g, '%5D');
    const text = (el.textContent || '').trim();
    if (!inner.trim()) return `[url]${url}[/url]`;
    if (text === href || `mailto:${text}` === href) return `[url]${url}[/url]`;
    return `[url=${url}]${inner}[/url]`;
  };

  const list = (el, ordered) => {
    const items = kids(el)
      .filter((n) => tagOf(n) === 'li')
      .map((li) => `[*]${tight(walkKids(li))}`);
    return block(`${ordered ? '[list=1]' : '[list]'}\n${items.join('\n')}\n[/list]`);
  };

  // A cell for the text table inside [code], where a board shows tags literally: words only,
  // links as "text (address)", pictures as their alt text or address.
  const plain = (n) => {
    if (n.nodeType === 3) return escapeText(String(n.nodeValue ?? n.textContent ?? ''));
    if (n.nodeType !== 1) return '';
    const tag = tagOf(n);
    if (SKIP.has(tag) || hasClass(n, 'footnote-back')) return '';
    const tex = attr(n, 'data-tex');
    if (tex) return `$${escapeText(tex.trim())}$`;
    if (tag === 'br') return ' ';
    if (tag === 'input') return attr(n, 'type').toLowerCase() === 'checkbox' ? (hasAttr(n, 'checked') ? '☑ ' : '☐ ') : '';
    if (tag === 'img') {
      const alt = attr(n, 'alt').trim();
      if (alt) return escapeText(alt);
      const { url, kind } = ubbImage(attr(n, 'src'), O);
      if (kind === 'inline' || !url) {
        stats.skipped++;
        return '';
      }
      stats[kind]++;
      return url;
    }
    const inner = kids(n).map(plain).join('');
    if (tag === 'a') {
      const href = attr(n, 'href').trim();
      if (!href || href.startsWith('#')) return inner;
      const text = inner.trim();
      if (!text || text === href || `mailto:${text}` === href) return href;
      return `${text} (${href})`;
    }
    return inner;
  };

  const tableRows = (el, cell) => {
    const rows = [];
    const visit = (n) => {
      for (const c of kids(n)) {
        const t = tagOf(c);
        if (t === 'tr') rows.push(kids(c).filter((x) => /^t[dh]$/.test(tagOf(x))).map((x) => ({ head: tagOf(x) === 'th', text: cell(x) })));
        else if (t === 'thead' || t === 'tbody' || t === 'tfoot') visit(c);
      }
    };
    visit(el);
    return rows;
  };

  const table = (el) => {
    const rows = D.table
      ? tableRows(el, (x) => tight(walkKids(x)).replace(/\n/g, ' '))
      : tableRows(el, (x) => kids(x).map(plain).join('').replace(/\s+/g, ' ').trim());
    if (!rows.length) return '';
    if (D.table) {
      const body = rows.map((r) => `[tr]${r.map((c) => `[td]${c.head ? `[b]${c.text}[/b]` : c.text}[/td]`).join('')}[/tr]`).join('\n');
      return block(`[table]\n${body}\n[/table]`);
    }
    // no table tag: a fixed-width text table inside [code]
    const cols = Math.max(...rows.map((r) => r.length));
    const widths = Array.from({ length: cols }, (_, i) => Math.max(3, ...rows.map((r) => cellWidth(r[i] ? r[i].text : ''))));
    const line = (r) => `| ${widths.map((w, i) => { const t = r[i] ? r[i].text : ''; return t + ' '.repeat(w - cellWidth(t)); }).join(' | ')} |`;
    const out = rows.map(line);
    if (rows[0].some((c) => c.head)) out.splice(1, 0, `|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`);
    return block(park(`[code]${out.join('\n')}[/code]`));
  };

  function walkKids(el) {
    return kids(el).map(walk).join('');
  }

  function walk(n) {
    if (n.nodeType === 3) return escapeText(String(n.nodeValue ?? n.textContent ?? '').replace(/\s+/g, ' '));
    if (n.nodeType !== 1) return '';
    const tag = tagOf(n);
    if (SKIP.has(tag)) return '';

    // maths: the TeX as written (renderFragment keeps it in data-tex)
    const tex = attr(n, 'data-tex');
    if (tex || hasClass(n, 'katex-error')) {
      const source = tex || n.textContent || '';
      const display = hasClass(n, 'katex-display') || hasClass(n, 'math-block');
      return display ? block(park(`[code]${source.trim()}[/code]`)) : `$${escapeText(source.trim())}$`;
    }
    if (hasClass(n, 'math-block')) {
      const inner = findTex(n);
      if (inner) return block(park(`[code]${inner.trim()}[/code]`));
    }
    // the diagram source as the user wrote it (data-src may be a translated sequence / flow chart)
    if (hasClass(n, 'mermaid')) return codeBlock(n.textContent || attr(n, 'data-src'), '');
    if (hasClass(n, 'footnote-back')) return '';
    if (hasClass(n, 'markdown-alert-title')) return block(`[b]${tight(walkKids(n))}[/b]`);
    if (hasClass(n, 'markdown-alert')) return block(`[quote]${tight(walkKids(n))}[/quote]`);
    if (hasClass(n, 'footnotes')) {
      const items = [];
      for (const ol of kids(n).filter((c) => tagOf(c) === 'ol')) {
        kids(ol)
          .filter((c) => tagOf(c) === 'li')
          .forEach((li) => items.push(`[${items.length + 1}] ${tight(walkKids(li))}`));
      }
      return block(`${D.hr}\n${items.join('\n')}`);
    }
    if (hasClass(n, 'footnote-ref')) return `[${(n.textContent || '').trim()}]`;

    switch (tag) {
      case 'br':
        return '\n';
      case 'hr':
        return block(D.hr);
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const text = tight(walkKids(n));
        const size = D.headingSize[tag[1]];
        return block(size ? `[size=${size}][b]${text}[/b][/size]` : `[b]${text}[/b]`);
      }
      case 'strong':
      case 'b':
        return wrap('[b]', '[/b]', walkKids(n));
      case 'em':
      case 'i':
      case 'cite':
        return wrap('[i]', '[/i]', walkKids(n));
      case 'del':
      case 's':
      case 'strike':
        return wrap('[s]', '[/s]', walkKids(n));
      case 'u':
      case 'ins':
        return wrap('[u]', '[/u]', walkKids(n));
      case 'mark':
        return wrap(D.mark[0], D.mark[1], walkKids(n));
      case 'code':
      case 'kbd':
      case 'samp':
        return wrap(D.inlineCode[0], D.inlineCode[1], escapeText(String(n.textContent || '').replace(/\s+/g, ' ')));
      case 'pre': {
        const code = kids(n).find((c) => tagOf(c) === 'code') || n;
        return codeBlock(String(code.textContent || ''), attr(n, 'data-lang'));
      }
      case 'blockquote':
        return block(`[quote]${walkKids(n).replace(/^\s+|\s+$/g, '')}[/quote]`);
      case 'ul':
        return list(n, false);
      case 'ol':
        return list(n, true);
      case 'li':
        return `[*]${tight(walkKids(n))}\n`;
      case 'input':
        return attr(n, 'type').toLowerCase() === 'checkbox' ? (hasAttr(n, 'checked') ? '☑ ' : '☐ ') : '';
      case 'a':
        return link(n);
      case 'img':
        return image(n);
      case 'table':
        return table(n);
      case 'summary':
        return block(`[b]${tight(walkKids(n))}[/b]`);
      default:
        return BLOCK.has(tag) ? block(walkKids(n)) : walkKids(n);
    }
  }

  // emphasis around nothing but spaces is dropped; spaces stay outside the tags
  function wrap(open, close, inner) {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)[0];
    const tail = inner.match(/\s*$/)[0];
    return `${lead}${open}${inner.trim()}${close}${tail}`;
  }

  const raw = walkKids(root);
  const text = raw
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => parked[+i]);
  return { text, stats };
}

function hasAttr(n, name) {
  if (n.hasAttribute) return n.hasAttribute(name);
  return n.getAttribute(name) != null;
}

function findTex(n) {
  for (const c of kids(n)) {
    if (c.nodeType !== 1) continue;
    const tex = attr(c, 'data-tex');
    if (tex) return tex;
    const deeper = findTex(c);
    if (deeper) return deeper;
  }
  return '';
}

// UBB options out of the (resolved) config: ubbDialect, ubbImageBase, ubbCodeLang.
export function ubbOptionsFrom(config = {}) {
  return {
    dialect: DIALECTS[config.ubbDialect] ? config.ubbDialect : UBB_DEFAULTS.dialect,
    imageBase: typeof config.ubbImageBase === 'string' ? config.ubbImageBase.trim() : '',
    codeLang: config.ubbCodeLang === true,
  };
}

// The whole document. `parse(html)` returns an element holding the rendered HTML; the default
// uses the page's DOM, the tests hand in a parser of their own.
export function buildUbb(source, { docPath = null, baseDir = '', options = {}, parse = parseInDom } = {}) {
  const root = parse(renderFragment(source, { docPath }));
  return htmlToUbb(root, { ...options, baseDir });
}

function parseInDom(html) {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
}
