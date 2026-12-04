// `faint-markers`: the screen draws the Markers in two App colours with low
// contrast instead of black and white, and the phones look for them with the
// Detector options for Faint_Markers (Req 15.8 to 15.10, 15.13).
//
// Options (both or neither): { dark, light } as '#rgb', '#rrggbb' or
// 'rgb(r, g, b)'. Without them the colours come from the App's
// `screen.background`: a dark background is the dark colour and the light one
// is 36 levels above it (a light background is the light colour, 36 levels
// below for the dark one), so the Markers blend into the App. Dark backgrounds
// give the longest range. A pair below 32 gray levels is rejected with an
// error naming both colours and the measured Faint_Contrast, on the screen and
// on the lens.
//
// The Feature sends no messages.
//
// Feature_Api:
//   screen: { dark, light, contrast }                    the colours drawn
//   lens:   { dark, light, contrast, detectorOptions }   the colours checked and the Detector options set

import { faintColors, faintDetectorOptions } from '../../core/features/faint-markers/index.js';

export function start(ctx, options = {}) {
  const colors = faintColors(options, ctx.look?.background); // throws before anything changes
  return ctx.page === 'screen' ? startScreen(ctx, colors) : startLens(ctx, colors);
}

function startScreen(ctx, { dark, light, contrast }) {
  const before = ctx.markerFrame.getColors();
  const wasFaint = ctx.markerFrame.isFaint();
  ctx.markerFrame.setColors(dark, light);
  // The light colour is also the colour of the strip along the window edges that holds the Markers.
  // Faint Markers need more light margin around them, so the strip gets deeper.
  ctx.markerFrame.setFaint(true);
  return {
    api: Object.freeze({ dark, light, contrast }),
    stop() {
      ctx.markerFrame.setColors(before.dark, before.light);
      ctx.markerFrame.setFaint(wasFaint);
    },
  };
}

function startLens(ctx, { dark, light, contrast }) {
  const detectorOptions = Object.freeze(faintDetectorOptions());
  ctx.detectorOptions.set(detectorOptions);
  return {
    api: Object.freeze({ dark, light, contrast, detectorOptions }),
    stop() {
      ctx.detectorOptions.set(null);
    },
  };
}
