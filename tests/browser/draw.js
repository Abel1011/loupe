// Browser check for `draw`: with the Simulated_Camera, a drawn Stroke lands
// under the finger. Run through tests/browser.html (see tests/browser-tests.js).

const APP = '/tests/apps/draw-app.js';
// Scene points the finger passes over, away from the scene's edges.
const PATH = [{ x: 600, y: 400 }, { x: 800, y: 460 }, { x: 1000, y: 520 }, { x: 1200, y: 560 }];

export default async function (kit) {
  const { check, assert, until, sleep } = kit;
  const { sim, loupeSim, lens, screenWin, hands } = await kit.startSimulator(APP);

  await check('draw: the lens finds the screen and shows a Draw tool', async () => {
    await until(() => lens.status === 'tracking', 10000, 'tracking');
    await until(() => sim.document.querySelector('.loupe-tool[aria-label="Draw"]'), 5000, 'the Draw tool');
  });

  const board = () => screenWin.loupeScreen.features.draw;
  const strokesNow = () => board().listStrokes();

  await check('draw: a Stroke drawn with one finger lands under the finger', async () => {
    const tool = sim.document.querySelector('.loupe-tool[aria-label="Draw"]');
    tool.click();
    const api = lens.features.draw;
    await until(() => api.isDrawing(), 2000, 'drawing on');
    const before = strokesNow().length;

    // The finger goes along PATH, as the lens shows it right now.
    const css = PATH.map((p) => lens.sceneToCss(p));
    assert(css.every(Boolean), 'the lens has no Homography');
    const dx = css.at(-1).x - css[0].x;
    const dy = css.at(-1).y - css[0].y;
    await hands.drag(css[0], dx, dy, 12);
    await until(() => strokesNow().length === before + 1 && strokesNow().at(-1).done, 5000, 'the Stroke on the screen');

    const stroke = strokesNow().at(-1);
    assert(stroke.color === api.myColor(), `the Stroke is in the phone's colour ${api.myColor()}, got ${stroke.color}`);
    assert(stroke.width === 10, `the Stroke width is the option, got ${stroke.width}`);
    assert(stroke.points.length >= 3, `the Stroke has its points (${stroke.points.length})`);

    // Every point lies on the finger's straight path: the line is where the finger went.
    const first = stroke.points[0];
    const last = stroke.points.at(-1);
    const length = Math.hypot(last.x - first.x, last.y - first.y);
    assert(length > 300, `the Stroke covers the path (${length.toFixed(0)} scene units)`);
    const onScreen = stroke.points.map((p) => lens.sceneToCss(p));
    const off = Math.max(...onScreen.map((p) => {
      // Distance from the finger's line, in CSS px.
      const t = ((p.x - css[0].x) * dx + (p.y - css[0].y) * dy) / (dx * dx + dy * dy);
      const nearest = { x: css[0].x + t * dx, y: css[0].y + t * dy };
      return Math.hypot(p.x - nearest.x, p.y - nearest.y);
    }));
    assert(off <= 1.5, `the Stroke is ${off.toFixed(2)} CSS px from the finger's path`);

    // Under the true camera view: the lens's own mapping agrees with the Simulator's True_Pose.
    await sleep(300);
    const error = loupeSim.trackingError();
    assert(error === null || error < 3, `the lens follows the screen to ${error} px`);
  });

  await check('draw: the screen draws the Stroke on the Board', async () => {
    const canvas = screenWin.loupeScreen.canvas;
    const stroke = strokesNow().at(-1);
    const [, , scale, offsetX, offsetY] = canvas.dataset.scene.split(' ').map(Number);
    const mid = stroke.points[Math.floor(stroke.points.length / 2)];
    const want = [1, 3, 5].map((i) => parseInt(stroke.color.slice(i, i + 2), 16));
    const pixel = () => {
      const { data } = canvas.getContext('2d').getImageData(Math.round(offsetX + scale * mid.x), Math.round(offsetY + scale * mid.y), 1, 1);
      return [data[0], data[1], data[2]];
    };
    await until(() => pixel().every((v, i) => Math.abs(v - want[i]) <= 12), 3000, `the Stroke colour ${stroke.color} on the Board, got ${pixel()}`);
  });

  await check('draw: turning drawing off gives the finger back to the App', async () => {
    sim.document.querySelector('.loupe-tool[aria-label="Draw"]').click();
    await until(() => !lens.features.draw.isDrawing(), 2000, 'drawing off');
    const count = strokesNow().length;
    await hands.drag(lens.sceneToCss(PATH[0]), 60, 20, 6);
    await sleep(300);
    assert(strokesNow().length === count, 'a drag with drawing off made a Stroke');
  });
}
