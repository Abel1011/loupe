// Ghost Duel: the scoreboard rows the top bar and the results card draw.

/** The longest name kept, in characters. */
export const NAME_MAX = 16;

/** The typed name (trimmed, at most NAME_MAX characters), or `Player N` when none was sent. */
export function playerName(names, phoneId, number) {
  const typed = String(names?.get?.(phoneId) ?? '').trim().slice(0, NAME_MAX);
  return typed || `Player ${number}`;
}

/** The lowest phone number (1, 2, ...) that no phone in `numbers` uses. */
export function freeNumber(numbers) {
  const used = new Set(numbers.values());
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/**
 * scoreboardRows(board, names, numbers, colorOf) -> [{ phoneId, name, number, color, score, hits, shots }],
 * one per phone, highest score first (the phone number breaks a tie). `color` is the Phone_Colour.
 */
export function scoreboardRows(board, names, numbers, colorOf) {
  const rows = [];
  for (const [phoneId, entry] of board) {
    const number = numbers.get(phoneId) ?? 0;
    rows.push({ phoneId, name: playerName(names, phoneId, number), number, color: colorOf?.(phoneId) ?? '#ffffff', ...entry });
  }
  return rows.sort((a, b) => b.score - a.score || a.number - b.number);
}
