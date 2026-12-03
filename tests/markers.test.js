// Marker dictionary, code reading and the marker frame drawn by the screen page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DICTIONARY, MIN_DISTANCE, rotate4x4, hamming, bitsToGrid, gridToBits, readMarkerCode,
  MARKERS_PER_FRAME, BLOCK_COUNT, blockRange, blockIndexForScreen, buildMarkerFrame,
} from '../lib/index.js';
import { forAll, int } from './rng.js';

test('Feature: loupe-core, Property 10: Marker dictionary distance guarantee', () => {
  // Exhaustive over the whole checked-in table.
  assert.ok(DICTIONARY.length >= 120, `dictionary has ${DICTIONARY.length} codes`);
  assert.ok(BLOCK_COUNT >= 5, `block count is ${BLOCK_COUNT}`);
  assert.equal(BLOCK_COUNT, Math.floor(DICTIONARY.length / MARKERS_PER_FRAME));
  assert.ok(Object.isFrozen(DICTIONARY));
  for (let i = 0; i < DICTIONARY.length; i++) {
    const a = DICTIONARY[i];
    assert.ok(Number.isInteger(a) && a >= 0 && a <= 0xffff);
    for (let r = 1; r < 4; r++) {
      assert.ok(hamming(a, rotate4x4(a, r)) >= MIN_DISTANCE, `code ${i} is too close to its rotation ${r}`);
    }
    for (let j = i + 1; j < DICTIONARY.length; j++) {
      for (let r = 0; r < 4; r++) {
        assert.ok(hamming(a, rotate4x4(DICTIONARY[j], r)) >= MIN_DISTANCE, `codes ${i} and ${j} are too close in rotation ${r}`);
      }
    }
  }
});

test('rotation and grid helpers agree', () => {
  const code = 0b1000_0000_0000_0001; // top-left and bottom-right cells
  assert.deepEqual(bitsToGrid(code)[0], [1, 0, 0, 0]);
  assert.equal(gridToBits(bitsToGrid(code)), code);
  // One clockwise quarter turn moves the top-left cell to the top-right.
  assert.deepEqual(bitsToGrid(rotate4x4(0b1000_0000_0000_0000, 1))[0], [0, 0, 0, 1]);
  for (const c of DICTIONARY.slice(0, 20)) assert.equal(rotate4x4(c, 4), c);
});

function flip(code, bit) {
  return code ^ (1 << bit);
}

test('Feature: loupe-core, Property 11: Marker decode round trip and rejection', async () => {
  await forAll(4001, (rng) => ({
    id: int(rng, 0, DICTIONARY.length - 1),
    rotation: int(rng, 0, 3),
    flipBit: rng() < 0.5 ? -1 : int(rng, 0, 15),
    noise: int(rng, 0, 0xffff),
  }), 400, ({ id, rotation, flipBit, noise }) => {
    let seen = rotate4x4(DICTIONARY[id], rotation);
    if (flipBit >= 0) seen = flip(seen, flipBit);
    assert.deepEqual(readMarkerCode(bitsToGrid(seen)), { id, rotation });
    // A grid more than one bit away from every code in every rotation is rejected.
    let far = true;
    for (const c of DICTIONARY) for (let r = 0; r < 4; r++) if (hamming(noise, rotate4x4(c, r)) <= 1) far = false;
    if (far) assert.equal(readMarkerCode(bitsToGrid(noise)), null);
  });
  assert.equal(readMarkerCode(bitsToGrid(0xffff)), null);
});

test('Feature: loupe-core, Property 12: Marker frame ids are distinct, within block, and in scene', async () => {
  await forAll(4002, (rng) => ({
    w: int(rng, 320, 4000),
    h: int(rng, 240, 4000),
    block: int(rng, 0, BLOCK_COUNT - 1),
    other: int(rng, 0, BLOCK_COUNT - 1),
    screen: int(rng, 0, 1000),
  }), 300, ({ w, h, block, other, screen }) => {
    const markers = buildMarkerFrame(w, h, block);
    assert.ok(markers.length >= 20 && markers.length <= MARKERS_PER_FRAME, 'a square window gets 20 Markers, others up to 24');
    const { start, end } = blockRange(block);
    const ids = new Set(markers.map((m) => m.id));
    assert.equal(ids.size, markers.length);
    for (const m of markers) {
      assert.ok(m.id >= start && m.id < end && end <= DICTIONARY.length);
      const cell = m.size / 6;
      for (const p of m.corners) {
        assert.ok(p.x >= cell - 1e-9 && p.x <= w - cell + 1e-9 && p.y >= cell - 1e-9 && p.y <= h - cell + 1e-9);
      }
    }
    if (other !== block) {
      const b = blockRange(other);
      assert.ok(b.end <= start || b.start >= end, 'blocks overlap');
    }
    assert.equal(blockIndexForScreen(screen), screen % BLOCK_COUNT);
  });
});

test('markers sit along all four sides without overlapping', () => {
  const markers = buildMarkerFrame(1920, 1080, 0);
  const size = markers[0].size;
  const cell = size / 6;
  const edge = cell; // a Marker's distance from the window edge: its quiet-zone cell (the strip is the marker and two quiet zones deep)
  const near = (v, t) => Math.abs(v - t) < 1e-6;
  assert.equal(markers.filter((m) => near(m.y, edge)).length, 9);
  assert.equal(markers.filter((m) => near(m.y, 1080 - edge - size)).length, 9);
  assert.equal(markers.filter((m) => near(m.x, edge)).length, 5);
  assert.equal(markers.filter((m) => near(m.x, 1920 - edge - size)).length, 5);
  for (const a of markers) {
    for (const b of markers) {
      if (a === b) continue;
      // Quiet zones (one cell around each marker) never overlap.
      const apart = a.x + size + cell <= b.x - cell + 1e-6 || b.x + size + cell <= a.x - cell + 1e-6
        || a.y + size + cell <= b.y - cell + 1e-6 || b.y + size + cell <= a.y - cell + 1e-6;
      assert.ok(apart, `markers ${a.id} and ${b.id} are too close`);
    }
  }
});
