// Scene layout: the screen page fits the scene to any display without stretching it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitScene } from '../lib/index.js';
import { forAll, int } from './rng.js';

test('Feature: loupe-core, Property 24: Scene fit preserves aspect and centres', async () => {
  await forAll(9201, (rng) => ({ sw: int(rng, 100, 4000), sh: int(rng, 100, 4000), dw: int(rng, 100, 4000), dh: int(rng, 100, 4000) }), 300, ({ sw, sh, dw, dh }) => {
    const { scale, offsetX, offsetY } = fitScene(sw, sh, dw, dh);
    const w = sw * scale;
    const h = sh * scale;
    const eps = 1e-6;
    assert.ok(w <= dw + eps && h <= dh + eps, 'fits');
    assert.ok(Math.abs(w - dw) < eps || Math.abs(h - dh) < eps, 'touches one side');
    assert.ok(Math.abs(offsetX - (dw - w) / 2) < eps && Math.abs(offsetY - (dh - h) / 2) < eps, 'centred');
    assert.ok(offsetX >= -eps && offsetY >= -eps);
  });
});
