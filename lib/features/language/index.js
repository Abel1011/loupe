// `language`: each phone picks the language it reads in. The lens shows a row
// of language buttons (EN · ES · PT · FR by default) at the top of the view;
// the choice is kept in localStorage, so it carries across Apps and reloads.
// The first time, the phone starts in its browser language when that is one
// of the list, else in the first. The screen counts the languages being read
// now; a phone that leaves stops counting. The App keeps its own texts: this
// only chooses and announces the Phone_Language.
//
// Channel "loupe:language" (messages checked in lib/core/features/language):
//   phone -> screen:      { lang: code }   on start, on every change, when the
//                                         lens turns to another screen and on an ask
//   screen -> one phone:  { ask: true }    when the phone joins
//
// Options:
//   { languages: [['en', 'EN'], ['es', 'ES'], ...] }  the codes and short labels
//     of the picker, in order (default EN, ES, PT, FR)
//   { picker: false }  no picker on the lens, so the App offers its own and
//     calls setLanguage(code)
// Feature_Api on the lens:
//   language() -> code                 the Phone_Language
//   languages() -> [[code, label], ...] the list of the picker
//   setLanguage(code)                  picks a language of the list (a TypeError for another code)
//   onChange(fn) -> off                fn(code) after every change; the App reads language() in setup
// Feature_Api on the screen:
//   languages() -> [{ code, label, phones }]  the languages being read now, most phones first
//   phoneLanguage(phoneId) -> code | null      the language one phone reads in
//   onChange(fn) -> off                        fn(languages()) whenever a count changes

import {
  STORAGE_KEY, ASK_MESSAGE, parseLanguageOptions, startLanguage, languageMessage, parseLanguageMessage, isAskMessage,
  createReaderBook,
} from '../../core/features/language/index.js';

export function start(ctx, options = {}) {
  const parsed = parseLanguageOptions(options);
  return ctx.page === 'screen' ? startScreen(ctx, parsed) : startLens(ctx, parsed);
}

function listeners(ctx) {
  const set = new Set();
  return {
    add(fn) {
      if (typeof fn !== 'function') throw new TypeError('language: a listener must be a function');
      set.add(fn);
      return () => set.delete(fn);
    },
    emit(value) {
      for (const fn of [...set]) ctx.guard(fn)(value);
    },
    clear: () => set.clear(),
  };
}

// ---- screen -----------------------------------------------------------------

function startScreen(ctx, { languages }) {
  const codes = languages.map(([code]) => code);
  const book = createReaderBook();
  const changes = listeners(ctx);
  const read = () => book.count(languages);

  const offRoom = ctx.room.on(({ body, from }) => {
    if (typeof from !== 'string') return;
    const code = parseLanguageMessage(body, codes);
    if (code && book.set(from, code)) changes.emit(read());
  });
  const ask = (phoneId) => ctx.room.sendToPhone(phoneId, ASK_MESSAGE);
  const offJoin = ctx.onPhoneJoin(ask);
  const offLeave = ctx.onPhoneLeave((phoneId) => {
    if (book.remove(phoneId)) changes.emit(read());
  });
  for (const phoneId of ctx.phones?.() ?? []) ask(phoneId);

  const api = Object.freeze({
    languages: read,
    phoneLanguage: (phoneId) => book.phoneLanguage(phoneId),
    onChange: changes.add,
  });

  return {
    api,
    stop() {
      for (const off of [offRoom, offJoin, offLeave]) off?.();
      changes.clear();
    },
  };
}

// ---- lens -------------------------------------------------------------------

// The page's window first; reading localStorage itself can throw when blocked.
function storageOf(ctx) {
  try {
    return ctx.window?.localStorage ?? globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStored(ctx) {
  try {
    return storageOf(ctx)?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null; // storage blocked
  }
}

function writeStored(ctx, code) {
  try {
    storageOf(ctx)?.setItem(STORAGE_KEY, code);
  } catch {
    // storage blocked: the choice lasts until the page closes
  }
}

/** The phone's browser languages, first preferred. */
function browserLanguages(ctx) {
  const nav = (ctx.window ?? globalThis).navigator;
  if (Array.isArray(nav?.languages) && nav.languages.length) return [...nav.languages];
  return typeof nav?.language === 'string' ? [nav.language] : [];
}

function startLens(ctx, { languages, picker }) {
  const codes = languages.map(([code]) => code);
  const changes = listeners(ctx);
  let stopped = false;
  let current = startLanguage({ stored: readStored(ctx), browser: browserLanguages(ctx), codes });

  const tell = () => {
    if (!stopped) ctx.room.sendToHost(languageMessage(current));
  };

  // ---- the picker: one button per language ----------------------------------
  const doc = ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;
  let element = null;
  let removeElement = null;
  const buttons = [];
  const stopEvent = (e) => e?.stopPropagation?.();
  const onClick = (e) => {
    e?.stopPropagation?.();
    const code = e?.currentTarget?.getAttribute?.('data-lang') ?? e?.target?.getAttribute?.('data-lang');
    if (codes.includes(code)) setLanguage(code);
  };
  const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend'];

  function showChoice() {
    for (const b of buttons) {
      const on = b.getAttribute('data-lang') === current;
      b.className = on ? 'loupe-language-option on' : 'loupe-language-option';
      b.setAttribute('aria-checked', String(on));
    }
    element?.setAttribute('data-lang', current);
  }

  if (picker) {
    if (!doc) throw new Error('language: no document to draw the picker in');
    element = doc.createElement('div');
    element.className = 'loupe-language';
    element.setAttribute('role', 'radiogroup');
    element.setAttribute('aria-label', 'Language');
    for (const [code, label] of languages) {
      const b = doc.createElement('button');
      b.setAttribute('type', 'button');
      b.setAttribute('role', 'radio');
      b.setAttribute('data-lang', code);
      b.setAttribute('lang', code);
      b.textContent = label;
      b.addEventListener('click', onClick);
      for (const type of POINTER_EVENTS) b.addEventListener(type, stopEvent);
      element.appendChild(b);
      buttons.push(b);
    }
    showChoice();
    removeElement = ctx.addElement(element);
  }

  function setLanguage(code) {
    if (!codes.includes(code)) throw new TypeError(`language: ${JSON.stringify(code)} is not one of ${codes.join(', ')}`);
    if (stopped || code === current) return;
    current = code;
    writeStored(ctx, code);
    showChoice();
    tell();
    changes.emit(code);
  }

  const offRoom = ctx.room.on(({ body }) => {
    if (isAskMessage(body)) tell();
  });
  // With several screens, the screen now in view hears the phone too.
  const offScreen = ctx.onScreenChange?.(({ previous }) => {
    if (previous !== null) tell();
  });
  tell();

  const api = Object.freeze({
    language: () => current,
    languages: () => languages.map(([code, label]) => [code, label]),
    setLanguage,
    onChange: changes.add,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offRoom?.();
      offScreen?.();
      for (const b of buttons) {
        b.removeEventListener('click', onClick);
        for (const type of POINTER_EVENTS) b.removeEventListener(type, stopEvent);
      }
      removeElement?.();
      changes.clear();
    },
  };
}
