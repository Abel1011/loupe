// Scene layout: fit the scene into a display, keeping its aspect ratio.

/** Returns { scale, offsetX, offsetY } to letterbox a sceneW x sceneH scene, centred. */
export function fitScene(sceneW, sceneH, displayW, displayH) {
  const scale = Math.min(displayW / sceneW, displayH / sceneH);
  return {
    scale,
    offsetX: (displayW - sceneW * scale) / 2,
    offsetY: (displayH - sceneH * scale) / 2,
  };
}
