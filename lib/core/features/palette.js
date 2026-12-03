// Phone_Colour palette: the colour the Screen_Page gives each Phone, shared by
// every Feature that marks a Phone (strokes, wand pointers, answer dots).
// Pure: runs in Node with no browser globals.

export const PHONE_COLORS = Object.freeze([
  '#e6194b', // red
  '#3cb44b', // green
  '#4363d8', // blue
  '#f58231', // orange
  '#911eb4', // purple
  '#42d4f4', // cyan
  '#f032e6', // magenta
  '#ffe119', // yellow
  '#469990', // teal
  '#9a6324', // brown
]);

/**
 * The Phone_Colour for a Phone's index (for example its join order).
 * Indexes past the end of the palette wrap around.
 */
export function phoneColor(index) {
  if (!Number.isInteger(index)) throw new TypeError(`phoneColor: expected an integer index, got ${index}`);
  const n = PHONE_COLORS.length;
  return PHONE_COLORS[((index % n) + n) % n];
}
