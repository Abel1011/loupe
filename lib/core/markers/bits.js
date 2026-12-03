// Bit helpers for 4x4 marker codes.
//
// A code is a 16-bit integer. Bit i (0..15) is the cell at row floor(i / 4),
// column i % 4, stored at bit position 15 - i, so the top-left cell is the most
// significant bit. A 1 bit is a black cell.

export const MARKER_BITS = 16;

/** Minimum number of differing bits between any two codes in any rotation. */
export const MIN_DISTANCE = 4;

/** Cell value (0 or 1) at row r, column c. */
export function bitAt(code, r, c) {
  return (code >> (15 - (r * 4 + c))) & 1;
}

/** Rotates the 4x4 grid of a code clockwise by `quarterTurns` quarter turns. */
export function rotate4x4(code, quarterTurns) {
  let out = code & 0xffff;
  const turns = ((quarterTurns % 4) + 4) % 4;
  for (let t = 0; t < turns; t++) {
    let next = 0;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        // Clockwise: new[r][c] = old[3 - c][r].
        if (bitAt(out, 3 - c, r)) next |= 1 << (15 - (r * 4 + c));
      }
    }
    out = next;
  }
  return out;
}

/** Number of differing bits between two codes. */
export function hamming(a, b) {
  let x = (a ^ b) & 0xffff;
  let n = 0;
  while (x) {
    x &= x - 1;
    n++;
  }
  return n;
}

/** A code as a 4x4 array of rows of 0/1. */
export function bitsToGrid(code) {
  return Array.from({ length: 4 }, (_, r) => Array.from({ length: 4 }, (_, c) => bitAt(code, r, c)));
}

/** A 4x4 array of rows of 0/1 (or booleans) as a code. */
export function gridToBits(grid) {
  let code = 0;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (grid[r][c]) code |= 1 << (15 - (r * 4 + c));
  return code;
}
