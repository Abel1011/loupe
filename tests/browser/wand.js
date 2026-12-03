// Browser checks for the `wand` Feature, run by tests/browser-tests.js with the
// kit. With the Simulated_Camera, the Touchpad turns on once the camera has
// lost the screen for a second, and stays on after the screen is back until
// the pad tool turns it off.

export default async function wandChecks(kit) {
  const { check, assert, until, sleep, frames } = kit;
  const { sim, loupeSim, lens } = await kit.startSimulator('/tests/apps/wand-app.js');
  const wand = lens.features.wand;
  const tool = (label) => lens.canvas.parentElement.querySelector(`.loupe-tool[aria-label="${label}"]`);
  const home = loupeSim.getView();

  await check('wand: the Feature starts with its wand and pad tools', async () => {
    await until(() => lens.status === 'tracking', 10000, 'the lens to track the screen');
    assert(lens.results.some((r) => r.name === 'wand' && r.ok), 'wand started without an error');
    assert(tool('Wand') && tool('Pad'), 'the Wand and Pad tools are on the page');
    tool('Wand').click();
    assert(wand.wandOn(), 'the wand is on');
    await frames(sim);
    assert(wand.pointer(), 'the wand points at the screen');
    assert(!wand.padOn(), 'the Touchpad is off while the camera sees the screen');
  });

  await check('wand: the Touchpad turns on after the camera loses the screen and stays on until turned off', async () => {
    loupeSim.setView({ ...home, x: home.x + 3 });
    await until(() => lens.status === 'tracking-lost', 5000, 'the camera to lose the screen');
    const lostAt = performance.now();
    await until(() => wand.padOn(), 4000, 'the Touchpad to turn on');
    const waited = performance.now() - lostAt;
    assert(waited >= 800, `the Touchpad turned on ${Math.round(waited)} ms after the loss, before one second`);
    assert(tool('Pad').getAttribute('aria-pressed') === 'true', 'the pad tool shows it is on');

    loupeSim.setView(home);
    await until(() => lens.status === 'tracking', 5000, 'the camera to see the screen again');
    await sleep(1200);
    await frames(sim);
    assert(wand.padOn(), 'the Touchpad stays on when tracking returns');

    tool('Pad').click();
    await frames(sim);
    assert(!wand.padOn(), 'the pad tool turns the Touchpad off');
    tool('Wand').click();
  });
}
