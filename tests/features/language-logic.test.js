// The pure logic of the `language` Feature, reached through
// loadFeatureLogic('language'): the options check names the faulty option,
// the Phone_Language starts from the stored choice, then the browser language,
// then the first of the list, the messages are checked, and the Reader_Book
// counts the phones per language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';

const logic = await loadFeatureLogic('language');
const CODES = ['en', 'es', 'pt', 'fr'];

test('without options the picker shows EN, ES, PT and FR and is on', () => {
  const { languages, picker } = logic.parseLanguageOptions({});
  assert.deepEqual(languages.map((pair) => [...pair]), [['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['fr', 'FR']]);
  assert.equal(picker, true);
  assert.equal(logic.parseLanguageOptions(undefined).picker, true);
});

test('the languages option sets the codes and labels in order, and picker false hides the picker', () => {
  const parsed = logic.parseLanguageOptions({ languages: [['qu', 'QU'], ['es-PE', 'ES']], picker: false });
  assert.deepEqual(parsed.languages.map((pair) => [...pair]), [['qu', 'QU'], ['es-PE', 'ES']]);
  assert.equal(parsed.picker, false);
  assert.ok(Object.isFrozen(parsed.languages));
});

test('every faulty option is refused with an error that names it', () => {
  const cases = [
    [{ language: [] }, /unknown option "language"/],
    [{ picker: 'no' }, /option picker must be true or false/],
    [{ languages: 'en' }, /option languages must be a list/],
    [{ languages: [] }, /option languages must be a list/],
    [{ languages: [['en']] }, /languages\[0\] must be a \[code, label\] pair/],
    [{ languages: [['en', 'EN'], ['english', 'EN']] }, /languages\[1\] has the code "english"/],
    [{ languages: [['en', '']] }, /languages\[0\] needs a short label/],
    [{ languages: [['en', 'A label far too long']] }, /languages\[0\] needs a short label/],
    [{ languages: [['en', 'EN'], ['en', 'E2']] }, /lists the code "en" twice/],
    [['en'], /options must be a plain object/],
  ];
  for (const [options, message] of cases) {
    assert.throws(() => logic.parseLanguageOptions(options), (error) => error instanceof TypeError && message.test(error.message), JSON.stringify(options));
  }
});

test('the stored choice comes first, then the browser language, then the first of the list', () => {
  assert.equal(logic.startLanguage({ stored: 'fr', browser: ['es-PE'], codes: CODES }), 'fr');
  assert.equal(logic.startLanguage({ stored: 'de', browser: ['es-PE', 'en'], codes: CODES }), 'es', 'a stored code not in the list is ignored');
  assert.equal(logic.startLanguage({ stored: null, browser: ['PT-br'], codes: CODES }), 'pt', 'the main part matches, in any case');
  assert.equal(logic.startLanguage({ stored: null, browser: ['de-DE', 'fr'], codes: CODES }), 'fr', 'the first browser language in the list wins');
  assert.equal(logic.startLanguage({ stored: null, browser: ['pt-BR'], codes: ['pt', 'pt-BR'] }), 'pt-BR', 'an exact match beats the main part');
  assert.equal(logic.startLanguage({ stored: null, browser: ['de'], codes: CODES }), 'en');
  assert.equal(logic.startLanguage({ codes: ['qu', 'es'] }), 'qu');
});

test('a phone message is read only for a code of the list, and the ask message is recognised', () => {
  assert.deepEqual(logic.languageMessage('es'), { lang: 'es' });
  assert.equal(logic.parseLanguageMessage({ lang: 'es' }, CODES), 'es');
  for (const body of [{ lang: 'de' }, { lang: 3 }, null, 'es', ['es'], {}]) {
    assert.equal(logic.parseLanguageMessage(body, CODES), null, JSON.stringify(body));
  }
  assert.equal(logic.isAskMessage(logic.ASK_MESSAGE), true);
  assert.equal(logic.isAskMessage({ ask: 1 }), false);
  assert.equal(logic.isAskMessage(null), false);
});

test('the Reader_Book counts the phones per language, most phones first, and forgets a phone that leaves', () => {
  const languages = logic.DEFAULT_LANGUAGES;
  const book = logic.createReaderBook();
  assert.deepEqual(book.count(languages), []);
  assert.equal(book.set('a', 'fr'), true);
  assert.equal(book.set('b', 'es'), true);
  assert.equal(book.set('c', 'es'), true);
  assert.equal(book.set('c', 'es'), false, 'the same language again is no change');
  assert.deepEqual(book.count(languages), [{ code: 'es', label: 'ES', phones: 2 }, { code: 'fr', label: 'FR', phones: 1 }]);
  assert.equal(book.set('d', 'en'), true);
  assert.deepEqual(book.count(languages).map((l) => l.code), ['es', 'en', 'fr'], 'ties keep the order of the list');
  assert.equal(book.phoneLanguage('a'), 'fr');
  assert.equal(book.remove('a'), true);
  assert.equal(book.remove('a'), false);
  assert.equal(book.phoneLanguage('a'), null);
  assert.deepEqual(book.count(languages).map((l) => [l.code, l.phones]), [['es', 2], ['en', 1]]);
});
