// Browser checks for `layer3d`, run by tests/browser-tests.js with the kit.
// With the Simulated_Camera and real WebGL, a 3D point at z = 0 lands on the
// 2D layer: the Feature's projection agrees with the lens Homography within
// 1 CSS pixel, and the Test_App's red pin, a three.js square lying flat on the
// screen at PIN, is drawn on the WebGL canvas exactly where the 2D layer puts
// that scene point.

import { PIN, PIN_HALF } from '/tests/apps/layer3d-app.js';

export default async function layer3dChecks(kit) {
  const { check, assert, until, sleep, frames } = kit;
  const { sim, lens } = await kit.startSimulator('/tests/apps/layer3d-app.js');
  const scene = { width: 1920, height: 1080 }; // DEFAULT_SCENE, the scene of layer3d-app
  const layer = () => lens.features.layer3d;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const settle = async () => {
    await until(() => lens.status === 'tracking', 10000, 'the lens to track the screen');
    await until(() => layer()?.mode === 'tracked', 5000, 'the 3D layer to follow the tracked pose');
    await sleep(500); // the smoothing settles on a still camera
    await frames(sim, 3);
  };

  await check('layer3d: the Feature starts with WebGL and offers three.js', async () => {
    await settle();
    const api = layer();
    assert(lens.results.some((r) => r.name === 'layer3d' && r.ok), 'layer3d started without an error');
    assert(api.webgl === true && api.renderer, 'the browser has WebGL 2');
    assert(api.THREE.REVISION === '187', `three.js r${api.THREE.REVISION}`);
    assert(api.focalSource === 'camera', `the Focal_Length comes from the Simulated_Camera, not ${api.focalSource}`);
    const message = lens.canvas.parentElement.querySelector('.loupe-layer3d-webgl');
    assert(message && message.hidden, 'no WebGL message');
  });

  await check('layer3d: a 3D point at z = 0 lands on the 2D layer', async () => {
    await settle();
    const api = layer();
    const points = [PIN, { x: scene.width / 2, y: scene.height / 2 }, { x: 200, y: 150 }, { x: scene.width - 200, y: scene.height - 150 }];
    for (const p of points) {
      const want = lens.sceneToCss(p);
      const got = api.project({ ...p, z: 0 });
      assert(want && got, `(${p.x}, ${p.y}) is in view`);
      assert(dist(got, want) <= 1, `(${p.x}, ${p.y}, 0) is projected ${dist(got, want).toFixed(2)} CSS px from the 2D layer`);
    }

    // Read the WebGL canvas where the 2D layer puts the pin's centre, right after
    // drawing it (same task, so the drawing buffer still holds the frame).
    const canvas = api.renderer.domElement;
    const box = canvas.getBoundingClientRect();
    const lensBox = lens.canvas.getBoundingClientRect();
    const sx = canvas.width / box.width;
    const sy = canvas.height / box.height;
    const pixelAt = (scenePoint) => {
      const c = lens.sceneToCss(scenePoint);
      const x = Math.round((c.x + lensBox.left - box.left) * sx);
      const y = Math.round((c.y + lensBox.top - box.top) * sy);
      const gl = api.renderer.getContext();
      const out = new Uint8Array(4);
      gl.readPixels(x, canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return out;
    };
    api.render();
    const [r, g, b, a] = pixelAt(PIN);
    const outside = pixelAt({ x: PIN.x + 3 * PIN_HALF, y: PIN.y });
    assert(r > 200 && g < 80 && b < 80 && a > 200, `the pin is drawn under its scene point (pixel ${r}, ${g}, ${b}, ${a})`);
    assert(!(outside[0] > 200 && outside[1] < 80 && outside[2] < 80), 'and not beside it');
  });
}
