// Ghost Duel: the phone's own texts, in English and Spanish, with an English fallback.
// The screen's texts stay in English.

export const TEXTS = Object.freeze({
  en: Object.freeze({
    shoot: 'SHOOT', joining: 'Joining…', pts: 'pts', startsIn: 'starts in', waiting: 'Waiting for the round…',
    win: 'You win!', lose: 'You lose', draw: 'A draw!', resultsOnScreen: 'results on the screen',
    go: 'GO! Shoot the ghosts', arrowsMode: 'Arrows: hold the phone still, steer with ▲▼◀▶', aimMode: 'Aim: move the phone to aim',
    waitGo: 'Wait for GO!', notOn: 'The round is not on', pointAt: 'Point at the screen to aim', stolen: 'stolen!',
    yourName: 'Your name',
  }),
  es: Object.freeze({
    shoot: 'DISPARA', joining: 'Uniéndose…', pts: 'pts', startsIn: 'empieza en', waiting: 'Esperando la ronda…',
    win: '¡Ganaste!', lose: 'Perdiste', draw: '¡Empate!', resultsOnScreen: 'resultados en la pantalla',
    go: '¡YA! Dispara a los fantasmas', arrowsMode: 'Flechas: deja quieto el celular, mueve con ▲▼◀▶', aimMode: 'Apuntar: mueve el celular para apuntar',
    waitGo: 'Espera el ¡YA!', notOn: 'La ronda no está en juego', pointAt: 'Apunta a la pantalla', stolen: '¡robado!',
    yourName: 'Tu nombre',
  }),
});

/** The text for `key` in `code`, English when the code or the key has none. */
export function text(key, code) {
  return TEXTS[code]?.[key] ?? TEXTS.en[key] ?? key;
}
