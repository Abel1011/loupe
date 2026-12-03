// The pure zoom logic, reached through loadFeatureLogic('zoom').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';

const { clampZoom, pinchZoom } = await loadFeatureLogic('zoom');

test('clampZoom keeps the Zoom_Factor within 1 and 6', () => {
  assert.equal(clampZoom(0), 1);
  assert.equal(clampZoom(-3), 1);
  assert.equal(clampZoom(1), 1);
  assert.equal(clampZoom(2.5), 2.5);
  assert.equal(clampZoom(6), 6);
  assert.equal(clampZoom(9), 6);
  assert.equal(clampZoom(Number.NaN), 1);
  assert.equal(clampZoom(Infinity), 1);
});

test('pinchZoom scales the start factor by the change in finger distance', () => {
  assert.equal(pinchZoom(1, 100, 200), 2, 'fingers apart: zoom in');
  assert.equal(pinchZoom(4, 200, 100), 2, 'fingers together: zoom out');
  assert.equal(pinchZoom(2, 100, 100), 2, 'no change');
});

test('pinchZoom clamps at 1 and 6 and ignores a bad start distance', () => {
  assert.equal(pinchZoom(1, 100, 10), 1);
  assert.equal(pinchZoom(3, 100, 1000), 6);
  assert.equal(pinchZoom(3, 0, 50), 3);
  assert.equal(pinchZoom(3, 100, Number.NaN), 3);
});
