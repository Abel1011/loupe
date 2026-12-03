// Draws the app's layer over the camera picture in perspective, triangle by
// triangle (a 2D canvas only draws affine transforms).
//
// The layer canvas holds only the scene region in view, at a resolution that
// keeps it sharp: canvas pixel (u, v) is scene point (region.x + u / k, region.y + v / k).

/**
 * g: the lens canvas context (device pixels). layerCanvas: the drawn layer.
 * region: { x, y, k } from layerRegion. mesh: triangles from adaptiveLayerMesh,
 * mapping scene -> CSS pixels. dpr: device pixels per CSS pixel.
 */
export function drawLayer(g, layerCanvas, region, mesh, dpr) {
  const { x: rx, y: ry, k } = region;
  for (const { dst, transform } of mesh) {
    const [a, b, c, d, e, f] = transform;
    // Grow each triangle a little so neighbouring triangles leave no seams.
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
    // Layer pixels -> scene -> CSS -> device pixels.
    g.setTransform(
      (a / k) * dpr, (b / k) * dpr, (c / k) * dpr, (d / k) * dpr,
      (e + a * rx + c * ry) * dpr, (f + b * rx + d * ry) * dpr,
    );
    g.drawImage(layerCanvas, 0, 0);
    g.restore();
  }
}
