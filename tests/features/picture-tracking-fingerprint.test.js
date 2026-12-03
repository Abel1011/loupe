// The Scene_Fingerprint (Property 22 and examples): packing round-trips for
// generated Keypoint lists and fits the room's messages, the textured
// Test_App scene gives 1000 to 1100 Keypoints, and a lens keeps the last
// complete fingerprint until every part of a newer one has arrived.
// Everything goes through loadFeatureLogic('picture-tracking').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, featureChannel, DEFAULT_SCENE, MESSAGE_LIMIT, build, byteLength } from '../../lib/index.js';
import { createPictureTrackingApp } from '../apps/picture-tracking-app.js';
import { forAll, int, float, createRng } from '../rng.js';

const pt = await loadFeatureLogic('picture-tracking');
const CHANNEL = featureChannel('picture-tracking');
const { width: W, height: H } = DEFAULT_SCENE;

/** A generated Scene_Fingerprint: scene and render sizes, and up to 1100 Keypoints. */
function genFingerprint(rng, fixedCount = null) {
  const sceneWidth = int(rng, 100, 4000);
  const sceneHeight = int(rng, 100, 4000);
  const count = fixedCount ?? (rng() < 0.1 ? int(rng, 0, 3) : int(rng, 0, pt.MAX_KEYPOINTS));
  const fp = {
    sceneWidth, sceneHeight, renderWidth: int(rng, 64, 1280), renderHeight: int(rng, 64, 1280), count,
    x: new Float32Array(count), y: new Float32Array(count), level: new Uint8Array(count), step: new Uint8Array(count),
    desc: new Uint16Array(count * pt.DESCRIPTOR_WORDS),
  };
  for (let i = 0; i < count; i++) {
    fp.x[i] = rng() < 0.05 ? (rng() < 0.5 ? 0 : sceneWidth) : float(rng, 0, sceneWidth);
    fp.y[i] = rng() < 0.05 ? (rng() < 0.5 ? 0 : sceneHeight) : float(rng, 0, sceneHeight);
    fp.level[i] = int(rng, 0, pt.FINGERPRINT_LEVELS - 1);
    fp.step[i] = int(rng, 0, pt.ANGLE_STEPS - 1);
  }
  for (let k = 0; k < fp.desc.length; k++) fp.desc[k] = int(rng, 0, 65535);
  return fp;
}

test('Property 22: Scene_Fingerprint packing round-trips and its parts fit the Message_Limit', async () => {
  await forAll(2201, genFingerprint, 120, (fp) => {
    const text = pt.packFingerprint(fp);
    const parts = pt.splitParts(text, { version: 'ab12cd-1', prefix: pt.FINGERPRINT_KEY_PREFIX, maxChars: pt.FINGERPRINT_PART_CHARS, channel: CHANNEL });
    for (const { key, body } of parts) {
      assert.match(key, /^fp:\d+$/);
      assert.ok(byteLength(build({ t: 'all', channel: CHANNEL, retain: key, body })) <= MESSAGE_LIMIT);
    }
    const back = pt.unpackFingerprint(pt.joinParts(parts));
    assert.deepEqual(
      [back.sceneWidth, back.sceneHeight, back.renderWidth, back.renderHeight, back.count],
      [fp.sceneWidth, fp.sceneHeight, fp.renderWidth, fp.renderHeight, fp.count],
    );
    // Positions are kept to 1/65535 of the longer scene side.
    const step = Math.max(fp.sceneWidth, fp.sceneHeight) / 65535;
    for (let i = 0; i < fp.count; i++) {
      assert.ok(Math.abs(back.x[i] - fp.x[i]) <= step / 2 + 1e-3 && Math.abs(back.y[i] - fp.y[i]) <= step / 2 + 1e-3, `Keypoint ${i} position`);
    }
    assert.deepEqual(back.level, fp.level);
    assert.deepEqual(back.step, fp.step);
    assert.deepEqual(back.desc, fp.desc);
    assert.equal(back.levelUnits.length, pt.FINGERPRINT_LEVELS);
  });
});

test('the textured Test_App scene gives between 1000 and 1100 Keypoints in Scene_Coordinates, in one part of 37 bytes each', () => {
  const scene = createPictureTrackingApp();
  const { width, height } = pt.fingerprintRenderSize(W, H);
  assert.deepEqual([width, height], [1280, 720]);
  const fp = pt.computeFingerprint(scene.paint(width, height), width, height, { width: W, height: H });
  assert.ok(fp.count >= 1000 && fp.count <= 1100, `${fp.count} Keypoints`);
  const levels = new Set(fp.level);
  assert.equal(levels.size, pt.FINGERPRINT_LEVELS, 'every pyramid level gives Keypoints');
  for (let i = 0; i < fp.count; i++) {
    assert.ok(fp.x[i] >= 0 && fp.x[i] <= W && fp.y[i] >= 0 && fp.y[i] <= H, `Keypoint ${i} lies in the scene`);
  }
  const text = pt.packFingerprint(fp);
  assert.equal(text.length, Math.ceil((pt.FINGERPRINT_HEADER_BYTES + fp.count * pt.KEYPOINT_BYTES) / 3) * 4);
  assert.equal(pt.splitParts(text, { version: 'v-1', prefix: 'fp:', maxChars: pt.FINGERPRINT_PART_CHARS, channel: CHANNEL }).length, 1);

  const flat = createPictureTrackingApp({ texture: 'flat' });
  const few = pt.computeFingerprint(flat.paint(width, height), width, height, { width: W, height: H });
  assert.ok(few.count < pt.MIN_KEYPOINTS, `a flat scene gives ${few.count} Keypoints`);
});

test('the last complete Scene_Fingerprint stays in use until every part of a newer one has arrived', () => {
  const rng = createRng(2202);
  const a = genFingerprint(rng, 200);
  const b = genFingerprint(rng, 200);
  // Small parts, so each fingerprint travels in several.
  const split = (fp, version) => pt.splitParts(pt.packFingerprint(fp), { version, prefix: 'fp:', maxChars: 2000, channel: CHANNEL });
  const partsA = split(a, 'e-1');
  const partsB = split(b, 'e-2');
  assert.ok(partsA.length >= 3 && partsB.length >= 3);

  const collector = pt.createPartCollector();
  let inUse = null;
  const receive = (part) => {
    const done = collector.add(part.body);
    if (done) inUse = pt.unpackFingerprint(done.data);
  };
  partsA.forEach(receive);
  assert.equal(inUse.sceneWidth, a.sceneWidth);
  // All but one part of the newer fingerprint, mixed with repeats of the older one.
  for (const part of partsB.slice(0, -1)) {
    receive(part);
    receive(partsA[0]);
    assert.equal(inUse.sceneWidth, a.sceneWidth, 'still the older fingerprint');
  }
  receive(partsB.at(-1));
  assert.equal(inUse.sceneWidth, b.sceneWidth, 'the newer fingerprint once complete');
  receive(partsA[1]);
  assert.equal(inUse.sceneWidth, b.sceneWidth, 'a late part of the older one changes nothing');

  // After sending a shorter fingerprint, the surplus keys of the longer one are removed.
  assert.deepEqual(pt.staleKeys(partsA.length, 1, 'fp:'), partsA.slice(1).map((p) => p.key));
});
