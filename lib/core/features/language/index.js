// Feature_Logic_Module of `language`: the options check, the Phone_Language a
// phone starts with, the messages on "loupe:language" and the Reader_Book of
// the screen (the Phone_Language of every phone in the room). Pure: runs in
// Node with no browser globals.
//
// Messages on "loupe:language":
//   phone -> screen:      { lang: code }   the Phone_Language, on start, on every change and on an ask
//   screen -> one phone:  { ask: true }    sent when the phone joins, so a screen that came back hears every phone

/** The languages a phone picks from when the App gives none: [code, short label]. */
export const DEFAULT_LANGUAGES = Object.freeze([['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['fr', 'FR']].map((pair) => Object.freeze(pair)));

/** localStorage key of the Phone_Language, shared by every App on the phone. */
export const STORAGE_KEY = 'loupe:language';

/** The screen's ask message. */
export const ASK_MESSAGE = Object.freeze({ ask: true });

/** Longest short label: it has to fit a picker button. */
export const MAX_LABEL_LENGTH = 12;
/** Most languages one picker holds. */
export const MAX_LANGUAGES = 24;

const OPTION_NAMES = ['languages', 'picker'];
const CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;
const MAX_CODE_LENGTH = 35;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for a language code such as 'en', 'pt-BR' or 'zh-Hant-TW'. */
export function isLanguageCode(code) {
  return typeof code === 'string' && code.length <= MAX_CODE_LENGTH && CODE.test(code);
}

/**
 * parseLanguageOptions(options) -> { languages, picker }
 *   languages  [[code, label], ...] (default DEFAULT_LANGUAGES), frozen
 *   picker     false hides the picker so the App offers its own (default true)
 * Throws a TypeError that names the faulty option.
 */
export function parseLanguageOptions(options = {}) {
  if (options == null) options = {};
  if (!isPlainObject(options)) throw new TypeError('language: options must be a plain object');
  for (const name of Object.keys(options)) {
    if (!OPTION_NAMES.includes(name)) throw new TypeError(`language: unknown option "${name}" (the options are ${OPTION_NAMES.join(' and ')})`);
  }
  if (options.picker !== undefined && typeof options.picker !== 'boolean') {
    throw new TypeError('language: option picker must be true or false');
  }
  let languages = DEFAULT_LANGUAGES;
  if (options.languages !== undefined) {
    const list = options.languages;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_LANGUAGES) {
      throw new TypeError(`language: option languages must be a list of 1 to ${MAX_LANGUAGES} [code, label] pairs, such as [['en', 'EN'], ['es', 'ES']]`);
    }
    const seen = new Set();
    languages = Object.freeze(list.map((pair, i) => {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError(`language: option languages[${i}] must be a [code, label] pair`);
      const [code, label] = pair;
      if (!isLanguageCode(code)) throw new TypeError(`language: option languages[${i}] has the code ${JSON.stringify(code)}, which is not a language code such as 'en' or 'pt-BR'`);
      if (typeof label !== 'string' || !label.trim() || label.length > MAX_LABEL_LENGTH) {
        throw new TypeError(`language: option languages[${i}] needs a short label of 1 to ${MAX_LABEL_LENGTH} characters`);
      }
      if (seen.has(code)) throw new TypeError(`language: option languages lists the code "${code}" twice`);
      seen.add(code);
      return Object.freeze([code, label]);
    }));
  }
  return Object.freeze({ languages, picker: options.picker !== false });
}

/**
 * startLanguage({ stored, browser, codes }) -> code
 *   stored   the code kept in localStorage, or null
 *   browser  the phone's browser languages (navigator.languages), first preferred
 *   codes    the codes of the picker, in order
 * The stored code when it is one of the codes; else the first browser language
 * that is one of them (exactly, or by its main part: 'es-PE' picks 'es');
 * else the first code.
 */
export function startLanguage({ stored = null, browser = [], codes }) {
  if (typeof stored === 'string' && codes.includes(stored)) return stored;
  const lower = codes.map((c) => c.toLowerCase());
  for (const wanted of Array.isArray(browser) ? browser : []) {
    if (typeof wanted !== 'string' || !wanted) continue;
    const exact = lower.indexOf(wanted.toLowerCase());
    if (exact >= 0) return codes[exact];
    const main = lower.indexOf(wanted.split('-')[0].toLowerCase());
    if (main >= 0) return codes[main];
  }
  return codes[0];
}

/** The phone's message: its Phone_Language. */
export function languageMessage(code) {
  return { lang: code };
}

/** The code of a phone's message when it is one of `codes`, else null. */
export function parseLanguageMessage(body, codes) {
  if (!isPlainObject(body) || typeof body.lang !== 'string') return null;
  return codes.includes(body.lang) ? body.lang : null;
}

/** True for the screen's ask message. */
export function isAskMessage(body) {
  return isPlainObject(body) && body.ask === true;
}

/**
 * createReaderBook() -> { set, remove, phoneLanguage, count }
 *   set(phoneId, code) -> true when the phone's language changed
 *   remove(phoneId)    -> true when the phone was counted
 *   phoneLanguage(phoneId) -> code | null
 *   count(languages)   -> [{ code, label, phones }] for every language read
 *                         now, most phones first, ties in the order of `languages`
 */
export function createReaderBook() {
  const readers = new Map(); // phone id -> code
  return {
    set(phoneId, code) {
      if (readers.get(phoneId) === code) return false;
      readers.set(phoneId, code);
      return true;
    },
    remove: (phoneId) => readers.delete(phoneId),
    phoneLanguage: (phoneId) => readers.get(phoneId) ?? null,
    count(languages) {
      const counts = new Map();
      for (const code of readers.values()) counts.set(code, (counts.get(code) ?? 0) + 1);
      return languages
        .filter(([code]) => counts.has(code))
        .map(([code, label], order) => ({ code, label, phones: counts.get(code), order }))
        .sort((a, b) => b.phones - a.phones || a.order - b.order)
        .map(({ code, label, phones }) => ({ code, label, phones }));
    },
  };
}
