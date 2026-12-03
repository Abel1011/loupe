// Feature_Logic_Module of `thumb`: pure logic, runs in Node.
import { thumbLayout } from './layout.js';

export { thumbLayout, HOLDING_SIDES, BIG_PX, ARC_PX, TOOL_PX, ringCapacity } from './layout.js';

/** A stored or given Holding_Side as 'left' or 'right'; anything else is null. */
export function parseHoldingSide(value) {
  return value === 'left' || value === 'right' ? value : null;
}

/** The other hand. */
export function otherSide(side) {
  return side === 'left' ? 'right' : 'left';
}

/**
 * The slot placement for the thumb layout: `slotInput` is what the slot
 * manager gives a layout function ({ viewW, viewH, tools, buttons }); the first
 * button of size 'big' (else the first button) is the Big_Button. Returns
 * { tools: [box], buttons: [box] } in the order of the input.
 */
export function placeSlots(slotInput, holdingSide) {
  const { viewW, viewH, tools = [], buttons = [] } = slotInput;
  const bigAt = Math.max(0, buttons.findIndex((b) => b.size === 'big'));
  const order = buttons.map((_, i) => i).filter((i) => i !== bigAt);
  const result = thumbLayout({ viewW, viewH, holdingSide, buttonCount: buttons.length, toolCount: tools.length });
  const boxes = [];
  if (buttons.length) boxes[bigAt] = result.big;
  order.forEach((index, n) => {
    boxes[index] = result.arcs[n];
  });
  return { tools: result.tools, buttons: boxes };
}
