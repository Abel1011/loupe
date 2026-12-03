// Thumb-reach layout: where the Big_Button, the Arc_Buttons and the Tool_Column
// go for a hand that holds the phone on one side. Pure geometry in CSS px,
// runnable in Node.
//
// thumbLayout({ viewW, viewH, holdingSide, buttonCount, toolCount })
//   -> { big, arcs: [box], tools: [box] }, box = { left, top, width, height }
//
// The first of `buttonCount` buttons is the Big_Button, the others are
// Arc_Buttons. `big` is always returned; with no button it is only a
// reference position and the Tool_Column ignores it.

export const HOLDING_SIDES = Object.freeze(['left', 'right']);

export const BIG_PX = 80;
export const ARC_PX = 56;
export const TOOL_PX = 52;
const MARGIN = 12;
const GAP = 8;
// Distance between rings of Arc_Buttons. Two squares of side ARC_PX whose
// centres are at least ARC_PX * sqrt(2) apart never overlap, and the Big_Button
// and an Arc_Button need (BIG_PX + ARC_PX) / 2 * sqrt(2) = 96.2; 104 keeps both
// with a margin, also between neighbours of one ring (see ringCapacity).
const RING_STEP = 104;

/** Arc_Buttons that fit on ring k (1-based) of the quarter arc: neighbours stay at least 79.2 px apart. */
export const ringCapacity = (k) => 2 * k + 1;

/** The same box mirrored for a hand on the left (`u` is the distance from the holding edge). */
function boxFromEdge(side, viewW, uCentre, cy, size) {
  const centreX = side === 'right' ? viewW - uCentre : uCentre;
  return { left: centreX - size / 2, top: cy - size / 2, width: size, height: size };
}

/**
 * Splits `count` Arc_Buttons over rings 1, 2, ...: ring k takes up to
 * ringCapacity(k) of them. Returns [{ ring, angle }] where the angle is in
 * degrees from 0 (inward, level with the Big_Button) to 90 (straight up).
 */
function arcPositions(count) {
  const out = [];
  let left = count;
  for (let k = 1; left > 0; k++) {
    const here = Math.min(left, ringCapacity(k));
    for (let i = 0; i < here; i++) out.push({ ring: k, angle: here === 1 ? 45 : (i * 90) / (here - 1) });
    left -= here;
  }
  return out;
}

export function thumbLayout({ viewW, viewH, holdingSide = 'right', buttonCount = 0, toolCount = 0 } = {}) {
  if (!Number.isFinite(viewW) || !Number.isFinite(viewH) || viewW <= 0 || viewH <= 0) throw new RangeError('thumbLayout: viewW and viewH must be positive numbers');
  if (!HOLDING_SIDES.includes(holdingSide)) throw new RangeError('thumbLayout: holdingSide must be "left" or "right"');
  const buttons = Math.max(0, Math.floor(buttonCount) || 0);
  const toolTotal = Math.max(0, Math.floor(toolCount) || 0);

  // Big_Button: in the lowest 25% of the height, within 30% of the width from its edge.
  const cy = viewH - MARGIN - BIG_PX / 2;
  const uc = Math.min(Math.max(MARGIN + BIG_PX / 2, 0.12 * viewW), 0.3 * viewW);
  const big = boxFromEdge(holdingSide, viewW, uc, cy, BIG_PX);

  const arcs = arcPositions(Math.max(buttons - 1, 0)).map(({ ring, angle }) => {
    const rad = (angle * Math.PI) / 180;
    const r = ring * RING_STEP;
    return boxFromEdge(holdingSide, viewW, uc + r * Math.cos(rad), cy - r * Math.sin(rad), ARC_PX);
  });

  // Tool_Column: along the Holding_Side edge, ending above the highest button.
  let limit = viewH - MARGIN;
  if (buttons > 0) limit = Math.min(big.top, ...arcs.map((a) => a.top)) - GAP;
  const perColumn = Math.max(1, Math.floor((limit - MARGIN + GAP) / (TOOL_PX + GAP)));
  const tools = [];
  for (let i = 0; i < toolTotal; i++) {
    const column = Math.floor(i / perColumn);
    const uCentre = MARGIN + TOOL_PX / 2 + column * (TOOL_PX + GAP);
    tools.push(boxFromEdge(holdingSide, viewW, uCentre, MARGIN + TOOL_PX / 2 + (i % perColumn) * (TOOL_PX + GAP), TOOL_PX));
  }
  return { big, arcs, tools };
}
