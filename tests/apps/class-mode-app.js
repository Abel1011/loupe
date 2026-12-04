// Class mode: a small Test_App that lists the `class-mode` Feature. The
// screen shows the open Question and four answer boxes to aim at; tests (and
// teachers' apps) open and close Questions through the Feature_Api on
// `api.features['class-mode']`. Like every app, it imports only from
// lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

const { width: W, height: H } = DEFAULT_SCENE;

/** The four answer boxes, in Scene_Coordinates. */
export const BOXES = [
  { label: 'A', x: 0.1 * W, y: 0.3 * H, w: 0.35 * W, h: 0.25 * H, color: '#c0392b' },
  { label: 'B', x: 0.55 * W, y: 0.3 * H, w: 0.35 * W, h: 0.25 * H, color: '#2471a3' },
  { label: 'C', x: 0.1 * W, y: 0.62 * H, w: 0.35 * W, h: 0.25 * H, color: '#b7950b' },
  { label: 'D', x: 0.55 * W, y: 0.62 * H, w: 0.35 * W, h: 0.25 * H, color: '#1e8449' },
];

// ---- what a person checks by hand ------------------------------------------
// The screen has "Open question" and "Close question" buttons and shows the
// question, whether it is open and how many answers came in. Each phone
// shows the question and whether it is open, in large text.

let screenApi = null;
let counter = 0; // id of the latest question opened
let shown = null; // the question the screen talks about: { id, prompt }

/** Opens the next question ("Question 1", "Question 2", …) and shows each answer as it arrives. Returns its id, or null. */
export function openNextQuestion() {
  const classMode = screenApi?.features['class-mode'];
  if (typeof classMode?.openQuestion !== 'function') return null;
  counter++;
  shown = { id: counter, prompt: `Question ${counter}: which box is right?` };
  classMode.openQuestion(shown.id, shown.prompt, { live: true });
  return shown.id;
}

/** Closes the open question and shows every answer. Returns true when one was open. */
export function closeOpenQuestion() {
  const classMode = screenApi?.features['class-mode'];
  return typeof classMode?.closeQuestion === 'function' ? classMode.closeQuestion() : false;
}

/** The lines the screen shows: the question, open or closed, and the answers so far. */
export function describeScreen({ question, shown: last, answers }) {
  if (question) return [`OPEN: ${question.prompt}`, `answers so far: ${answers}`];
  if (last) return [`CLOSED: ${last.prompt}`, `answers received: ${answers}`];
  return ['NO QUESTION YET', 'press "Open question"'];
}

/** The lines a phone shows: the question, open or closed, and its own answer. */
export function describePhone({ question, answer, last }) {
  if (!question) return ['QUESTION: CLOSED', last ? `${last.prompt} (closed)` : 'waiting for a question'];
  const mine = answer && answer.id === question.id ? `answered at ${Math.round(answer.x)}, ${Math.round(answer.y)}` : 'not answered yet';
  return ['QUESTION: OPEN', question.prompt, mine];
}

const FONT = '700 30px/1.35 ui-monospace, Consolas, monospace';
const PHONE_FONT = '700 15px/1.3 ui-monospace, Consolas, monospace'; // phone panels: small, so they never cover the aim or the controls
const isPage = (page) => new RegExp(`^/${page}(\\.html)?/?$`).test(globalThis.location?.pathname ?? '');

/** The phone's large text panel. Only on the real /lens page (null elsewhere, for example in tests). */
function makeLensHud() {
  const doc = globalThis.document;
  if (!doc?.body || !isPage('lens')) return null;
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', left: '8px', maxWidth: '45%', top: 'calc(64px + env(safe-area-inset-top, 0px))', zIndex: '20', padding: '6px 10px', borderRadius: '8px', // below the Feature's own question banner
    background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: PHONE_FONT, whiteSpace: 'pre-wrap', boxSizing: 'border-box', pointerEvents: 'none',
  });
  doc.body.appendChild(box);
  return (lines) => {
    const text = lines.join('\n');
    if (box.textContent !== text) box.textContent = text;
  };
}

/** A screen button placed over the scene (fx, fy = left and top as shares of the scene). Returns the function that keeps it in place. */
function makeScreenButton(label, press, fx, fy) {
  const doc = globalThis.document;
  if (!doc?.body || !isPage('screen')) return () => {};
  const b = doc.createElement('button');
  b.setAttribute('type', 'button');
  b.textContent = label;
  Object.assign(b.style, {
    position: 'fixed', zIndex: '20', width: '220px', minHeight: '48px', font: FONT, background: '#0af', color: '#000', border: '0', borderRadius: '10px',
  });
  b.addEventListener('click', press);
  doc.body.appendChild(b);
  return () => {
    const canvas = doc.querySelector('canvas.loupe-screen-canvas');
    const [w, h, k, x, y] = (canvas?.dataset.scene ?? '').split(' ').map(Number);
    const dpr = globalThis.devicePixelRatio || 1;
    if (![w, h, k, x, y].every(Number.isFinite)) return;
    b.style.left = `${x / dpr + fx * ((w * k) / dpr)}px`;
    b.style.top = `${y / dpr + fy * ((h * k) / dpr)}px`;
  };
}

let placeButtons = [];
let setPhoneText = null;

export default {
  id: 'class-mode-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Class mode test app' },
  features: ['class-mode'],
  screen: {
    background: '#14202c', // the letterbox matches the scene
    setup(api) {
      screenApi = api;
      placeButtons = [
        // In the top corners of the scene, clear of the question text and of every answer box.
        makeScreenButton('Open question', () => openNextQuestion(), 0.01, 0.01),
        makeScreenButton('Close question', () => closeOpenQuestion(), 0.79, 0.01),
      ];
    },
    draw(g, api) {
      for (const place of placeButtons) place();
      g.fillStyle = '#14202c';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      const classMode = api.features['class-mode'];
      const question = classMode.question();
      const id = (question ?? shown)?.id;
      const answers = id === undefined ? 0 : classMode.readAnswers(id).length;
      g.fillStyle = '#fff';
      g.font = '700 52px ui-monospace, Consolas, monospace';
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      describeScreen({ question, shown, answers }).forEach((line, i) => g.fillText(line, api.scene.width / 2, (0.07 + 0.065 * i) * api.scene.height));
      g.font = '48px system-ui, sans-serif';
      for (const b of BOXES) {
        g.fillStyle = b.color;
        g.fillRect(b.x, b.y, b.w, b.h);
        g.fillStyle = '#fff';
        g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
      }
    },
  },
  lens: {
    setup(api) {
      setPhoneText = makeLensHud();
      if (setPhoneText) {
        let last = null;
        setInterval(() => {
          const classMode = api.features['class-mode'];
          const question = classMode.question?.() ?? null;
          if (question) last = question;
          setPhoneText(describePhone({ question, answer: classMode.lastAnswer?.() ?? null, last }));
        }, 100);
      }
    },
    draw() {},
  },
};
