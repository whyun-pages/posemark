import { tr } from './i18n.js';
import { anchoredScroll, fitZoom, initialZoom, MAX_ZOOM, MIN_ZOOM, naturalSize, stepZoom, wheelZoom, zoomLabel } from './diagram-zoom.js';

const icons = {
  copy: '<rect x="6" y="6" width="8" height="8" rx="1.5"/><path d="M10 3H3v7"/>',
  check: '<path d="m3 8 3 3 7-7"/>',
  source: '<path d="m5 4-4 4 4 4m6-8 4 4-4 4M9 2 7 14"/>',
  preview: '<rect x="1.5" y="2" width="5" height="4" rx="1"/><rect x="9.5" y="10" width="5" height="4" rx="1"/><path d="M4 6v6h5.5"/>',
  expand: '<path d="M10 2h4v4M14 2 9 7M6 14H2v-4m0 4 5-5"/>',
  collapse: '<path d="M14 6h-4V2m0 4 4-4M2 10h4v4m0-4-4 4"/>',
  zoomIn: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5M5 7h4M7 5v4"/>',
  zoomOut: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5M5 7h4"/>',
  fit: '<path d="M2 5.5V2h3.5m5 0H14v3.5m0 5V14h-3.5m-5 0H2v-3.5"/><rect x="5" y="5" width="6" height="6" rx="1"/>',
  more: '<circle cx="3" cy="8" r=".8"/><circle cx="8" cy="8" r=".8"/><circle cx="13" cy="8" r=".8"/>',
};

function setIcon(button, name, label) {
  button.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  if (label) {
    const text = document.createElement('span');
    text.textContent = tr(label);
    button.appendChild(text);
  }
}

function shell() {
  const header = document.createElement('div');
  header.className = 'md-block-header';
  header.contentEditable = 'false';
  header.addEventListener('mousedown', (event) => {
    event.stopPropagation();
    if (event.target.closest('button')) event.preventDefault();
  });
  header.addEventListener('click', (event) => event.stopPropagation());
  return header;
}

function button(icon, title, run, label) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'md-block-action';
  el.title = tr(title);
  el.setAttribute('aria-label', tr(title));
  setIcon(el, icon, label);
  el.addEventListener('click', run);
  return el;
}

export function languageLabel(info) {
  const label = document.createElement('span');
  label.className = 'md-code-lang';
  // just the language: a meta such as `{2,4-6}` after it is not part of the label
  label.textContent = (info || '').trim().split(/\s+/)[0] || tr('Plain text');
  label.title = label.textContent;
  return label;
}

export function createBlockHeader(info, source) {
  const header = shell();
  const actions = document.createElement('div');
  actions.className = 'md-block-actions';
  const status = document.createElement('span');
  status.className = 'md-block-status';
  status.setAttribute('role', 'status');
  let resetCopy;
  const copy = button('copy', 'Copy code', async () => {
    try {
      if (window.ink?.clipboardWrite) await window.ink.clipboardWrite(source);
      else await navigator.clipboard.writeText(source);
      setIcon(copy, 'check', 'Copied');
      status.textContent = tr('Copied');
      clearTimeout(resetCopy);
      resetCopy = setTimeout(() => { setIcon(copy, 'copy', 'Copy'); status.textContent = ''; }, 1800);
    } catch { status.textContent = tr('Action failed. Try again.'); }
  }, 'Copy');
  copy.classList.add('md-code-copy');
  actions.append(status, copy);
  header.append(languageLabel(info), actions);
  return { header };
}

export function createDiagramHeader({ id, frame, holder, source, measure, menu }) {
  const header = shell();
  const tabs = document.createElement('div');
  tabs.className = 'md-diagram-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', tr('Diagram view'));
  const actions = document.createElement('div');
  actions.className = 'md-block-actions';
  const panels = [holder, source];
  const tabButtons = panels.map((panel, index) => {
    const tab = button(index ? 'source' : 'preview', index ? 'Source' : 'Preview', () => select(index), index ? 'Source' : 'Preview');
    tab.classList.add('md-diagram-tab');
    tab.id = `${id}-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `${id}-panel-${index}`);
    panel.id = `${id}-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    tabs.appendChild(tab);
    return tab;
  });
  function select(index) {
    panels.forEach((panel, n) => {
      panel.hidden = n !== index;
      tabButtons[n].setAttribute('aria-selected', String(n === index));
      tabButtons[n].tabIndex = n === index ? 0 : -1;
    });
    measure();
  }
  tabs.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : tabButtons.indexOf(event.target) === 0 ? 1 : 0;
    select(index);
    tabButtons[index].focus();
  });
  const expand = button('expand', 'Expand diagram', () => {
    const svg = holder.querySelector(':scope > svg');
    if (!svg) return;
    select(0);
    openZoomDialog({
      el: svg,
      natural: naturalSize(svg.viewBox?.baseVal),
      host: frame,
      onClose: () => {
        holder.appendChild(svg);
        if (expand.isConnected) {
          expand.focus({ preventScroll: true });
          measure();
        }
      },
    });
  });
  expand.setAttribute('aria-haspopup', 'dialog');
  const more = button('more', 'More actions', () => menu(more));
  more.setAttribute('aria-haspopup', 'menu');
  actions.append(expand, more);
  header.append(tabs, actions);
  select(0);
  return { header };
}

// Full-window view of a rendered diagram or an image: zoom with the toolbar, + / - / 0 / F,
// Ctrl+wheel or a double-click, and drag to pan. The element is resized for real (a Mermaid SVG is
// vector, so it stays sharp; an image is drawn from its full-size pixels) and gets its original
// inline size back on close.
//   el       the <svg> or <img> to show
//   natural  its real size { width, height }, or null when unknown (then there is no zoom)
//   host     element the dialog is mounted in
export function openZoomDialog({ el, natural, host, label = 'Diagram view', closeTitle = 'Restore diagram', onClose = () => {} }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'md-diagram-dialog';
  dialog.contentEditable = 'false';
  dialog.setAttribute('aria-label', tr(label));

  const toolbar = document.createElement('div');
  toolbar.className = 'md-diagram-toolbar';
  const zoomGroup = document.createElement('div');
  zoomGroup.className = 'md-diagram-zoom';
  zoomGroup.setAttribute('role', 'group');
  zoomGroup.setAttribute('aria-label', tr('Zoom'));
  const viewport = document.createElement('div');
  viewport.className = 'md-diagram-viewport';
  viewport.tabIndex = -1; // keeps keyboard focus inside the dialog when a button gets disabled

  const saved = { width: el.style.width, height: el.style.height };
  let scale = 1;
  let follow = null; // fitting rule re-applied as the window resizes, until the user picks a zoom

  const zoomOut = button('zoomOut', 'Zoom out (-)', () => zoomTo(stepZoom(scale, -1)));
  const zoomIn = button('zoomIn', 'Zoom in (+)', () => zoomTo(stepZoom(scale, 1)));
  const fit = button('fit', 'Fit to window (F)', () => fitToWindow());
  const actual = document.createElement('button');
  actual.type = 'button';
  actual.className = 'md-block-action md-diagram-zoom-label';
  actual.title = tr('Actual size (0)');
  actual.setAttribute('aria-label', tr('Actual size (0)'));
  actual.addEventListener('click', () => zoomTo(1));
  const restore = button('collapse', closeTitle,() => dialog.close());
  restore.autofocus = true;
  zoomGroup.append(zoomOut, actual, zoomIn, fit);
  toolbar.append(zoomGroup, restore);

  // Space the diagram may use inside the viewport's padding.
  function room() {
    const cs = getComputedStyle(viewport);
    return {
      width: viewport.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      height: viewport.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
    };
  }

  // Where the SVG starts inside the scrolled content (centring margins included).
  function offset() {
    const v = viewport.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left - v.left + viewport.scrollLeft, y: r.top - v.top + viewport.scrollTop };
  }

  function apply(next) {
    scale = next;
    el.style.width = `${natural.width * scale}px`;
    el.style.height = `${natural.height * scale}px`;
    actual.textContent = zoomLabel(scale);
    zoomOut.disabled = scale <= MIN_ZOOM + 1e-3;
    zoomIn.disabled = scale >= MAX_ZOOM - 1e-3;
    if (document.activeElement?.disabled) viewport.focus({ preventScroll: true });
    viewport.classList.toggle('pannable', viewport.scrollWidth > viewport.clientWidth + 1 || viewport.scrollHeight > viewport.clientHeight + 1);
  }

  // Zoom keeping the diagram point under (clientX, clientY) in place; default: viewport centre.
  function zoomTo(next, clientX, clientY) {
    if (!natural) return;
    follow = null;
    const v = viewport.getBoundingClientRect();
    const pointX = clientX == null ? viewport.clientWidth / 2 : clientX - v.left;
    const pointY = clientY == null ? viewport.clientHeight / 2 : clientY - v.top;
    const before = { scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, offsetBefore: offset(), from: scale };
    apply(next);
    const pos = anchoredScroll({ ...before, pointX, pointY, to: scale, offsetAfter: offset() });
    viewport.scrollLeft = pos.left;
    viewport.scrollTop = pos.top;
  }

  // `rule` is fitZoom (the whole diagram, any size) or initialZoom (the same, capped at 100%).
  function fitToWindow(rule = fitZoom) {
    if (!natural) return;
    apply(rule(natural, room()));
    follow = rule;
  }

  viewport.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return; // a plain wheel scrolls
      event.preventDefault(); // and Ctrl+wheel must not zoom the whole window
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      zoomTo(wheelZoom(scale, delta), event.clientX, event.clientY);
    },
    { passive: false },
  );

  // Double-click: actual size at the pointer, or back to the whole diagram when already there.
  viewport.addEventListener('dblclick', (event) => {
    if (!natural) return;
    if (Math.abs(scale - 1) < 1e-3) fitToWindow();
    else zoomTo(1, event.clientX, event.clientY);
  });

  let drag = null;
  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !viewport.classList.contains('pannable')) return;
    event.preventDefault();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('panning');
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    viewport.scrollLeft = drag.left - (event.clientX - drag.x);
    viewport.scrollTop = drag.top - (event.clientY - drag.y);
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    viewport.classList.remove('panning');
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);

  dialog.addEventListener('keydown', (event) => {
    if (event.altKey || !natural) return;
    const key = event.key;
    if (!event.ctrlKey && !event.metaKey && (key === 'f' || key === 'F')) {
      event.preventDefault();
      fitToWindow();
      return;
    }
    let next = null;
    if (key === '+' || key === '=') next = stepZoom(scale, 1);
    else if (key === '-' || key === '_') next = stepZoom(scale, -1);
    else if (key === '0') next = 1;
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    zoomTo(next);
  });

  const resize = new ResizeObserver(() => {
    if (!natural) return;
    if (follow) fitToWindow(follow);
    else apply(scale);
  });

  dialog.addEventListener('mousedown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => {
    resize.disconnect();
    el.style.width = saved.width;
    el.style.height = saved.height;
    dialog.remove();
    onClose();
  });

  viewport.appendChild(el);
  dialog.append(toolbar, viewport);
  host.appendChild(dialog);
  dialog.showModal();
  if (natural) {
    // whole diagram on screen, but a small one is not blown up past its real size
    fitToWindow(initialZoom);
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
  } else {
    actual.textContent = zoomLabel(1);
    for (const b of [zoomOut, zoomIn, fit, actual]) b.disabled = true;
  }
  resize.observe(viewport);
}

// Full-window view of an image at its full resolution, for pictures too large or too detailed to
// read at their size in the document. Works on a copy, so the document's <img> is left alone.
export function openImageViewer(source, { onClose } = {}) {
  const img = document.createElement('img');
  img.src = source.currentSrc || source.src;
  img.alt = source.alt || '';
  img.draggable = false;
  const natural = source.naturalWidth > 0 && source.naturalHeight > 0 ? { width: source.naturalWidth, height: source.naturalHeight } : null;
  if (!natural) {
    // no size to zoom from (an SVG with only a viewBox): just fill the window
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
  }
  openZoomDialog({ el: img, natural, host: document.body, label: 'Image view', closeTitle: 'Close (Esc)', onClose });
}
