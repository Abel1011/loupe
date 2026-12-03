// The `class-mode` Feature: the screen asks a Question, every phone aims at
// its answer on the screen and presses the answer button, and the screen
// shows where each phone aimed as a dot in that phone's colour.
//
// Channel "loupe:class-mode" (messages checked in lib/core/features/class-mode):
//   screen -> all phones, retained under "question" so late phones get it:
//     { q: id, prompt, open: true } and, on close, { q: id, open: false }
//   phone -> screen: { q: id, p: [x, y] }, the Aim_Point in Scene_Coordinates
//     rounded to 0.1, one message per press of the answer button.
//
// Options: none.
// Feature_Api on the screen:
//   openQuestion(id, prompt, { live })  opens a Question (closing an open one
//     with another id first). With live, each Answer dot shows as it arrives.
//   closeQuestion(id) -> boolean        closes the open Question, tells the
//     phones and shows every Answer dot. Without id, the open Question.
//   readAnswers(id) -> [{ phoneId, color, x, y }]   the latest Answer of each phone
//   question() -> { id, prompt, live } | null       the open Question
// Feature_Api on the lens:
//   question() -> { id, prompt } | null   the open Question
//   answer() -> boolean                   the same as pressing the answer button
//   lastAnswer() -> { id, x, y } | null   the last Answer sent
//   controlsShown() -> boolean            the crosshair and the answer button are shown
//
// The answer button appears once a Question is open and a Homography is in
// use, and stays in its place until the Question closes, so a short loss of
// the screen does not move the control under the player's thumb. A press while
// Tracking_Lost holds sends nothing and shows the "point at the screen" hint.

import { PHONE_COLORS } from '../../core/features/palette.js';
import {
  QUESTION_KEY, MAX_PROMPT_LENGTH, isQuestionId, createAnswerBook, openMessage, closedMessage, answerMessage,
  parseQuestionMessage, parseAnswerMessage,
} from '../../core/features/class-mode/index.js';

const FALLBACK_COLOR = PHONE_COLORS[0];
export const ANSWER_LABEL = 'Answer';
export const HINT_TEXT = 'Point at the screen to answer';

export function start(ctx, options = {}) {
  if (options && Object.keys(options).length) throw new TypeError('class-mode: this Feature has no options');
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

// ---- screen -----------------------------------------------------------------

function startScreen(ctx) {
  const book = createAnswerBook();
  let current = null; // { id, prompt, live }
  let shownId = null; // the Question whose Answer dots are drawn
  const size = Math.max(8, ctx.scene.width / 80);

  function openQuestion(id, prompt, { live = false } = {}) {
    if (!isQuestionId(id)) throw new TypeError('openQuestion: id must be a non-empty string of at most 64 characters or an integer');
    if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT_LENGTH) {
      throw new TypeError(`openQuestion: prompt must be a string of at most ${MAX_PROMPT_LENGTH} characters`);
    }
    if (current && current.id !== id) closeQuestion(current.id);
    book.open(id);
    current = { id, prompt, live: Boolean(live) };
    shownId = current.live ? id : null;
    ctx.room.sendRetained(QUESTION_KEY, openMessage(id, prompt));
  }

  function closeQuestion(id = current?.id) {
    if (!current || current.id !== id) return false;
    book.close(id);
    current = null;
    shownId = id;
    ctx.room.sendRetained(QUESTION_KEY, closedMessage(id));
    return true;
  }

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    const answer = parseAnswerMessage(body);
    if (!answer) return;
    book.answer(from, answer.id, answer, { color: ctx.phoneColor(from) ?? FALLBACK_COLOR });
  });

  const offDraw = ctx.onDrawOverScene((g) => {
    if (shownId === null) return;
    const answers = book.answers(shownId);
    if (!answers.length) return;
    g.save?.();
    g.lineWidth = Math.max(2, size / 4);
    g.strokeStyle = '#fff';
    for (const a of answers) {
      g.fillStyle = a.color;
      g.beginPath();
      g.arc(a.x, a.y, size, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.arc(a.x, a.y, size, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore?.();
  });

  const api = Object.freeze({
    openQuestion,
    closeQuestion,
    readAnswers: (id) => book.answers(id).map(({ phoneId, color, x, y }) => ({ phoneId, color, x, y })),
    question: () => (current ? { ...current } : null),
  });

  return {
    api,
    stop() {
      offRoom();
      offDraw();
      current = null;
      shownId = null;
    },
  };
}

// ---- lens -------------------------------------------------------------------

function startLens(ctx) {
  const doc = ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;
  let stopped = false;
  let question = null; // { id, prompt }
  let homography = false; // a Homography is in use
  let tracking = false;
  let removeButton = null;
  let last = null;

  const viewCentre = () => ({
    x: (ctx.root?.clientWidth || ctx.window?.innerWidth || 0) / 2,
    y: (ctx.root?.clientHeight || ctx.window?.innerHeight || 0) / 2,
  });
  const finitePoint = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);

  // ---- elements: the prompt and the hint ------------------------------------
  const promptEl = doc.createElement('div');
  promptEl.className = 'loupe-class-prompt';
  promptEl.setAttribute('role', 'status');
  Object.assign(promptEl.style, {
    position: 'absolute', left: '12px', right: '72px', top: '12px', padding: '8px 12px', borderRadius: '10px', pointerEvents: 'none',
    background: 'rgba(0, 0, 0, 0.7)', color: '#fff', font: '600 16px system-ui, sans-serif', display: 'none',
  });
  promptEl.hidden = true;
  const hintEl = doc.createElement('div');
  hintEl.className = 'loupe-class-hint';
  hintEl.setAttribute('role', 'alert');
  Object.assign(hintEl.style, {
    position: 'absolute', left: '50%', top: '40%', transform: 'translate(-50%, -50%)', padding: '10px 16px', borderRadius: '10px',
    pointerEvents: 'none', background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: '600 18px system-ui, sans-serif', display: 'none',
  });
  hintEl.textContent = HINT_TEXT;
  hintEl.hidden = true;
  const removeElements = [promptEl, hintEl].map((el) => ctx.addElement(el));

  const show = (el, on) => {
    el.hidden = !on;
    el.style.display = on ? 'block' : 'none';
  };

  function showPrompt() {
    if (question) promptEl.textContent = last && last.id === question.id ? `${question.prompt} (answered)` : question.prompt;
    show(promptEl, Boolean(question));
  }

  function update() {
    if (stopped) return;
    if (question && homography && !removeButton) {
      removeButton = ctx.buttonSlot({ label: ANSWER_LABEL, size: 'big', onPress: ctx.guard(answer) });
    } else if (!question && removeButton) {
      removeButton();
      removeButton = null;
    }
    if (!question) show(hintEl, false);
    showPrompt();
  }

  function answer() {
    if (stopped || !question) return false;
    const aim = tracking ? finitePoint(ctx.toScene(viewCentre())) : null;
    if (!aim) {
      show(hintEl, true);
      return false;
    }
    show(hintEl, false);
    const body = answerMessage(question.id, aim);
    ctx.room.sendToHost(body);
    last = { id: question.id, x: body.p[0], y: body.p[1] };
    showPrompt();
    return true;
  }

  const offRoom = ctx.room.on(({ body }) => {
    const message = parseQuestionMessage(body);
    if (!message) return;
    if (message.open) question = { id: message.id, prompt: message.prompt };
    else if (question && question.id === message.id) question = null;
    update();
  });
  const offHomography = ctx.onHomography((h) => {
    homography = Boolean(h?.Hcss);
    update();
  });
  const offTracking = ctx.onTracking((on) => {
    tracking = on;
    if (on) show(hintEl, false);
  });

  // The crosshair at the view centre, in CSS px, while the shown picture has a Homography.
  const offDraw = ctx.onDrawOverLayer((g) => {
    if (!question) return;
    const c = viewCentre();
    if (!finitePoint(ctx.toScene(c))) return;
    g.save?.();
    for (const [color, width] of [['rgba(0, 0, 0, 0.6)', 6], [ctx.phoneColor() ?? '#fff', 3]]) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(c.x - 24, c.y);
      g.lineTo(c.x + 24, c.y);
      g.moveTo(c.x, c.y - 24);
      g.lineTo(c.x, c.y + 24);
      g.stroke();
    }
    g.restore?.();
  });

  const api = Object.freeze({
    question: () => (question ? { ...question } : null),
    answer,
    lastAnswer: () => (last ? { ...last } : null),
    controlsShown: () => Boolean(question && removeButton),
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offRoom();
      offHomography();
      offTracking();
      offDraw();
      removeButton?.();
      removeButton = null;
      for (const remove of removeElements) remove();
      question = null;
    },
  };
}
