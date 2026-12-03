// Zoom maths for the expanded diagram view. Mermaid draws vector SVG, so the dialog changes the
// SVG's real width/height (never a CSS transform, which Chromium may rasterise at the old size).

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
// Stops for the buttons and the +/- keys; Ctrl+wheel zooms smoothly between them.
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8];

export function clampZoom(scale) {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

// Next stop above (dir > 0) or below (dir < 0) the current scale. A scale sitting between stops
// (after fitting or wheel zoom) moves to the neighbouring stop, never skips one.
export function stepZoom(scale, dir) {
  const eps = 1e-3;
  if (dir > 0) return ZOOM_STEPS.find((s) => s > scale + eps) ?? MAX_ZOOM;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < scale - eps) return ZOOM_STEPS[i];
  return MIN_ZOOM;
}

// Ctrl+wheel: one notch (deltaY ±100) is about ±20%.
export function wheelZoom(scale, deltaY) {
  return clampZoom(scale * Math.exp(-deltaY * 0.0018));
}

// Scale at which the whole diagram fits the viewport.
export function fitZoom(natural, viewport) {
  if (!natural || !(natural.width > 0) || !(natural.height > 0)) return 1;
  const w = Math.max(1, viewport.width);
  const h = Math.max(1, viewport.height);
  return clampZoom(Math.min(w / natural.width, h / natural.height));
}

// Opening scale: show the whole diagram, but never blow a small one up past its real size.
export function initialZoom(natural, viewport) {
  return Math.min(1, fitZoom(natural, viewport));
}

export function zoomLabel(scale) {
  return `${Math.round(scale * 100)}%`;
}

// The SVG's own drawing size: its viewBox (Mermaid always writes one), else its width/height
// attributes when they are plain numbers.
export function naturalSize(viewBox, widthAttr, heightAttr) {
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) return { width: viewBox.width, height: viewBox.height };
  const w = parseFloat(widthAttr);
  const h = parseFloat(heightAttr);
  if (w > 0 && h > 0 && !/%/.test(String(widthAttr)) && !/%/.test(String(heightAttr))) return { width: w, height: h };
  return null;
}

// Scroll offsets that keep the diagram point under (pointX, pointY) — viewport coordinates —
// in place when the content scale changes from `from` to `to`. `offset` is where the content
// starts inside the scroll area (centring margins), before and after the change.
export function anchoredScroll({ scrollLeft, scrollTop, pointX, pointY, from, to, offsetBefore = { x: 0, y: 0 }, offsetAfter = { x: 0, y: 0 } }) {
  const contentX = (scrollLeft + pointX - offsetBefore.x) / from;
  const contentY = (scrollTop + pointY - offsetBefore.y) / from;
  return {
    left: Math.max(0, contentX * to + offsetAfter.x - pointX),
    top: Math.max(0, contentY * to + offsetAfter.y - pointY),
  };
}
