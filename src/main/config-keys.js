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
  defaultExtension: str,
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
  exportTheme: str,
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
  wechatTheme: str,
  wechatFontSize: num(10, 30),
  wechatLineHeight: num(1, 3),
  wechatLetterSpacing: num(0, 1),
  wechatParagraphSpacing: num(0, 64),
  wechatJustify: bool,
  wechatAccent: str,
  wechatHeadingStyle: oneOf('bar', 'underline', 'badge', 'plain'),
  wechatFirstLineIndent: bool,
  wechatCodeLang: bool,
  wechatLinkRefs: bool,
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
};

// pdfPaperSize → pdf-paper-size (the standard spelling in posemark.yml)
const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

// Every accepted spelling, lower-cased → config key: the kebab-case name, the front matter short
// names and the camelCase name itself (so a line copied from config.json works too).
const KEY_ALIASES = {};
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
