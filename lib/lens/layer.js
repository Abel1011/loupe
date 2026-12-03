// Draws the app's layer over the camera picture in perspective, triangle by
// triangle (a 2D canvas only draws affine transforms).
//
// The layer canvas holds only the scene region in view, at a resolution that
// keeps it sharp: canvas pixel (u, v) is scene point (region.x + u / k, region.y + v / k).
// Each triangle copies only its own part of the layer canvas.

import { layerSourceRect } from '../core/tracking.js';

const GROW_CSS = 0.6; // each triangle is grown this much to hide seams

/**
 * g: the lens canvas context (device pixels). layerCanvas: the drawn layer.
 * region: { x, y, k } from layerRegion. mesh: triangles from adaptiveLayerMesh,
 * mapping scene -> CSS pixels. dpr: device pixels per CSS pixel.
 */
export function drawLayer(g, layerCanvas, region, mesh, dpr) {
  const { x: rx, y: ry, k } = region;
  for (const tri of mesh) {
    const rect = layerSourceRect(tri, region, layerCanvas.width, layerCanvas.height, GROW_CSS);
    if (!rect) continue;
    const { dst, transform } = tri;
    const [a, b, c, d, e, f] = transform;
    const cx = (dst[0].x + dst[1].x + dst[2].x) / 3;
    const cy = (dst[0].y + dst[1].y + dst[2].y) / 3;
    g.save();
    g.beginPath();
    dst.forEach((p, i) => {
      const len = Math.hypot(p.x - cx, p.y - cy) || 1;
      const x = (p.x + ((p.x - cx) / len) * GROW_CSS) * dpr;
      const y = (p.y + ((p.y - cy) / len) * GROW_CSS) * dpr;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.closePath();
    g.clip();
    // Layer pixels -> scene -> CSS -> device pixels.
    g.setTransform(
      (a / k) * dpr, (b / k) * dpr, (c / k) * dpr, (d / k) * dpr,
      (e + a * rx + c * ry) * dpr, (f + b * rx + d * ry) * dpr,
    );
    const { sx, sy, sw, sh } = rect;
    g.drawImage(layerCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
    g.restore();
  }
}
