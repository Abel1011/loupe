// Language: a small Test_App for the `language` Feature. The phone's layer
// shows a greeting in the language picked on that phone, and the screen lists
// the languages being read now with how many phones read each, in large text.
// `seen` records the Feature_Api of each page and every change the lens heard,
// so tests (and authors) can see how an App uses it. Like every app, it
// imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The App's own texts: one greeting per language of the picker. */
export const GREETINGS = Object.freeze({ en: 'Hello', es: 'Hola', pt: 'Olá', fr: 'Bonjour' });
/** Language names for the screen, each in its own language. */
export const NAMES = Object.freeze({ en: 'English', es: 'Español', pt: 'Português', fr: 'Français' });

/** What each page saw: the Feature_Api, and the codes the lens heard from onChange. */
export const seen = { screen: null, lens: null, changes: [] };

/** "English ×2 · Español" for the screen's languages(), or a line that says nobody reads yet. */
export function describeReaders(languages) {
  if (!languages.length) return 'no phone is reading yet';
  return languages.map(({ code, phones }) => `${NAMES[code] ?? code}${phones > 1 ? ` ×${phones}` : ''}`).join(' · ');
}

/** The greeting for a Phone_Language. */
export const greeting = (code) => GREETINGS[code] ?? code;

const BACKGROUND = '#1f2433';

export default {
  id: 'language-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Language test app' },
  features: ['language'],
  screen: {
    background: BACKGROUND, // the letterbox matches the scene
    setup(api) {
      seen.screen = api.features.language;
    },
    draw(g, api) {
      const { width, height } = api.scene;
      g.fillStyle = BACKGROUND;
      g.fillRect(0, 0, width, height);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 64px ui-monospace, Consolas, monospace';
      g.fillText('LANGUAGE: SCREEN', width / 2, height * 0.22);
      g.fillText('Being read in:', width / 2, height * 0.42);
      g.font = '700 80px system-ui, sans-serif';
      g.fillText(describeReaders(api.features.language.languages()), width / 2, height * 0.58);
      g.font = '700 48px ui-monospace, Consolas, monospace';
      g.fillText(`phones connected: ${api.phones().length}`, width / 2, height * 0.8);
    },
  },
  lens: {
    setup(api) {
      const language = api.features.language;
      seen.lens = language;
      seen.changes.length = 0;
      language.onChange((code) => seen.changes.push(code));
    },
    draw(g, api) {
      const { width, height } = api.scene;
      const code = api.features.language.language();
      g.fillStyle = 'rgba(0, 0, 0, 0.6)';
      g.fillRect(width * 0.2, height * 0.3, width * 0.6, height * 0.4);
      g.fillStyle = '#7cffb2';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 160px system-ui, sans-serif';
      g.fillText(greeting(code), width / 2, height * 0.47);
      g.font = '700 48px ui-monospace, Consolas, monospace';
      g.fillText(NAMES[code] ?? code, width / 2, height * 0.62);
    },
  },
};
