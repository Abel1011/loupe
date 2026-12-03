// The Focal_Length `layer3d` uses, pure, through loadFeatureLogic('layer3d'):
// without a Focal_Length from the camera or the options it assumes a field of
// view of 68 degrees across the longer side of the camera picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';

const logic = await loadFeatureLogic('layer3d');
const RAD = Math.PI / 180;
const close = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} is not ${b}`);

test('layer3d focal: a 540 x 960 and a 960 x 540 picture both give f = 480 / tan(34°)', () => {
  const want = 480 / Math.tan(34 * RAD);
  close(logic.defaultFocalLength(540, 960), want, 'portrait');
  close(logic.defaultFocalLength(960, 540), want, 'landscape');
  assert.equal(logic.DEFAULT_FOV_DEG, 68);
  for (const [width, height] of [[540, 960], [960, 540]]) {
    const r = logic.resolveFocalLength({ width, height });
    assert.equal(r.source, 'default');
    close(r.f, want, `resolved for ${width} x ${height}`);
  }
  assert.ok(Math.abs(logic.defaultFocalLength(540, 960) - 711.6) < 0.1, 'about 712 px');
});

test('layer3d focal: a fovDeg option, a focalLength option or the camera replace the 68° default', () => {
  const fov = logic.resolveFocalLength({ width: 540, height: 960, ...logic.checkOptions({ fovDeg: 60 }) });
  assert.equal(fov.source, 'fovDeg');
  close(fov.f, 480 / Math.tan(30 * RAD), 'fovDeg 60 across the longer side');

  const given = logic.resolveFocalLength({ width: 540, height: 960, ...logic.checkOptions({ focalLength: 640 }) });
  assert.deepEqual(given, { f: 640, source: 'focalLength' });

  const camera = logic.resolveFocalLength({ width: 540, height: 960, camera: 607.5, ...logic.checkOptions({ fovDeg: 60 }) });
  assert.deepEqual(camera, { f: 607.5, source: 'camera' }, 'the camera\'s own Focal_Length comes first');
});

test('layer3d focal: bad options are rejected with a clear message', () => {
  assert.deepEqual(logic.checkOptions({}), { fovDeg: null, focalLength: null });
  assert.throws(() => logic.checkOptions({ fov: 60 }), /unknown option "fov"/);
  assert.throws(() => logic.checkOptions({ fovDeg: 5 }), /fovDeg must be a number of degrees from 10 to 170/);
  assert.throws(() => logic.checkOptions({ fovDeg: '60' }), /fovDeg/);
  assert.throws(() => logic.checkOptions({ focalLength: -3 }), /focalLength must be a positive number/);
  assert.throws(() => logic.checkOptions({ fovDeg: 60, focalLength: 600 }), /not both/);
  assert.throws(() => logic.defaultFocalLength(0, 960), /positive/);
});
