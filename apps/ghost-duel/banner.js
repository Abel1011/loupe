// Ghost Duel: the end-of-round banner of one phone.

/**
 * bannerOutcome(phoneId, winners) -> 'win' | 'draw' | 'lose' | null. 'draw' for every phone when
 * two or more phones share the top score; 'win' for the single top scorer; 'lose' for every other
 * phone; null with no phones (no banner).
 */
export function bannerOutcome(phoneId, winners) {
  if (!winners?.length) return null;
  if (winners.length > 1) return 'draw';
  return winners[0] === phoneId ? 'win' : 'lose';
}
