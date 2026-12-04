// Ghost Duel: what a phone shows where a ghost was won.

/**
 * wonGhostMark(award, phoneId, colorOf) -> { kind: '+N' | 'stolen', points, color }. '+N' when
 * this phone won it, 'stolen' otherwise; either way in the winner's Phone_Colour.
 */
export function wonGhostMark(award, phoneId, colorOf) {
  const color = colorOf?.(award.phoneId) ?? '#ffffff';
  return { kind: award.phoneId === phoneId ? '+N' : 'stolen', points: award.points, color };
}

/** The mark's text: "+3", "+1" or "stolen!". */
export const markText = (mark) => (mark.kind === '+N' ? `+${mark.points}` : 'stolen!');
