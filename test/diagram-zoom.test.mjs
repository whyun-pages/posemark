import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEPS,
  anchoredScroll,
  clampZoom,
  fitZoom,
  initialZoom,
  naturalSize,
  stepZoom,
  wheelZoom,
  zoomLabel,
} from '../src/renderer/diagram-zoom.js';

test('zoom is clamped and bad input falls back to 100%', () => {
  assert.equal(clampZoom(0.01), MIN_ZOOM);
  assert.equal(clampZoom(100), MAX_ZOOM);
  assert.equal(clampZoom(1.3), 1.3);
  assert.equal(clampZoom(NaN), 1);
  assert.equal(clampZoom(-2), 1);
});

test('buttons step through the stops without skipping one', () => {
  assert.equal(stepZoom(1, 1), 1.25);
  assert.equal(stepZoom(1, -1), 0.9);
  // between stops (after fitting or wheel zoom) go to the neighbouring stop
  assert.equal(stepZoom(0.42, 1), 0.5);
  assert.equal(stepZoom(0.42, -1), 0.33);
  // ends stay put
  assert.equal(stepZoom(MAX_ZOOM, 1), MAX_ZOOM);
  assert.equal(stepZoom(MIN_ZOOM, -1), MIN_ZOOM);
  // a round trip from every stop comes back to it
  for (const s of ZOOM_STEPS.slice(1, -1)) assert.equal(stepZoom(stepZoom(s, 1), -1), s);
});

test('Ctrl+wheel zooms by about 20% a notch and stays in range', () => {
  assert.ok(wheelZoom(1, -100) > 1.15 && wheelZoom(1, -100) < 1.25);
  assert.ok(wheelZoom(1, 100) < 0.87 && wheelZoom(1, 100) > 0.8);
  assert.equal(wheelZoom(MAX_ZOOM, -1000), MAX_ZOOM);
  assert.equal(wheelZoom(MIN_ZOOM, 1000), MIN_ZOOM);
});

test('fit uses the tighter side; opening never enlarges a small diagram', () => {
  const room = { width: 1200, height: 800 };
  // a long sequence diagram: height decides
  assert.equal(fitZoom({ width: 600, height: 3200 }, room), 0.25);
  // a wide flowchart: width decides
  assert.equal(fitZoom({ width: 4800, height: 400 }, room), 0.25);
  // a small one would be blown up to fill the window…
  assert.equal(fitZoom({ width: 300, height: 200 }, room), 4);
  // …but opens at its real size
  assert.equal(initialZoom({ width: 300, height: 200 }, room), 1);
  assert.equal(initialZoom({ width: 600, height: 3200 }, room), 0.25);
  assert.equal(fitZoom(null, room), 1);
  assert.equal(fitZoom({ width: 0, height: 10 }, room), 1);
});

test('natural size comes from the viewBox, else from plain width/height attributes', () => {
  assert.deepEqual(naturalSize({ width: 812, height: 410 }, '100%', null), { width: 812, height: 410 });
  assert.deepEqual(naturalSize({ width: 0, height: 0 }, '640', '360'), { width: 640, height: 360 });
  assert.deepEqual(naturalSize(null, '640px', '360px'), { width: 640, height: 360 });
  assert.equal(naturalSize(null, '100%', '360'), null);
  assert.equal(naturalSize(undefined, null, null), null);
});

test('zooming keeps the point under the pointer still', () => {
  // content starts 24px in; pointer at (300, 200) in the viewport; zoom 1 → 2
  const before = { scrollLeft: 100, scrollTop: 50, pointX: 300, pointY: 200, from: 1, to: 2, offsetBefore: { x: 24, y: 8 }, offsetAfter: { x: 24, y: 8 } };
  const pos = anchoredScroll(before);
  const contentX = (before.scrollLeft + before.pointX - 24) / 1;
  const contentY = (before.scrollTop + before.pointY - 8) / 1;
  assert.equal(pos.left + before.pointX - 24, contentX * 2);
  assert.equal(pos.top + before.pointY - 8, contentY * 2);
  // zooming out past the edge cannot scroll to a negative offset
  assert.deepEqual(anchoredScroll({ scrollLeft: 0, scrollTop: 0, pointX: 10, pointY: 10, from: 2, to: 0.5 }), { left: 0, top: 0 });
});

test('label is a whole percentage', () => {
  assert.equal(zoomLabel(1), '100%');
  assert.equal(zoomLabel(0.333), '33%');
  assert.equal(zoomLabel(2.5), '250%');
});
