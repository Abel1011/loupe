// Ghost Duel: the end-of-round summary drawn on the results card.

/** A whole-number percentage of hits over shots, or the en dash `–` when there are no shots. */
export function accuracy(hits, shots) {
  if (!(shots > 0)) return '–';
  return `${Math.round((100 * hits) / shots)}%`;
}

/**
 * resultsSummary(rows, winners) -> { title, winnerColor, rows }. title: "<name> wins!" for one
 * winner, "A draw!" for two or more, "Round over" when there are none (an empty room). Each row:
 * { name, color, ghosts, accuracy, score }, in the order of `rows`.
 */
export function resultsSummary(rows, winners) {
  let title = 'Round over';
  let winnerColor = null;
  if (winners.length === 1) {
    const row = rows.find((r) => r.phoneId === winners[0]);
    title = `${row?.name ?? 'Player'} wins!`;
    winnerColor = row?.color ?? null;
  } else if (winners.length > 1) {
    title = 'A draw!';
  }
  return {
    title,
    winnerColor,
    rows: rows.map((r) => ({ name: r.name, color: r.color, ghosts: r.hits, accuracy: accuracy(r.hits, r.shots), score: r.score })),
  };
}
