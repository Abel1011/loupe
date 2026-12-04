// Museum Lens: the pure rules of the app. No browser globals, no imports.
// Cards per language, which objects fade, who holds what, the khipu knots and
// the layout numbers. app.js draws; this file decides.

export const OBJECT_IDS = Object.freeze(['amphora', 'rosetta', 'khipu']);
export const LANGUAGE_CODES = Object.freeze(['en', 'es', 'pt', 'fr']);

export const OBJECT_COLOURS = Object.freeze({ amphora: '#e08a4a', rosetta: '#b9c0c8', khipu: '#e3c27a' });

/** Where each object stands on the 1600 x 900 Scene (centre and radius). */
export const OBJECT_PLACES = Object.freeze({
  amphora: Object.freeze({ x: 380, y: 505, radius: 155 }),
  rosetta: Object.freeze({ x: 760, y: 518, radius: 150 }),
  khipu: Object.freeze({ x: 1140, y: 510, radius: 160 }),
});

/** The numbers the 14 pendant cords of the khipu encode, in order. */
export const KHIPU_TABLE = Object.freeze([437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7]);

/** Faded objects are drawn at this share of their own strength. */
export const FADE_OPACITY = 0.25;

const card = (name, date, text) => Object.freeze({ name, date, text });

export const CARD_BOOK = Object.freeze({
  amphora: Object.freeze({
    en: card('Greek amphora', '≈ 530 BC · Athens', 'Black-figure pottery: the figures were painted with a clay slip that turns black in the kiln, over the orange clay.'),
    es: card('Ánfora griega', '≈ 530 a. C. · Atenas', 'Cerámica de figuras negras: las figuras se pintaban con un engobe de arcilla que se vuelve negro en el horno, sobre la arcilla anaranjada.'),
    pt: card('Ânfora grega', '≈ 530 a.C. · Atenas', 'Cerâmica de figuras negras: as figuras eram pintadas com um engobe de argila que fica preto no forno, sobre a argila alaranjada.'),
    fr: card('Amphore grecque', '≈ 530 av. J.-C. · Athènes', "Céramique à figures noires : les figures étaient peintes avec un engobe d'argile qui noircit à la cuisson, sur l'argile orangée."),
  }),
  rosetta: Object.freeze({
    en: card('Rosetta Stone', '196 BC · Egypt', 'One decree in three scripts: hieroglyphs, Demotic and Greek. The Greek could be read, so Champollion deciphered the hieroglyphs in 1822.'),
    es: card('Piedra de Rosetta', '196 a. C. · Egipto', 'Un mismo decreto en tres escrituras: jeroglífica, demótica y griega. El griego se podía leer, y así Champollion descifró los jeroglíficos en 1822.'),
    pt: card('Pedra de Roseta', '196 a.C. · Egito', 'Um mesmo decreto em três escritas: hieroglífica, demótica e grega. O grego podia ser lido, e assim Champollion decifrou os hieróglifos em 1822.'),
    fr: card('Pierre de Rosette', '196 av. J.-C. · Égypte', 'Un même décret en trois écritures : hiéroglyphes, démotique et grec. Le grec se lisait, ce qui permit à Champollion de déchiffrer les hiéroglyphes en 1822.'),
  }),
  khipu: Object.freeze({
    en: card('Inca khipu', '≈ 1400–1532 · Andes', 'Knotted cords that kept numbers in base 10: the knots nearest the top cord are hundreds, then tens, and the long knots at the end are units. This one reads 437, 201, 52, 316…'),
    es: card('Quipu inca', '≈ 1400–1532 · Andes', 'Cuerdas anudadas que guardaban números en base 10: los nudos más cercanos a la cuerda principal son centenas, luego decenas, y los nudos largos del final son unidades. Este dice 437, 201, 52, 316…'),
    pt: card('Quipo inca', '≈ 1400–1532 · Andes', 'Cordas com nós que guardavam números em base 10: os nós mais próximos da corda principal são centenas, depois dezenas, e os nós longos do final são unidades. Este diz 437, 201, 52, 316…'),
    fr: card('Quipu inca', '≈ 1400–1532 · Andes', 'Des cordelettes nouées qui notaient des nombres en base 10 : les nœuds proches de la corde principale sont les centaines, puis les dizaines, et les nœuds longs du bout sont les unités. Celui-ci indique 437, 201, 52, 316…'),
  }),
});

export const HINTS = Object.freeze({
  en: 'Tap an object to take it out',
  es: 'Toca un objeto para sacarlo',
  pt: 'Toque num objeto para tirá-lo',
  fr: 'Touchez un objet pour le sortir',
});

/** The message for a tap on another object while holding one; the app adds " (↩ Back)". */
export const PUT_BACK_MESSAGES = Object.freeze({
  en: (name) => `Put the ${name} back first`,
  es: (name) => `Devuelve primero: ${name}`,
  pt: (name) => `Devolva primeiro: ${name}`,
  fr: (name) => `Remettez d'abord : ${name}`,
});

export const LANGUAGE_NAMES = Object.freeze({ en: 'English', es: 'Español', pt: 'Português', fr: 'Français' });

const isObjectId = (value) => typeof value === 'string' && OBJECT_IDS.includes(value);
const isLanguage = (value) => typeof value === 'string' && LANGUAGE_CODES.includes(value);

/** A language code the app knows, or 'en'. */
export function languageOrEnglish(language) {
  return isLanguage(language) ? language : 'en';
}

/** The Card of an object in a language ('en' for any other language). Throws for an unknown object. */
export function cardFor(objectId, language) {
  if (!isObjectId(objectId)) throw new TypeError(`cardFor: unknown object ${String(objectId)}`);
  return CARD_BOOK[objectId][languageOrEnglish(language)];
}

/** Which objects fade for a phone that holds `heldId`: the other two. Nothing fades otherwise. */
export function fadeState(heldId) {
  const held = isObjectId(heldId) ? heldId : null;
  const state = {};
  for (const id of OBJECT_IDS) state[id] = held !== null && id !== held;
  return state;
}

// ---- who holds what -----------------------------------------------------------

/** A new book: every object on the shelf. */
export function createHolderBook() {
  const holders = {};
  for (const id of OBJECT_IDS) holders[id] = null;
  return Object.freeze({ holders: Object.freeze(holders) });
}

export const holderOf = (book, objectId) => book.holders[objectId] ?? null;
export const isOnShelf = (book, objectId) => holderOf(book, objectId) === null;

export function heldIdOf(book, phoneId) {
  for (const id of OBJECT_IDS) if (book.holders[id] === phoneId) return id;
  return null;
}

const withHolders = (book, change) => Object.freeze({ holders: Object.freeze({ ...book.holders, ...change }) });

/** The phone takes an object that is on the shelf, if it holds nothing. Otherwise the same book. */
export function takeOut(book, phoneId, objectId) {
  if (!isObjectId(objectId) || phoneId === null || phoneId === undefined) return book;
  if (!isOnShelf(book, objectId) || heldIdOf(book, phoneId) !== null) return book;
  return withHolders(book, { [objectId]: phoneId });
}

/** The holder gives the object back. Anyone else changes nothing. */
export function returnObject(book, phoneId, objectId) {
  if (!isObjectId(objectId) || holderOf(book, objectId) !== phoneId || phoneId === null) return book;
  return withHolders(book, { [objectId]: null });
}

/** The phone left the room: what it held goes back on the shelf. */
export function release(book, phoneId) {
  const held = heldIdOf(book, phoneId);
  return held === null ? book : withHolders(book, { [held]: null });
}

// ---- khipu knots --------------------------------------------------------------

/** The knot groups of a number 0..999: hundreds, tens and units, each 0..9. */
export function knotsFor(number) {
  if (!Number.isInteger(number) || number < 0 || number > 999) {
    throw new TypeError(`knotsFor: ${String(number)} is not an integer from 0 to 999`);
  }
  return { hundreds: Math.floor(number / 100), tens: Math.floor(number / 10) % 10, units: number % 10 };
}

export function numberFromKnots({ hundreds, tens, units }) {
  return hundreds * 100 + tens * 10 + units;
}

// ---- layout numbers -----------------------------------------------------------

/** Width of a brass plate: at least 240 and the text plus 36. */
export function plateWidth(textWidth) {
  return Math.max(240, textWidth + 36);
}

/** Width of the card panel in a landscape view: at most 420 and 40 percent of the view. */
export function cardWidth(viewWidth) {
  return Math.min(420, 0.4 * viewWidth);
}

/** The text of the big button. */
export function actionLabel({ tracking, aimed, aimedTaken, heldId }) {
  if (tracking === false) return 'Point at the screen';
  if (isObjectId(heldId)) return 'Back';
  if (isObjectId(aimed)) return aimedTaken ? 'In use' : 'Pull out';
  return 'Aim at an object';
}

/** Whether the big button does anything for this label. */
export const isActionEnabled = (label) => label === 'Pull out' || label === 'Back';
