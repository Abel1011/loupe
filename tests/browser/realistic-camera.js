// Browser checks for `realistic-camera`, run by tests/browser-tests.js with the
// kit. With the `realistic` URL parameter the Simulated_Camera frames get blur,
// noise and vignette and the lens still tracks the real Screen_Page.

export default async function realisticCameraChecks(kit) {
  const { check, assert, until, sleep } = kit;
  const { loupeSim, lens, sim } = await kit.startSimulator('/tests/apps/counter-app.js', { realistic: '' });

  await check('realistic-camera: the `realistic` parameter turns the effects on and shows the controls', async () => {
    const seen = () => `realistic=${loupeSim.realistic}, features=[${Object.keys(loupeSim.features)}], results=${JSON.stringify(loupeSim.results)}, filters=${loupeSim.camera.filterCount}`;
    // The Feature is imported dynamically: wait for it to start before reading.
    await until(() => loupeSim.results.some((r) => r.name === 'realistic-camera'), 10000, `the realistic-camera Feature to start (${seen()})`);
    assert(loupeSim.realistic === true, `the Realistic_Camera is on (${seen()})`);
    assert(loupeSim.features['realistic-camera']?.state === 'on', `the Feature is on (${seen()})`);
    assert(loupeSim.results.some((r) => r.name === 'realistic-camera' && r.ok), `it started without an error (${seen()})`);
    assert(loupeSim.camera.filterCount === 1, `one frame filter is added (${seen()})`);
    await kit.frames(sim, 3);
    await until(() => lens.status === 'tracking', 10000, 'the lens to track the screen through the filter');
  });

  await check('realistic-camera: the lens tracks the real screen within 1.5 px RMS', async () => {
    await sleep(1500);
    const error = await until(() => loupeSim.trackingError(), 5000, 'a Tracking_Error');
    assert(error <= 1.5, `Tracking_Error ${error.toFixed(2)} px`);
  });

  await check('realistic-camera: turning it off removes the filter', async () => {
    await loupeSim.setRealistic(false);
    assert(loupeSim.camera.filterCount === 0, 'the filter is gone');
    await until(() => lens.status === 'tracking', 10000, 'the lens to track again');
  });
}
