// Browser checks for the `zoom` Feature, run by tests/browser-tests.js with the
// kit. With the Simulated_Camera the App's layer stays glued to the screen at a
// Zoom_Factor of 6 and while the view is frozen.

export default async function zoomChecks(kit) {
  const { check, assert, until, sleep, frames } = kit;
  const { sim, loupeSim, lens } = await kit.startSimulator('/tests/apps/zoom-app.js');
  const zoom = lens.features.zoom;
  const scene = { width: 1920, height: 1080 }; // DEFAULT_SCENE, the scene of zoom-app
  const points = [
    { x: scene.width / 2, y: scene.height / 2 },
    { x: scene.width * 0.3, y: scene.height * 0.4 },
    { x: scene.width * 0.65, y: scene.height * 0.6 },
  ];
  const settle = async () => {
    await until(() => lens.status === 'tracking', 10000, 'the lens to track the screen');
    await sleep(500);
    await frames(sim);
  };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  await check('zoom: the Feature starts and adds its two tools', async () => {
    await settle();
    assert(zoom && zoom.state === 'on', 'the zoom Feature is on');
    assert(lens.canvas.parentElement.querySelectorAll('.loupe-tool').length === 2, 'the freeze and zoom tools are on the page');
    assert(lens.results.some((r) => r.name === 'zoom' && r.ok), 'zoom started without an error');
  });

  await check('zoom: at a Zoom_Factor of 6 the layer stays glued to the magnified picture and touches map back', async () => {
    zoom.setZoom(1);
    await settle();
    const box = lens.canvas.getBoundingClientRect();
    const centre = { x: box.width / 2, y: box.height / 2 };
    const base = points.map((p) => lens.sceneToCss(p));
    assert(base.every(Boolean), 'the screen is in view at zoom 1');
    assert(zoom.setZoom(6) === 6, 'the Zoom_Factor is 6');
    // The lens applies the zoom to the picture, the layer and the touches in
    // its next frame: read the layer only once a frame has been drawn.
    await frames(sim);
    points.forEach((p, i) => {
      const expected = { x: centre.x + 6 * (base[i].x - centre.x), y: centre.y + 6 * (base[i].y - centre.y) };
      const got = lens.sceneToCss(p);
      assert(got && dist(got, expected) <= 3, `point ${i} is ${got ? dist(got, expected).toFixed(1) : 'lost'} px from the magnified picture`);
      const back = lens.cssToScene(got);
      assert(back && dist(back, p) <= 1, `a touch on point ${i} lands ${back ? dist(back, p).toFixed(2) : '?'} scene px away`);
    });
    zoom.setZoom(1);
  });

  await check('zoom: a frozen view keeps the layer in place while the camera moves', async () => {
    zoom.setZoom(1);
    await settle();
    const before = points.map((p) => lens.sceneToCss(p));
    zoom.setFrozen(true);
    assert(zoom.frozen(), 'the view froze');
    loupeSim.setView({ ...loupeSim.getView(), x: loupeSim.getView().x + 0.4 });
    await sleep(800);
    await frames(sim); // the lens has drawn frames of the moved camera
    points.forEach((p, i) => {
      const now = lens.sceneToCss(p);
      assert(now && dist(now, before[i]) <= 1, `frozen point ${i} moved ${now ? dist(now, before[i]).toFixed(1) : 'away'} px`);
    });
    zoom.setFrozen(false);
    loupeSim.setView({ ...loupeSim.getView(), x: loupeSim.getView().x - 0.4 });
  });
}
