// thumb: thumb-reach controls (Requirement 11).
//
// Takes over the placement of the Lens_Page's tools and buttons: the first big
// button sits near the holding thumb, the other buttons on an arc around it,
// and the Tool_Column runs along the same edge above the arc. A "Switch hand"
// tool mirrors everything and the choice is kept in localStorage. The slot
// manager places the controls again on every resize and every added or
// removed control, so a layout follows the view within one animation frame.
//
// The App adds the Big_Button and Arc_Buttons with `api.buttonSlot` (or the
// Feature_Api's `buttonSlot`): `{ label, size: 'big' | 'small', onPress, onRelease }`.
//
// Options: { holdingSide: 'left' | 'right' } the side used when none is stored (default right),
//          { look: { accent, accentText, background, text, border, font, labelFont, radius, shadow } }
//          the look of every control on the Lens_Page (CSS strings, see CONTROL_LOOK in lib/ui/slots.js).
// Feature_Api: { state, holdingSide(), setHoldingSide(side), buttonSlot(spec) }

import { parseHoldingSide, otherSide, placeSlots } from '../../core/features/thumb/index.js';
import { applyControlLook } from '../../ui/slots.js';

/** localStorage key of the remembered Holding_Side. */
const STORAGE_KEY = 'loupe:thumb:side';

// The page's window first; reading localStorage itself can throw when blocked.
function storageOf(ctx) {
  try {
    return ctx.window?.localStorage ?? globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStored(ctx) {
  try {
    return parseHoldingSide(storageOf(ctx)?.getItem(STORAGE_KEY));
  } catch {
    return null; // storage blocked
  }
}

function writeStored(ctx, side) {
  try {
    storageOf(ctx)?.setItem(STORAGE_KEY, side);
  } catch {
    // storage blocked: the choice lasts until the page closes
  }
}

export function start(ctx, options = {}) {
  if (options.holdingSide !== undefined && parseHoldingSide(options.holdingSide) === null) {
    throw new TypeError('thumb: option holdingSide must be "left" or "right"');
  }
  // Set on the page root so the permission buttons follow too; a wrong key throws here, before any control exists.
  const undoLook = options.look !== undefined && ctx.root ? applyControlLook(ctx.root, options.look) : () => {};
  let side = readStored(ctx) ?? options.holdingSide ?? 'right';
  let stopped = false;

  const layout = (input) => placeSlots(input, side);
  let clearLayout = () => {};

  const toolLabel = () => `Switch hand (now ${side})`;
  const toolShort = () => (side === 'right' ? 'Right' : 'Left');
  const tool = ctx.toolSlot({
    label: toolLabel(),
    icon: '✋',
    short: toolShort(),
    onPress: () => setHoldingSide(otherSide(side)),
  });
  try {
    clearLayout = ctx.slots.setLayout(layout);
  } catch (error) {
    tool();
    undoLook();
    throw error;
  }

  function setHoldingSide(next) {
    const value = parseHoldingSide(next);
    if (value === null) throw new TypeError('thumb: holdingSide must be "left" or "right"');
    if (stopped || value === side) return;
    side = value;
    writeStored(ctx, side);
    tool.update({ label: toolLabel(), short: toolShort() });
    clearLayout = ctx.slots.setLayout(layout); // same function: places everything again
  }

  const api = Object.freeze({
    state: 'on',
    holdingSide: () => side,
    setHoldingSide,
    buttonSlot: (spec) => ctx.buttonSlot(spec),
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      clearLayout();
      tool();
      undoLook();
    },
  };
}
