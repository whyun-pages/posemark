'use strict';
// Which settings a project's posemark.yml may carry, and the names it may use for them.
// Shared by the main process (project-config.js) and the renderer (export-settings.js, bundled by
// esbuild), so the front matter and the project file never disagree about a key.
//
// Only settings about the document itself — how it is written, rendered and exported — are here.
// Personal preferences (UI language, editor theme, font size…), window state and anything that runs
// a program (the image uploaders) stay in the user's own config.

const PAPER_SIZES = ['A3', 'A4', 'A5', 'B5', 'Letter', 'Legal', 'Tabloid'];
const CUSTOM_PAPER = /^\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm|cm|in)?$/i;

const bool = { type: 'bool' };
const str = { type: 'str' };
const num = (min = 0, max = Infinity) => ({ type: 'num', min, max });
const oneOf = (...values) => ({ type: 'str', values });

// Values that end up inside HTML or CSS (theme file names, colours) or in file names must have a
// plain shape: a posemark.yml can come with any repository, so it is not trusted like Preferences.
const THEME_ID = /^[a-z0-9_-]{1,64}$/i; // the ids built-in and user themes get (user-themes.js)
const COLOUR = /^(?:#[0-9a-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl)a?\([\d\s.,%\/]+\))$/i;
const theme = { type: 'str', hint: 'a theme name such as default or night', check: (v) => THEME_ID.test(v) };
const colour = { type: 'str', hint: 'a colour, e.g. "#d4380d"', check: (v) => COLOUR.test(v) };
// the UBB image prefix ends up inside [img]…[/img]: a plain http(s) address, no brackets or spaces
const WEB_ADDRESS = /^https?:\/\/[^\s[\]]+$/i;

// config key → { type: 'bool' | 'num' | 'str', values?, min?, max?, check? }
const PROJECT_KEYS = {
  // writing and rendering
  inlineMath: bool,
  smartTypography: bool,
  emoji: bool,
  githubAlerts: bool,
  strictMode: bool,
  preserveLineBreaks: bool,
  indentSize: num(1, 8),
  codeWrap: bool,
  lineNumbersInCode: bool,
  autoPairBrackets: bool,
  autoPairMarkdown: bool,
  emojiAutocomplete: bool,
  pasteHtmlAsMarkdown: bool,
  spellcheck: bool,
  defaultExtension: { type: 'str', hint: 'a file extension such as md or markdown', check: (v) => /^\.?[a-z0-9]{1,16}$/i.test(v) },
  // math and diagrams
  mathNumbering: oneOf('none', 'ams', 'all'),
  mathPhysics: bool,
  mermaidTheme: oneOf('auto', 'default', 'neutral', 'dark', 'forest', 'base'),
  mermaidSequenceNumbers: bool,
  mermaidFlowchartCurve: oneOf('basis', 'linear', 'natural', 'step', 'monotoneX', 'cardinal'),
  // images ('upload' still uses the uploader from the user's own config)
  imageInsert: oneOf('copy', 'keep', 'upload'),
  imageFolder: str,
  imageUseRelativePath: bool,
  imageDotSlash: bool,
  imageUrlEscape: bool,
  // export
  exportTheme: theme,
  exportFolder: str, // a relative path is relative to the project root
  exportImageWidth: num(320, 2400),
  pdfPaperSize: { type: 'str', hint: 'a paper size: A3, A4, A5, B5, Letter, Legal, Tabloid or 148x210 (mm)', check: (v) => PAPER_SIZES.some((p) => p.toLowerCase() === v.toLowerCase()) || CUSTOM_PAPER.test(v) },
  pdfLandscape: bool,
  pdfMarginTop: num(),
  pdfMarginBottom: num(),
  pdfMarginLeft: num(),
  pdfMarginRight: num(),
  pdfHeader: str,
  pdfFooter: str,
  pdfH1PageBreak: bool,
  htmlOutline: bool,
  htmlHead: str,
  htmlBody: str,
  // Copy for WeChat
  wechatTheme: theme,
  wechatFontSize: num(10, 30),
  wechatLineHeight: num(1, 3),
  wechatLetterSpacing: num(0, 1),
  wechatParagraphSpacing: num(0, 64),
  wechatJustify: bool,
  wechatAccent: colour,
  wechatHeadingStyle: oneOf('bar', 'underline', 'badge', 'plain'),
  wechatFirstLineIndent: bool,
  wechatCodeLang: bool,
  wechatLinkRefs: bool,
  // Copy as UBB / Export › UBB
  ubbDialect: oneOf('discuz', 'bbcode'),
  ubbImageBase: { type: 'str', hint: 'a web address such as https://example.com/images/', check: (v) => WEB_ADDRESS.test(v) },
  ubbCodeLang: bool,
};

// The short names a document's front matter already understands (`pdf-paper: A4`). `pdf-margin`
// is a shorthand for all four margins and is handled by the callers.
const FRONT_MATTER_ALIASES = {
  'export-theme': 'exportTheme',
  'pdf-theme': 'exportTheme',
  'pdf-paper': 'pdfPaperSize',
  'pdf-paper-size': 'pdfPaperSize',
  'pdf-landscape': 'pdfLandscape',
  'pdf-margin-top': 'pdfMarginTop',
  'pdf-margin-right': 'pdfMarginRight',
  'pdf-margin-bottom': 'pdfMarginBottom',
  'pdf-margin-left': 'pdfMarginLeft',
  'pdf-header': 'pdfHeader',
  'pdf-footer': 'pdfFooter',
  'pdf-h1-page-break': 'pdfH1PageBreak',
  'pdf-page-break-before-h1': 'pdfH1PageBreak',
  'html-outline': 'htmlOutline',
  'html-head': 'htmlHead',
  'html-body': 'htmlBody',
  'image-width': 'exportImageWidth',
  'ubb-dialect': 'ubbDialect',
  'ubb-image-base': 'ubbImageBase',
  'ubb-code-lang': 'ubbCodeLang',
};

// pdfPaperSize → pdf-paper-size (the standard spelling in posemark.yml)
const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

// Every accepted spelling, lower-cased → config key: the kebab-case name, the front matter short
// names and the camelCase name itself (so a line copied from config.json works too).
// null prototype: `constructor`, `toString`… must not look like known keys
const KEY_ALIASES = Object.create(null);
for (const key of Object.keys(PROJECT_KEYS)) {
  KEY_ALIASES[kebab(key)] = key;
  KEY_ALIASES[key.toLowerCase()] = key;
}
Object.assign(KEY_ALIASES, FRONT_MATTER_ALIASES);

// CSS-like shorthand: "10" | "10 15" | "10 15 20" | "10 15 20 25" (mm, top right bottom left)
function parseMargins(v) {
  const parts = String(v).trim().split(/[\s,]+/).map((x) => parseFloat(x));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const [t, r = t, b = t, l = r] = parts;
  return { pdfMarginTop: t, pdfMarginRight: r, pdfMarginBottom: b, pdfMarginLeft: l };
}

module.exports = { PROJECT_KEYS, FRONT_MATTER_ALIASES, KEY_ALIASES, PAPER_SIZES, kebab, parseMargins };
