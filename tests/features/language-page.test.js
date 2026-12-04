// The `language` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows. A phone picks its language with
// the picker or setLanguage; the choice is kept in localStorage; the screen
// counts the languages being read and forgets a phone that leaves; the options
// hide the picker or are refused by name; and stopping a lens removes the
// picker.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens } from '../../lib/index.js';
import languageApp, { seen, describeReaders, greeting } from '../apps/language-app.js';
import { startTestServer, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const WAIT = 5000;
const STORAGE_KEY = 'loupe:language';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page(windowOptions = {}) {
  const { win, doc } = createFakeWindow(windowOptions);
  win.innerWidth = 960;
  win.innerHeight = 540;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/** The language app with other options for the Feature. */
const withOptions = (options) => ({ ...languageApp, features: [{ name: 'language', options }] });

async function startSession(app = languageApp) {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected', WAIT, 'the screen hosts its room');
  const phones = [];
  return {
    screen,
    api: screen.features.language,
    reads: () => screen.features.language.languages().map(({ code, phones: n }) => [code, n]),
    /** A phone with its own window: `storage` its localStorage, `browser` its navigator.languages. */
    async addPhone({ storage = {}, browser = null, phoneApp = app } = {}) {
      const p = page({ storage });
      if (browser) p.win.navigator.languages = browser;
      const lens = await startLens({ root: p.root, app: phoneApp, room: screen.roomId, location: p.location, search: p.search });
      assert.equal(lens.ok, true, lens.error);
      await until(() => lens.client.state === 'connected', WAIT, 'the lens joins the room');
      const phone = {
        p, lens,
        api: lens.features.language,
        picker: () => p.root.querySelector('div.loupe-language'),
        option: (code) => p.root.findAll('loupe-language-option').find((b) => b.getAttribute('data-lang') === code) ?? null,
        chosen: () => p.root.findAll('loupe-language-option').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-lang')),
        stored: () => p.win.localStorage.getItem(STORAGE_KEY),
      };
      phones.push(phone);
      return phone;
    },
    close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
}

test('language: a phone starts in the first language, picks another with the picker, and the screen counts it', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    assert.equal(seen.lens, phone.api);
    assert.equal(phone.api.language(), 'en');
    assert.deepEqual(phone.api.languages(), [['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['fr', 'FR']]);
    assert.deepEqual(phone.chosen(), ['en'], 'the picker shows the starting language');
    assert.equal(phone.option('es').textContent, 'ES');
    await until(() => s.api.languages().length === 1, WAIT, 'the screen hears the phone');
    assert.deepEqual(s.reads(), [['en', 1]]);
    assert.equal(s.api.phoneLanguage(phone.lens.client.phoneId), 'en');

    const heard = [];
    const off = s.api.onChange((languages) => heard.push(languages.map((l) => l.code)));
    phone.option('es').click();
    assert.equal(phone.api.language(), 'es');
    assert.deepEqual(phone.chosen(), ['es']);
    assert.deepEqual(seen.changes, ['es'], 'the App heard the change once');
    assert.equal(phone.stored(), 'es', 'the choice is kept in localStorage');
    assert.equal(greeting(phone.api.language()), 'Hola');
    await until(() => s.api.phoneLanguage(phone.lens.client.phoneId) === 'es', WAIT, 'the screen hears the change');
    assert.deepEqual(s.reads(), [['es', 1]]);
    assert.deepEqual(heard, [['es']]);
    off();

    phone.option('es').click();
    assert.deepEqual(seen.changes, ['es'], 'picking the same language again is no change');
  } finally {
    s.close();
  }
});

test('language: the stored choice wins over the browser language, which wins over the first of the list', async () => {
  const s = await startSession();
  try {
    const stored = await s.addPhone({ storage: { [STORAGE_KEY]: 'fr' }, browser: ['es-PE'] });
    const browser = await s.addPhone({ browser: ['pt-BR', 'en'] });
    const other = await s.addPhone({ storage: { [STORAGE_KEY]: 'de' }, browser: ['ja'] });
    assert.equal(stored.api.language(), 'fr');
    assert.equal(browser.api.language(), 'pt');
    assert.equal(other.api.language(), 'en');
    assert.equal(browser.stored(), null, 'nothing is stored until the player picks');
    await until(() => s.api.languages().length === 3, WAIT, 'the screen hears every phone');
    assert.deepEqual(s.reads(), [['en', 1], ['pt', 1], ['fr', 1]]);
    assert.equal(describeReaders(s.api.languages()), 'English · Português · Français');
  } finally {
    s.close();
  }
});

test('language: the choice carries to the next app and survives blocked storage', async () => {
  const s = await startSession();
  try {
    const first = await s.addPhone();
    first.api.setLanguage('pt');
    const storage = { [STORAGE_KEY]: first.stored() };
    first.lens.stop();
    const again = await s.addPhone({ storage });
    assert.equal(again.api.language(), 'pt', 'a reload starts in the language picked before');

    const blocked = await s.addPhone({ storage: 'blocked' });
    assert.equal(blocked.api.language(), 'en');
    blocked.api.setLanguage('fr');
    assert.equal(blocked.api.language(), 'fr', 'the choice lasts while the page is open');
    assert.throws(() => blocked.api.setLanguage('de'), /"de" is not one of en, es, pt, fr/);
  } finally {
    s.close();
  }
});

test('language: two phones in Spanish count twice, and a phone that leaves stops counting', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone({ storage: { [STORAGE_KEY]: 'es' } });
    const b = await s.addPhone({ storage: { [STORAGE_KEY]: 'es' } });
    const c = await s.addPhone();
    await until(() => s.api.languages().reduce((n, l) => n + l.phones, 0) === 3, WAIT, 'the screen hears three phones');
    assert.deepEqual(s.reads(), [['es', 2], ['en', 1]]);
    assert.equal(describeReaders(s.api.languages()), 'Español ×2 · English');

    const gone = c.lens.client.phoneId;
    c.lens.stop();
    await until(() => s.api.phoneLanguage(gone) === null, WAIT, 'the screen forgets the phone that left');
    assert.deepEqual(s.reads(), [['es', 2]]);
    b.api.setLanguage('fr');
    await until(() => s.api.languages().length === 2 && s.api.phoneLanguage(b.lens.client.phoneId) === 'fr', WAIT, 'the change reaches the screen');
    assert.deepEqual(s.reads(), [['es', 1], ['fr', 1]]);
    assert.equal(a.api.language(), 'es');
  } finally {
    s.close();
  }
});

test('language: the languages option sets the picker, and picker false leaves the choice to the App', async () => {
  const app = withOptions({ languages: [['qu', 'QU'], ['es', 'ES']] });
  const s = await startSession(app);
  try {
    const phone = await s.addPhone({ browser: ['es-PE'] });
    assert.deepEqual(phone.p.root.findAll('loupe-language-option').map((b) => b.textContent), ['QU', 'ES']);
    assert.equal(phone.api.language(), 'es');
    const hidden = await s.addPhone({ phoneApp: withOptions({ languages: [['qu', 'QU'], ['es', 'ES']], picker: false }) });
    assert.equal(hidden.picker(), null, 'no picker on the lens');
    assert.equal(hidden.api.language(), 'qu');
    hidden.api.setLanguage('es');
    await until(() => s.api.languages().length === 1 && s.api.languages()[0].phones === 2, WAIT, 'the screen hears both phones in Spanish');
    assert.deepEqual(s.reads(), [['es', 2]]);
  } finally {
    s.close();
  }
});

test('language: a faulty option is refused by name, and the page keeps running', async () => {
  const p = page();
  const app = { ...withOptions({ languages: [['english', 'EN']] }), lens: { setup() {}, draw() {} } }; // no Feature_Api to read
  const lens = await startLens({ root: p.root, app, room: 'language-faulty', location: p.location, search: p.search });
  try {
    assert.equal(lens.ok, true, lens.error);
    assert.equal(lens.features.language.state, 'unavailable');
    assert.match(lens.features.language.error, /Feature "language" could not start: language: option languages\[0\] has the code "english"/);
  } finally {
    lens.stop();
  }
});

test('language: stopping the lens removes the picker and its listeners', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    const options = phone.p.root.findAll('loupe-language-option');
    assert.equal(options.length, 4);
    assert.ok(options.every((b) => b.listenerCount > 0));
    phone.lens.stop();
    assert.equal(phone.picker(), null, 'the picker is gone');
    assert.ok(options.every((b) => b.listenerCount === 0), 'no listener is left');
  } finally {
    s.close();
  }
});
