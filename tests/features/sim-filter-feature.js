// The sim-filter Feature: a test Simulator Feature for the tests of the
// Simulator hooks (frame filter, control slot, True_Pose, Sensor_Source).
//
// Give it to startSimulator as the module for `realistic-camera`:
//
//   const block = blockIndexForScreen(screenNumber);       // the screen's Marker block
//   const feature = createSimFilterFeature({ block });
//   const sim = await startSimulator({ ..., importFeature: async () => feature });
//   await sim.setRealistic(true);
//   feature.runs[0].context      // the Simulator Feature_Context it was given
//   feature.runs[0].frames       // { index, truePose, view } of every filtered frame
//   feature.runs[0].inputs       // values the person set on its controls
//
// What it does in start(context, options):
// - records the Feature_Context and the options;
// - adds a frame filter that replaces each frame with the Marker scene of
//   `block` seen through that frame's True_Pose (the scene Homography), so the
//   lens can only track the screen when the filter ran before the analysis.
//   Without `block` the filter records the frame and leaves it unchanged;
// - adds a slider and a checkbox to the control slot;
// - returns { api, stop }; stop() removes the filter and the controls.
//
// The Feature is silent and starts no timer.

import { renderMarkerScene, renderFrame } from '../../lib/index.js';

/** The controls the Feature adds to the Simulator's control slot. */
export const SLIDER = Object.freeze({ label: 'Test blur', min: 0, max: 2, step: 0.1, value: 1 });
export const CHECKBOX = Object.freeze({ label: 'Test noise', checked: false });

/**
 * createSimFilterFeature({ block, sceneW, sceneH }) -> feature
 *   block           the Marker block drawn in each frame (null: leave frames unchanged)
 *   sceneW, sceneH  the App's scene size (default 1920 x 1080)
 * feature: { start(context, options), runs, live }
 *   runs  one record per start: { context, options, frames, inputs, stopped }
 *   live  { filters, controls } still added
 */
export function createSimFilterFeature({ block = null, sceneW = 1920, sceneH = 1080 } = {}) {
  const live = { filters: 0, controls: 0 };
  const runs = [];
  let scene = null;

  function start(context, options = {}) {
    const run = { context, options, frames: [], inputs: [], stopped: false };
    runs.push(run);
    const undo = [];

    if (block !== null) scene ??= renderMarkerScene(sceneW, sceneH, block);
    const removeFilter = context.addFrameFilter(({ gray, width, height, index, view, truePose }) => {
      run.frames.push({ index, view, truePose, length: gray.length });
      if (!scene || !truePose?.H) return undefined;
      return renderFrame({ scenePixels: scene.pixels, sceneW, sceneH, H: truePose.H, width, height, outside: 70, samples: 2 }).gray;
    });
    live.filters++;
    undo.push(() => {
      removeFilter();
      live.filters--;
    });

    for (const spec of [
      { ...SLIDER, onInput: (value) => run.inputs.push({ label: SLIDER.label, value }) },
      { ...CHECKBOX, onChange: (value) => run.inputs.push({ label: CHECKBOX.label, value }) },
    ]) {
      const remove = context.controlSlot(spec);
      live.controls++;
      undo.push(() => {
        remove();
        live.controls--;
      });
    }

    const stop = () => {
      if (run.stopped) return;
      run.stopped = true;
      for (const fn of undo.reverse()) fn();
    };
    return { api: Object.freeze({ state: 'on', run }), stop };
  }

  return { start, runs, live };
}
