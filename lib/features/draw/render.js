// Drawing of one Stroke on a 2D canvas context, shared by the screen (scene
// units) and the lens (CSS pixels).

/** Draws `points` ([{ x, y }]) as a round-capped line, or a dot for one point. */
export function drawStroke(g, points, color, lineWidth) {
  if (!points.length) return;
  g.save?.();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = lineWidth;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (points.length === 1) {
    g.beginPath();
    g.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2);
    g.fill();
  } else {
    g.beginPath();
    g.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) g.lineTo(points[i].x, points[i].y);
    g.stroke();
  }
  g.restore?.();
}
