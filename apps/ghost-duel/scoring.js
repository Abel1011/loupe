// Ghost Duel: scores and counters. Board: Map<phoneId, { score, hits, shots }>. Every function
// returns a new Map. `hits` counts the ghosts a phone won, so hits <= shots always holds: a ghost
// is awarded only to a shot that was counted.

export function createBoard() {
  return new Map();
}

/** Adds an entry 0/0/0 for a phone it does not know. */
export function ensurePhone(board, phoneId) {
  if (board.has(phoneId)) return board;
  return new Map(board).set(phoneId, { score: 0, hits: 0, shots: 0 });
}

/** Counts an accepted shot (shots + 1). */
export function recordShot(board, phoneId) {
  const entry = board.get(phoneId);
  if (!entry) return board;
  return new Map(board).set(phoneId, { ...entry, shots: entry.shots + 1 });
}

/** A ghost won: its points to the winner's score and one more ghost to its hits; no one else changes. */
export function applyAward(board, phoneId, points) {
  const entry = board.get(phoneId);
  if (!entry || entry.hits >= entry.shots) return board;
  return new Map(board).set(phoneId, { ...entry, score: entry.score + points, hits: entry.hits + 1 });
}

/** Every entry back to 0/0/0, same phone ids. */
export function resetBoard(board) {
  return new Map([...board.keys()].map((id) => [id, { score: 0, hits: 0, shots: 0 }]));
}

/** Removes a phone's entry (Requirement 10.3). */
export function removePhone(board, phoneId) {
  if (!board.has(phoneId)) return board;
  const next = new Map(board);
  next.delete(phoneId);
  return next;
}

export function totalScore(board) {
  let sum = 0;
  for (const { score } of board.values()) sum += score;
  return sum;
}
