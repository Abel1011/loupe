// Draws the app's layer (an offscreen scene canvas) over the camera picture
// in perspective, triangle by triangle, because a 2D canvas only draws affine
// transforms.

import { layerMesh } from '../core/tracking.js';

/**
 * g: the lens canvas context (identity transform, device pixels).
 * sceneCanvas: the layer drawn in scene units times `k` pixels per unit.
 * Hcss: scene -> CSS pixels. dpr: device pixels per CSS pixel.
 */
export function drawLayer(g, sceneCanvas, k, Hcss, sceneW, sceneH, dpr, cells = 12) {
  const mesh = layerMesh(Hcss, sceneW, sceneH, cells);
  for (const { dst, transform } of mesh) {
    const [a, b, c, d, e, f] = transform;
    // Grow the triangle a little so neighbouring triangles leave no seams.
    const cx = (dst[0].x + dst[1].x + dst[2].x) / 3;
    const cy = (dst[0].y + dst[1].y + dst[2].y) / 3;
    g.save();
    g.beginPath();
    dst.forEach((p, i) => {
      const len = Math.hypot(p.x - cx, p.y - cy) || 1;
      const x = (p.x + ((p.x - cx) / len) * 0.6) * dpr;
      const y = (p.y + ((p.y - cy) / len) * 0.6) * dpr;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.closePath();
    g.clip();
    g.setTransform((a / k) * dpr, (b / k) * dpr, (c / k) * dpr, (d / k) * dpr, e * dpr, f * dpr);
    g.drawImage(sceneCanvas, 0, 0);
    g.restore();
  }
}
