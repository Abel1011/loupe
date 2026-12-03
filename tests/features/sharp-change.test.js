// Property 17: Scene-change check sends only on change.
// **Validates: Requirements 13.2, 13.11, 15.18**
//
// The screen part of `sharp` hashes a small gray render of the scene and sends
// a new Sharp_Copy only when the hash changes. Noise a JPEG would not show (the
// low 3 bits of a gray value, below 32 levels) is not a change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, bool } from '../rng.js';

const sharp = await loadFeatureLogic('sharp');
const { sceneHash, sceneChanged, CHECK_WIDTH, CHECK_HEIGHT } = sharp;

function pictureOf(rng) {
  const w = bool(rng, 0.5) ? CHECK_WIDTH : int(rng, 1, 80);
  const h = bool(rng, 0.5) ? CHECK_HEIGHT : int(rng, 1, 50);
  const a = new Uint8Array(w * h);
  // Flat areas with some detail, like a scene of panels and text.
  const base = int(rng, 0, 255);
  for (let i = 0; i < a.length; i++) a[i] = bool(rng, 0.8) ? base : int(rng, 0, 255);
  return { w, h, a };
}

/** The same picture with only noise inside each 32-level step. */
function noisy(rng, a) {
  return a.map((v) => (v & ~7) | int(rng, 0, 7));
}

/** The picture with at least one pixel moved to another 32-level step. */
function changed(rng, a) {
  const b = noisy(rng, a);
  for (let k = int(rng, 1, Math.min(5, a.length)); k > 0; k--) {
    const i = int(rng, 0, a.length - 1);
    const level = a[i] >> 3;
    const other = (level + int(rng, 1, 31)) % 32;
    b[i] = (other << 3) | int(rng, 0, 7);
  }
  return b;
}

test('an unchanged scene, up to noise below 32 levels, is not a change', async () => {
  await forAll(1701, pictureOf, 300, ({ w, h, a }, rng) => {
    const hash = sceneHash(a, w, h);
    assert.match(hash, /^[0-9a-f]{16}$/);
    assert.equal(sceneChanged(hash, sceneHash(a, w, h)), false, 'the same picture');
    assert.equal(sceneChanged(hash, sceneHash(noisy(rng, a), w, h)), false, 'noise inside the 32 levels');
  });
});

test('a scene that differs in its 32-level form is a change', async () => {
  await forAll(1702, pictureOf, 300, ({ w, h, a }, rng) => {
    const b = changed(rng, a);
    assert.equal(sceneChanged(sceneHash(a, w, h), sceneHash(b, w, h)), true);
  });
});

test('the first check after start is a change, and a resized picture is a change', () => {
  const gray = new Uint8Array(CHECK_WIDTH * CHECK_HEIGHT).fill(128);
  const hash = sceneHash(gray, CHECK_WIDTH, CHECK_HEIGHT);
  assert.equal(sceneChanged(null, hash), true, 'nothing was sent yet');
  assert.equal(sceneChanged(hash, sceneHash(gray, CHECK_HEIGHT, CHECK_WIDTH)), true, 'same values, other size');
});
