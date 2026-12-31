// Application shell: files, sidebar, outline, status bar, menu dispatch, export.
import { EditorView } from '@codemirror/view';
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { editorMermaid } from './mermaid-render.js';
import {
  createEditor,
  setDoc,
  setHeading,
  stepHeading,
  toggleQuote,
  toggleList,
  toggleTask,
  indentLines,
  insertBlock,
  insertTable,
  insertCodeFence,
  insertMathBlock,
  insertRule,
  insertLink,
  insertImage,
  insertAlert,
  clearStyle,
  toggleWrap,
  setSourceMode,
  setDocKind,
  setDiagnostics,
  enableFocusMode,
  setSpellcheck,
  scrollCaretToCenter,
  gotoLine,
  openFind,
  docStats,
  inCodeAt,
  ctx,
} from './editor.js';
import { refreshLivePreview } from './live-preview.js';
import { scanBlocks, headingOf, retargetedImageSource, writeImageWidth, formatTableCell } from './blocks.js';
import { openImageViewer } from './block-header.js';
import { htmlToMarkdown, htmlLooksPlain } from './html2md.js';
import { renderFragment, buildStandaloneHtml, splitFrontMatter, slugify } from './markdown.js';
import { syntaxReady } from './syntax.js';
import { tr, watchDom, setLanguage, currentLanguage, LANGUAGES } from './i18n.js';
import { resolveExportSettings, exportVars, expandVars, pdfOptions, pdfCss, pdfInfo, outlineHtml, OUTLINE_CSS, PAPER_SIZES } from './export-settings.js';
import { buildWeChatFragment } from './wechat.js';
import { buildUbb, ubbOptionsFrom } from './ubb.js';
import { renderWeChatPanel, wechatStyleFrom } from './wechat-prefs.js';
import { basename, dirOf, resolveFile, imageMarkdownPath, imageFolderFor, parseImageTag, isAbsolutePath, joinDir, fileKey, bumpImageVersion, displaySrc, displayFile } from './paths.js';
import { buildOutlineTree, currentHeadingIndex, outlineMatches, outlineKeys } from './outline.js';
import { countText, readingTime, formatReadingTime } from './wordcount.js';
import { fileTreeIcon, treeIcon, disclosureIcon } from './tree-icons.js';

const $ = (sel) => document.querySelector(sel);
const debounce = (fn, ms) => {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
};

const S = {
  // what applies: the user's config with the project's posemark.yml on top (recomputeConfig)
  config: {},
  // the user's own config, as Preferences shows and edits it
  globalConfig: {},
  // posemark.yml for the document / folder: { root, file, values, warnings, error }
  project: { root: null, file: null, values: {}, warnings: [], error: null },
  view: null,
  path: null,
  dirty: false,
  folder: null,
  sourceMode: false,
  // 'markdown', or 'yaml' while a posemark.yml is open (syncDocKind)
  kind: 'markdown',
  focusMode: false,
  typewriterMode: false,
  zoom: 1,
  treeCache: new Map(),
  treeSel: null,
  expanded: new Set(),
  mtime: 0,
  fileEncoding: null,
  loading: false,
  outline: [],
  outlineKeys: [],
  outlineQuery: '',
  outlineCollapsed: new Set(),
  currentHeading: -1,
  search: { query: '', caseSensitive: false, wholeWord: false, regex: false, results: null, replacement: '', replacePreview: null, replaceSelection: null, replaceRunning: false },
  themeId: 'default',
  filesView: 'tree',
  listCache: null,
  listSel: null,
  // undo stack for rename / move / duplicate / create done from the file tree
  fileOps: [],
  draftPending: false,
  // front matter keys that steer images: typora-copy-images-to, typora-root-url
  docMeta: { copyTo: '', rootUrl: '' },
  // a picture from the file tree shown over the document: { path, fit, w, h, size, siblings }
  image: null,
};

// ---------------------------------------------------------------------------
// theme
// ---------------------------------------------------------------------------
// Pick a theme. With "follow the system dark mode" on, the pick lands in the slot that
// matches the current OS appearance (the main process decides); `renderTheme` then shows
// whichever theme applies right now.
async function applyTheme(id, { persist = true } = {}) {
  if (persist) await window.ink.pickTheme(id);
  await renderTheme(persist ? undefined : id);
}

// Put the effective theme on screen: the built-in or user stylesheet, followed by
// `base.user.css` + `<theme>.user.css` from the user theme folder.
async function renderTheme(forceId) {
  const id = forceId || (await window.ink.effectiveTheme());
  const theme = await window.ink.resolveTheme(id);
  const link = $('#theme-css');
  if (link.getAttribute('href') !== theme.href) link.setAttribute('href', theme.href);
  $('#user-css').textContent = theme.overrides || '';
  document.body.classList.toggle('theme-dark', !!theme.dark);
  document.body.dataset.theme = theme.id;
  S.themeId = theme.id;
  // diagrams follow the theme (and the theme's --mermaid-* variables)
  editorMermaid.invalidateConfig();
  if (S.view) refreshLivePreview(S.view);
}

// ---------------------------------------------------------------------------
// document lifecycle
// ---------------------------------------------------------------------------
function updateTitle() {
  syncDocKind();
  const docName = S.path ? basename(S.path) : 'Untitled';
  // the image view names its picture; the window still stands for the document
  const name = S.image ? basename(S.image.path) : docName;
  $('#doc-title').textContent = name;
  $('#dirty-dot').hidden = !S.dirty || !!S.image;
  document.title = `${name} — Posemark`;
  window.ink.setState({ path: S.path, title: docName, dirty: S.dirty });
  syncDocWatch();
}

// Files outside the sidebar folder get their own directory watched (see main.js).
let watchedDocDir = null;
function syncDocWatch() {
  refreshProject();
  const dir = S.path && !(S.folder && underPath(S.path, S.folder)) ? dirOf(S.path) : null;
  if (samePath(dir, watchedDocDir) || (!dir && !watchedDocDir)) return;
  watchedDocDir = dir;
  window.ink.watchDoc(dir);
}

function markDirty() {
  if (S.kind === 'yaml') scheduleProjectCheck(); // a reload from disk too
  if (S.loading) return;
  if (!S.dirty) {
    S.dirty = true;
    updateTitle();
  }
  scheduleOutline();
  updateStatus();
  scheduleAutoSave();
  scheduleDraft();
  scheduleMeta();
  scheduleImageCheck();
}

// `typora-copy-images-to` / `typora-root-url` in the front matter steer where images are
// copied and how `/root-relative` sources resolve. Kept in sync as the document changes.
function syncDocMeta() {
  syncDocKind(); // a document just loaded is read as what it is, not as what was open before
  if (S.kind === 'yaml') {
    S.docMeta = { copyTo: '', rootUrl: '' };
    ctx.rootUrl = null;
    return;
  }
  const src = S.view.state.doc;
  const head = src.sliceString(0, Math.min(src.length, 4000));
  const meta = head.startsWith('---') || head.startsWith('\uFEFF---') ? splitFrontMatter(head).meta || {} : {};
  const copyTo = String(meta['typora-copy-images-to'] || '').trim();
  const rootRaw = String(meta['typora-root-url'] || '').trim();
  let rootUrl = '';
  if (rootRaw) rootUrl = isAbsolutePath(rootRaw) ? rootRaw.replace(/\\/g, '/') : dirOf(S.path) ? joinDir(dirOf(S.path), rootRaw) : '';
  const changed = rootUrl !== (ctx.rootUrl || '');
  S.docMeta = { copyTo, rootUrl };
  ctx.rootUrl = rootUrl || null;
  if (changed && S.view) refreshLivePreview(S.view);
}
const scheduleMeta = debounce(syncDocMeta, 400);
// images added while typing get their modification time recorded (see refreshChangedImages);
// images already known are not looked at again
const scheduleImageCheck = debounce(() => refreshChangedImages({ onlyNew: true }), 1500);

// Unsaved-draft backup: the dirty document is mirrored into the app's drafts folder a
// moment after each edit and removed again once it is saved (or deliberately discarded),
// so a crash or a forced shutdown loses at most a second or two of typing.
const scheduleDraft = debounce(() => writeDraft(), 1500);

async function writeDraft() {
  if (!S.dirty) return;
  const content = S.view.state.doc.toString();
  if (!S.path && !content.trim()) return;
  try {
    await window.ink.draftWrite({ content, docPath: S.path, title: S.path ? basename(S.path) : 'Untitled' });
    S.draftPending = true;
  } catch {
    /* disk trouble: the next edit tries again */
  }
}

async function clearDraft() {
  if (!S.draftPending) return;
  S.draftPending = false;
  await window.ink.draftClear();
}

// Remember the document we are leaving so File › Reopen Closed File can bring it back.
function noteClosed(prevPath, nextPath) {
  if (prevPath && !samePath(prevPath, nextPath)) window.ink.noteClosed(prevPath);
}

// A file was renamed or moved: keep the open document and the folder pointing at it.
function followPathChange(oldPath, newPath) {
  if (S.path && underPath(S.path, oldPath)) {
    S.path = newPath + norm(S.path).slice(norm(oldPath).length);
    ctx.docPath = S.path;
    updateTitle();
  }
  if (S.folder && underPath(S.folder, oldPath)) S.folder = newPath + norm(S.folder).slice(norm(oldPath).length);
  if (S.image && underPath(S.image.path, oldPath)) {
    S.image.path = newPath + norm(S.image.path).slice(norm(oldPath).length);
    renderImageView();
    updateTitle();
  }
}

// Collapsed outline headings are remembered per document.
function loadOutlineState() {
  const saved = S.path ? (S.config.outlineCollapsed || {})[norm(S.path)] : null;
  S.outlineCollapsed = new Set(Array.isArray(saved) ? saved : []);
}

async function openPath(p) {
  if (S.image) {
    closeImageView({ focus: false });
    // the document under the picture: just show it again
    if (samePath(p, S.path)) {
      S.view.focus();
      return;
    }
  }
  if (S.dirty) {
    const ok = await maybeSaveBeforeSwitch();
    if (!ok) return;
  }
  try {
    const file = await window.ink.readFile(p);
    noteClosed(S.path, p);
    await clearDraft();
    S.path = p;
    S.mtime = file.mtime || 0;
    S.fileEncoding = fileEncodingLabel(file);
    ctx.docPath = p;
    S.loading = true;
    setDoc(S.view, file.content);
    S.loading = false;
    S.dirty = false;
    setSourceMode(S.view, S.sourceMode);
    loadOutlineState();
    syncDocMeta();
    updateTitle();
    renderOutline();
    updateStatus();
    refreshChangedImages();
    if (!S.folder) setFolder(dirOf(p), { persist: false });
    highlightTreeSelection();
  } catch (err) {
    window.ink.info({ message: 'Could not open file', detail: String(err) });
  }
}

async function newDocument() {
  closeImageView({ focus: false });
  if (S.dirty) {
    const ok = await maybeSaveBeforeSwitch();
    if (!ok) return;
  }
  noteClosed(S.path, null);
  await clearDraft();
  S.path = null;
  S.mtime = 0;
  S.fileEncoding = null;
  S.dirty = false;
  ctx.docPath = S.folder || null;
  S.loading = true;
  setDoc(S.view, '');
  S.loading = false;
  S.dirty = false;
  loadOutlineState();
  syncDocMeta();
  updateTitle();
  renderOutline();
  updateStatus();
  S.view.focus();
}

async function save({ saveAs = false } = {}) {
  const content = S.view.state.doc.toString();
  try {
    let saved;
    if (!S.path || saveAs) {
      saved = await window.ink.saveFileAs({
        content,
        defaultPath: S.path || undefined,
        extension: S.config.defaultExtension, // the effective one: posemark.yml may set it
      });
      if (!saved) return false;
      S.path = saved.path;
      ctx.docPath = saved.path;
      if (!S.folder) setFolder(dirOf(saved.path), { persist: false });
    } else {
      saved = await window.ink.writeFile(S.path, content);
    }
    S.mtime = saved.mtime || S.mtime;
    S.fileEncoding = fileEncodingLabel(saved);
    updateEncodingStat();
  } catch (err) {
    await window.ink.info({ message: 'Could not save file', detail: String(err) });
    return false;
  }
  S.dirty = false;
  await clearDraft();
  updateTitle();
  refreshTree();
  // the main process notices the change too; the status bar should not wait for it
  if (S.kind === 'yaml') refreshProject(true);
  return true;
}

// The open file was rewritten by another program: pick up the new content in place.
async function reloadFromDisk() {
  if (!S.path) return;
  let res;
  try {
    res = await window.ink.readFile(S.path);
  } catch {
    return;
  }
  const view = S.view;
  const sel = view.state.selection.main;
  const scroll = view.scrollDOM.scrollTop;
  S.loading = true;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: res.content },
    selection: { anchor: Math.min(sel.anchor, res.content.length), head: Math.min(sel.head, res.content.length) },
  });
  S.loading = false;
  view.scrollDOM.scrollTop = scroll;
  S.mtime = res.mtime || 0;
  S.fileEncoding = fileEncodingLabel(res);
  S.dirty = false;
  syncDocMeta();
  updateTitle();
  renderOutline();
  updateStatus();
  refreshChangedImages();
  flashMessage(`Reloaded ${basename(S.path)} (changed on disk)`);
}

let externalPrompt = false; // one "reload or keep" dialog at a time
// A confirmed folder replacement can trigger a check even when the file's
// modification timestamp matches the one already recorded by the editor.
async function checkExternalChange(opts = {}) {
  if (!S.path || externalPrompt) return;
  const st = await window.ink.stat(S.path);
  if (!st) {
    flashMessage(`${basename(S.path)} was moved or deleted`);
    return;
  }
  if (!opts.force && (!S.mtime || Math.abs(st.mtime - S.mtime) < 1)) return;
  if (!S.dirty) {
    await reloadFromDisk();
    return;
  }
  // unsaved edits here and a different file on disk: the next save would overwrite the other
  // program's work, so ask. Identical content just means the edits are already on disk.
  let disk;
  try {
    disk = await window.ink.readFile(S.path);
  } catch {
    return;
  }
  if (disk.content === S.view.state.doc.toString()) {
    S.mtime = disk.mtime || st.mtime;
    S.fileEncoding = fileEncodingLabel(disk);
    updateEncodingStat();
    S.dirty = false;
    await clearDraft();
    updateTitle();
    return;
  }
  externalPrompt = true;
  let res;
  try {
    res = await window.ink.confirm({
      type: 'warning',
      message: `“${basename(S.path)}” changed on disk`,
      detail: 'Another program modified it while you have unsaved edits here. Reload the file from disk, or keep your edits? Keeping them overwrites the file on the next save.',
      buttons: ['Reload from Disk', 'Keep My Edits'],
      defaultId: 0,
      cancelId: 1,
    });
  } finally {
    externalPrompt = false;
  }
  if (res === 0) {
    await reloadFromDisk();
    return;
  }
  S.mtime = (await window.ink.stat(S.path))?.mtime || st.mtime;
  flashMessage(`${basename(S.path)} changed on disk — your unsaved edits are kept`);
}

async function maybeSaveBeforeSwitch() {
  if (!S.dirty) return true;
  const name = S.path ? basename(S.path) : 'Untitled';
  const res = await window.ink.confirm({
    message: `Save changes to “${name}”?`,
    detail: 'Your changes will be lost if you do not save them.',
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  });
  if (res === 0) return await save();
  if (res === 1) await clearDraft(); // "Don't Save" is a deliberate discard
  return res === 1;
}

// ---------------------------------------------------------------------------
// recover unsaved drafts (File › Recover Unsaved Drafts…)
// ---------------------------------------------------------------------------
const fmtWhen = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return time;
  if (d.getFullYear() === today.getFullYear()) return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  return d.toLocaleDateString();
};

async function openDrafts() {
  const modal = $('#drafts');
  const list = $('#drafts-list');
  const items = await window.ink.draftList();
  list.innerHTML = '';
  if (!items.length) list.innerHTML = '<div class="empty-hint">No unsaved drafts</div>';
  for (const d of items) {
    const row = document.createElement('div');
    row.className = 'draft-row';
    const info = document.createElement('div');
    info.className = 'draft-info';
    const title = document.createElement('div');
    title.className = 'draft-title';
    title.textContent = d.title || 'Untitled';
    const where = document.createElement('div');
    where.className = 'draft-path';
    where.textContent = `${d.path || 'Untitled document'} · ${fmtWhen(d.savedAt)}`;
    const preview = document.createElement('div');
    preview.className = 'draft-preview';
    preview.textContent = d.preview || '';
    info.append(title, where, preview);
    const actions = document.createElement('div');
    actions.className = 'draft-actions';
    const restore = document.createElement('button');
    restore.className = 'pref-btn primary';
    restore.textContent = 'Restore';
    restore.addEventListener('click', () => restoreDraft(d));
    const discard = document.createElement('button');
    discard.className = 'pref-btn';
    discard.textContent = 'Discard';
    discard.addEventListener('click', async () => {
      await window.ink.draftRemove(d.id);
      row.remove();
      if (!list.childElementCount) list.innerHTML = '<div class="empty-hint">No unsaved drafts</div>';
    });
    actions.append(restore, discard);
    row.append(info, actions);
    list.appendChild(row);
  }
  modal.hidden = false;
}

// Bring a draft back into this window: it becomes the (dirty) document, attached to its
// original file when that still exists.
async function restoreDraft(d) {
  closeImageView({ focus: false });
  let draft;
  try {
    draft = await window.ink.draftRead(d.id);
  } catch {
    flashMessage('That draft is gone');
    return;
  }
  if (S.dirty) {
    const ok = await maybeSaveBeforeSwitch();
    if (!ok) return;
  }
  const target = draft.path && (await window.ink.exists(draft.path)) ? draft.path : null;
  noteClosed(S.path, target);
  await clearDraft();
  S.path = target;
  ctx.docPath = target || S.folder || null;
  const file = target ? await window.ink.readFile(target).catch(() => null) : null;
  S.mtime = file?.mtime || (target ? (await window.ink.stat(target))?.mtime : 0) || 0;
  S.fileEncoding = file ? fileEncodingLabel(file) : null;
  S.loading = true;
  setDoc(S.view, draft.content);
  S.loading = false;
  await window.ink.draftRemove(d.id);
  S.dirty = true;
  loadOutlineState();
  syncDocMeta();
  updateTitle();
  renderOutline();
  updateStatus();
  highlightTreeSelection();
  scheduleDraft();
  refreshChangedImages();
  $('#drafts').hidden = true;
  flashMessage(`Restored draft of ${draft.title || 'Untitled'} — remember to save it`);
  S.view.focus();
}

// Auto save: write the file `autoSaveDelay` ms after the last edit (Preferences › General › Saving).
let autoSaveTimer = null;
function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  if (!S.config.autoSave) return;
  const delay = Math.min(60000, Math.max(200, Number(S.config.autoSaveDelay) || 900));
  autoSaveTimer = setTimeout(async () => {
    if (S.config.autoSave && S.path && S.dirty) await save();
  }, delay);
}

// ---------------------------------------------------------------------------
// status bar + outline
// ---------------------------------------------------------------------------
function fileEncodingLabel({ encoding, hasBom }) {
  const label = encoding.toUpperCase();
  return encoding === 'utf-8' && hasBom ? `${label} BOM` : label;
}

function updateEncodingStat() {
  $('#stat-encoding').textContent = S.path ? (S.fileEncoding || '') : 'UTF-8';
}

function updateStatus() {
  updateEncodingStat();
  const text = S.view.state.doc.toString();
  const { words, chars } = docStats(text);
  $('#stat-words').textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  $('#stat-chars').textContent = `${chars} ${chars === 1 ? 'character' : 'characters'}`;
  const mode = [];
  if (S.kind === 'yaml') mode.push('YAML');
  else if (S.sourceMode) mode.push('Source');
  if (S.focusMode && S.kind !== 'yaml') mode.push('Focus');
  if (S.typewriterMode) mode.push('Typewriter');
  if (S.config.wideMode) mode.push('Wide Screen');
  $('#stat-mode').textContent = mode.join(' · ');
  updateSelectionStat(S.view.state);
}

// "n words selected" next to the document count while there is a selection.
function updateSelectionStat(state) {
  const sel = state.selection.main;
  const el = $('#stat-sel');
  if (sel.empty) {
    el.hidden = true;
  } else {
    const c = countText(state.sliceDoc(sel.from, sel.to));
    el.textContent = `(${c.words} ${c.words === 1 ? 'word' : 'words'}, ${c.chars} chars selected)`;
    el.hidden = false;
  }
  if (!$('#wordcount').hidden) renderWordCount();
}

function updateCursor(state) {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  $('#stat-cursor').textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;
  updateSelectionStat(state);
  highlightCurrentHeading();
}

// Word count panel (click the count in the status bar, or Ctrl+Shift+W).
function renderWordCount() {
  const host = $('#wordcount');
  const state = S.view.state;
  const all = countText(state.doc.toString());
  const sel = state.selection.main;
  const selected = sel.empty ? null : countText(state.sliceDoc(sel.from, sel.to));
  const speed = Number(S.config.readingSpeed) || 275;
  const row = (label, value) => `<div class="wc-row"><span>${label}</span><b>${value}</b></div>`;
  const block = (title, c) =>
    `<div class="wc-title">${title}</div>` +
    row('Words', c.words.toLocaleString()) +
    row('Characters', c.chars.toLocaleString()) +
    row('Characters (with spaces)', c.charsWithSpaces.toLocaleString()) +
    row('Lines', c.lines.toLocaleString()) +
    row('Paragraphs', c.paragraphs.toLocaleString()) +
    row('Reading time', formatReadingTime(readingTime(c, speed)));
  host.innerHTML =
    block('Document', all) +
    (selected ? `<div class="wc-section">${block('Selection', selected)}</div>` : '') +
    `<div class="wc-section">${row('Reading speed', `${speed} words/min`)}</div>`;
}

function toggleWordCount(force) {
  const host = $('#wordcount');
  const show = force === undefined ? host.hidden : !!force;
  host.hidden = !show;
  $('#stat-words').classList.toggle('on', show);
  if (show) renderWordCount();
}

// The matched part of a heading is highlighted while the filter box has text.
function renderMatch(el, text, query) {
  const q = String(query || '').trim().toLowerCase();
  el.textContent = '';
  if (!q) {
    el.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < text.length) {
    let hit = null;
    for (const w of words) {
      if (lower.startsWith(w, i) && (!hit || w.length > hit.length)) hit = w;
    }
    if (hit) {
      const m = document.createElement('mark');
      m.textContent = text.slice(i, i + hit.length);
      el.appendChild(m);
      i += hit.length;
    } else {
      const next = Math.min(...words.map((w) => (lower.indexOf(w, i + 1) + 1 || text.length + 1) - 1), text.length);
      el.appendChild(document.createTextNode(text.slice(i, Math.max(i + 1, next))));
      i = Math.max(i + 1, next);
    }
  }
}

function renderOutline() {
  if (S.kind === 'yaml') {
    S.outline = [];
    S.outlineKeys = [];
    S.currentHeading = -1;
    $('#outline').innerHTML = '<div class="empty-hint">No outline for posemark.yml</div>';
    return;
  }
  const { headings } = scanBlocks(S.view.state.doc);
  S.outline = headings;
  S.outlineKeys = outlineKeys(headings);
  const host = $('#outline');
  host.innerHTML = '';
  if (!headings.length) {
    host.innerHTML = '<div class="empty-hint">Outline is empty</div>';
    S.currentHeading = -1;
    return;
  }
  const query = S.outlineQuery.trim();
  const flat = !!S.config.outlineFlat || !!query;
  const minLevel = Math.min(...headings.map((h) => h.level));
  const hasMatch = (node) => outlineMatches(node.text, query) || node.children.some(hasMatch);
  const frag = document.createDocumentFragment();
  const addRow = (node, depth) => {
    const key = S.outlineKeys[node.index];
    const collapsed = !flat && S.outlineCollapsed.has(key);
    const row = document.createElement('div');
    row.className = `outline-item level-${node.level}${!flat && node.children.length && !collapsed ? ' expanded' : ''}`;
    row.dataset.index = String(node.index);
    row.style.paddingLeft = `${(flat ? node.level - minLevel : depth) * 18 + 8}px`;
    if (!flat) for (let level = 0; level < depth; level++) {
      const guide = document.createElement('span');
      guide.className = 'outline-guide';
      guide.style.left = `${level * 18 + 15}px`;
      guide.setAttribute('aria-hidden', 'true');
      row.appendChild(guide);
    }
    const canCollapse = !flat && node.children.length > 0;
    const twisty = document.createElement(canCollapse ? 'button' : 'span');
    twisty.className = 'twisty';
    if (canCollapse) {
      twisty.type = 'button';
      twisty.innerHTML = disclosureIcon();
      twisty.setAttribute('aria-expanded', String(!collapsed));
      twisty.setAttribute('aria-label', `${tr(collapsed ? 'Expand heading' : 'Collapse heading')}: ${node.text}`);
    } else twisty.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('span');
    icon.className = 'outline-icon';
    icon.innerHTML = treeIcon('heading');
    const text = document.createElement('span');
    text.className = 'outline-text';
    renderMatch(text, node.text || '(untitled)', query);
    row.title = node.text;
    row.append(twisty, icon, text);
    twisty.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canCollapse) return;
      const focused = document.activeElement === twisty;
      toggleOutlineCollapse(key);
      if (focused) host.querySelector(`[data-index="${node.index}"] .twisty`)?.focus();
    });
    row.addEventListener('click', () => {
      S.view.dispatch({
        selection: { anchor: node.from },
        effects: EditorView.scrollIntoView(node.from, { y: 'start', yMargin: 40 }),
      });
      S.view.focus();
    });
    frag.appendChild(row);
    if (!collapsed) for (const c of node.children) if (!query || hasMatch(c)) addRow(c, depth + 1);
  };
  for (const node of buildOutlineTree(headings)) if (!query || hasMatch(node)) addRow(node, 0);
  if (!frag.childElementCount) host.innerHTML = '<div class="empty-hint">No matching headings</div>';
  else host.appendChild(frag);
  highlightCurrentHeading(true);
}

function toggleOutlineCollapse(key) {
  if (S.outlineCollapsed.has(key)) S.outlineCollapsed.delete(key);
  else S.outlineCollapsed.add(key);
  renderOutline();
  if (S.path) {
    const all = { ...(S.config.outlineCollapsed || {}) };
    const k = norm(S.path);
    if (S.outlineCollapsed.size) all[k] = [...S.outlineCollapsed];
    else delete all[k];
    // keep the map from growing without bound
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - 60))) delete all[old];
    window.ink.setConfig({ outlineCollapsed: all });
  }
}

// The heading the caret is under gets a marker; if it is folded away, its nearest
// visible ancestor does.
function highlightCurrentHeading(force) {
  if (!S.view) return;
  const idx = currentHeadingIndex(S.outline, S.view.state.selection.main.head);
  if (!force && idx === S.currentHeading) return;
  S.currentHeading = idx;
  const rows = [...$('#outline').querySelectorAll('.outline-item')];
  let best = null;
  for (const el of rows) {
    const i = Number(el.dataset.index);
    if (i <= idx && (!best || i > Number(best.dataset.index))) best = el;
  }
  for (const el of rows) el.classList.toggle('current', el === best);
  if (best && !$('#panel-outline').hidden) best.scrollIntoView({ block: 'nearest' });
}

const scheduleOutline = debounce(renderOutline, 250);

const norm = (p) => (p ? String(p).replace(/\\/g, '/') : '');
const samePath = (a, b) => !!a && !!b && norm(a).toLowerCase() === norm(b).toLowerCase();
const underPath = (child, parent) => {
  if (!child || !parent) return false;
  const c = norm(child).toLowerCase();
  const p = norm(parent).toLowerCase().replace(/\/+$/, '');
  return c === p || c.startsWith(p + '/');
};

function highlightTreeSelection() {
  document.querySelectorAll('.tree-item.file, .list-item').forEach((el) => {
    el.classList.toggle('active', samePath(el.dataset.path, S.image ? S.image.path : S.path));
  });
}

// ---------------------------------------------------------------------------
// context menu (tree rows, sidebar background)
// ---------------------------------------------------------------------------
function closeCtxMenu() {
  document.querySelectorAll('.ctx-menu').forEach((el) => el.remove());
}

function openCtxMenu(x, y, items, container = document.body) {
  closeCtxMenu();
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  for (const it of items) {
    if (it === '-') {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      menu.appendChild(sep);
      continue;
    }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '');
    const span = document.createElement('span');
    span.textContent = container === document.body ? it.label : tr(it.label);
    b.appendChild(span);
    if (it.hint) {
      const k = document.createElement('span');
      k.className = 'ctx-key';
      k.textContent = it.hint;
      b.appendChild(k);
    }
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeCtxMenu();
      await it.run();
    });
    menu.appendChild(b);
  }
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  container.appendChild(menu);
  const r = menu.getBoundingClientRect();
  if (r.right > innerWidth - 8) menu.style.left = `${Math.max(8, innerWidth - r.width - 8)}px`;
  if (r.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, innerHeight - r.height - 8)}px`;
  return menu;
}

function treeRowFor(p) {
  return [...document.querySelectorAll('.tree-item')].find((el) => samePath(el.dataset.path, p)) || null;
}

// Expand the tree down to `dir` so a freshly created item is visible.
async function expandTo(dir) {
  if (!S.folder || !dir || samePath(dir, S.folder)) return;
  const rel = norm(dir).slice(norm(S.folder).length).replace(/^\/+/, '');
  if (!rel) return;
  let acc = S.folder;
  for (const seg of rel.split('/')) {
    acc = `${acc}/${seg}`;
    const row = treeRowFor(acc);
    if (!row) return;
    const children = row.nextElementSibling;
    if (children && children.classList.contains('tree-children') && children.hidden) row.click();
    await new Promise((r) => setTimeout(r, 60));
  }
}

async function startRename(target) {
  const row = target.row;
  if (!row) return;
  const label = row.querySelector('.tree-label');
  if (!label || row.querySelector('.tree-rename')) return;
  const full = basename(target.path);
  const dot = target.dir ? -1 : full.lastIndexOf('.');
  const stem = dot > 0 ? full.slice(0, dot) : full;
  const ext = dot > 0 ? full.slice(dot) : '';

  const input = document.createElement('input');
  input.className = 'tree-rename';
  input.value = stem;
  input.spellcheck = false;
  label.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (input.isConnected) input.replaceWith(label);
    if (!commit || !value || value === stem) return;
    const next = ext && !value.includes('.') ? value + ext : value;
    const res = await window.ink.renamePath(target.path, next);
    if (!res) {
      flashMessage('Name cannot be empty');
      return;
    }
    if (res.error === 'exists') {
      flashMessage(`${next} already exists`);
      return;
    }
    followPathChange(target.path, res);
    pushFileOp({ kind: 'rename', from: target.path, to: res });
    await refreshTree();
  };

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

async function deleteTarget(target) {
  const res = await window.ink.confirm({
    message: `Move \u201c${basename(target.path)}\u201d to the recycle bin?`,
    detail: target.path,
    buttons: ['Move to Trash', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (res !== 0) return;
  const gone = await window.ink.deletePath(target.path);
  if (!gone) return;
  if (S.path && underPath(S.path, target.path)) await newDocument();
  await refreshTree();
}

// ---------------------------------------------------------------------------
// file operations: move (drag and drop), duplicate, undo
// ---------------------------------------------------------------------------
function pushFileOp(op) {
  S.fileOps.push(op);
  if (S.fileOps.length > 30) S.fileOps.shift();
}

async function moveItem(src, destDir) {
  if (!src || !destDir || samePath(dirOf(src), destDir) || samePath(src, destDir)) return false;
  const res = await window.ink.movePath(src, destDir);
  if (!res) return false;
  if (res.error === 'exists') {
    flashMessage(`${basename(src)} already exists in ${basename(destDir)}`);
    return false;
  }
  if (res.error === 'inside') {
    flashMessage('A folder cannot be moved into itself');
    return false;
  }
  followPathChange(src, res);
  pushFileOp({ kind: 'move', from: src, to: res });
  S.expanded.add(norm(destDir).toLowerCase());
  await refreshTree();
  flashMessage(`Moved ${basename(src)} to ${basename(destDir)}/`);
  return true;
}

async function duplicateTarget(target) {
  const res = await window.ink.duplicatePath(target.path);
  if (!res) return;
  pushFileOp({ kind: 'create', path: res });
  await refreshTree();
  const row = treeRowFor(res);
  if (row) {
    document.querySelectorAll('.tree-item.sel').forEach((el) => el.classList.remove('sel'));
    row.classList.add('sel');
    S.treeSel = { row, path: res, dir: target.dir };
  }
  flashMessage(`Duplicated as ${basename(res)}`);
}

// Undo the last rename / move / duplicate / new file: the inverse operation, or the
// recycle bin for things that were created.
async function undoFileOp() {
  const op = S.fileOps.pop();
  if (!op) {
    flashMessage('No file operation to undo');
    return;
  }
  if (op.kind === 'rename' || op.kind === 'move') {
    const res = op.kind === 'rename' ? await window.ink.renamePath(op.to, basename(op.from)) : await window.ink.movePath(op.to, dirOf(op.from));
    if (!res || res.error) {
      flashMessage(`Could not undo: ${res && res.error === 'exists' ? 'the old name is taken' : 'the file is gone'}`);
      return;
    }
    followPathChange(op.to, res);
    flashMessage(`Undid ${op.kind}: ${basename(op.from)}`);
  } else if (op.kind === 'create') {
    if (S.path && underPath(S.path, op.path)) {
      await newDocument();
      if (S.path && underPath(S.path, op.path)) {
        S.fileOps.push(op); // the switch was cancelled
        return;
      }
    }
    if (!(await window.ink.deletePath(op.path))) {
      flashMessage('Nothing to undo: it was already removed');
    } else flashMessage(`Removed ${basename(op.path)} (moved to the recycle bin)`);
  }
  await refreshTree();
}

async function createItemIn(dir, kind, { rename = true } = {}) {
  const extRaw = String(S.config.defaultExtension || 'md').trim().replace(/^\.+/, '');
  const ext = `.${extRaw || 'md'}`;
  const base = kind === 'dir' ? 'New Folder' : `Untitled${ext}`;
  const p = kind === 'dir' ? await window.ink.makeDir(dir, base) : await window.ink.createFile(dir, base);
  pushFileOp({ kind: 'create', path: p });
  await refreshTree();
  await expandTo(dir);
  const row = treeRowFor(p);
  if (kind === 'file') await openPath(p);
  if (row && rename) await startRename({ row, path: p, dir: kind === 'dir' });
  else if (row) row.classList.add('active');
  return p;
}

function treeMenuItems(target) {
  const dir = target && target.dir ? target.path : dirOf(target ? target.path : S.folder) || S.folder;
  const items = [
    { label: 'New File', run: () => createItemIn(dir, 'file') },
    { label: 'New Folder', run: () => createItemIn(dir, 'dir') },
    '-',
    { label: 'Rename', hint: 'F2', run: () => startRename(target) },
    { label: 'Duplicate', hint: 'Ctrl+D', run: () => duplicateTarget(target) },
    { label: 'Move to Trash', hint: 'Del', danger: true, run: () => deleteTarget(target) },
    '-',
    { label: 'Undo Last File Operation', hint: 'Ctrl+Z', run: () => undoFileOp() },
    '-',
    { label: 'Reveal in File Explorer', run: () => window.ink.reveal(target.path) },
    {
      label: 'Copy Path',
      run: async () => {
        await window.ink.clipboardWrite(target.path);
        flashMessage('Path copied');
      },
    },
  ];
  return items;
}

// Sort order / hidden files / file types for the sidebar (the ⋯ button and the background menu).
function treeViewMenuItems() {
  const setTree = async (patch) => {
    S.config = await setGlobalConfig(patch);
    await refreshTree();
  };
  const sort = S.config.treeSort || 'natural';
  const check = (on) => (on ? '✓' : '');
  const pinned = isPinned(S.folder);
  return [
    { label: 'Show as Tree', hint: check(S.filesView !== 'list'), run: () => setFilesView('tree', { persist: true }) },
    { label: 'Show as List', hint: check(S.filesView === 'list'), run: () => setFilesView('list', { persist: true }) },
    '-',
    { label: pinned ? 'Unpin This Folder' : 'Pin This Folder', hint: pinned ? '📌' : '', run: () => togglePinFolder(S.folder) },
    { label: 'Undo Last File Operation', hint: 'Ctrl+Z', run: () => undoFileOp() },
    '-',
    { label: 'Sort by Name', hint: check(sort === 'name'), run: () => setTree({ treeSort: 'name' }) },
    { label: 'Sort Naturally', hint: check(sort === 'natural'), run: () => setTree({ treeSort: 'natural' }) },
    { label: 'Sort by Modified Date', hint: check(sort === 'mtime'), run: () => setTree({ treeSort: 'mtime' }) },
    { label: 'Sort by Created Date', hint: check(sort === 'ctime'), run: () => setTree({ treeSort: 'ctime' }) },
    { label: 'Descending', hint: check(S.config.treeSortDesc), run: () => setTree({ treeSortDesc: !S.config.treeSortDesc }) },
    '-',
    { label: 'Show Hidden Files', hint: check(S.config.treeShowHidden), run: () => setTree({ treeShowHidden: !S.config.treeShowHidden }) },
    { label: 'Show Images', hint: check(S.config.treeShowImages !== false), run: () => setTree({ treeShowImages: S.config.treeShowImages === false }) },
    { label: 'Show All File Types', hint: check(S.config.treeShowAllFiles), run: () => setTree({ treeShowAllFiles: !S.config.treeShowAllFiles }) },
    '-',
    { label: 'Refresh', run: () => refreshTree() },
  ];
}

function wireTree() {
  const host = $('#filetree');
  host.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.tree-item');
    e.preventDefault();
    if (row) {
      document.querySelectorAll('.tree-item.sel').forEach((el) => el.classList.remove('sel'));
      row.classList.add('sel');
      S.treeSel = { row, path: row.dataset.path, dir: row.classList.contains('dir') };
      openCtxMenu(e.clientX, e.clientY, treeMenuItems(S.treeSel));
    } else if (S.folder) {
      S.treeSel = null;
      openCtxMenu(e.clientX, e.clientY, [
        { label: 'New File', run: () => createItemIn(S.folder, 'file') },
        { label: 'New Folder', run: () => createItemIn(S.folder, 'dir') },
        '-',
        { label: 'Reveal Folder', run: () => window.ink.reveal(S.folder) },
        '-',
        ...treeViewMenuItems(),
      ]);
    }
  });

  $('#btn-tree-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    openCtxMenu(r.left, r.bottom + 2, treeViewMenuItems());
  });

  $('#btn-tree-collapse').addEventListener('click', () => {
    S.expanded.clear();
    host.querySelectorAll('.tree-children').forEach((children) => { children.hidden = true; });
    host.querySelectorAll('.tree-item.dir').forEach((row) => {
      row.classList.remove('expanded');
      row.setAttribute('aria-expanded', 'false');
    });
    // A nested selection must not remain hidden from keyboard navigation.
    let row = S.treeSel?.row;
    while (row?.parentElement?.classList.contains('tree-children')) row = row.parentElement.previousElementSibling;
    if (row?.isConnected) selectTreeRow(row);
    host.focus();
  });

  host.addEventListener('click', (e) => {
    if (!e.target.closest('.ctx-menu')) closeCtxMenu();
    const row = e.target.closest('.tree-item');
    selectTreeRow(row);
  });

  // keyboard: arrows walk the visible rows, Right/Left expand and collapse, Enter opens
  host.addEventListener('keydown', (e) => {
    if (e.target !== host) return;
    const rows = visibleTreeRows();
    if (!rows.length) return;
    const cur = S.treeSel && S.treeSel.row.isConnected ? S.treeSel.row : null;
    const idx = cur ? rows.indexOf(cur) : -1;
    const go = (i) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, i))];
      selectTreeRow(row);
      row.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      go(idx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      go(idx < 0 ? 0 : idx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      go(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      go(rows.length - 1);
    } else if (e.key === 'ArrowRight' && cur) {
      e.preventDefault();
      if (cur.classList.contains('dir')) {
        const children = cur.nextElementSibling;
        if (children && children.hidden) cur.click();
        else go(idx + 1);
      }
    } else if (e.key === 'ArrowLeft' && cur) {
      e.preventDefault();
      const children = cur.classList.contains('dir') ? cur.nextElementSibling : null;
      if (children && !children.hidden) cur.click();
      else {
        const parent = cur.parentElement.classList.contains('tree-children') ? cur.parentElement.previousElementSibling : null;
        if (parent) selectTreeRow(parent);
      }
    } else if (e.key === 'Enter' && cur) {
      e.preventDefault();
      cur.click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoFileOp();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && cur) {
      e.preventDefault();
      duplicateTarget(S.treeSel);
    }
  });

  // drag a row onto a folder (or the empty area below the tree for the root) to move it
  host.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.tree-item');
    if (!row) return;
    e.dataTransfer.setData('text/x-posemark-path', row.dataset.path);
    e.dataTransfer.effectAllowed = 'move';
    row.classList.add('dragging');
  });
  host.addEventListener('dragend', (e) => {
    const row = e.target.closest('.tree-item');
    if (row) row.classList.remove('dragging');
    clearDropMarks();
  });
  const dropDirFor = (e) => {
    const row = e.target.closest('.tree-item');
    if (!row) return { dir: S.folder, row: null };
    return row.classList.contains('dir') ? { dir: row.dataset.path, row } : { dir: dirOf(row.dataset.path), row: null };
  };
  host.addEventListener('dragover', (e) => {
    if (!S.folder || ![...e.dataTransfer.types].includes('text/x-posemark-path')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const { row } = dropDirFor(e);
    clearDropMarks();
    if (row) row.classList.add('drop-target');
    else host.classList.add('drop-root');
  });
  host.addEventListener('dragleave', (e) => {
    if (!host.contains(e.relatedTarget)) clearDropMarks();
  });
  host.addEventListener('drop', async (e) => {
    const src = e.dataTransfer.getData('text/x-posemark-path');
    if (!src) return;
    e.preventDefault();
    e.stopPropagation();
    clearDropMarks();
    const { dir } = dropDirFor(e);
    if (dir) await moveItem(src, dir);
  });

  document.addEventListener('keydown', (e) => {
    if (!S.treeSel || !S.treeSel.row.isConnected) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    if (e.key === 'F2') {
      e.preventDefault();
      startRename(S.treeSel);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      deleteTarget(S.treeSel);
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.ctx-menu') && !e.target.closest('.tree-item')) closeCtxMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCtxMenu();
  });
}

function clearDropMarks() {
  document.querySelectorAll('.tree-item.drop-target').forEach((el) => el.classList.remove('drop-target'));
  $('#filetree').classList.remove('drop-root');
}

function visibleTreeRows() {
  return [...$('#filetree').querySelectorAll('.tree-item')].filter((el) => el.offsetParent !== null);
}

function selectTreeRow(row) {
  document.querySelectorAll('.tree-item.sel').forEach((el) => el.classList.remove('sel'));
  if (!row) {
    S.treeSel = null;
    return;
  }
  row.classList.add('sel');
  S.treeSel = { row, path: row.dataset.path, dir: row.classList.contains('dir') };
}

// ---------------------------------------------------------------------------
// pinned folders (Open Recent, Quick Open)
// ---------------------------------------------------------------------------
const isPinned = (dir) => !!dir && (S.config.pinnedFolders || []).some((p) => samePath(p, dir));

async function togglePinFolder(dir) {
  if (!dir) return;
  const list = (S.config.pinnedFolders || []).filter((p) => !samePath(p, dir));
  if (!isPinned(dir)) list.unshift(dir);
  S.config = await setGlobalConfig({ pinnedFolders: list.slice(0, 12) });
  flashMessage(isPinned(dir) ? `Pinned ${basename(dir)}` : `Unpinned ${basename(dir)}`);
}

// ---------------------------------------------------------------------------
// file tree / file list
// ---------------------------------------------------------------------------
async function setFolder(dir, { persist = true } = {}) {
  if (!samePath(dir, S.folder)) S.expanded = new Set();
  S.folder = dir;
  syncDocWatch();
  S.treeCache.clear();
  $('#folder-name').textContent = dir ? basename(dir) : 'No folder opened';
  $('#folder-name').title = dir || '';
  $('#btn-tree-menu').hidden = !dir;
  $('#btn-files-view').hidden = !dir;
  $('#btn-tree-collapse').hidden = !dir || S.filesView === 'list';
  if (persist && dir) await window.ink.setConfig({ lastFolder: dir });
  window.ink.watchFolder(dir || null);
  renderFiles();
}

// Files panel: the tree, or the flat "articles" list of every note newest first.
function setFilesView(view, { persist = false } = {}) {
  S.filesView = view === 'list' ? 'list' : 'tree';
  $('#filetree').hidden = S.filesView !== 'tree';
  $('#filelist').hidden = S.filesView !== 'list';
  $('#btn-tree-collapse').hidden = !S.folder || S.filesView !== 'tree';
  const btn = $('#btn-files-view');
  btn.classList.toggle('on', S.filesView === 'list');
  btn.title = S.filesView === 'list' ? 'Show as tree' : 'Show as list (all notes, newest first)';
  if (persist) window.ink.setConfig({ filesView: S.filesView });
  renderFiles();
}

function renderFiles() {
  return S.filesView === 'list' ? renderList() : renderTree();
}

async function renderList() {
  const host = $('#filelist');
  host.innerHTML = '';
  if (!S.folder) {
    host.innerHTML = '<div class="empty-hint">Open a folder to browse notes</div>';
    return;
  }
  const files = await window.ink.listFiles(S.folder);
  S.listCache = files;
  if (!files.length) {
    host.innerHTML = '<div class="empty-hint">No Markdown files in this folder</div>';
    return;
  }
  const root = norm(S.folder);
  for (const f of files) {
    const row = document.createElement('div');
    row.className = 'list-item';
    row.dataset.path = f.path;
    const name = document.createElement('div');
    name.className = 'list-name';
    name.textContent = f.name;
    const meta = document.createElement('div');
    meta.className = 'list-meta';
    const dir = document.createElement('span');
    dir.className = 'list-dir';
    const rel = norm(f.path).slice(root.length).replace(/^\/+/, '');
    dir.textContent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const date = document.createElement('span');
    date.className = 'list-date';
    date.textContent = fmtWhen(f.mtime);
    meta.append(dir, date);
    row.append(name, meta);
    row.title = f.path;
    row.addEventListener('click', () => {
      document.querySelectorAll('.list-item.sel').forEach((el) => el.classList.remove('sel'));
      row.classList.add('sel');
      S.treeSel = { row, path: f.path, dir: false };
      openPath(f.path);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      document.querySelectorAll('.list-item.sel').forEach((el) => el.classList.remove('sel'));
      row.classList.add('sel');
      S.treeSel = { row, path: f.path, dir: false };
      openCtxMenu(e.clientX, e.clientY, treeMenuItems(S.treeSel));
    });
    host.appendChild(row);
  }
  highlightTreeSelection();
}

function wireList() {
  const host = $('#filelist');
  host.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.list-item') || !S.folder) return;
    e.preventDefault();
    openCtxMenu(e.clientX, e.clientY, [
      { label: 'New File', run: () => createItemIn(S.folder, 'file') },
      '-',
      ...treeViewMenuItems(),
    ]);
  });
  host.addEventListener('keydown', (e) => {
    if (e.target !== host) return;
    const rows = [...host.querySelectorAll('.list-item')];
    if (!rows.length) return;
    const cur = rows.find((el) => el.classList.contains('sel'));
    const idx = cur ? rows.indexOf(cur) : -1;
    const go = (i) => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, i))];
      rows.forEach((el) => el.classList.remove('sel'));
      row.classList.add('sel');
      S.treeSel = { row, path: row.dataset.path, dir: false };
      row.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      go(idx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      go(idx < 0 ? 0 : idx - 1);
    } else if (e.key === 'Enter' && cur) {
      e.preventDefault();
      openPath(cur.dataset.path);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoFileOp();
    }
  });
}

// The folder watcher in the main process: refresh the tree, and pick up external edits
// to the open file.
const scheduleTreeRefresh = debounce(() => refreshTree(), 250);
function onTreeChanged({ paths = [] } = {}) {
  scheduleTreeRefresh();
  // a posemark.yml came, went or changed in the folder or next to the document
  if (paths.some((p) => /(^|[\\/])posemark\.ya?ml$/i.test(p))) refreshProject(true);
  if (S.path && paths.some((p) => samePath(p, S.path) || samePath(p, dirOf(S.path)))) checkExternalChange();
  // only when a picture or clip changed: notes, folders and temp files cost nothing here
  const media = paths.filter((p) => IMAGE_EXT.test(p) || MEDIA_EXT.test(p));
  if (media.length) refreshChangedImages({ paths: media });
  if (S.image) {
    const file = S.image.path;
    const dir = dirOf(file);
    // the picture in the image view was edited, replaced or removed
    if (paths.some((p) => underPath(file, p) || samePath(p, dir))) renderImageView();
    // another picture next to it came or went: the previous / next list
    else if (media.some((p) => IMAGE_EXT.test(p) && samePath(dirOf(p), dir))) scheduleImageSiblings();
  }
}

async function renderTree() {
  const host = $('#filetree');
  host.innerHTML = '';
  if (!S.folder) {
    host.innerHTML = '<div class="empty-hint">Open a folder to browse notes</div>';
    return;
  }
  const root = document.createElement('div');
  root.className = 'tree-root';
  host.appendChild(root);
  await fillTree(S.folder, root);
  highlightTreeSelection();
}

async function fillTree(dir, container) {
  let entries = S.treeCache.get(dir);
  if (!entries) {
    entries = await window.ink.readDir(dir);
    S.treeCache.set(dir, entries);
  }
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = `tree-item ${entry.dir ? 'dir' : 'file'}${entry.image ? ' image' : entry.markdown === false ? ' other' : ''}`;
    row.dataset.path = entry.path;
    row.draggable = true;
    row.title = entry.name;
    const twisty = document.createElement('span');
    twisty.className = 'twisty';
    twisty.setAttribute('aria-hidden', 'true');
    if (entry.dir) twisty.innerHTML = disclosureIcon();
    const icon = document.createElement('span');
    icon.className = 'tree-icon';
    icon.innerHTML = fileTreeIcon(entry);
    const label = document.createElement('span');
    label.className = 'tree-label';
    label.textContent = entry.name;
    row.append(twisty, icon, label);
    container.appendChild(row);

    if (entry.dir) {
      row.setAttribute('aria-expanded', 'false');
      const children = document.createElement('div');
      children.className = 'tree-children';
      children.hidden = true;
      container.appendChild(children);
      const open = async () => {
        children.hidden = false;
        row.classList.add('expanded');
        row.setAttribute('aria-expanded', 'true');
        S.expanded.add(norm(entry.path).toLowerCase());
        if (!children.dataset.loaded) {
          children.dataset.loaded = '1';
          await fillTree(entry.path, children);
          highlightTreeSelection();
        }
      };
      row.addEventListener('click', async () => {
        if (!children.hidden) {
          children.hidden = true;
          row.classList.remove('expanded');
          row.setAttribute('aria-expanded', 'false');
          S.expanded.delete(norm(entry.path).toLowerCase());
          return;
        }
        await open();
      });
      // folders that were open before a refresh stay open
      if (S.expanded.has(norm(entry.path).toLowerCase())) await open();
    } else if (entry.image) {
      // pictures show in the image view, over the document
      row.addEventListener('click', () => openImageView(entry.path));
    } else if (entry.markdown === false) {
      // non-Markdown files (when "show all file types" is on) open in their own app
      row.title = 'Open with the default application';
      row.addEventListener('click', () => window.ink.openPath(entry.path));
    } else {
      row.addEventListener('click', () => openPath(entry.path));
    }
  }
}

async function refreshTree() {
  S.treeCache.clear();
  await renderFiles();
}

async function createNote() {
  if (!S.folder) {
    const dir = await window.ink.openFolderDialog();
    if (!dir) return;
    await setFolder(dir);
  }
  const p = await window.ink.createFile(S.folder, 'Untitled.md');
  await refreshTree();
  await openPath(p);
}

// ---------------------------------------------------------------------------
// quick open
// ---------------------------------------------------------------------------
let quickItems = [];

// Quick Open lists pinned folders first, then every note in the folder, then recent files
// from elsewhere.
async function openQuickOpen() {
  const modal = $('#quick-open');
  modal.hidden = false;
  const input = $('#quick-open-input');
  input.value = '';
  input.focus();
  const list = $('#quick-open-list');
  list.innerHTML = '';
  const files = S.folder ? await window.ink.walk(S.folder) : [];
  const inFolder = new Set(files.map((p) => norm(p).toLowerCase()));
  quickItems = [
    ...(S.config.pinnedFolders || []).map((p) => ({ p, kind: 'folder', name: basename(p) || p })),
    ...files.map((p) => ({ p, kind: 'file', name: basename(p) })),
    ...(S.config.recentFiles || []).filter((p) => !inFolder.has(norm(p).toLowerCase())).map((p) => ({ p, kind: 'recent', name: basename(p) })),
  ];
  renderQuickList('');
}

function renderQuickList(query) {
  const list = $('#quick-open-list');
  const q = query.trim().toLowerCase();
  const matches = quickItems.filter((x) => !q || x.p.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)).slice(0, 60);
  list.innerHTML = '';
  if (!matches.length) {
    list.innerHTML = `<div class="empty-hint">${S.folder ? 'No matches' : 'Open a folder first'}</div>`;
    return;
  }
  matches.forEach((m, i) => {
    const row = document.createElement('div');
    row.className = 'quick-item' + (i === 0 ? ' active' : '');
    row.innerHTML = `<span class="quick-name"></span><span class="quick-path"></span><span class="quick-badge"></span>`;
    row.querySelector('.quick-name').textContent = m.name;
    row.querySelector('.quick-path').textContent = m.kind === 'folder' ? m.p : dirOf(m.p) || '';
    row.querySelector('.quick-badge').textContent = m.kind === 'folder' ? '📌 folder' : m.kind === 'recent' ? 'recent' : '';
    row.addEventListener('click', () => {
      $('#quick-open').hidden = true;
      if (m.kind === 'folder') setFolder(m.p);
      else openPath(m.p);
    });
    list.appendChild(row);
  });
}

// ---------------------------------------------------------------------------
// search across the folder (sidebar › Search, Ctrl+Shift+F)
// ---------------------------------------------------------------------------
function openSearchPanel(prefill) {
  document.body.classList.remove('hide-sidebar');
  switchTab('search');
  const input = $('#search-input');
  if (prefill) input.value = prefill;
  input.focus();
  input.select();
}

let searchRequestId = 0;

async function runSearch() {
  const requestId = ++searchRequestId;
  const dir = S.folder;
  const input = $('#search-input');
  const query = input.value;
  S.search.query = query;
  // A new query invalidates any replace preview built from the old one.
  if (S.search.replacePreview) {
    S.search.replacePreview = null;
    S.search.replaceSelection = null;
    setReplaceMode(false);
  }
  const host = $('#search-results');
  if (!S.folder) {
    host.innerHTML = '<div class="empty-hint">Open a folder first</div>';
    return;
  }
  if (!query.trim()) {
    host.innerHTML = '';
    $('#search-summary').textContent = '';
    return;
  }
  $('#search-summary').textContent = 'Searching…';
  const res = await window.ink.searchFolder({
    dir,
    query,
    caseSensitive: S.search.caseSensitive,
    wholeWord: S.search.wholeWord,
    regex: S.search.regex,
  });
  if (requestId !== searchRequestId || dir !== S.folder || query !== input.value) return;
  S.search.results = res;
  renderSearchResults(res);
}

function searchGroupFor(host, hit) {
  const group = document.createElement('div');
  group.className = 'search-group';
  const head = document.createElement('div');
  head.className = 'search-file';
  const name = document.createElement('span');
  name.className = 'search-file-name';
  name.textContent = basename(hit.path);
  const dir = document.createElement('span');
  dir.className = 'search-file-dir';
  const rel = norm(hit.path).slice(norm(S.folder).length).replace(/^\/+/, '');
  dir.textContent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  head.append(name, dir);
  head.addEventListener('click', () => group.classList.toggle('collapsed'));
  group.appendChild(head);
  host.appendChild(group);
  return group;
}

function renderSearchResults(res) {
  const host = $('#search-results');
  const summary = $('#search-summary');
  host.innerHTML = '';
  if (res.error) {
    summary.textContent = '';
    host.innerHTML = `<div class="empty-hint">Invalid pattern: ${escapeHtml(res.error)}</div>`;
    return;
  }
  const n = res.results.length;
  summary.textContent = n
    ? `${n}${res.truncated ? '+' : ''} result${n === 1 ? '' : 's'} in ${res.files} file${res.files === 1 ? '' : 's'}`
    : `No results in ${res.scanned} file${res.scanned === 1 ? '' : 's'}`;
  if (res.encodingSkipped) {
    const n = res.encodingSkipped;
    summary.textContent += ` · ${n} file${n === 1 ? '' : 's'} skipped due to unsupported encoding`;
  }
  if (!n) return;
  let currentFile = null;
  let group = null;
  for (const hit of res.results) {
    if (!samePath(hit.path, currentFile)) {
      currentFile = hit.path;
      group = searchGroupFor(host, hit);
    }
    const row = document.createElement('div');
    row.className = 'search-hit';
    const ln = document.createElement('span');
    ln.className = 'search-line';
    ln.textContent = String(hit.line);
    const text = document.createElement('span');
    text.className = 'search-text';
    const mark = document.createElement('mark');
    mark.textContent = hit.match;
    text.append(document.createTextNode(hit.before), mark, document.createTextNode(hit.after));
    row.append(ln, text);
    row.addEventListener('click', () => openSearchHit(hit));
    group.appendChild(row);
  }
}

// One hit in the replace preview, as the user checked it: path + line:col.
const replaceHitKey = (hit) => `${hit.path}\n${hit.line}:${hit.col}`;

function setReplaceMode(previewing) {
  $('#search-replace-actions').hidden = previewing;
  $('#search-replace-execute').hidden = !previewing;
}

// While a replace is running, Preview replace and both execution buttons
// are disabled, so no second operation can start until the first finishes.
function setReplaceButtonsDisabled(disabled) {
  for (const id of ['#btn-replace-preview', '#btn-replace-selected', '#btn-replace-all']) {
    const btn = $(id);
    if (btn) btn.disabled = disabled;
  }
}

async function runReplacePreview() {
  if (S.search.replaceRunning) return; // a replace is in flight; don't move the preview under it
  const query = $('#search-input').value;
  const replacement = $('#search-replace-input').value;
  const caseSensitive = S.search.caseSensitive;
  const wholeWord = S.search.wholeWord;
  const regex = S.search.regex;
  S.search.replacement = replacement;
  if (!S.folder) {
    flashMessage('Open a folder first');
    return;
  }
  if (!query.trim()) {
    flashMessage('Type something to search for first');
    return;
  }
  const requestId = ++searchRequestId;
  const dir = S.folder;
  $('#search-summary').textContent = 'Previewing…';
  const res = await window.ink.replacePreviewFolder({
    dir,
    query,
    replacement,
    caseSensitive,
    wholeWord,
    regex,
  });
  // The query, replacement or matching options changed while previewing:
  // this result no longer describes what is on screen, so drop it.
  if (requestId !== searchRequestId || dir !== S.folder
    || query !== $('#search-input').value || replacement !== $('#search-replace-input').value
    || caseSensitive !== S.search.caseSensitive || wholeWord !== S.search.wholeWord || regex !== S.search.regex) return;
  if (res.error) {
    S.search.replacePreview = null;
    S.search.replaceSelection = null;
    setReplaceMode(false);
    renderSearchResults(res);
    return;
  }
  // Snapshot the query, matching options and replacement with the preview:
  // executing later must use exactly what the preview showed, not whatever
  // the fields hold by then.
  res.dir = dir;
  res.query = query;
  res.caseSensitive = caseSensitive;
  res.wholeWord = wholeWord;
  res.regex = regex;
  res.replacement = replacement;
  S.search.replacePreview = res;
  S.search.replaceSelection = new Set(res.results.map(replaceHitKey));
  renderReplacePreview(res);
}

function renderReplacePreview(res) {
  const host = $('#search-results');
  const summary = $('#search-summary');
  host.innerHTML = '';
  setReplaceMode(true);
  const n = res.results.length;
  summary.textContent = n
    ? `${n}${res.truncated ? '+' : ''} replacement${n === 1 ? '' : 's'} in ${res.files} file${res.files === 1 ? '' : 's'} — uncheck any to skip, then Replace selected or Replace all${res.truncated ? '. Only the first 2,000 hits are shown; Replace all replaces just these' : ''}`
    : `No matches in ${res.scanned} file${res.scanned === 1 ? '' : 's'} — nothing to replace`;
  if (res.encodingSkipped) {
    const n = res.encodingSkipped;
    summary.textContent += ` · ${n} file${n === 1 ? '' : 's'} skipped due to unsupported encoding`;
  }
  if (!n) {
    setReplaceMode(false);
    return;
  }
  let currentFile = null;
  let group = null;
  for (const hit of res.results) {
    if (!samePath(hit.path, currentFile)) {
      currentFile = hit.path;
      group = searchGroupFor(host, hit);
    }
    const row = document.createElement('div');
    row.className = 'search-hit replace-hit';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'replace-check';
    check.checked = true;
    check.addEventListener('change', () => {
      const key = replaceHitKey(hit);
      if (S.search.replacePreview !== res) return;
      if (check.checked) S.search.replaceSelection.add(key);
      else S.search.replaceSelection.delete(key);
    });
    const lines = document.createElement('div');
    lines.className = 'replace-lines';
    const before = document.createElement('div');
    before.className = 'search-text';
    const mark = document.createElement('mark');
    mark.textContent = hit.match;
    before.append(document.createTextNode(hit.before), mark, document.createTextNode(hit.after));
    const after = document.createElement('div');
    after.className = 'search-text replaced';
    const mark2 = document.createElement('mark');
    mark2.textContent = hit.replacement;
    after.append(document.createTextNode(hit.before), mark2, document.createTextNode(hit.after));
    lines.append(before, after);
    const ln = document.createElement('span');
    ln.className = 'search-line';
    ln.textContent = String(hit.line);
    row.append(check, ln, lines);
    row.addEventListener('click', (e) => {
      if (e.target === check) return;
      openSearchHit(hit);
    });
    group.appendChild(row);
  }
}

async function runReplace(mode) {
  const preview = S.search.replacePreview;
  if (!preview || !preview.results.length || S.search.replaceRunning
    || preview.dir !== S.folder || preview.query !== $('#search-input').value) return;
  // In-flight guard, set before the first await: while a replace is running
  // its buttons are disabled, so a second click cannot launch a duplicate
  // write over the same selection (and expand a hit twice).
  S.search.replaceRunning = true;
  setReplaceButtonsDisabled(true);
  try {
  // Replace all passes the previewed hits' coordinates, exactly like Replace
  // selected does for the checked ones: the main process then only touches
  // those hits, so a preview truncated at 2,000 can never silently replace
  // unpreviewed matches (or skip the save-first guard for them). Each hit
  // also carries the text previewed at its coordinate, so the main process
  // can refuse a hit whose file changed after previewing.
  const selected = preview.results
    .filter((h) => mode === 'all' || S.search.replaceSelection.has(replaceHitKey(h)))
    .map((h) => ({ path: h.path, line: h.line, col: h.col, match: h.match }));
  if (!selected.length) {
    flashMessage('Nothing selected');
    return;
  }
  // Use the query, matching options and replacement snapshotted with the
  // preview, not the fields' current values — they may have been edited
  // after previewing.
  const query = preview.query ?? $('#search-input').value;
  const replacement = preview.replacement ?? $('#search-replace-input').value;
  const caseSensitive = preview.caseSensitive ?? S.search.caseSensitive;
  const wholeWord = preview.wholeWord ?? S.search.wholeWord;
  const regex = preview.regex ?? S.search.regex;
  const openPath = S.path;
  const openTarget = openPath ? await window.ink.resolveFilePath(openPath) : null;
  if (S.path !== openPath || S.search.replacePreview !== preview) return;
  // Match the targets read by the preview, including notes opened via an alias.
  if (openTarget && S.dirty && selected.some((hit) => preview.targets[hit.path] === openTarget)) {
    const res = await window.ink.confirm({
      type: 'warning',
      message: `“${basename(S.path)}” has unsaved edits and would be changed`,
      detail: 'Save it first, or cancel the replace.',
      buttons: ['Save and Replace', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    if (res !== 0 || S.path !== openPath || S.search.replacePreview !== preview) return;
    if (!(await save()) || S.path !== openPath || S.search.replacePreview !== preview) return;
  }
  const out = await window.ink.replaceInFolder({
    dir: preview.dir,
    query,
    replacement,
    caseSensitive,
    wholeWord,
    regex,
    selected,
    // Fingerprints of the files as previewed: the main process refuses a
    // file whose content changed after previewing (see staleFiles below).
    fingerprints: preview.fingerprints,
    targets: preview.targets,
  });
  if (out.error) {
    flashMessage(`Replace failed: ${out.error}`);
    return;
  }
  S.search.replacePreview = null;
  S.search.replaceSelection = null;
  setReplaceMode(false);
  const parts = [`Replaced ${out.replacements} in ${out.files} file${out.files === 1 ? '' : 's'}`];
  if (out.skipped.length) {
    parts.push(`${out.skipped.length} skipped (${out.skipped.map((s) => `${basename(s.path)}: ${s.reason}`).join(', ')})`);
  }
  if (out.selectedNotFound) parts.push(`${out.selectedNotFound} selected hit${out.selectedNotFound === 1 ? '' : 's'} no longer found`);
  if (out.staleFiles && out.staleFiles.length) {
    parts.push(`${out.staleFiles.length} file${out.staleFiles.length === 1 ? '' : 's'} changed since preview (${out.staleFiles.map((p) => basename(p)).join(', ')}) — preview again to replace ${out.staleFiles.length === 1 ? 'it' : 'them'}`);
  }
  const summary = $('#search-summary');
  summary.textContent = parts.join('. ');
  const host = $('#search-results');
  host.innerHTML = '';
  const done = document.createElement('div');
  done.className = 'replace-done';
  done.textContent = `${parts.join('. ')}.`;
  host.appendChild(done);
  if (out.backupDir) {
    const rel = norm(out.backupDir).slice(norm(S.folder).length).replace(/^\/+/, '');
    const note = document.createElement('div');
    note.className = 'replace-backup';
    note.textContent = `Backups saved in ${rel} — copy a .bak file back over the original to undo.`;
    host.appendChild(note);
    const btn = document.createElement('button');
    btn.className = 'mini-btn';
    btn.textContent = 'Reveal backups';
    btn.addEventListener('click', () => window.ink.reveal(out.backupDir));
    host.appendChild(btn);
  }
  refreshTree();
  // Refresh the affected document immediately while the watcher catches up.
  if (S.path && out.changed.length) {
    const currentPath = S.path;
    const currentTarget = await window.ink.resolveFilePath(currentPath);
    if (S.path === currentPath && out.changed.some(({ target }) => target === currentTarget)) {
      await checkExternalChange({ force: true });
    }
  }
  } finally {
    S.search.replaceRunning = false;
    setReplaceButtonsDisabled(false);
  }
}

async function openSearchHit(hit) {
  closeImageView({ focus: false });
  if (!samePath(hit.path, S.path)) {
    await openPath(hit.path);
    if (!samePath(hit.path, S.path)) return; // the switch was cancelled
  }
  const view = S.view;
  const doc = view.state.doc;
  if (hit.line < 1 || hit.line > doc.lines) return;
  const line = doc.line(hit.line);
  const anchor = Math.min(line.from + hit.col, line.to);
  const head = Math.min(anchor + hit.len, line.to);
  view.dispatch({
    selection: { anchor, head },
    effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
  });
  view.focus();
}

function wireSearch() {
  const input = $('#search-input');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runSearch();
    } else if (e.key === 'Escape') {
      input.blur();
      S.view.focus();
    }
  });
  const debouncedSearch = debounce((requestId) => {
    if (requestId === searchRequestId) runSearch();
  }, 350);
  input.addEventListener('input', () => {
    // Invalidate a replace preview synchronously: the debounced search below
    // runs 350 ms later, and until then the old preview's coordinates must
    // not be executable with the new query. (runSearch() itself also clears
    // the preview, so this only moves the invalidation earlier.)
    if (S.search.replacePreview) {
      S.search.replacePreview = null;
      S.search.replaceSelection = null;
      setReplaceMode(false);
    }
    debouncedSearch(++searchRequestId);
  });
  $('#search-replace-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runReplacePreview();
    }
  });
  // Editing the replacement after previewing voids the preview: the
  // before/after rows on screen were computed with the old text, so they
  // must not be executed. The user re-previews with the new text instead.
  $('#search-replace-input').addEventListener('input', () => {
    const preview = S.search.replacePreview;
    if (preview && $('#search-replace-input').value !== preview.replacement) {
      S.search.replacePreview = null;
      S.search.replaceSelection = null;
      setReplaceMode(false);
      runSearch();
    }
  });
  $('#btn-replace-preview').addEventListener('click', runReplacePreview);
  $('#btn-replace-selected').addEventListener('click', () => runReplace('selected'));
  $('#btn-replace-all').addEventListener('click', () => runReplace('all'));
  $('#btn-replace-cancel').addEventListener('click', () => {
    S.search.replacePreview = null;
    S.search.replaceSelection = null;
    setReplaceMode(false);
    runSearch();
  });
  for (const btn of document.querySelectorAll('.search-opt')) {
    const key = btn.dataset.opt;
    btn.classList.toggle('on', !!S.search[key]);
    btn.addEventListener('click', () => {
      S.search[key] = !S.search[key];
      btn.classList.toggle('on', S.search[key]);
      runSearch();
    });
  }
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function quickKeyboard(e) {
  const list = $('#quick-open-list');
  const items = [...list.querySelectorAll('.quick-item')];
  if (!items.length) return;
  const idx = items.findIndex((el) => el.classList.contains('active'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((el) => el.classList.remove('active'));
    items[next].classList.add('active');
    items[next].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    (items[idx] || items[0]).click();
  } else if (e.key === 'Escape') {
    $('#quick-open').hidden = true;
  }
}

// ---------------------------------------------------------------------------
// preferences
// ---------------------------------------------------------------------------
const PREF_SECTIONS = [
  {
    id: 'general',
    label: 'General',
    groups: [
      {
        title: 'Language',
        fields: [
          {
            key: 'language',
            label: 'Interface language',
            type: 'select',
            hint: 'System follows the operating system language',
            options: LANGUAGES,
          },
        ],
      },
      {
        title: 'Startup',
        fields: [
          {
            key: 'launchAction',
            label: 'On launch',
            type: 'select',
            hint: 'A file passed on the command line always wins',
            options: [
              ['new', 'Start with a new document'],
              ['folder', 'Restore the last folder'],
              ['file', 'Restore the last file and folder'],
              ['fixed', 'Open a fixed folder'],
            ],
          },
          { key: 'launchFolder', label: 'Fixed folder', type: 'folder', hint: 'Used by "Open a fixed folder"' },
        ],
      },
      {
        title: 'Saving',
        fields: [
          { key: 'autoSave', label: 'Auto save', type: 'bool', hint: 'Save the current file shortly after you stop typing' },
          { key: 'autoSaveDelay', label: 'Auto save delay (ms)', type: 'number', min: 200, max: 60000, hint: 'How long after the last edit the file is written' },
          { key: 'confirmOnClose', label: 'Ask before closing with unsaved changes', type: 'bool' },
          {
            key: 'recoverDrafts',
            label: 'Unsaved drafts',
            type: 'button',
            text: 'Recover…',
            hint: 'Unsaved documents are backed up a moment after each edit; recover them here or from File › Recover Unsaved Drafts',
            run: () => openDrafts(),
          },
        ],
      },
      {
        title: 'Files',
        fields: [
          { key: 'defaultExtension', label: 'Default file extension', type: 'text', hint: 'Used for new files and Save As' },
          {
            key: 'recordRecent',
            label: 'Record recently opened files and folders',
            type: 'bool',
            hint: 'Off: Open Recent and Quick Open stop collecting history (pinned folders stay)',
          },
          { key: 'readingSpeed', label: 'Reading speed (words per minute)', type: 'number', min: 100, max: 1000, hint: 'For the reading time in the word count panel' },
        ],
      },
      {
        title: 'File tree',
        fields: [
          {
            key: 'treeSort',
            label: 'Sort files',
            type: 'select',
            options: [['natural', 'Naturally (1, 2, 10)'], ['name', 'By name'], ['mtime', 'By modified date'], ['ctime', 'By created date']],
          },
          { key: 'treeSortDesc', label: 'Descending order', type: 'bool' },
          { key: 'treeShowHidden', label: 'Show hidden files and folders', type: 'bool' },
          { key: 'treeShowImages', label: 'Show images', type: 'bool', hint: 'Pictures open in the image view; Esc returns to the document' },
          { key: 'treeShowAllFiles', label: 'Show all file types', type: 'bool', hint: 'Other files open in their default application' },
        ],
      },
    ],
  },
  {
    id: 'appearance',
    label: 'Appearance',
    groups: [
      {
        title: 'Theme',
        fields: [
          { key: 'theme', label: 'Theme', type: 'theme', hint: 'While following the system: the theme for light mode' },
          { key: 'themeFollowSystem', label: 'Follow the system dark mode', type: 'bool', hint: 'Switch between the two themes below with the OS appearance' },
          { key: 'themeDark', label: 'Dark theme', type: 'theme', hint: 'Used while the system is in dark mode' },
          {
            key: 'themeFolder',
            label: 'Custom CSS',
            type: 'button',
            text: 'Open Theme Folder',
            hint: 'base.user.css applies to every theme, <theme>.user.css to one; a whole <name>.css becomes a theme',
            run: async () => {
              await window.ink.openThemeFolder();
              flashMessage('Edits apply when the theme is re-selected or the window is reloaded (Ctrl+R)');
            },
          },
        ],
      },
      {
        title: 'Layout',
        fields: [
          { key: 'fontSize', label: 'Editor font size (px)', type: 'number', min: 11, max: 30 },
          { key: 'lineWidth', label: 'Content width (px)', type: 'number', min: 500, max: 1400 },
          { key: 'wideLineWidth', label: 'Wide mode width (px)', type: 'number', min: 800, max: 2400 },
        ],
      },
      {
        title: 'Window',
        fields: [
          { key: 'showSidebar', label: 'Show sidebar', type: 'bool' },
          { key: 'showStatusBar', label: 'Show status bar', type: 'bool' },
        ],
      },
      {
        title: 'Sidebar',
        fields: [
          {
            key: 'filesView',
            label: 'Files panel',
            type: 'select',
            options: [['tree', 'Folder tree'], ['list', 'File list (all notes, newest first)']],
          },
          { key: 'outlineFlat', label: 'Flat outline', type: 'bool', hint: 'Off: headings nest and can be collapsed' },
        ],
      },
    ],
  },
  {
    id: 'editor',
    label: 'Editor',
    groups: [
      {
        title: 'Typing',
        fields: [
          { key: 'smartTypography', label: 'Smart typography', type: 'bool', hint: '-- → —, ... → …, straight quotes → curly quotes' },
          { key: 'autoPairBrackets', label: 'Auto pair brackets and quotes', type: 'bool', hint: '( [ { and " \' — quotes only while smart typography is off' },
          {
            key: 'autoPairMarkdown',
            label: 'Auto pair Markdown syntax',
            type: 'bool',
            hint: '* _ ` $ close themselves; typing * ~ = ^ ` with a selection wraps it',
          },
          { key: 'emojiAutocomplete', label: 'Suggest emoji after typing :', type: 'bool' },
          { key: 'spellcheck', label: 'Spell check', type: 'bool' },
        ],
      },
      {
        title: 'Clipboard',
        fields: [
          {
            key: 'pasteHtmlAsMarkdown',
            label: 'Convert rich text to Markdown when pasting',
            type: 'bool',
            hint: 'Ctrl+Shift+V always pastes the plain text',
          },
        ],
      },
    ],
  },
  {
    id: 'images',
    label: 'Images',
    groups: [
      {
        title: 'Inserting images',
        fields: [
          {
            key: 'imageInsert',
            label: 'When inserting a local image',
            type: 'select',
            hint: 'Applies to dropped, pasted and chosen files; pasted screenshots always need a folder',
            options: [
              ['copy', 'Copy it to the image folder'],
              ['keep', 'Keep the original path'],
              ['upload', 'Upload it (needs an uploader below)'],
            ],
          },
          {
            key: 'imageFolder',
            label: 'Image folder',
            type: 'text',
            hint: 'Relative to the document (assets, ${filename}.assets, …) or absolute. A typora-copy-images-to line in the front matter overrides it for that file',
          },
        ],
      },
      {
        title: 'Paths written into the Markdown',
        fields: [
          { key: 'imageUseRelativePath', label: 'Use relative paths', type: 'bool', hint: 'Off: absolute paths. A typora-root-url in the front matter makes paths site-root relative (/…)' },
          { key: 'imageDotSlash', label: 'Prefix relative paths with ./', type: 'bool' },
          { key: 'imageUrlEscape', label: 'URL-encode spaces and special characters', type: 'bool', hint: 'Off: paths with spaces are wrapped in <…> instead' },
        ],
      },
      {
        title: 'Image uploader',
        fields: [
          {
            key: 'imageUploader',
            label: 'Uploader',
            type: 'select',
            hint: 'Used by Upload Image, Upload All Local Images, and the "upload" insert policy',
            options: [
              ['none', 'None'],
              ['picgo-core', 'PicGo-Core (command line)'],
              ['piclist', 'PicList (HTTP server)'],
              ['custom', 'Custom command'],
            ],
          },
          { key: 'imagePicgoPath', label: 'PicGo-Core command', type: 'text', hint: 'picgo, or the full path to the picgo binary' },
          { key: 'imagePiclistUrl', label: 'PicList server', type: 'text', hint: 'The app listens on http://127.0.0.1:36677 by default' },
          { key: 'imageUploadCommand', label: 'Custom command', type: 'text', hint: 'Gets the file paths as arguments and must print one URL per line' },
          {
            key: 'imageUploadTest',
            label: 'Validate the uploader',
            type: 'button',
            text: 'Test Upload',
            hint: 'Uploads a tiny test picture and shows the URL it came back with',
            run: async () => {
              flashMessage('Uploading a test image…');
              const res = await window.ink.uploadTest();
              if (res && res.urls && res.urls[0]) await window.ink.info({ message: 'Upload succeeded', detail: res.urls[0] });
              else await window.ink.info({ message: 'Upload failed', detail: `${(res && res.error) || 'Unknown error'}${res && res.output ? `\n\n${res.output.slice(0, 1500)}` : ''}` });
            },
          },
        ],
      },
    ],
  },
  {
    id: 'markdown',
    label: 'Markdown',
    groups: [
      {
        title: 'Syntax',
        fields: [
          { key: 'inlineMath', label: 'Inline math ($…$)', type: 'bool' },
          { key: 'emoji', label: 'Emoji shortcodes (:smile:)', type: 'bool' },
          { key: 'githubAlerts', label: 'GitHub-style alerts', type: 'bool', hint: '> [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]' },
          {
            key: 'strictMode',
            label: 'Strict mode',
            type: 'bool',
            hint: 'Off: `#Title` without a space still counts as a heading',
          },
          {
            key: 'preserveLineBreaks',
            label: 'Preserve single line breaks on export',
            type: 'bool',
            hint: 'The editor always shows them; this keeps them in HTML, PDF and copies',
          },
        ],
      },
      {
        title: 'Code blocks',
        fields: [
          { key: 'lineNumbersInCode', label: 'Line numbers in code blocks', type: 'bool' },
          { key: 'codeWrap', label: 'Wrap long code lines', type: 'bool' },
        ],
      },
      {
        title: 'Math',
        fields: [
          {
            key: 'mathNumbering',
            label: 'Equation numbering',
            type: 'select',
            hint: 'AMS: equation / align / gather environments and anything with a \\label; \\ref{} and \\eqref{} show the number',
            options: [['none', 'None'], ['ams', 'AMS style'], ['all', 'Every display equation']],
          },
          { key: 'mathPhysics', label: 'physics-package macros', type: 'bool', hint: '\\dv \\pdv \\abs \\norm \\bra \\ket \\braket \\expval \\vb \\va \\grad \\curl … (mhchem \\ce{} is always on)' },
        ],
      },
      {
        title: 'Diagrams',
        fields: [
          {
            key: 'mermaidTheme',
            label: 'Mermaid theme',
            type: 'select',
            hint: 'Auto follows the editor theme; a --mermaid-theme CSS variable in a theme wins over this',
            options: [['auto', 'Follow the editor theme'], ['default', 'Default'], ['neutral', 'Neutral'], ['dark', 'Dark'], ['forest', 'Forest'], ['base', 'Base']],
          },
          { key: 'mermaidSequenceNumbers', label: 'Number sequence diagram messages', type: 'bool', hint: 'CSS: --mermaid-sequence-numbers: on' },
          {
            key: 'mermaidFlowchartCurve',
            label: 'Flowchart line style',
            type: 'select',
            hint: 'CSS: --mermaid-flowchart-curve; --mermaid-font-family sets the diagram font',
            options: [['basis', 'Curved (basis)'], ['linear', 'Straight'], ['natural', 'Natural'], ['step', 'Stepped'], ['monotoneX', 'Monotone'], ['cardinal', 'Cardinal']],
          },
        ],
      },
    ],
  },
  {
    id: 'export',
    label: 'Export',
    groups: [
      {
        title: 'General',
        fields: [
          {
            key: 'exportTheme',
            label: 'Theme for exports',
            type: 'select',
            hint: 'HTML, PDF and image exports. Front matter: export-theme: night',
            options: (themes) => [['current', 'Same as the editor'], ...themes.map((t) => [t.id, t.name])],
          },
          { key: 'exportFolder', label: 'Default export folder', type: 'folder', hint: 'Empty: next to the document' },
          {
            key: 'exportOpenAfter',
            label: 'After exporting',
            type: 'select',
            options: [['none', 'Do nothing'], ['open', 'Open the exported file'], ['reveal', 'Reveal it in the folder']],
          },
          {
            key: 'lastExport',
            label: 'Export with Previous',
            type: 'button',
            text: 'Run',
            hint: 'File › Export › Export with Previous (Ctrl+Alt+E) repeats the last format into the last folder, without a dialog',
            run: () => exportPrevious(),
          },
        ],
      },
      {
        title: 'PDF',
        fields: [
          {
            key: 'pdfPaperSize',
            label: 'Paper size',
            type: 'select',
            hint: 'Front matter: pdf-paper: Letter (or a custom size like 148x210 mm)',
            options: () => {
              const list = PAPER_SIZES.map((p) => [p, p]);
              const cur = S.config.pdfPaperSize;
              return cur && !PAPER_SIZES.includes(cur) ? [...list, [cur, cur]] : list;
            },
          },
          { key: 'pdfLandscape', label: 'Landscape', type: 'bool' },
          { key: 'pdfMarginTop', label: 'Top margin (mm)', type: 'number', min: 0, max: 80, hint: 'Front matter: pdf-margin: 20 15 (top/bottom, left/right)' },
          { key: 'pdfMarginBottom', label: 'Bottom margin (mm)', type: 'number', min: 0, max: 80 },
          { key: 'pdfMarginLeft', label: 'Left margin (mm)', type: 'number', min: 0, max: 80 },
          { key: 'pdfMarginRight', label: 'Right margin (mm)', type: 'number', min: 0, max: 80 },
          {
            key: 'pdfHeader',
            label: 'Header',
            type: 'text',
            hint: 'left | center | right — ${title}, ${author}, ${today}, ${pageNo}, ${pageCount}, any front matter key',
          },
          { key: 'pdfFooter', label: 'Footer', type: 'text', hint: 'e.g. ${title} | | ${pageNo} / ${pageCount}' },
          { key: 'pdfH1PageBreak', label: 'Start every level-1 heading on a new page', type: 'bool' },
        ],
      },
      {
        title: 'HTML',
        fields: [
          { key: 'htmlOutline', label: 'Include a collapsible outline', type: 'bool', hint: 'A side panel with the headings; front matter: html-outline: true' },
          { key: 'htmlHead', label: 'Append in <head>', type: 'textarea', hint: 'Raw HTML (meta tags, scripts, styles); ${title} and front matter variables are filled in' },
          { key: 'htmlBody', label: 'Append in <body>', type: 'textarea', hint: 'Raw HTML added after the content' },
        ],
      },
      {
        title: 'Image',
        fields: [{ key: 'exportImageWidth', label: 'Image width (px)', type: 'number', min: 320, max: 2400, hint: 'Export › Image (PNG) renders the whole document at this width' }],
      },
      {
        title: 'UBB (BBCode)',
        fields: [
          {
            key: 'ubbDialect',
            label: 'Forum style',
            type: 'select',
            hint: 'Discuz! has tables, [hr], highlight and fonts; generic BBCode (phpBB…) gets text tables and plain fallbacks',
            options: [['discuz', 'Discuz!'], ['bbcode', 'Generic BBCode (phpBB)']],
          },
          {
            key: 'ubbImageBase',
            label: 'Image URL prefix',
            type: 'text',
            hint: 'Local pictures below the project root (or the document folder) become this address plus their relative path, e.g. https://example.com/images/. Empty: they stay local paths to upload by hand',
          },
          { key: 'ubbCodeLang', label: 'Show code block language above the code', type: 'bool' },
        ],
      },
    ],
  },
  {
    id: 'wechat',
    label: 'WeChat',
    // the section itself is the WeChat style panel; the fields below serve search
    panel: true,
    groups: [
      {
        title: 'Copy for WeChat',
        fields: [
          {
            key: 'wechatTheme',
            label: 'Colour theme',
            type: 'select',
            hint: 'Dark themes are not offered — 公众号 shows articles on white',
            options: (themes) => [
              ['current', 'Follow editor theme'],
              ...themes.filter((t) => !t.dark).map((t) => [t.id, t.name]),
            ],
          },
          { key: 'wechatAccent', label: 'Accent colour', type: 'color', hint: 'Links, heading bars and footnote marks' },
          {
            key: 'wechatHeadingStyle',
            label: 'Level-2 heading style',
            type: 'select',
            options: [['bar', 'Left bar'], ['underline', 'Underline'], ['badge', 'Badge'], ['plain', 'Plain']],
          },
          {
            key: 'wechatFontSize',
            label: 'Body font size',
            type: 'select',
            hint: 'Headings scale with it',
            options: [14, 15, 16, 17, 18].map((n) => [n, `${n}px`]),
          },
          {
            key: 'wechatLineHeight',
            label: 'Line height',
            type: 'select',
            options: [[1.5, '1.5'], [1.6, '1.6'], [1.75, '1.75'], [1.9, '1.9'], [2, '2.0'], [2.2, '2.2']],
          },
          {
            key: 'wechatLetterSpacing',
            label: 'Letter spacing',
            type: 'select',
            options: [[0, 'None'], [0.02, 'Slight'], [0.05, 'Wide']],
          },
          {
            key: 'wechatParagraphSpacing',
            label: 'Paragraph spacing',
            type: 'select',
            options: [[12, 'Compact'], [16, 'Normal'], [24, 'Loose']],
          },
          { key: 'wechatJustify', label: 'Justify paragraphs', type: 'bool' },
          { key: 'wechatFirstLineIndent', label: 'Indent first line of paragraphs (2 字)', type: 'bool' },
          { key: 'wechatCodeLang', label: 'Show code block language label', type: 'bool' },
          { key: 'wechatLinkRefs', label: 'List link URLs at the end (参考链接)', type: 'bool', hint: 'Links cannot be clicked inside 公众号' },
        ],
      },
    ],
  },
];

let prefsSection = 'general';

function prefControl(field, themes) {
  let input;
  if (field.type === 'bool') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!S.globalConfig[field.key];
    input.addEventListener('change', () => setPref(field.key, input.checked));
  } else if (field.type === 'theme') {
    input = document.createElement('select');
    for (const t of themes) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.user ? `${t.name} (user)` : t.name;
      opt.selected = t.id === S.globalConfig[field.key];
      input.appendChild(opt);
    }
    input.addEventListener('change', () => setPref(field.key, input.value));
  } else if (field.type === 'button') {
    input = document.createElement('button');
    input.className = 'pref-btn';
    input.textContent = field.text || field.label;
    input.addEventListener('click', (e) => {
      e.preventDefault();
      field.run();
    });
  } else if (field.type === 'folder') {
    input = document.createElement('span');
    input.className = 'pref-folder';
    const text = document.createElement('input');
    text.type = 'text';
    text.value = S.globalConfig[field.key] || '';
    text.placeholder = 'Choose a folder…';
    text.addEventListener('change', () => setPref(field.key, text.value.trim()));
    const browse = document.createElement('button');
    browse.className = 'pref-btn';
    browse.textContent = 'Browse…';
    browse.addEventListener('click', async (e) => {
      e.preventDefault();
      const dir = await window.ink.pickFolder(S.globalConfig[field.key] || S.folder || undefined);
      if (dir) {
        text.value = dir;
        await setPref(field.key, dir);
      }
    });
    input.append(text, browse);
  } else if (field.type === 'select') {
    input = document.createElement('select');
    const opts = typeof field.options === 'function' ? field.options(themes) : field.options;
    for (const [value, text] of opts) {
      const opt = document.createElement('option');
      opt.value = String(value);
      opt.textContent = text;
      opt.selected = String(value) === String(S.globalConfig[field.key]);
      input.appendChild(opt);
    }
    // keep numbers numeric in the config
    const numeric = opts.every(([v]) => typeof v === 'number');
    input.addEventListener('change', () => setPref(field.key, numeric ? Number(input.value) : input.value));
  } else if (field.type === 'color') {
    // '' means "use the theme's colour"
    input = document.createElement('span');
    input.className = 'pref-color';
    const pick = document.createElement('input');
    pick.type = 'color';
    pick.value = S.globalConfig[field.key] || '#1f6feb';
    const reset = document.createElement('button');
    reset.className = 'pref-btn';
    reset.textContent = 'Theme';
    reset.title = "Use the theme's colour";
    const sync = () => {
      pick.classList.toggle('unset', !S.globalConfig[field.key]);
      reset.disabled = !S.globalConfig[field.key];
    };
    pick.addEventListener('change', async () => {
      await setPref(field.key, pick.value);
      sync();
    });
    reset.addEventListener('click', async (e) => {
      e.preventDefault();
      await setPref(field.key, '');
      sync();
    });
    sync();
    input.append(pick, reset);
  } else if (field.type === 'number') {
    input = document.createElement('input');
    input.type = 'number';
    input.min = field.min;
    input.max = field.max;
    input.value = S.globalConfig[field.key];
    input.addEventListener('change', () => setPref(field.key, Number(input.value)));
  } else if (field.type === 'textarea') {
    input = document.createElement('textarea');
    input.rows = 4;
    input.spellcheck = false;
    input.value = S.globalConfig[field.key] || '';
    input.addEventListener('change', () => setPref(field.key, input.value));
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.value = S.globalConfig[field.key] || '';
    input.addEventListener('change', () => setPref(field.key, input.value.trim()));
  }
  return input;
}

function prefRow(field, themes) {
  // a <label> would forward clicks on the text to the button inside
  const row = document.createElement(['color', 'button', 'folder'].includes(field.type) ? 'div' : 'label');
  row.className = 'pref-row' + (field.type === 'bool' ? ' check' : '') + (field.type === 'button' ? ' action' : '') + (field.type === 'textarea' ? ' block' : '');
  const text = document.createElement('span');
  text.className = 'pref-text';
  const label = document.createElement('span');
  label.className = 'pref-label';
  label.textContent = field.label;
  text.appendChild(label);
  if (field.hint) {
    const hint = document.createElement('span');
    hint.className = 'pref-hint';
    hint.textContent = field.hint;
    text.appendChild(hint);
  }
  // Preferences edit the user's config; say when the project's posemark.yml decides instead
  if (field.key && S.project.values && Object.prototype.hasOwnProperty.call(S.project.values, field.key)) {
    const note = document.createElement('span');
    note.className = 'pref-override';
    const v = S.project.values[field.key];
    note.textContent = `Overridden by posemark.yml: ${typeof v === 'boolean' ? (v ? 'on' : 'off') : v === '' ? '(empty)' : v}`;
    note.title = S.project.file;
    text.appendChild(note);
  }
  const input = prefControl(field, themes);
  // checkboxes sit before their label, like a native settings pane
  if (field.type === 'bool') row.append(input, text);
  else row.append(text, input);
  return row;
}

// Right pane: the selected section, or every matching row while searching.
function renderPrefs(themes) {
  const body = $('#prefs-body');
  const query = $('#prefs-search').value.trim().toLowerCase();
  body.innerHTML = '';
  $('#prefs-actions').innerHTML = '';
  document.querySelectorAll('.prefs-nav-item').forEach((b) => {
    b.classList.toggle('active', !query && b.dataset.section === prefsSection);
  });
  const panel = !query && PREF_SECTIONS.find((s) => s.id === prefsSection)?.panel;
  $('#prefs .prefs').classList.toggle('wide', !!panel);
  body.classList.toggle('split', !!panel);
  if (panel) {
    renderWeChatPanel(body, $('#prefs-actions'), {
      themes,
      config: () => S.globalConfig,
      save: async (patch) => (S.config = await setGlobalConfig(patch)),
      source: () => S.view.state.doc.toString(),
      docPath: S.path,
      docName: S.path ? basename(S.path) : 'Untitled',
      copy: () => copyForWeChat(),
      copyText: async (t) => {
        await window.ink.clipboardWrite(t);
        flashMessage('Copied the preview HTML');
      },
    });
    return;
  }
  const optionText = (f) => (Array.isArray(f.options) ? f.options.map(([, t]) => t).join(' ') : '');
  // the English text and what the user sees both match
  const searchText = (f) => `${f.label} ${f.hint || ''} ${optionText(f)}`;
  const matches = (f) => !query || `${searchText(f)} ${tr(f.label)} ${tr(f.hint || '')}`.toLowerCase().includes(query);
  for (const section of PREF_SECTIONS) {
    if (!query && section.id !== prefsSection) continue;
    for (const group of section.groups) {
      const fields = group.fields.filter(matches);
      if (!fields.length) continue;
      const box = document.createElement('section');
      box.className = 'pref-group';
      const h = document.createElement('h3');
      h.textContent = query ? `${section.label} › ${group.title}` : group.title;
      box.appendChild(h);
      for (const f of fields) box.appendChild(prefRow(f, themes));
      body.appendChild(box);
    }
  }
  if (!body.childElementCount) body.innerHTML = '<div class="empty-hint">No matching settings</div>';
}

async function openPrefs(section) {
  if (section) prefsSection = section;
  const themes = await window.ink.themes();
  const nav = $('#prefs-nav');
  nav.innerHTML = '';
  for (const section of PREF_SECTIONS) {
    const b = document.createElement('button');
    b.className = 'prefs-nav-item';
    b.dataset.section = section.id;
    b.textContent = section.label;
    b.addEventListener('click', () => {
      prefsSection = section.id;
      $('#prefs-search').value = '';
      renderPrefs(themes);
    });
    nav.appendChild(b);
  }
  const search = $('#prefs-search');
  search.value = '';
  search.oninput = () => renderPrefs(themes);
  renderPrefs(themes);
  $('#prefs').hidden = false;
  search.focus();
}

async function setPref(key, value) {
  S.config = await setGlobalConfig({ [key]: value });
  applyRuntimeConfig();
  // switching auto save on should not leave the current edits waiting for the next keystroke
  if (key === 'autoSave' && value && S.path && S.dirty) await save();
}

// ---------------------------------------------------------------------------
// project settings (posemark.yml, see src/main/project-config.js)
// ---------------------------------------------------------------------------
const NO_PROJECT = { root: null, file: null, values: {}, warnings: [], error: null };
let projectEnabled = true; // `posemark export --no-project`
let projectKey = null; // what the last load was for
let projectLoading = Promise.resolve(NO_PROJECT);

function recomputeConfig() {
  S.config = { ...S.globalConfig, ...(S.project.values || {}) };
}

// Preferences write the user's config; the project still applies on top.
async function setGlobalConfig(patch) {
  S.globalConfig = await window.ink.setConfig(patch);
  recomputeConfig();
  return S.config;
}

// Load the posemark.yml for the current document (or, without one, the sidebar folder). Cheap
// when nothing changed; `force` re-reads after the file itself changed.
function refreshProject(force = false) {
  const docPath = S.path || null;
  const folder = S.folder || null;
  const key = `${projectEnabled}|${docPath ? dirOf(docPath) : ''}|${folder || ''}`;
  if (!force && key === projectKey) return projectLoading;
  projectKey = key;
  projectLoading = (async () => {
    let project = NO_PROJECT;
    if (projectEnabled && (docPath || folder)) {
      try {
        project = await window.ink.loadProject({ docPath, folder });
      } catch (err) {
        project = { ...NO_PROJECT, error: { message: String(err.message || err), line: 0, col: 0 } };
      }
    }
    if (key !== projectKey) return projectLoading; // a newer load is under way
    const before = S.project;
    S.project = project;
    if (JSON.stringify(before) !== JSON.stringify(project)) {
      recomputeConfig();
      applyRuntimeConfig();
      renderProjectStatus();
      const err = project.error;
      if (err && JSON.stringify(err) !== JSON.stringify(before.error)) {
        flashMessage(`posemark.yml is not used: ${projectErrorText(err)}`);
      }
    }
    return project;
  })();
  return projectLoading;
}

// the position is translated here; the message itself comes from the YAML parser (English)
const projectErrorText = (e) => (e.line ? `${tr(`Line ${e.line}, column ${e.col}`)}: ${tr(e.message)}` : tr(e.message));

// The ⚙ posemark.yml button in the status bar: amber with ignored lines, red when unusable.
function renderProjectStatus() {
  const el = $('#stat-project');
  const p = S.project;
  el.hidden = !p.file;
  if (!p.file) return;
  el.textContent = basename(p.file);
  el.classList.toggle('error', !!p.error);
  el.classList.toggle('warn', !p.error && p.warnings.length > 0);
  const lines = [tr(`Project settings: ${p.file}`)];
  if (p.error) lines.push(tr(`posemark.yml is not used: ${projectErrorText(p.error)}`));
  else {
    const n = Object.keys(p.values).length;
    lines.push(tr(n === 1 ? '1 project setting applies' : `${n} project settings apply`));
    for (const w of p.warnings) lines.push(`• ${w.line ? tr(`posemark.yml line ${w.line}`) + ': ' : ''}${tr(w.message)}`);
  }
  lines.push(tr('Click to open'));
  el.title = lines.join('\n');
}

// File › Project Settings…: open the posemark.yml in use, or create one for the folder.
async function openProjectSettings() {
  await refreshProject(true); // a posemark.yml may have appeared in a folder nobody watches
  // the same start as the lookup: the document's folder, the sidebar folder only for an untitled one
  const dir = S.path ? dirOf(S.path) : S.folder || null;
  if (!S.project.file && !dir) {
    flashMessage('Open a folder or a document first');
    return;
  }
  const created = !S.project.file;
  const file = await window.ink.openProjectConfig({ file: S.project.file, dir });
  if (!file) return;
  // edited right here, as YAML (syncDocKind); saving it applies it
  if (samePath(file, S.path)) S.view.focus();
  else await openPath(file);
  if (created) flashMessage(`Created project settings ${file}`);
  await refreshProject(true);
}

// ---------------------------------------------------------------------------
// posemark.yml in the editor: plain YAML with line numbers, its problems marked on their lines
// ---------------------------------------------------------------------------
const PROJECT_FILE = /(^|[\\/])posemark\.ya?ml$/i;
const YAML_BLOCKED = /^(para|fmt|image):|^export:(?!settings$|wechatSettings$|website$)|^view:(sourceMode|focusMode|reloadImages)$/;
let kindPath = null;

// Runs with every title update, i.e. whenever the open file changes.
function syncDocKind() {
  const kind = S.path && PROJECT_FILE.test(S.path) ? 'yaml' : 'markdown';
  const pathChanged = !samePath(kindPath, S.path);
  kindPath = S.path;
  if (kind !== S.kind) {
    S.kind = kind;
    setDocKind(S.view, kind, { sourceOn: S.sourceMode });
    setSpellcheck(S.view, S.config.spellcheck !== false && kind !== 'yaml');
    document.body.classList.toggle('doc-yaml', kind === 'yaml');
    // focus mode stays chosen but is suspended while posemark.yml is open
    if (S.focusMode) enableFocusMode(S.view, kind !== 'yaml');
  }
  if (kind === 'yaml' && pathChanged) checkProjectText();
}

// The text as it is now, saved or not, checked by the rules used to load it.
async function checkProjectText() {
  if (S.kind !== 'yaml') return;
  const text = S.view.state.doc.toString();
  let res;
  try {
    res = await window.ink.checkProjectConfig(text);
  } catch {
    return;
  }
  if (S.kind !== 'yaml' || S.view.state.doc.toString() !== text) return; // typed on meanwhile
  const list = [];
  if (res.error) list.push({ line: res.error.line || 1, severity: 'error', message: tr(`posemark.yml is not used: ${tr(res.error.message)}`) });
  for (const w of res.warnings) list.push({ line: w.line, severity: 'warning', message: tr(w.message) });
  setDiagnostics(S.view, list);
}
const scheduleProjectCheck = debounce(checkProjectText, 300);

const PREVIEW_KEYS = ['emoji', 'githubAlerts', 'strictMode', 'inlineMath', 'lineNumbersInCode', 'codeWrap', 'mathNumbering', 'mathPhysics', 'mermaidTheme', 'mermaidSequenceNumbers', 'mermaidFlowchartCurve'];
const MERMAID_KEYS = ['mermaidTheme', 'mermaidSequenceNumbers', 'mermaidFlowchartCurve'];
const TREE_KEYS = ['treeSort', 'treeSortDesc', 'treeShowHidden', 'treeShowAllFiles', 'treeShowImages'];
const THEME_KEYS = ['theme', 'themeDark', 'themeFollowSystem'];
let appliedConfig = null;

function applyRuntimeConfig() {
  ctx.config.lineNumbersInCode = !!S.config.lineNumbersInCode;
  ctx.config.codeWrap = S.config.codeWrap !== false;
  ctx.config.inlineMath = S.config.inlineMath !== false;
  ctx.config.smartTypography = S.config.smartTypography !== false;
  ctx.config.autoPairBrackets = S.config.autoPairBrackets !== false;
  ctx.config.autoPairMarkdown = S.config.autoPairMarkdown !== false;
  ctx.config.emojiAutocomplete = S.config.emojiAutocomplete !== false;
  ctx.config.emoji = S.config.emoji !== false;
  ctx.config.githubAlerts = S.config.githubAlerts !== false;
  ctx.config.strictMode = S.config.strictMode !== false;
  ctx.config.preserveLineBreaks = S.config.preserveLineBreaks === true;
  ctx.config.indentSize = S.config.indentSize || 4;
  ctx.config.mathNumbering = S.config.mathNumbering || 'none';
  ctx.config.mathPhysics = S.config.mathPhysics !== false;
  ctx.config.mermaidTheme = S.config.mermaidTheme || 'auto';
  ctx.config.mermaidSequenceNumbers = S.config.mermaidSequenceNumbers === true;
  ctx.config.mermaidFlowchartCurve = S.config.mermaidFlowchartCurve || 'basis';
  if (!appliedConfig || MERMAID_KEYS.some((k) => appliedConfig[k] !== S.config[k])) editorMermaid.invalidateConfig();
  if (appliedConfig && appliedConfig.language !== S.config.language) {
    window.ink.language().then((lang) => {
      if (lang === currentLanguage()) return;
      setLanguage(lang);
      // editor widgets (table hint, contents block…) are rebuilt in the new language
      if (S.view) {
        refreshLivePreview(S.view);
        renderOutline();
      }
    });
  }
  if (appliedConfig && S.view) {
    // every window gets the config broadcast; keep the status bar's mode list in step
    if (!!appliedConfig.wideMode !== !!S.config.wideMode) updateStatus();
    if (PREVIEW_KEYS.some((k) => appliedConfig[k] !== S.config[k])) {
      refreshLivePreview(S.view);
      renderOutline();
    }
    if (TREE_KEYS.some((k) => appliedConfig[k] !== S.config[k])) refreshTree();
    if (THEME_KEYS.some((k) => appliedConfig[k] !== S.config[k])) renderTheme();
    if (appliedConfig.filesView !== S.config.filesView && S.config.filesView !== S.filesView) setFilesView(S.config.filesView);
    if (appliedConfig.outlineFlat !== S.config.outlineFlat) renderOutline();
    if (appliedConfig.readingSpeed !== S.config.readingSpeed && !$('#wordcount').hidden) renderWordCount();
  }
  $('#btn-outline-flat').classList.toggle('on', !!S.config.outlineFlat);
  appliedConfig = { ...S.config };
  document.documentElement.style.setProperty('--editor-font-size', `${S.config.fontSize || 16}px`);
  document.documentElement.style.setProperty('--line-width', `${S.config.lineWidth || 760}px`);
  // wide mode only widens the editor column; never narrower than the normal width
  const editorWidth = S.config.wideMode
    ? Math.max(S.config.wideLineWidth || 1200, S.config.lineWidth || 760)
    : S.config.lineWidth || 760;
  document.documentElement.style.setProperty('--editor-line-width', `${editorWidth}px`);
  document.body.classList.toggle('wide-mode', !!S.config.wideMode);
  $('#statusbar').hidden = !S.config.showStatusBar;
  document.body.classList.toggle('hide-sidebar', !S.config.showSidebar);
  if (S.view) setSpellcheck(S.view, S.config.spellcheck !== false && S.kind !== 'yaml');
  S.view?.requestMeasure();
}

// ---------------------------------------------------------------------------
// export
// ---------------------------------------------------------------------------
// One export page for every format. `format`: 'html' | 'html-plain' | 'pdf' | 'png' (or 'copy').
// Settings come from the config with the document's front matter overrides applied.
// `overrides` are front matter keys (export-theme, pdf-paper, …) that win over the document's own,
// which is how `posemark export --theme night` reaches the settings.
async function buildExport(format = 'html', overrides = null) {
  // look again every time: a posemark.yml may have appeared above the watched folders
  await refreshProject(true);
  const src = S.view.state.doc.toString();
  const meta = { ...splitFrontMatter(src).meta, ...(overrides || {}) };
  const settings = resolveExportSettings(S.config, meta);
  const host = document.createElement('div');
  host.innerHTML = renderFragment(src, { docPath: S.path });
  let i = 0;
  for (const el of host.querySelectorAll('.mermaid')) {
    const code = el.getAttribute('data-src') || el.textContent;
    try {
      const { svg } = await editorMermaid.render(`export-mmd-${++i}-${Date.now()}`, code);
      el.innerHTML = svg;
    } catch {
      /* leave the code block as is */
    }
  }
  const fallback = S.path ? basename(S.path).replace(/\.[^.]+$/, '') : 'Untitled';
  const vars = exportVars(meta, { title: fallback, filePath: S.path });
  const plain = format === 'html-plain';
  const html = format === 'html' || plain || format === 'copy';

  let css = '';
  let bodyClass = '';
  if (!plain) {
    const themes = await window.ink.themes();
    const wanted = settings.exportTheme && settings.exportTheme !== 'current' ? themes.find((t) => t.id === settings.exportTheme) : null;
    const theme = wanted || themes.find((t) => t.id === S.themeId) || { id: S.themeId, dark: document.body.classList.contains('theme-dark') };
    css = await window.ink.exportCss(theme.id);
    bodyClass = theme.dark ? 'theme-dark' : '';
    if (format === 'pdf') css += `
${pdfCss(settings)}`;
  }

  let beforeBody = '';
  if (html && !plain && settings.htmlOutline) {
    const heads = [...host.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')]
      .filter((h) => !h.closest('.toc'))
      .map((h) => ({ level: +h.tagName[1], id: h.id, text: h.textContent.trim() }));
    if (heads.length) {
      beforeBody = outlineHtml(heads);
      css += OUTLINE_CSS;
    }
  }
  const page = buildStandaloneHtml({
    title: vars.title,
    bodyHtml: host.innerHTML,
    css,
    bodyClass,
    head: html ? expandVars(settings.htmlHead, vars) : '',
    beforeBody,
    afterBody: html ? expandVars(settings.htmlBody, vars) : '',
  });
  return { html: page, settings, meta, vars };
}

async function buildExportHtml() {
  return (await buildExport('html')).html;
}

const EXPORT_NAMES = { html: 'HTML', 'html-plain': 'HTML', pdf: 'PDF', png: 'PNG', ubb: 'UBB' };

async function exportAs(format, previous = false) {
  if (!S.view) return;
  flashMessage(`Exporting ${EXPORT_NAMES[format] || format}…`);
  try {
    if (format === 'ubb') {
      const { text, stats, settings } = await buildUbbText();
      const saved = await window.ink.exportDocument({ format, text, docPath: S.path, exportFolder: settings.exportFolder || '', previous });
      if (saved) flashMessage(`Exported to ${saved}${ubbNotes(stats)}`);
      return;
    }
    const { html, settings, meta, vars } = await buildExport(format);
    // the save dialog's folder: posemark.yml's export-folder (already absolute) or the preference
    const payload = { format, html, docPath: S.path, exportFolder: settings.exportFolder || '', previous };
    if (format === 'pdf') {
      payload.pdf = pdfOptions(settings, vars);
      payload.info = pdfInfo(meta, vars.title);
    }
    if (format === 'png') payload.width = Number(settings.exportImageWidth) || 860;
    const saved = await window.ink.exportDocument(payload);
    if (saved) flashMessage(`Exported to ${saved}`);
  } catch (err) {
    flashMessage(`Export failed: ${err.message || err}`);
  }
}

function exportPrevious() {
  const last = S.config.lastExport;
  if (!last || !EXPORT_NAMES[last.format]) {
    flashMessage('Nothing exported yet — pick a format from File › Export first');
    return;
  }
  return exportAs(last.format, true);
}

async function copyHtml() {
  const html = await buildExportHtml();
  await window.ink.clipboardWrite(html);
  flashMessage('HTML copied to clipboard');
}

// Copy for 公众号: inline styles only, hard blocks rasterised, links as references.
async function copyForWeChat(dry = false) {
  await refreshProject(true); // as in buildExport
  const src = S.view.state.doc.toString();
  const { html, text, stats } = await buildWeChatFragment(src, { docPath: S.path, style: wechatStyleFrom(S.config) });
  if (!dry) await writeRichClipboard(html, text);
  const bits = [];
  if (stats.rasterized) bits.push(`${stats.rasterized} formula/diagram image${stats.rasterized > 1 ? 's' : ''}`);
  if (stats.inlined) bits.push(`${stats.inlined} image${stats.inlined > 1 ? 's' : ''} inlined`);
  if (stats.remote) bits.push(`${stats.remote} remote image${stats.remote > 1 ? 's' : ''}`);
  if (stats.links) bits.push(`${stats.links} link${stats.links > 1 ? 's' : ''} in references`);
  if (!dry) flashMessage(`Copied for WeChat${bits.length ? ' · ' + bits.join(' · ') : ''}`);
  return { html, text, stats };
}

// The document as forum UBB / BBCode. Settings as for the other exports: the config (with the
// project's posemark.yml), then the front matter (ubb-dialect, ubb-image-base, ubb-code-lang), then
// `overrides` from the command line. Picture paths are taken relative to the project root, else the
// document's folder, when an image URL prefix is set.
async function buildUbbText(overrides = null) {
  await refreshProject(true); // as in buildExport
  const src = S.view.state.doc.toString();
  const meta = { ...splitFrontMatter(src).meta, ...(overrides || {}) };
  const settings = resolveExportSettings(S.config, meta);
  const baseDir = S.project.root || dirOf(S.path) || '';
  const { text, stats } = buildUbb(src, { docPath: S.path, baseDir, options: ubbOptionsFrom(settings) });
  return { text, stats, settings };
}

const plural = (n, one, many) => (n === 1 ? one : many).replace('{n}', n);

function ubbNotes(stats) {
  const bits = [];
  if (stats.mapped) bits.push(plural(stats.mapped, `{n} image under the URL prefix`, `{n} images under the URL prefix`));
  if (stats.local) bits.push(plural(stats.local, `{n} local image to upload by hand`, `{n} local images to upload by hand`));
  if (stats.skipped) bits.push(plural(stats.skipped, `{n} embedded image left out`, `{n} embedded images left out`));
  return bits.length ? ' · ' + bits.join(' · ') : '';
}

// Copy as UBB: plain text, pasted into the forum editor's source / plain-text mode.
async function copyUbb(dry = false) {
  if (!S.view) return null;
  const { text, stats } = await buildUbbText();
  if (!dry) {
    await window.ink.clipboardWrite(text);
    flashMessage(`Copied as UBB${ubbNotes(stats)}`);
  }
  return { text, stats };
}

// Electron 45 dropped clipboard.write({html}) — the async web clipboard API is the
// only way to put a text/html flavour on the system clipboard now.
async function writeRichClipboard(html, text) {
  const item = new ClipboardItem({
    'text/html': new Blob([html], { type: 'text/html' }),
    'text/plain': new Blob([text], { type: 'text/plain' }),
  });
  try {
    await navigator.clipboard.write([item]);
    return 'web';
  } catch (err) {
    await window.ink.clipboardWriteHtml({ html, text });
    return 'ipc';
  }
}

function flashMessage(text) {
  let el = $('#flash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------------------------------------------------------------------------
// menu commands
// ---------------------------------------------------------------------------
// ---- the size of a new table ---------------------------------------------
// A grid to point at: its top row stands for the header, the rows under it for the rows of the
// table. The table goes in on a click or on Enter.
const TABLE_GRID = { cols: 10, rows: 8 };
let tableSize = { cols: 3, rows: 2 };

function showTableSize(cols, rows) {
  tableSize = { cols: Math.max(1, Math.min(TABLE_GRID.cols, cols)), rows: Math.max(1, Math.min(TABLE_GRID.rows, rows)) };
  for (const cell of $('#table-size-grid').children) {
    cell.classList.toggle('on', Number(cell.dataset.c) < tableSize.cols && Number(cell.dataset.r) <= tableSize.rows);
  }
  $('#table-size-label').textContent = `${tableSize.cols} × ${tableSize.rows}`;
}

function openTableSize() {
  const grid = $('#table-size-grid');
  if (!grid.children.length) {
    for (let r = 0; r <= TABLE_GRID.rows; r++) {
      for (let c = 0; c < TABLE_GRID.cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'table-size-cell' + (r ? '' : ' head');
        cell.dataset.r = r;
        cell.dataset.c = c;
        grid.appendChild(cell);
      }
    }
  }
  showTableSize(3, 2);
  $('#table-size').hidden = false;
  $('#table-size-box').focus();
}

function closeTableSize(insert) {
  $('#table-size').hidden = true;
  if (insert) insertTable(S.view, tableSize.cols, tableSize.rows);
  else S.view.focus();
}

// Marks around the selection: in the cell of a table being edited, or else in the document.
const wrapText = (before, after = before) => formatTableCell(before, after) || toggleWrap(S.view, before, after);

const commands = {
  'file:new': () => newDocument(),
  'file:open': async () => {
    let res;
    try {
      res = await window.ink.openFileDialog(S.folder);
    } catch (err) {
      await window.ink.info({ message: 'Could not open file', detail: String(err) });
      return;
    }
    if (res) {
      if (S.dirty && !(await maybeSaveBeforeSwitch())) return;
      closeImageView({ focus: false });
      if (!S.folder) await setFolder(dirOf(res.path), { persist: false });
      noteClosed(S.path, res.path);
      await clearDraft();
      S.path = res.path;
      S.mtime = res.mtime || 0;
      S.fileEncoding = fileEncodingLabel(res);
      ctx.docPath = res.path;
      S.loading = true;
      setDoc(S.view, res.content);
      S.loading = false;
      S.dirty = false;
      setSourceMode(S.view, S.sourceMode);
      loadOutlineState();
    syncDocMeta();
      updateTitle();
      renderOutline();
      updateStatus();
      highlightTreeSelection();
    }
  },
  'file:openPath': (payload) => openPath(payload),
  // Ctrl+Shift+T: back into this window when it is empty, otherwise a new window
  'file:reopenClosed': async () => {
    const p = await window.ink.popClosed();
    if (!p) {
      flashMessage('No recently closed file');
      return;
    }
    if (!S.path && !S.dirty) await openPath(p);
    else await window.ink.newWindow({ file: p, folder: S.folder || undefined });
  },
  'file:recoverDrafts': () => openDrafts(),
  'window:new': () => window.ink.newWindow({ folder: S.folder || undefined }),
  'window:next': () => window.ink.focusWindow(1),
  'window:prev': () => window.ink.focusWindow(-1),
  'file:openFolder': async () => {
    const dir = await window.ink.openFolderDialog(S.folder);
    if (dir) await setFolder(dir);
  },
  'file:openFolderPath': async (payload) => setFolder(payload),
  'file:save': () => save(),
  'file:saveAs': () => save({ saveAs: true }),
  'file:quickOpen': () => openQuickOpen(),
  'file:projectSettings': () => openProjectSettings(),
  'file:clearRecent': () => window.ink.setConfig({ recentFiles: [], recentFolders: [], closedFiles: [] }),
  'tree:undo': () => undoFileOp(),
  'edit:find': () => openFind(S.view),
  'edit:replace': () => openFind(S.view),
  'edit:gotoLine': () => {
    $('#goto-line').hidden = false;
    $('#goto-line-input').value = '';
    $('#goto-line-input').focus();
  },
  'edit:copyMarkdown': async () => {
    const { state } = S.view;
    const sel = state.selection.ranges.map((r) => state.sliceDoc(r.from, r.to)).join('\n');
    await window.ink.clipboardWrite(sel || state.doc.toString());
    flashMessage('Markdown copied');
  },
  'edit:pastePlain': async () => {
    const text = await window.ink.clipboardRead();
    if (!text) return;
    insertText(text);
  },
  'edit:findInFiles': () => {
    const { state } = S.view;
    const sel = state.sliceDoc(state.selection.main.from, state.selection.main.to);
    openSearchPanel(sel && !sel.includes('\n') ? sel : undefined);
  },
  'para:h1': () => setHeading(S.view, 1),
  'para:h2': () => setHeading(S.view, 2),
  'para:h3': () => setHeading(S.view, 3),
  'para:h4': () => setHeading(S.view, 4),
  'para:h5': () => setHeading(S.view, 5),
  'para:h6': () => setHeading(S.view, 6),
  'para:p': () => setHeading(S.view, 0),
  'para:headingUp': () => stepHeading(S.view, -1),
  'para:headingDown': () => stepHeading(S.view, 1),
  'para:quote': () => toggleQuote(S.view),
  'para:alert': (type) => insertAlert(S.view, type || 'note'),
  'para:ul': () => toggleList(S.view, '- '),
  'para:ol': () => toggleList(S.view, '1. '),
  'para:task': () => toggleTask(S.view),
  'para:table': openTableSize,
  'para:code': () => insertCodeFence(S.view),
  'para:codeMermaid': () => insertCodeFence(S.view, 'mermaid'),
  'para:mathBlock': () => insertMathBlock(S.view),
  'para:hr': () => insertRule(S.view),
  'para:indent': () => indentLines(S.view, 1),
  'para:outdent': () => indentLines(S.view, -1),
  'fmt:bold': () => wrapText('**'),
  'fmt:italic': () => wrapText('*'),
  'fmt:underline': () => wrapText('<u>', '</u>'),
  'fmt:code': () => wrapText('`'),
  'fmt:strike': () => wrapText('~~'),
  'fmt:highlight': () => wrapText('=='),
  'fmt:superscript': () => wrapText('^'),
  'fmt:subscript': () => wrapText('~'),
  'fmt:link': () => insertLink(S.view),
  'fmt:image': async () => {
    const p = await window.ink.openImageDialog(S.folder || dirOf(S.path));
    if (!p) return insertImage(S.view, '');
    if (!(await insertImageFromPath(p))) insertImage(S.view, mdPath(p));
  },
  'image:uploadAll': () => relocateAllImages('upload'),
  'image:moveAll': () => relocateAllImages('move'),
  'image:copyAll': () => relocateAllImages('copy'),
  'fmt:clear': () => clearStyle(S.view),
  'view:sourceMode': () => {
    S.sourceMode = !S.sourceMode;
    setSourceMode(S.view, S.sourceMode);
    updateStatus();
  },
  'view:focusMode': () => {
    S.focusMode = !S.focusMode;
    enableFocusMode(S.view, S.focusMode);
    updateStatus();
  },
  'view:typewriterMode': () => {
    S.typewriterMode = !S.typewriterMode;
    if (S.typewriterMode) scrollCaretToCenter(S.view);
    updateStatus();
  },
  'view:sidebar': () => {
    document.body.classList.toggle('hide-sidebar');
    window.ink.setConfig({ showSidebar: !document.body.classList.contains('hide-sidebar') });
  },
  'view:outline': () => {
    document.body.classList.remove('hide-sidebar');
    switchTab('outline');
  },
  'view:search': () => openSearchPanel(),
  'view:files': () => {
    document.body.classList.remove('hide-sidebar');
    switchTab('files');
  },
  'view:wordCount': () => toggleWordCount(),
  'view:filesList': () => {
    document.body.classList.remove('hide-sidebar');
    switchTab('files');
    setFilesView(S.filesView === 'list' ? 'tree' : 'list', { persist: true });
  },
  'view:outlineFlat': async () => {
    S.config = await setGlobalConfig({ outlineFlat: !S.config.outlineFlat });
    applyRuntimeConfig();
  },
  'view:wideMode': async () => {
    S.config = await setGlobalConfig({ wideMode: !S.config.wideMode });
    applyRuntimeConfig();
  },
  'view:statusBar': async () => {
    const on = !S.config.showStatusBar;
    S.config = await setGlobalConfig({ showStatusBar: on });
    applyRuntimeConfig();
  },
  'view:zoomIn': () => setZoom(S.zoom + 0.1),
  'view:zoomOut': () => setZoom(S.zoom - 0.1),
  'view:zoomReset': () => setZoom(1),
  'view:fullscreen': () => window.ink.toggleFullScreen(),
  'view:alwaysOnTop': () => {
    S.alwaysOnTop = !S.alwaysOnTop;
    window.ink.setAlwaysOnTop(S.alwaysOnTop);
  },
  'view:reload': () => location.reload(),
  'view:reloadImages': () => reloadImages(),
  'theme:set': (id) => applyTheme(id),
  'theme:systemChanged': () => renderTheme(),
  'theme:openFolder': async () => {
    await window.ink.openThemeFolder();
    flashMessage('Edits apply when the theme is re-selected or the window is reloaded (Ctrl+R)');
  },
  'app:preferences': (section) => openPrefs(typeof section === 'string' ? section : undefined),
  'app:closeWindow': () => attemptClose(),
  'app:quit': () => attemptClose(),
  'app:installShellCommand': async () => {
    try {
      const link = await window.ink.installShellCommand();
      flashMessage(`Installed ${link} — run “posemark --help” in a new Terminal window`);
    } catch (err) {
      flashMessage(`Could not install the shell command: ${err.message || err}`);
    }
  },
  'app:requestClose': () => attemptClose(),
  'export:html': () => exportAs('html'),
  'export:htmlPlain': () => exportAs('html-plain'),
  'export:pdf': () => exportAs('pdf'),
  'export:png': () => exportAs('png'),
  'export:website': () => window.ink.openWebsiteExport(S.folder || dirOf(S.path)),
  'export:previous': () => exportPrevious(),
  'export:print': () => exportAs('pdf'),
  'export:copyHtml': () => copyHtml(),
  'export:copyWeChat': () => copyForWeChat(),
  'export:ubb': () => exportAs('ubb'),
  'export:copyUbb': () => copyUbb(),
  'export:settings': () => openPrefs('export'),
  'export:wechatSettings': () => openPrefs('wechat'),
  'help:about': async () =>
    window.ink.info({
      message: `Posemark ${await window.ink.version()}`,
      detail:
        'A Typora-style live-preview Markdown editor.\n\nBuilt with Electron, CodeMirror 6, markdown-it, KaTeX, Shiki and Mermaid.',
    }),
};

async function attemptClose() {
  if (S.dirty && S.config.confirmOnClose !== false) {
    const ok = await maybeSaveBeforeSwitch();
    if (!ok) return;
  }
  // (closing without the prompt keeps the draft on disk — that is the safety net)
  window.ink.closeWindow();
}

function setZoom(v) {
  S.zoom = Math.max(0.5, Math.min(2.5, Math.round(v * 10) / 10));
  window.ink.setZoom(S.zoom);
  flashMessage(`Zoom ${Math.round(S.zoom * 100)}%`);
}

// ---------------------------------------------------------------------------
// sidebar + resizer
// ---------------------------------------------------------------------------
function switchTab(tab) {
  document.querySelectorAll('.side-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('#panel-files').hidden = tab !== 'files';
  $('#panel-outline').hidden = tab !== 'outline';
  $('#panel-search').hidden = tab !== 'search';
  window.ink.setConfig({ sidebarTab: tab });
}

function initResizer() {
  const resizer = $('#resizer');
  let dragging = false;
  resizer.addEventListener('mousedown', () => {
    dragging = true;
    document.body.classList.add('resizing');
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const w = Math.max(150, Math.min(560, e.clientX));
    document.documentElement.style.setProperty('--sidebar-width', `${w}px`);
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing');
    const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width'), 10);
    window.ink.setConfig({ sidebarWidth: w });
  });
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
// images: insert policy, paths, context menu, move / copy / upload
// ---------------------------------------------------------------------------
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|bmp|avif|tiff?|ico|apng)$/i;
const MEDIA_EXT = /\.(mp4|webm|ogv|ogg|mov|m4v|mp3|wav|m4a|flac|aac)$/i;
const dropHint = document.createElement('div');
dropHint.className = 'drop-hint';
dropHint.hidden = true;
dropHint.textContent = 'Drop to insert image or video';
document.body.appendChild(dropHint);

function hasFiles(e) {
  const t = e.dataTransfer && e.dataTransfer.types;
  return !!t && [...t].includes('Files');
}

// Where inserted images go for this document (null → the app's Pictures/posemark).
function imageDest() {
  return imageFolderFor({ docPath: S.path, copyTo: S.docMeta.copyTo, fallback: S.config.imageFolder || 'assets' });
}

// The path written into the Markdown for an absolute image file.
function mdPath(absPath) {
  return imageMarkdownPath(absPath, {
    docPath: S.path,
    rootUrl: ctx.rootUrl,
    useRelative: S.config.imageUseRelativePath !== false,
    dotSlash: !!S.config.imageDotSlash,
    urlEscape: S.config.imageUrlEscape !== false,
  });
}

const hasUploader = () => !!S.config.imageUploader && S.config.imageUploader !== 'none';

// `![alt](…)` for a local file, uploading first when that is the insert policy.
async function insertLocalImage(absPath, alt, pos) {
  if ((S.config.imageInsert || 'copy') === 'upload' && hasUploader()) {
    const up = await window.ink.uploadImages([absPath]);
    if (up && up.urls && up.urls[0]) {
      insertSnippet(`![${alt}](${up.urls[0]})`, pos);
      flashMessage('Image uploaded');
      return true;
    }
    flashMessage(`Upload failed (${(up && up.error) || 'unknown error'}) — inserted the local file instead`);
  }
  insertSnippet(`![${alt}](${mdPath(absPath)})`, pos);
  return true;
}

// A dropped / chosen file: copied into the image folder (policy "copy" / "upload") or
// referenced where it is ("keep"). Videos and audio become `<video>` / `<audio>` tags.
async function insertImageFromPath(srcPath, pos) {
  if (S.kind === 'yaml') return false; // never into posemark.yml, whichever way it was asked for
  const isMedia = MEDIA_EXT.test(srcPath);
  if (!isMedia && !IMAGE_EXT.test(srcPath)) return false;
  const policy = S.config.imageInsert || 'copy';
  let abs = srcPath.replace(/\\/g, '/');
  let alt = basename(srcPath).replace(/\.[^.]+$/, '');
  if (policy !== 'keep') {
    const res = await window.ink.importImage(srcPath, imageDest());
    if (!res) return false;
    abs = res.path;
    alt = res.alt;
  }
  if (isMedia) {
    const tag = /\.(mp3|wav|m4a|flac|aac)$/i.test(srcPath) ? 'audio' : 'video';
    insertSnippet(`<${tag} controls src="${mdPath(abs)}"></${tag}>`, pos);
    return true;
  }
  return insertLocalImage(abs, alt, pos);
}

const IMG_MD_RE = /!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)?\s*(?:"[^"]*")?\s*\)/g;
const IMG_HTML_RE = /<(?:img|video|audio)\b[^>]*>/gi;

// Every image / media reference in the document, in order, with its source range.
function collectImages() {
  const { state } = S.view;
  const doc = state.doc;
  const out = [];
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    if (!text.includes('![') && !/<(img|video|audio)\b/i.test(text)) continue;
    for (const re of [IMG_MD_RE, IMG_HTML_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        const from = line.from + m.index;
        if (inCodeAt(state, from)) continue;
        const raw = m[0];
        const src = re === IMG_MD_RE ? (m[2] || '').replace(/^<|>$/g, '') : (parseImageTag(raw) || {}).src || '';
        if (src) out.push({ from, to: from + raw.length, raw, src });
      }
    }
  }
  out.sort((a, b) => a.from - b.from);
  return out;
}

// ---------------------------------------------------------------------------
// images changed on disk
// ---------------------------------------------------------------------------
// A picture edited in another program is shown again from disk (see displaySrc in paths.js).
// Changes are noticed three ways: the folder watcher reports changed paths right away, coming
// back to the window compares the modification time of every local image in the document
// (images outside the watched folders), and View › Reload Images forces it.
const imageStamps = new Map(); // fileKey -> modification time last seen (0: missing)

function localImageFiles() {
  const files = new Map();
  for (const it of collectImages()) {
    const file = resolveFile(it.src);
    if (file) files.set(fileKey(file), file);
  }
  return files;
}

// `paths`: files the watcher reported, reloaded when the document uses them. `force`: reload
// every local image. `onlyNew`: just record images not seen before (no disk access otherwise).
// Otherwise only images whose modification time differs from the last one seen; an image seen
// for the first time is just recorded. Returns how many were reloaded.
async function refreshChangedImages({ paths = null, force = false, onlyNew = false } = {}) {
  if (!S.view) return 0;
  let files = [...localImageFiles()];
  if (paths) {
    const changed = new Set(paths.map(fileKey));
    files = files.filter(([key]) => changed.has(key));
  } else if (onlyNew) {
    files = files.filter(([key]) => !imageStamps.has(key));
  }
  if (!files.length) return 0;
  const stats = await Promise.all(files.map(([, file]) => window.ink.stat(file).catch(() => null)));
  let reloaded = 0;
  files.forEach(([key, file], i) => {
    const mtime = stats[i] && !stats[i].dir ? stats[i].mtime : 0;
    const seen = imageStamps.get(key);
    imageStamps.set(key, mtime);
    // On Windows the watcher also reports a picture that was only read (last access time), so
    // a reported file counts as changed only when its modification time moved.
    if (force || (seen !== undefined ? seen !== mtime : !!paths)) {
      bumpImageVersion(file);
      reloaded++;
    }
  });
  if (reloaded) refreshLivePreview(S.view);
  return reloaded;
}

async function reloadImages() {
  const n = await refreshChangedImages({ force: true });
  flashMessage(n ? `Reloaded ${n} image${n > 1 ? 's' : ''}` : 'No local images in this document');
}

// ---------------------------------------------------------------------------
// image view: a picture picked in the file tree, shown in place of the document
// ---------------------------------------------------------------------------
// The document stays loaded underneath, unsaved edits included. While the picture is up the
// editor cannot take focus and editing commands are ignored; Esc, the × button or opening any
// document brings it back.
const IMAGE_VIEW_BLOCKED = /^(para|fmt|image):|^edit:(?!findInFiles$)|^view:(sourceMode|focusMode|typewriterMode)$/;

async function openImageView(file) {
  const first = !S.image;
  S.image = { path: file, fit: S.image ? S.image.fit : true };
  if (first) {
    closeCtxMenu();
    $('#image-view').hidden = false;
    $('#editor').inert = true;
    document.body.classList.add('image-viewing');
  }
  updateTitle();
  highlightTreeSelection();
  // after the tree row has handled the click, so the arrow keys move between pictures
  setTimeout(() => S.image && $('#iv-stage').focus(), 0);
  await renderImageView();
}

function closeImageView({ focus = true } = {}) {
  if (!S.image) return;
  S.image = null;
  $('#image-view').hidden = true;
  $('#iv-img').removeAttribute('src');
  $('#editor').inert = false;
  document.body.classList.remove('image-viewing');
  updateTitle();
  highlightTreeSelection();
  if (focus) S.view.focus();
}

// The pictures next to this one, in the order the tree lists them.
async function imageSiblings(file) {
  try {
    const entries = await window.ink.readDir(dirOf(file));
    const list = entries.filter((e) => e.image).map((e) => e.path);
    return list.some((p) => samePath(p, file)) ? list : [file];
  } catch {
    return [file];
  }
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function updateImageStat() {
  const view = S.image;
  if (!view) return;
  const parts = [];
  if (view.w) parts.push(`${view.w} × ${view.h}`);
  if (view.size != null) parts.push(formatBytes(view.size));
  parts.push((/\.([^./\\]+)$/.exec(view.path) || ['', ''])[1].toUpperCase());
  $('#stat-image').textContent = parts.filter(Boolean).join(' · ');
}

function applyImageFit() {
  const view = S.image;
  if (!view) return;
  $('#iv-stage').classList.toggle('fit', view.fit);
  // an SVG with only a viewBox has no size of its own: it fills the stage either way
  $('#iv-img').classList.toggle('no-size', !view.w);
  $('#iv-fit').textContent = view.fit ? 'Actual Size' : 'Fit to Window';
}

function toggleImageFit() {
  if (!S.image) return;
  S.image.fit = !S.image.fit;
  applyImageFit();
}

// "3 / 7" and the previous / next buttons
function showImageSiblings(view, siblings) {
  view.siblings = siblings;
  const idx = siblings.findIndex((p) => samePath(p, view.path));
  $('#iv-pos').textContent = siblings.length > 1 && idx >= 0 ? `${idx + 1} / ${siblings.length}` : '';
  $('#iv-prev').disabled = $('#iv-next').disabled = siblings.length < 2;
}

// Another picture in the folder was added, removed or renamed: only the list changes, the
// picture on screen is left alone.
async function refreshImageSiblings() {
  const view = S.image;
  if (!view) return;
  const siblings = await imageSiblings(view.path);
  if (S.image === view) showImageSiblings(view, siblings);
}
const scheduleImageSiblings = debounce(() => refreshImageSiblings(), 250);

// (Re)draw the picture: on opening, and when the file or its folder changed on disk.
async function renderImageView() {
  const view = S.image;
  if (!view) return;
  const file = view.path;
  const img = $('#iv-img');
  const msg = $('#iv-msg');
  $('#iv-name').textContent = basename(file);
  $('#iv-name').title = file;
  const [st, siblings] = await Promise.all([window.ink.stat(file), imageSiblings(file)]);
  if (S.image !== view) return; // another picture was picked meanwhile
  showImageSiblings(view, siblings);
  $('#iv-insert').disabled = !st || S.kind === 'yaml';
  if (!st) {
    img.hidden = true;
    img.removeAttribute('src');
    msg.hidden = false;
    msg.textContent = 'This file no longer exists';
    view.w = view.h = 0;
    view.size = null;
    updateImageStat();
    return;
  }
  // edited since it was last shown: a new version, or Chromium would keep the cached picture
  const key = fileKey(file);
  const seen = imageStamps.get(key);
  imageStamps.set(key, st.mtime);
  if (seen !== undefined && seen !== st.mtime) {
    bumpImageVersion(file);
    // the stamp is shared with refreshChangedImages, which now sees this edit as handled: if
    // the document shows the same picture, its preview has to pick up the new version here
    if (localImageFiles().has(key)) refreshLivePreview(S.view);
  }
  view.size = st.size;
  const url = displayFile(file);
  const loaded = () => {
    if (S.image !== view) return;
    view.w = img.naturalWidth;
    view.h = img.naturalHeight;
    updateImageStat();
    applyImageFit();
  };
  img.onload = loaded;
  img.onerror = () => {
    if (S.image !== view) return;
    img.hidden = true;
    msg.hidden = false;
    msg.textContent = 'This picture cannot be shown here';
  };
  msg.hidden = true;
  img.hidden = false;
  img.alt = basename(file);
  if (img.getAttribute('src') === url && img.complete && img.naturalWidth) loaded();
  else {
    view.w = view.h = 0;
    img.setAttribute('src', url);
  }
  updateImageStat();
  applyImageFit();
}

function stepImage(delta) {
  const view = S.image;
  if (!view || !view.siblings || view.siblings.length < 2) return;
  const n = view.siblings.length;
  const idx = Math.max(0, view.siblings.findIndex((p) => samePath(p, view.path)));
  const next = view.siblings[(idx + delta + n) % n];
  // F2 / Delete act on the tree selection: keep it on the picture on screen, or on nothing
  const row = [...$('#filetree').querySelectorAll('.tree-item.file')].find((el) => samePath(el.dataset.path, next));
  selectTreeRow(row || null);
  row?.scrollIntoView({ block: 'nearest' });
  openImageView(next);
}

// `![…](…)` for the picture at the caret of the document underneath, by the insert policy.
async function insertViewedImage() {
  if (!S.image || S.kind === 'yaml') return;
  const file = S.image.path;
  const pos = S.view.state.selection.main.head;
  closeImageView();
  await insertImageFromPath(file, pos);
}

function wireImageView() {
  $('#iv-close').addEventListener('click', () => closeImageView());
  $('#iv-prev').addEventListener('click', () => stepImage(-1));
  $('#iv-next').addEventListener('click', () => stepImage(1));
  $('#iv-fit').addEventListener('click', () => toggleImageFit());
  $('#iv-img').addEventListener('click', () => toggleImageFit());
  $('#iv-insert').addEventListener('click', () => insertViewedImage());
  $('#iv-external').addEventListener('click', () => S.image && window.ink.openPath(S.image.path));
  // headings in the outline belong to the document
  $('#outline').addEventListener('click', () => closeImageView({ focus: false }), true);
  document.addEventListener('keydown', (e) => {
    if (!S.image || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.modal:not([hidden]), .ctx-menu')) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeImageView();
      return;
    }
    // the tree keeps its own arrow keys; at actual size they scroll the picture
    if (!active || !active.closest('#iv-stage') || !S.image.fit) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      stepImage(-1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      stepImage(1);
    }
  });
}

function rewriteImageAt(from, to, newSrc) {
  const raw = S.view.state.doc.sliceString(from, to);
  const next = retargetedImageSource(raw, newSrc);
  if (next == null || next === raw) return false;
  S.view.dispatch({ changes: { from, to, insert: next } });
  return true;
}

// Remove the image's Markdown (and the line, when nothing else is on it).
function removeImageSource(from, to) {
  const doc = S.view.state.doc;
  const line = doc.lineAt(from);
  const rest = (line.text.slice(0, from - line.from) + line.text.slice(to - line.from)).trim();
  if (!rest) {
    const end = line.number < doc.lines ? doc.line(line.number + 1).from : line.to;
    S.view.dispatch({ changes: { from: line.from, to: end } });
  } else S.view.dispatch({ changes: { from, to } });
}

async function pickImageFolder() {
  return window.ink.pickFolder(imageDest() || S.folder || dirOf(S.path) || undefined);
}

// Right-click menu on a rendered image.
function imageMenuItems(span) {
  const from = Number(span.dataset.from);
  const to = Number(span.dataset.to);
  const src = span.dataset.src || '';
  const img = span.querySelector('img');
  const file = resolveFile(src);
  const remote = /^https?:/i.test(src);
  const items = [];
  if (img && img.naturalWidth) items.push({ label: 'View Full Size', run: () => openImageViewer(img) });
  items.push({ label: 'Open Image', run:() => (file ? window.ink.openPath(file) : window.ink.openExternal(src)) });
  if (file) items.push({ label: 'Reveal in File Explorer', run: () => window.ink.reveal(file) });
  if (file) {
    items.push({
      label: 'Reload Image',
      run: () => {
        bumpImageVersion(file);
        refreshLivePreview(S.view);
      },
    });
    items.push({
      label: 'Copy Image',
      run: async () => {
        const ok = await window.ink.copyImageToClipboard(file);
        flashMessage(ok ? 'Image copied' : 'Could not read the image');
      },
    });
  }
  items.push({
    label: 'Copy Image Path',
    run: async () => {
      await window.ink.clipboardWrite(file || src);
      flashMessage('Path copied');
    },
  });
  items.push('-');
  const natural = img && img.naturalWidth ? img.naturalWidth : 0;
  for (const pct of [25, 50, 75]) {
    items.push({
      label: `Zoom ${pct}%`,
      hint: natural ? `${Math.round((natural * pct) / 100)}px` : '',
      run: () => {
        if (!natural) return flashMessage('Image size is not known yet');
        writeImageWidth(S.view, from, to, Math.round((natural * pct) / 100), 0);
      },
    });
  }
  items.push({ label: 'Original Size', run: () => writeImageWidth(S.view, from, to, 0, 0) });
  items.push('-');
  if (file && hasUploader()) {
    items.push({
      label: 'Upload Image',
      run: async () => {
        flashMessage('Uploading…');
        const up = await window.ink.uploadImages([file]);
        if (up && up.urls && up.urls[0]) {
          rewriteImageAt(from, to, up.urls[0]);
          flashMessage('Uploaded — the link now points at the remote copy');
        } else flashMessage(`Upload failed: ${(up && up.error) || 'unknown error'}`);
      },
    });
  }
  if (file) {
    items.push({
      label: 'Move Image To…',
      run: async () => {
        const dir = await pickImageFolder();
        if (!dir) return;
        const res = await window.ink.moveImageTo(file, dir);
        if (!res || res.error) return flashMessage('Could not move the image');
        if (!res.unchanged) rewriteImageAt(from, to, mdPath(res.path));
      },
    });
    items.push({
      label: 'Copy Image To…',
      run: async () => {
        const dir = await pickImageFolder();
        if (!dir) return;
        const res = await window.ink.copyImageTo(file, dir);
        if (!res || res.error) return flashMessage('Could not copy the image');
        if (!res.unchanged) rewriteImageAt(from, to, mdPath(res.path));
      },
    });
  }
  if (remote) {
    items.push({
      label: 'Download Image To Folder',
      run: async () => {
        flashMessage('Downloading…');
        const res = await window.ink.downloadImage(src, imageDest());
        if (!res || res.error) return flashMessage(`Download failed: ${(res && res.error) || 'unknown error'}`);
        rewriteImageAt(from, to, mdPath(res.path));
        flashMessage(`Saved to ${basename(res.path)}`);
      },
    });
  }
  items.push({
    label: file ? 'Delete Image (file too)' : 'Remove Image',
    danger: true,
    run: async () => {
      if (file) {
        const res = await window.ink.confirm({
          message: `Delete \u201c${basename(file)}\u201d?`,
          detail: 'The file goes to the recycle bin and the image is removed from the document.',
          buttons: ['Delete', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
        });
        if (res !== 0) return;
        await window.ink.deletePath(file);
      }
      removeImageSource(from, to);
    },
  });
  items.push('-');
  items.push({ label: 'Move All Images To…', run: () => relocateAllImages('move') });
  items.push({ label: 'Copy All Images To…', run: () => relocateAllImages('copy') });
  if (hasUploader()) items.push({ label: 'Upload All Local Images', run: () => relocateAllImages('upload') });
  return items;
}

// Move / copy every image into one folder (remote ones are downloaded), or upload every
// local one. The Markdown is rewritten to the new locations in a single undo step.
async function relocateAllImages(mode, destOverride) {
  const items = collectImages();
  if (!items.length) {
    flashMessage('No images in this document');
    return { done: 0 };
  }
  let dest = destOverride || null;
  if (mode !== 'upload' && !dest) {
    dest = await pickImageFolder();
    if (!dest) return { done: 0 };
  }
  if (mode === 'upload' && !hasUploader()) {
    flashMessage('Set up an image uploader first (Preferences › Images)');
    return { done: 0 };
  }
  const stats = { done: 0, failed: 0, downloaded: 0, skipped: 0 };
  const changes = [];
  const resolved = new Map(); // file -> new source, so a file used twice moves once

  if (mode === 'upload') {
    const files = [...new Set(items.map((it) => resolveFile(it.src)).filter(Boolean))];
    if (!files.length) {
      flashMessage('No local images to upload');
      return stats;
    }
    flashMessage(`Uploading ${files.length} image${files.length > 1 ? 's' : ''}…`);
    const up = await window.ink.uploadImages(files);
    if (!up || !up.urls) {
      flashMessage(`Upload failed: ${(up && up.error) || 'unknown error'}`);
      return { ...stats, failed: files.length, error: up && up.error };
    }
    files.forEach((f, i) => resolved.set(f, up.urls[i]));
  }

  for (const it of items) {
    const file = resolveFile(it.src);
    const remote = /^https?:/i.test(it.src);
    let next = null;
    if (mode === 'upload') {
      next = file ? resolved.get(file) : null;
      if (!file) stats.skipped++;
    } else if (remote) {
      const r = await window.ink.downloadImage(it.src, dest);
      if (r && r.path) {
        next = mdPath(r.path);
        stats.downloaded++;
      } else stats.failed++;
    } else if (file) {
      if (resolved.has(file)) next = resolved.get(file);
      else {
        const r = mode === 'move' ? await window.ink.moveImageTo(file, dest) : await window.ink.copyImageTo(file, dest);
        if (r && r.path) {
          next = mdPath(r.path);
          resolved.set(file, next);
        } else stats.failed++;
      }
    } else stats.skipped++;
    if (next && next !== it.src) {
      const insert = retargetedImageSource(it.raw, next);
      if (insert && insert !== it.raw) {
        changes.push({ from: it.from, to: it.to, insert });
        stats.done++;
      }
    }
  }
  if (changes.length) S.view.dispatch({ changes, userEvent: 'input.images' });
  const verb = mode === 'move' ? 'Moved' : mode === 'copy' ? 'Copied' : 'Uploaded';
  const bits = [`${verb} ${stats.done} image${stats.done === 1 ? '' : 's'}`];
  if (stats.downloaded) bits.push(`${stats.downloaded} downloaded`);
  if (stats.failed) bits.push(`${stats.failed} failed`);
  if (stats.skipped) bits.push(`${stats.skipped} skipped`);
  flashMessage(bits.join(' · '));
  return stats;
}

function wireImageMenu() {
  $('#editor').addEventListener('diagram-export', (e) => {
    const diagram = e.target.closest('.md-diagram');
    if (!diagram) return;
    const rect = e.target.getBoundingClientRect();
    const items = [{ label: 'Copy code', run: async () => {
      await window.ink.clipboardWrite(e.detail.source);
      flashMessage('Copied');
    } }, '-', ...diagramMenuItems(diagram)];
    const menu = openCtxMenu(rect.left, rect.bottom + 4, items);
    menu.setAttribute('role', 'menu');
    const buttons = [...menu.querySelectorAll('button')];
    buttons.forEach((button) => button.setAttribute('role', 'menuitem'));
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { closeCtxMenu(); e.target.focus(); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    });
    buttons[0]?.focus();
  });
  $('#editor').addEventListener(
    'contextmenu',
    (e) => {
      const span = e.target.closest('.md-inline-image');
      const diagram = span ? null : e.target.closest('.md-diagram, .md-live-diagram');
      if (!span && !diagram) return;
      e.preventDefault();
      e.stopPropagation();
      const dialog = e.target.closest('.md-diagram-dialog[open]');
      openCtxMenu(e.clientX, e.clientY, span ? imageMenuItems(span) : diagramMenuItems(diagram), dialog ?? document.body);
    },
    true,
  );
}

// ---------------------------------------------------------------------------
// diagrams: save as SVG / PNG, copy
// ---------------------------------------------------------------------------
function diagramSvgText(svgEl) {
  const clone = svgEl.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!clone.getAttribute('xmlns:xlink')) clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const box = diagramBounds(svgEl);
  if (!clone.getAttribute('width') || /%$/.test(clone.getAttribute('width'))) clone.setAttribute('width', String(Math.ceil(box.width)));
  if (!clone.getAttribute('height') || /%$/.test(clone.getAttribute('height'))) clone.setAttribute('height', String(Math.ceil(box.height)));
  clone.style.maxWidth = '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
}

// Source mode hides the rendered SVG; retain its intrinsic export dimensions.
function diagramBounds(svgEl) {
  const intrinsic = svgEl.viewBox?.baseVal;
  if (intrinsic?.width && intrinsic.height && svgEl.closest('.md-diagram-dialog')) {
    return { width: intrinsic.width, height: intrinsic.height };
  }
  const rect = svgEl.getBoundingClientRect();
  return { width: rect.width || intrinsic?.width || 640, height: rect.height || intrinsic?.height || 360 };
}

// The same offscreen rasteriser the WeChat copy uses: a PNG data URL of the diagram.
async function diagramPng(svgEl) {
  const svg = diagramSvgText(svgEl);
  const box = diagramBounds(svgEl);
  const bg = document.body.classList.contains('theme-dark') ? getComputedStyle(document.body).backgroundColor : '#ffffff';
  const html = `<div data-wx="0" style="display:inline-block;padding:12px;background:${bg}">${svg}</div>`;
  const shots = await window.ink.rasterize({ html, css: `body{background:${bg}}`, width: Math.ceil(box.width) + 48 });
  return shots && shots[0] ? shots[0].url : null;
}

function diagramMenuItems(el) {
  const svgEl = el.querySelector('.md-diagram-holder svg, .md-live-body svg, .md-diagram-viewport > svg');
  const stem = (S.path ? basename(S.path).replace(/\.[^.]+$/, '') : 'diagram') + '-diagram';
  const items = [];
  if (!svgEl) return [{ label: 'Diagram is not rendered yet', run: () => {} }];
  items.push({
    label: 'Save as SVG…',
    run: async () => {
      const saved = await window.ink.saveDiagram({ kind: 'svg', data: diagramSvgText(svgEl), defaultName: `${stem}.svg` });
      if (saved) flashMessage(`Saved ${basename(saved)}`);
    },
  });
  items.push({
    label: 'Save as PNG…',
    run: async () => {
      const url = await diagramPng(svgEl);
      if (!url) return flashMessage('Could not rasterise the diagram');
      const saved = await window.ink.saveDiagram({ kind: 'png', data: url, defaultName: `${stem}.png` });
      if (saved) flashMessage(`Saved ${basename(saved)}`);
    },
  });
  items.push({
    label: 'Copy as PNG',
    run: async () => {
      const url = await diagramPng(svgEl);
      if (!url) return flashMessage('Could not rasterise the diagram');
      await window.ink.clipboardWriteDataUrl(url);
      flashMessage('Diagram copied as an image');
    },
  });
  items.push({
    label: 'Copy SVG Code',
    run: async () => {
      await window.ink.clipboardWrite(diagramSvgText(svgEl));
      flashMessage('SVG copied');
    },
  });
  return items;
}

// Drop `snippet` in on its own paragraph, where the caret is.
function insertSnippet(snippet, pos) {
  const view = S.view;
  const doc = view.state.doc;
  const at = Math.max(0, Math.min(pos == null ? view.state.selection.main.head : pos, doc.length));
  const line = doc.lineAt(at);
  const before = line.text.slice(0, at - line.from);
  const after = line.text.slice(at - line.from);
  // a blank line above keeps the snippet out of a preceding HTML block / paragraph
  const prevText = line.number > 1 ? doc.line(line.number - 1).text : '';
  const lead = before.trim() ? '\n\n' : prevText.trim() ? '\n' : '';
  const tail = after.trim() ? '\n\n' : '\n';
  const text = `${lead}${snippet}${tail}`;
  view.dispatch({
    changes: { from: at, insert: text },
    selection: { anchor: at + text.length },
    scrollIntoView: true,
  });
  view.focus();
  markDirty();
}

// Replace the selection with `text`, as a paste would.
function insertText(text) {
  const view = S.view;
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
  view.focus();
}

// A screenshot on the clipboard becomes an asset + an inline image, same as the file drop.
// Rich text (a browser page, Word, Google Docs, another editor) is converted to Markdown.
function wirePaste() {
  const host = $('#editor');
  host.addEventListener(
    'paste',
    async (e) => {
      if (S.kind === 'yaml') return; // plain text: no image assets, no HTML turned into Markdown
      const data = e.clipboardData;
      const items = [...((data && data.items) || [])];
      const hasImage = items.some((it) => it.kind === 'file' && /^image\//i.test(it.type));
      if (hasImage) {
        e.preventDefault();
        e.stopPropagation();
        const res = await window.ink.pasteImage(imageDest());
        if (!res) {
          flashMessage('Clipboard has no image');
          return;
        }
        await insertLocalImage(res.path, res.alt);
        flashMessage(`Pasted to ${basename(res.path)}`);
        return;
      }
      // smart paste: only into the Markdown text itself, not table cells or the math field
      if (S.config.pasteHtmlAsMarkdown === false || S.sourceMode) return;
      if (e.target.closest('.md-table-input, textarea, input, [contenteditable="true"]:not(.cm-content)')) return;
      const html = data.getData('text/html');
      const text = data.getData('text/plain');
      if (!html || htmlLooksPlain(html, text)) return;
      if (inCodeAt(S.view.state, S.view.state.selection.main.head)) return;
      const md = htmlToMarkdown(html);
      if (!md) return;
      e.preventDefault();
      e.stopPropagation();
      insertText(md);
      flashMessage('Pasted as Markdown · Ctrl+Shift+V pastes plain text');
    },
    true,
  );
}

// ---------------------------------------------------------------------------
// links: external URLs, sibling markdown files, in-page anchors
// ---------------------------------------------------------------------------
const MD_LINK_EXT = /\.(md|markdown|mmd|mdown|mkd|mdwn|mdtxt|mdtext|txt|text|rmd)$/i;

function joinPath(dir, rel) {
  const parts = norm(dir).split('/').filter(Boolean);
  for (const seg of norm(rel).split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function scrollToAnchor(id) {
  const view = S.view;
  const doc = view.state.doc;
  const want = String(id || '')
    .replace(/^#/, '')
    .toLowerCase();
  if (!want) return false;
  for (let n = 1; n <= doc.lines; n++) {
    const h = headingOf(doc.line(n).text);
    if (!h) continue;
    const explicit = /\{#([^}]+)\}\s*$/.exec(h.text);
    const id = explicit ? explicit[1].trim().toLowerCase() : slugify(h.text);
    if (id === want) {
      view.dispatch({ selection: { anchor: doc.line(n).from }, scrollIntoView: true });
      view.focus();
      return true;
    }
  }
  return false;
}

async function openHref(href) {
  const url = String(href || '')
    .trim()
    .replace(/^<|>$/g, '');
  if (!url) return;
  if (/^(https?|mailto|tel):/i.test(url)) {
    await window.ink.openExternal(url);
    return;
  }
  if (url.startsWith('#')) {
    if (!scrollToAnchor(url)) flashMessage(`No heading \u201c${url.slice(1)}\u201d`);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    await window.ink.openExternal(url);
    return;
  }
  const [pathPart, hash] = url.split('#');
  if (!pathPart) {
    if (hash) scrollToAnchor(hash);
    return;
  }
  const clean = decodeURI(pathPart);
  const base = ctx.docPath ? dirOf(ctx.docPath) : S.folder || null;
  const abs = /^([a-zA-Z]:[\\/]|\/)/.test(clean) ? norm(clean) : base ? joinPath(base, clean) : null;
  if (!abs) return;
  if (MD_LINK_EXT.test(abs)) {
    if (await window.ink.exists(abs)) {
      await openPath(abs);
      if (hash) scrollToAnchor(hash);
      return;
    }
    flashMessage(`Missing: ${basename(abs)}`);
    return;
  }
  const kind = await window.ink.openPath(abs);
  if (kind === 'missing') flashMessage(`Missing: ${basename(abs)}`);
}

// The URL of the markdown link under `pos`, if any.
function hrefAt(state, pos) {
  let tree = syntaxTree(state);
  if (tree.length < state.doc.length) tree = ensureSyntaxTree(state, state.doc.length, 200) || tree;
  let node = tree.resolveInner(pos, 1);
  while (node && !['Link', 'Autolink', 'LinkReference'].includes(node.name)) node = node.parent;
  if (!node) return null;
  const raw = state.doc.sliceString(node.from, node.to);
  if (node.name === 'Autolink') return raw.replace(/^<|>$/g, '');
  const inline = /\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/.exec(raw);
  if (inline) return inline[1];
  // reference-style: look the label up in the `[label]: url` definitions
  const ref = /^\[((?:[^\]\\]|\\.)*)\](?:\[((?:[^\]\\]|\\.)*)\])?$/.exec(raw);
  if (!ref) return null;
  const label = (ref[2] || ref[1]).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!label) return null;
  const doc = state.doc;
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (!text.includes(']:')) continue;
    const m = /^ {0,3}\[((?!\^)[^\]]+)\]:[ \t]*(<[^>]*>|\S+)/.exec(text);
    if (m && m[1].trim().toLowerCase().replace(/\s+/g, ' ') === label) return m[2].replace(/^<|>$/g, '');
  }
  return null;
}

function wireLinks() {
  const host = $('#editor');

  host.addEventListener('click', async (e) => {
    const anchor = e.target.closest('a[href]');
    if (anchor) {
      e.preventDefault();
      e.stopPropagation();
      await openHref(anchor.getAttribute('href'));
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const pos = S.view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos == null) return;
    const href = hrefAt(S.view.state, pos);
    if (!href) return;
    e.preventDefault();
    e.stopPropagation();
    await openHref(href);
  });

  // Hold Ctrl/Cmd to make links look clickable.
  const setMod = (on) => document.body.classList.toggle('mod-key', on);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') setMod(true);
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') setMod(false);
  });
  window.addEventListener('blur', () => setMod(false));
}

function wireImageDrop() {
  const host = $('#editor');
  host.addEventListener('dragover', (e) => {
    if (!hasFiles(e) || S.kind === 'yaml') return; // nothing is inserted into posemark.yml
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    dropHint.hidden = false;
  });
  host.addEventListener('dragleave', (e) => {
    if (!host.contains(e.relatedTarget)) dropHint.hidden = true;
  });
  host.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    if (S.kind === 'yaml') {
      dropHint.hidden = true;
      return; // no images in posemark.yml; the window handler opens documents
    }
    e.preventDefault();
    e.stopPropagation();
    dropHint.hidden = true;
    const files = [...(e.dataTransfer.files || [])].filter(
      (f) => /^(image|video|audio)\//i.test(f.type) || IMAGE_EXT.test(f.name || '') || MEDIA_EXT.test(f.name || ''),
    );
    if (!files.length) return;
    let at = S.view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (at == null) at = S.view.state.selection.main.head;
    for (const f of files) {
      const p = window.ink.pathForFile(f);
      if (!p) continue;
      await insertImageFromPath(p, at);
      at = S.view.state.selection.main.head;
    }
  });
}

// ---------------------------------------------------------------------------
// Menu items, shortcuts and toolbar buttons all come through here.
function runCommand(id, payload) {
  // the document is hidden under a picture: do not edit what cannot be seen
  if (S.image && IMAGE_VIEW_BLOCKED.test(id)) return;
  // posemark.yml is not a Markdown document: no formatting, export or preview modes
  if (S.kind === 'yaml' && YAML_BLOCKED.test(id)) {
    flashMessage('Not available while editing posemark.yml');
    return;
  }
  const fn = commands[id];
  if (!fn) return;
  try {
    return fn(payload);
  } catch (err) {
    console.error('command failed', id, err);
  }
}

async function boot() {
  S.globalConfig = await window.ink.getConfig();
  recomputeConfig();
  setLanguage(await window.ink.language());
  watchDom();
  document.documentElement.style.setProperty('--sidebar-width', `${S.config.sidebarWidth || 240}px`);
  await renderTheme();

  S.view = createEditor({
    parent: $('#editor'),
    onChange: () => markDirty(),
    onCursor: (state) => {
      updateCursor(state);
      if (S.typewriterMode) scrollCaretToCenter(S.view);
    },
  });
  applyRuntimeConfig();
  wireImageDrop();
  wireImageView();
  wireImageMenu();
  wirePaste();
  wireTree();
  wireList();
  wireSearch();
  wireLinks();
  wireOutline();
  switchTab(S.config.sidebarTab || 'files');
  S.filesView = S.config.filesView === 'list' ? 'list' : 'tree';
  $('#btn-files-view').classList.toggle('on', S.filesView === 'list');
  $('#filetree').hidden = S.filesView !== 'tree';
  $('#filelist').hidden = S.filesView !== 'list';
  window.ink.onTreeChanged(onTreeChanged);
  // coming back to the window is a cheap moment to notice edits made elsewhere
  window.addEventListener('focus', () => {
    checkExternalChange();
    syncDocWatch();
    refreshProject(true); // a posemark.yml may have been added above the watched folders
    refreshChangedImages(); // e.g. back from an image editor
    if (S.image) renderImageView();
  });

  // initial document: the file / folder this window was opened for (main applies the
  // launch preference for the first window: new document, last folder, last file, fixed folder)
  const initial = (await window.ink.initialFile()) || {};
  // the faster highlighting engine has been loading since startup; open the document on it
  await syntaxReady;
  if (initial.folder) await setFolder(initial.folder, { persist: false });
  if (initial.file) await openPath(initial.file);
  else if (!initial.folder) setFolder(null, { persist: false });
  updateTitle();
  updateStatus();
  updateCursor(S.view.state);
  renderOutline();
  if (initial.drafts) {
    setTimeout(() => flashMessage(`${initial.drafts} unsaved draft${initial.drafts > 1 ? 's' : ''} from last time · File › Recover Unsaved Drafts`), 900);
  }

  // wiring
  document.querySelectorAll('.side-tab').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  // macOS keeps its menu in the system bar; elsewhere the native bar is hidden
  const menuBtn = $('#btn-menu');
  if (window.ink.platform === 'darwin') menuBtn.hidden = true;
  menuBtn.addEventListener('click', () => {
    const r = menuBtn.getBoundingClientRect();
    window.ink.showAppMenu(r.left, r.bottom);
  });
  $('#btn-sidebar').addEventListener('click', () => commands['view:sidebar']());
  $('#btn-mode').addEventListener('click', () => runCommand('view:sourceMode'));
  $('#btn-open-folder').addEventListener('click', () => commands['file:openFolder']());
  $('#btn-files-view').addEventListener('click', () => setFilesView(S.filesView === 'list' ? 'tree' : 'list', { persist: true }));
  $('#stat-words').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleWordCount();
  });
  document.addEventListener('mousedown', (e) => {
    if (!$('#wordcount').hidden && !e.target.closest('#wordcount, #stat-words')) toggleWordCount(false);
  });
  $('#drafts-close').addEventListener('click', () => ($('#drafts').hidden = true));
  $('#drafts').addEventListener('mousedown', (e) => {
    if (e.target.id === 'drafts') $('#drafts').hidden = true;
  });
  $('#drafts-discard-all').addEventListener('click', async () => {
    const items = await window.ink.draftList();
    if (!items.length) return;
    const res = await window.ink.confirm({
      message: `Discard ${items.length} unsaved draft${items.length > 1 ? 's' : ''}?`,
      detail: 'They cannot be recovered afterwards.',
      buttons: ['Discard', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (res !== 0) return;
    for (const d of items) await window.ink.draftRemove(d.id);
    openDrafts();
  });
  $('#prefs-close').addEventListener('click', () => ($('#prefs').hidden = true));
  $('#prefs').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('#prefs').hidden = true;
  });
  $('#prefs').addEventListener('mousedown', (e) => {
    if (e.target.id === 'prefs') $('#prefs').hidden = true;
  });
  $('#quick-open-input').addEventListener('input', (e) => renderQuickList(e.target.value));
  $('#quick-open-input').addEventListener('keydown', quickKeyboard);
  $('#quick-open').addEventListener('mousedown', (e) => {
    if (e.target.id === 'quick-open') $('#quick-open').hidden = true;
  });
  $('#goto-line-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      gotoLine(S.view, parseInt(e.target.value, 10) || 1);
      $('#goto-line').hidden = true;
    } else if (e.key === 'Escape') $('#goto-line').hidden = true;
  });
  $('#table-size-grid').addEventListener('mouseover', (e) => {
    const cell = e.target.closest('.table-size-cell');
    if (cell) showTableSize(Number(cell.dataset.c) + 1, Number(cell.dataset.r)); // the header row alone still has a row under it
  });
  $('#table-size-grid').addEventListener('click', (e) => {
    if (e.target.closest('.table-size-cell')) closeTableSize(true);
  });
  $('#table-size').addEventListener('mousedown', (e) => {
    if (e.target.id === 'table-size') closeTableSize(false);
  });
  $('#table-size').addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) showTableSize(tableSize.cols + step[0], tableSize.rows + step[1]);
    else if (e.key === 'Enter') closeTableSize(true);
    else if (e.key === 'Escape') closeTableSize(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  initResizer();

  window.ink.onCommand(runCommand);

  window.ink.onConfig((cfg) => {
    S.globalConfig = cfg;
    recomputeConfig();
    applyRuntimeConfig();
  });
  window.ink.onProjectChanged(() => refreshProject(true));
  $('#stat-project').addEventListener('click', () => openProjectSettings());

  // drag & drop markdown files
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file || !(/\.(md|markdown|mmd|mdown|mkd|txt|text)$/i.test(file.name) || PROJECT_FILE.test(file.name))) return;
    const p = window.ink.pathForFile(file);
    if (p) openPath(p);
  });

  // focus outline refresh
  S.view.focus();
  document.body.classList.remove('loading');

  // debug hooks for the smoke script
  window.__ink = {
    state: S,
    view: () => S.view,
    run: (id, arg) => runCommand(id, arg),
    setTheme: (id) => applyTheme(id),
    tree: () => refreshTree(),
    setFolder: (d) => setFolder(d, { persist: false }),
    openPath: (p) => openPath(p),
    openHref: (h) => openHref(h),
    hrefAt: (pos) => hrefAt(S.view.state, pos),
    rename: (p, name) => window.ink.renamePath(p, name),
    dumpTree(cb) {
      syntaxTree(S.view.state).iterate({ enter: (node) => cb(node.name) });
    },
    async exportHtml() {
      return buildExportHtml();
    },
    // what exportAs() would hand the main process, without the dialog
    async exportPayload(format, overrides = null) {
      const { html, settings, meta, vars } = await buildExport(format, overrides);
      return { html, pdf: pdfOptions(settings, vars), info: pdfInfo(meta, vars.title), width: Number(settings.exportImageWidth) || 860 };
    },
    copyWeChat: (dry = true) => copyForWeChat(dry),
    // `posemark export -f ubb` and --export-test: the text Copy as UBB would put on the clipboard
    exportUbb: (overrides = null) => buildUbbText(overrides).then(({ text, stats }) => ({ text, stats })),
    // `posemark export`: --no-project, and the project state of the file just opened
    useProject: (on) => {
      projectEnabled = !!on;
      return refreshProject(true).then(() => true);
    },
    projectReady: () => refreshProject(true).then((p) => ({ file: p.file, error: p.error, values: p.values, warnings: p.warnings })),
    dropImage: (p, pos) => insertImageFromPath(p, pos),
    html2md: (html, text) => ({ plain: htmlLooksPlain(html, text), markdown: htmlToMarkdown(html) }),
    search: async (q, opts = {}) => {
      Object.assign(S.search, opts);
      $('#search-input').value = q;
      await runSearch();
      return S.search.results;
    },
    reload: () => reloadFromDisk(),
    wordCount: () => {
      toggleWordCount(true);
      return $('#wordcount').innerText;
    },
    outline: () => [...document.querySelectorAll('.outline-item')].map((el) => `${el.classList.contains('current') ? '>' : ' '}${el.style.paddingLeft} ${el.innerText}`),
    filterOutline: (q) => {
      $('#outline-filter').value = q;
      S.outlineQuery = q;
      renderOutline();
    },
    files: () => [...document.querySelectorAll('#filetree .tree-item, #filelist .list-item')].filter((el) => el.offsetParent).map((el) => el.dataset.path),
    move: (src, dir) => moveItem(src, dir),
    duplicate: (p) => duplicateTarget({ path: p, dir: false }),
    undoFileOp: () => undoFileOp(),
    drafts: () => window.ink.draftList(),
    writeDraft: () => writeDraft(),
    theme: () => ({ id: S.themeId, href: $('#theme-css').getAttribute('href'), user: $('#user-css').textContent.length }),
    images: () => collectImages(),
    relocateImages: (mode, dest) => relocateAllImages(mode, dest),
    imageDest: () => imageDest(),
    mdPath: (p) => mdPath(p),
    docMeta: () => ({ ...S.docMeta, rootUrl: ctx.rootUrl }),
    diagramMenu: (index) => {
      const els = [...document.querySelectorAll('.md-diagram, .md-live-diagram')];
      return els[index] ? diagramMenuItems(els[index]).map((it) => it.label) : null;
    },
    diagramPng: async (index) => {
      const svg = [...document.querySelectorAll('.md-diagram-holder svg')][index];
      return svg ? (await diagramPng(svg)).slice(0, 40) : null;
    },
    diagramSvg: (index) => {
      const svg = [...document.querySelectorAll('.md-diagram-holder svg')][index];
      return svg ? diagramSvgText(svg).length : null;
    },
    imageMenu: (index) => {
      const spans = [...document.querySelectorAll('.md-inline-image')];
      return spans[index] ? imageMenuItems(spans[index]).map((it) => (it === '-' ? '-' : it.label)) : null;
    },
  };
}

function wireOutline() {
  const input = $('#outline-filter');
  input.addEventListener('input', () => {
    S.outlineQuery = input.value;
    renderOutline();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      S.outlineQuery = '';
      renderOutline();
      S.view.focus();
    } else if (e.key === 'Enter') {
      const first = $('#outline .outline-item');
      if (first) first.click();
    }
  });
  $('#btn-outline-flat').addEventListener('click', () => commands['view:outlineFlat']());
}

boot();
