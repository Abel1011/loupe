// The versioned parts of a Sharp_Copy, through the pure logic of `sharp`
// (loaded the way an App author would: loadFeatureLogic('sharp')).
//
// Property 15: Versioned parts round-trip within the limit and never mix versions.
// **Validates: Requirements 13.4, 13.9, 13.11, 13.12, 15.17, 15.19**
//
// Property 16: After each complete send the relay holds only the current parts.
// **Validates: Requirements 13.13, 15.20**
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, build, byteLength, MESSAGE_LIMIT, featureChannel } from '../../lib/index.js';
import { forAll, createRng, int, bool, shuffle, string } from '../rng.js';

const sharp = await loadFeatureLogic('sharp');
const { SHARP_PART_CHARS: MAX, SHARP_KEY_PREFIX: PREFIX } = sharp;
const CHANNEL = featureChannel('sharp');

// One long base64 text; payloads are slices of it, so long payloads are cheap to make.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_PARTS = 14;
const SOURCE = (() => {
  const rng = createRng(1515);
  const chars = new Array(MAX_PARTS * MAX + 4);
  for (let i = 0; i < chars.length; i++) chars[i] = ALPHABET[Math.floor(rng() * 64)];
  return chars.join('');
})();

/** Base64-like text: mostly a few parts, sometimes many, sometimes right at a part boundary. */
function payloadText(rng) {
  const kind = int(rng, 0, 9);
  let length;
  if (kind < 5) length = int(rng, 0, 3 * MAX);
  else if (kind < 8) length = int(rng, 3 * MAX, MAX_PARTS * MAX);
  else length = int(rng, 1, MAX_PARTS) * MAX + int(rng, -1, 1);
  length = Math.max(0, Math.min(length, SOURCE.length));
  const start = int(rng, 0, SOURCE.length - length);
  return SOURCE.slice(start, start + length);
}

/** A few copies, each split under its own version, with its pixel size as meta. */
function copiesOf(rng) {
  const epoch = string(rng, 6, 6);
  return Array.from({ length: int(rng, 1, 4) }, (_, k) => {
    const text = payloadText(rng);
    const meta = { w: 1600, h: int(rng, 100, 1600) };
    const v = `${epoch}-${k + 1}`;
    return { v, text, meta, parts: sharp.splitParts(text, { version: v, prefix: PREFIX, maxChars: MAX, meta, channel: CHANNEL }) };
  });
}

/** Each copy's parts in any order, some dropped, some sent twice. */
function deliveryOf(rng, copies, { interleave }) {
  const dropRate = bool(rng, 0.4) ? 0.15 : 0;
  const lists = copies.map((c) => {
    const out = [];
    for (const part of c.parts) {
      if (rng() < dropRate) continue;
      out.push(part);
      if (bool(rng, 0.2)) out.push(part);
    }
    return shuffle(rng, out);
  });
  const stream = interleave ? shuffle(rng, lists.flat()) : lists.flat();
  // Late duplicates of parts already delivered, as a relay replay after a rejoin gives.
  if (bool(rng, 0.5) && stream.length) {
    for (let k = int(rng, 1, 4); k > 0; k--) {
      const from = int(rng, 0, stream.length - 1);
      stream.splice(int(rng, from + 1, stream.length), 0, stream[from]);
    }
  }
  return stream;
}

const isComplete = (copy, seen) => copy.parts.every((p) => seen.has(p.body));

test('every part message fits the Message_Limit and a copy uses the least number of parts', async () => {
  await forAll(1501, copiesOf, 100, (copies) => {
    for (const { v, text, meta, parts } of copies) {
      const least = Math.max(1, Math.ceil(text.length / MAX));
      assert.equal(parts.length, least, `${text.length} characters need ${least} parts`);
      parts.forEach(({ key, body }, i) => {
        assert.equal(key, `${PREFIX}${i}`);
        assert.deepEqual({ v: body.v, i: body.i, n: body.n, w: body.w, h: body.h }, { v, i, n: least, ...meta });
        const size = byteLength(build({ t: 'all', channel: CHANNEL, retain: key, body }));
        assert.ok(size <= MESSAGE_LIMIT, `part ${i} is ${size} bytes`);
      });
      assert.equal(parts.map((p) => p.body.data).join(''), text);
    }
  });
});

test('joinParts gives back the text only for all parts of one version', async () => {
  await forAll(1502, copiesOf, 100, (copies, rng) => {
    for (const copy of copies) {
      const withDuplicates = shuffle(rng, [...copy.parts, ...copy.parts.filter(() => bool(rng, 0.3))]);
      assert.equal(sharp.joinParts(withDuplicates), copy.text);
      if (copy.parts.length > 1) {
        const missing = shuffle(rng, copy.parts).slice(1);
        assert.equal(sharp.joinParts(missing), null, 'a missing part gives nothing');
      }
    }
    // A part of another version never joins in, even with the same count and index.
    const [a] = copies;
    const other = { ...a.parts[0].body, v: `${a.v}x` };
    assert.equal(sharp.joinParts([...a.parts, { key: a.parts[0].key, body: other }]), null);
    if (a.parts.length > 1) assert.equal(sharp.joinParts([...a.parts.slice(1), { key: a.parts[0].key, body: other }]), null);
  });
});

test('a collector yields a copy only when all its parts of one version are in, exactly, and never mixes versions', async () => {
  await forAll(1503, (rng) => {
    const copies = copiesOf(rng);
    const interleave = bool(rng, 0.5);
    return { copies, interleave, stream: deliveryOf(rng, copies, { interleave }) };
  }, 150, ({ copies, interleave, stream }) => {
    const byVersion = new Map(copies.map((c) => [c.v, c]));
    const collector = sharp.createPartCollector();
    const seen = new Set();
    const yielded = [];
    for (const part of stream) {
      seen.add(part.body);
      const out = collector.add(part);
      if (!out) continue;
      const copy = byVersion.get(out.v);
      assert.ok(copy, `yielded an unknown version ${out.v}`);
      assert.ok(isComplete(copy, seen), `${out.v} was yielded before all its parts arrived`);
      assert.equal(out.data, copy.text, `${out.v} joins to its own text`);
      assert.deepEqual(out.meta, copy.meta);
      yielded.push(out.v);
    }
    assert.equal(new Set(yielded).size, yielded.length, 'each version is yielded once');
    for (const copy of copies) {
      // A copy with a dropped part never appears.
      if (!isComplete(copy, seen)) assert.ok(!yielded.includes(copy.v), `${copy.v} lost a part but was yielded`);
      // Copies sent one after the other (as the screen sends them) all appear when complete.
      else if (!interleave) assert.ok(yielded.includes(copy.v), `${copy.v} arrived whole but was not yielded`);
    }
    // After the stream, the last complete copy stays current.
    assert.equal(collector.latest()?.v ?? null, yielded.at(-1) ?? null);
  });
});

/** A retained-key model of the relay: a key holds only its latest message. */
function relayModel(initial = []) {
  const held = new Map(initial);
  return {
    held,
    send: (key, body) => held.set(key, body),
    remove: (key) => held.delete(key),
  };
}

test('after each copy is sent and the stale keys removed, the relay holds exactly that copy\'s parts', async () => {
  await forAll(1601, (rng) => ({
    // A copy left from before a reload, with the count the page remembered.
    before: int(rng, 0, 20),
    counts: Array.from({ length: int(rng, 1, 12) }, () => (bool(rng, 0.2) ? int(rng, 13, 40) : int(rng, 1, 12))),
  }), 200, ({ before, counts }) => {
    const relay = relayModel(Array.from({ length: before }, (_, i) => [`${PREFIX}${i}`, { v: 'old-0' }]));
    let prevMax = before;
    counts.forEach((n, k) => {
      const v = `e-${k + 1}`;
      // A text of exactly n parts, split with a small part size to keep the model cheap.
      const parts = sharp.splitParts('x'.repeat(n * 3), { version: v, prefix: PREFIX, maxChars: 3, channel: CHANNEL });
      assert.equal(parts.length, n);
      for (const { key, body } of parts) relay.send(key, body);
      for (const key of sharp.staleKeys(prevMax, n, PREFIX)) relay.remove(key);
      prevMax = n;
      const keys = [...relay.held.keys()].sort();
      assert.deepEqual(keys, Array.from({ length: n }, (_, i) => `${PREFIX}${i}`).sort(), `after copy ${k + 1} of ${n} parts`);
      for (const body of relay.held.values()) assert.equal(body.v, v, 'no part of an earlier copy is left');
    });
  });
});

test('sharpSize gives 1600 px on the longer side, and base64 round-trips bytes', () => {
  assert.equal(sharp.SHARP_LONG_SIDE, 1600);
  assert.equal(sharp.SHARP_QUALITY, 0.82);
  assert.equal(sharp.SHARP_PART_CHARS, 60000);
  assert.equal(sharp.SHARP_KEY_PREFIX, 'sc:');
  assert.deepEqual(sharp.sharpSize(1920, 1080), { width: 1600, height: 900 });
  assert.deepEqual(sharp.sharpSize(1080, 1920), { width: 900, height: 1600 });
  assert.deepEqual(sharp.sharpSize(800, 800), { width: 1600, height: 1600 });
  assert.throws(() => sharp.sharpSize(0, 100), /sharpSize/);
  const bytes = Uint8Array.from({ length: 100000 }, (_, i) => (i * 37 + (i >> 8)) & 0xff);
  assert.deepEqual(sharp.base64ToBytes(sharp.bytesToBase64(bytes)), bytes);
  assert.equal(sharp.bytesToBase64(Uint8Array.of(0xff, 0xd8, 0xff)), '/9j/');
});
