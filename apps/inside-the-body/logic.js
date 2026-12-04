// Inside the Body: pure functions, no browser globals, so tests run them in Node.
//
// - which layer a phone shows from its distance to the screen;
// - mirroring a shape to the other side of the body;
// - flattening a shape into polylines and testing a scene point against the parts of a layer;
// - text lookup per language with an English fallback;
// - the screen's record of what each phone looks at.
//
// A shape is { d, w?, deco?, marrow?, axis? }: `d` is a small path program in scene units
// (['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y] ['E',cx,cy,rx,ry,rot] ['R',x,y,w,h,r] ['Z']),
// `w` a stroke width (the shape is a thick line), `deco` thin lines drawn inside it,
// `marrow` the axis line of a long bone and `axis` the direction of a muscle's fibres.

/** The five layers, from the skin inwards. */
export const LAYER_IDS = Object.freeze(['muscles', 'vessels', 'organs', 'nerves', 'bones']);
/** The rail's choices: Auto (by distance) and the five layers. */
export const MODES = Object.freeze(['auto', ...LAYER_IDS]);
/** The scene is 1600 x 900 and the body's midline is x = 800. */
export const MIDLINE = 800;
/** The body's height in scene units, the unit of the phone's distance. */
export const BODY_HEIGHT = 860;
/** At this many body heights or more the phone shows the muscles... */
export const FAR_BODIES = 2.4;
/** ...and each 0.35 body heights closer is one layer deeper (bones from 1.0 body heights). */
export const BODIES_PER_LAYER = 0.35;
/** The time constant of the crossfade between layers, in ms. */
export const DEPTH_TAU_MS = 220;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The layer depth (0 muscles to 4 bones) for a phone `distance` scene units from the screen's
 * plane: 0 at FAR_BODIES body heights or more, 4 at 1 body height or less. Null when the
 * distance is not a finite number.
 */
export function depthFromDistance(distance, bodyHeight = BODY_HEIGHT) {
  if (!Number.isFinite(distance) || !(bodyHeight > 0)) return null;
  const bodies = Math.abs(distance) / bodyHeight;
  return clamp((FAR_BODIES - bodies) / BODIES_PER_LAYER, 0, LAYER_IDS.length - 1);
}

/** The index of the layer shown (and aimed at) for a depth: the nearest whole layer. */
export function layerIndex(depth) {
  if (!Number.isFinite(depth)) return 0;
  return Math.round(clamp(depth, 0, LAYER_IDS.length - 1));
}

/** The depth the phone heads for: the chosen layer, or the distance's depth in Auto (null: stay). */
export function targetDepth(mode, distance) {
  const i = LAYER_IDS.indexOf(mode);
  if (i >= 0) return i;
  return depthFromDistance(distance);
}

/** One step of the smooth crossfade: `depth` moves towards `target` over `dtMs`. */
export function approachDepth(depth, target, dtMs) {
  if (target === null || !Number.isFinite(target)) return depth;
  const k = 1 - Math.exp(-clamp(dtMs, 0, 1000) / DEPTH_TAU_MS);
  return depth + (target - depth) * k;
}

// ---- mirroring ----------------------------------------------------------------

/** The mirror image of a scene x across the body's midline. */
export const mirrorX = (x) => 2 * MIDLINE - x;

/** One path command mirrored across the midline. */
export function mirrorCommand(c) {
  switch (c[0]) {
    case 'M': case 'L': return [c[0], mirrorX(c[1]), c[2]];
    case 'C': return ['C', mirrorX(c[1]), c[2], mirrorX(c[3]), c[4], mirrorX(c[5]), c[6]];
    case 'E': return ['E', mirrorX(c[1]), c[2], c[3], c[4], -(c[5] || 0)];
    case 'R': return ['R', mirrorX(c[1]) - c[3], c[2], c[3], c[4], c[5]];
    default: return c;
  }
}

/** A shape mirrored across the midline (the paired part on the other side of the body). */
export function mirrorShape(s) {
  const out = { ...s, d: s.d.map(mirrorCommand) };
  if (s.deco) out.deco = s.deco.map((d) => d.map(mirrorCommand));
  if (s.marrow) out.marrow = [mirrorX(s.marrow[0]), s.marrow[1], mirrorX(s.marrow[2]), s.marrow[3]];
  if (s.axis != null) out.axis = Math.PI - s.axis;
  return out;
}

// ---- flattening and hit testing -------------------------------------------------

const CURVE_STEPS = 10;
const ELLIPSE_STEPS = 24;

/** A path program as polylines [{ points: [[x, y], ...], closed }], curves sampled. */
export function flatten(d) {
  const lines = [];
  let cur = null;
  const start = (x, y) => { cur = { points: [[x, y]], closed: false }; lines.push(cur); };
  for (const c of d) {
    if (c[0] === 'M') start(c[1], c[2]);
    else if (c[0] === 'L') { if (!cur) start(c[1], c[2]); else cur.points.push([c[1], c[2]]); }
    else if (c[0] === 'C') {
      if (!cur) start(c[1], c[2]);
      const [x0, y0] = cur.points[cur.points.length - 1];
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS, u = 1 - t;
        const a = u * u * u, b = 3 * u * u * t, e = 3 * u * t * t, f = t * t * t;
        cur.points.push([a * x0 + b * c[1] + e * c[3] + f * c[5], a * y0 + b * c[2] + e * c[4] + f * c[6]]);
      }
    } else if (c[0] === 'E') {
      const [, cx, cy, rx, ry, rot = 0] = c;
      const cos = Math.cos(rot), sin = Math.sin(rot), pts = [];
      for (let i = 0; i < ELLIPSE_STEPS; i++) {
        const t = (i / ELLIPSE_STEPS) * Math.PI * 2, ex = rx * Math.cos(t), ey = ry * Math.sin(t);
        pts.push([cx + ex * cos - ey * sin, cy + ex * sin + ey * cos]);
      }
      lines.push({ points: pts, closed: true });
      cur = null;
    } else if (c[0] === 'R') {
      const [, x, y, w, h] = c;
      lines.push({ points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true });
      cur = null;
    } else if (c[0] === 'Z' && cur) { cur.closed = true; cur = null; }
  }
  return lines;
}

/** The bounding box { x0, y0, x1, y1 } of a list of polylines. */
export function boundsOf(lines) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { points } of lines) for (const [x, y] of points) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The distance from (x, y) to the nearest edge of the polylines (closed ones include their closing edge). */
export function edgeDistance(lines, x, y) {
  let best = Infinity;
  for (const { points, closed } of lines) {
    const n = points.length;
    if (n === 1) best = Math.min(best, Math.hypot(x - points[0][0], y - points[0][1]));
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const a = points[i], b = points[(i + 1) % n];
      best = Math.min(best, segmentDistance(x, y, a[0], a[1], b[0], b[1]));
    }
  }
  return best;
}

/** Even-odd point-in-polygon over every polyline, each one closed. */
export function insideFill(lines, x, y) {
  let inside = false;
  for (const { points } of lines) {
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i], [xj, yj] = points[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

const flatCache = new WeakMap();
/** The polylines and bounds of a shape, computed once per shape object. */
export function flatShape(shape) {
  let f = flatCache.get(shape);
  if (!f) {
    const lines = flatten(shape.d);
    f = { lines, bounds: boundsOf(lines) };
    flatCache.set(shape, f);
  }
  return f;
}

/** The reach of a thick line's hit area beyond its centre line: half the width plus 4. */
export const strokeReach = (shape, tol = 0) => shape.w / 2 + 4 + tol;

/** True when the scene point (x, y) is on the shape, within `tol` scene units of its edge. */
export function shapeContains(shape, x, y, tol = 0) {
  const { lines, bounds } = flatShape(shape);
  const reach = shape.w ? strokeReach(shape, tol) : tol;
  if (x < bounds.x0 - reach || x > bounds.x1 + reach || y < bounds.y0 - reach || y > bounds.y1 + reach) return false;
  if (shape.w) return edgeDistance(lines, x, y) <= reach;
  if (insideFill(lines, x, y)) return true;
  return tol > 0 && edgeDistance(lines, x, y) <= tol;
}

/** True when the point is on any shape of the part. */
export const partContains = (part, x, y, tol = 0) => part.shapes.some((s) => shapeContains(s, x, y, tol));

/**
 * The part of `parts` under the scene point (x, y), or null. Parts are in drawing order,
 * so the last one that contains the point is the one in front. A part right under the point
 * wins over one that only reaches it with the tolerance `tol`, so a thin line drawn over a
 * part (a rib over the sternum) does not hide it.
 */
export function hitPart(parts, x, y, tol = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  for (let i = parts.length - 1; i >= 0; i--) if (partContains(parts[i], x, y)) return parts[i];
  if (tol > 0) for (let i = parts.length - 1; i >= 0; i--) if (partContains(parts[i], x, y, tol)) return parts[i];
  return null;
}

/** The bounds of a whole part, over all its shapes. */
export function partBounds(part) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of part.shapes) {
    const b = flatShape(s).bounds, r = s.w ? s.w / 2 : 0;
    x0 = Math.min(x0, b.x0 - r); y0 = Math.min(y0, b.y0 - r); x1 = Math.max(x1, b.x1 + r); y1 = Math.max(y1, b.y1 + r);
  }
  return { x0, y0, x1, y1 };
}

// ---- texts ------------------------------------------------------------------------

/** The language read: `code` when the table has it, else English. */
export const pickLanguage = (table, code) => (table && Object.hasOwn(table, code) ? code : 'en');

/** A text of a per-language table: table[code][key], else the English one, else null. */
export function textFor(table, code, key) {
  const own = table?.[code]?.[key];
  if (own != null && own !== '') return own;
  return table?.en?.[key] ?? null;
}

/** A part's { name, fact } in a language, English when that language lacks it; null for an unknown id. */
export function partText(parts, id, code) {
  const entry = parts?.[id];
  if (!entry || !entry.en) return null;
  const own = Object.hasOwn(entry, code) ? entry[code] : null;
  const [name, fact] = own && own[0] && own[1] ? own : entry.en;
  return { name, fact };
}

// ---- messages and the screen's record ----------------------------------------------

/** The message a phone sends when its shown layer or its chosen part changes. */
export const viewMessage = (layer, part) => ({ type: 'view', layer, part: part ?? null });

/** A valid view message from a phone, as { layer, part }, or null. */
export function parseView(body, partIds) {
  if (!body || body.type !== 'view' || !LAYER_IDS.includes(body.layer)) return null;
  const part = body.part ?? null;
  if (part !== null && (typeof part !== 'string' || (partIds && !partIds.has(part)))) return null;
  return { layer: body.layer, part };
}

/** How many phones look at each layer: { muscles: n, ... } over a Map of phoneId -> { layer }. */
export function layerCounts(viewers) {
  const counts = Object.fromEntries(LAYER_IDS.map((id) => [id, 0]));
  for (const v of viewers.values()) counts[v.layer]++;
  return counts;
}
