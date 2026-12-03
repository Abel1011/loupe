// Browser check for `sharp`, run by tests/browser-tests.js with the kit. With
// the Simulated_Camera, the Sharp_Copy is drawn over the scene area of the
// camera picture. The copy is the scene alone: the Marker_Frame (the strip and
// the Markers along the window edges, outside the scene) is never covered, so a
// Marker's dark border stays visible whether the copy is on or off, and the
// scene area shows the App's green board with the copy on, but only the
// camera's gray board with it off (the Simulated_Camera has no colour).

import { buildWindowFrame } from '/lib/index.js';

const APP = '/tests/apps/sharp-app.js';

export default async function sharpChecks(kit) {
  const { check, assert, until, sleep, frames } = kit;
  const { sim, lens, screenWin } = await kit.startSimulator(APP);
  const scene = { width: 1920, height: 1080 }; // DEFAULT_SCENE, the scene of sharp-app
  const sharp = () => lens.features.sharp;

  // The middle of the left border of each corner Marker, in scene units (the Markers lie outside the scene, in the strip).
  const borderPoints = () => {
    const { size, win, faint } = screenWin.loupeScreen.frame;
    const markers = buildWindowFrame(win, lens.block, size, { faint });
    const corners = [
      markers.reduce((a, m) => (m.x + m.y < a.x + a.y ? m : a)),
      markers.reduce((a, m) => (m.x - m.y > a.x - a.y ? m : a)),
      markers.reduce((a, m) => (m.x + m.y > a.x + a.y ? m : a)),
      markers.reduce((a, m) => (m.y - m.x > a.y - a.x ? m : a)),
    ];
    return corners.map((m) => ({ x: m.x + m.size / 12, y: m.y + m.size / 2 }));
  };

  // The lens pixel at a scene point, as [r, g, b].
  const pixelAt = (p) => {
    const css = lens.sceneToCss(p);
    assert(css, 'the lens has no Homography');
    const dpr = sim.devicePixelRatio || 1;
    const { data } = lens.canvas.getContext('2d').getImageData(Math.round(css.x * dpr), Math.round(css.y * dpr), 1, 1);
    return [data[0], data[1], data[2]];
  };
  const isGreen = ([r, g, b]) => g > 100 && g > r + 40 && g > b + 30;
  // The camera's gray of the board colour (the integer luma the lens uses: 110 for #1f9d55), with a margin for blur.
  const BOARD_GRAY = (0x1f * 77 + 0x9d * 150 + 0x55 * 29) >> 8;
  const isGrayBoard = ([r, g, b]) => Math.abs(r - g) < 6 && Math.abs(g - b) < 6 && Math.abs(g - BOARD_GRAY) < 12;
  const isDark = ([r, g, b]) => r < 90 && g < 90 && b < 90;

  await check('sharp: the screen sends a copy and the lens decodes it', async () => {
    await until(() => lens.status === 'tracking', 10000, 'tracking');
    await until(() => sim.document.querySelector('.loupe-tool[aria-label="Sharp copy"]'), 5000, 'the Sharp copy tool');
    const sent = await until(() => screenWin.loupeScreen.features.sharp.latest(), 8000, 'a copy sent by the screen');
    assert(sent.width === 1600 && sent.height === 900, `the copy is ${sent.width}×${sent.height}`);
    const copy = await until(() => sharp().copy(), 8000, 'the copy on the lens');
    assert(copy.v === sent.v, `the lens shows copy ${copy.v}, the screen sent ${sent.v}`);
  });

  await check('sharp: the copy covers the scene area in perspective and leaves the Markers in the strip alone', async () => {
    sharp().setShown(true);
    await sleep(300);
    await frames(sim);
    const points = borderPoints();
    points.forEach((p, i) => {
      const px = pixelAt(p);
      assert(isDark(px), `corner ${i}: the Marker in the strip stays visible under the copy, got rgb(${px})`);
    });
    // Inside the scene too: the board colour, away from the text lines and the lens ring.
    const inside = pixelAt({ x: scene.width * 0.2, y: scene.height * 0.85 });
    assert(isGreen(inside), `inside the screen area the copy shows, got rgb(${inside})`);
  });

  await check('sharp: with the tool off the Markers are still seen and the scene area shows the gray camera board', async () => {
    sim.document.querySelector('.loupe-tool[aria-label="Sharp copy"]').click();
    assert(!sharp().isShown(), 'the tool turned the copy off');
    await frames(sim);
    const points = borderPoints();
    points.forEach((p, i) => {
      const px = pixelAt(p);
      assert(isDark(px), `corner ${i}: the camera shows the Marker's dark border, got rgb(${px})`);
    });
    // The Simulated_Camera gives gray pictures: the board shows as its gray level (green #1f9d55 is 110),
    // never as green. Only the colour copy makes it green, so this tells the copy off from on.
    const inside = pixelAt({ x: scene.width * 0.2, y: scene.height * 0.85 });
    assert(isGrayBoard(inside), `the scene area shows the camera's gray board, got rgb(${inside})`);
    assert(!isGreen(inside), `with the copy off the board is not green, got rgb(${inside})`);
    sim.document.querySelector('.loupe-tool[aria-label="Sharp copy"]').click();
    assert(sharp().isShown(), 'the tool turned the copy on again');
  });
}
