// Pure logic of the `class-mode` Feature, reached through
// loadFeatureLogic('class-mode'): the Answer book of the screen (the latest
// Answer per Phone for an open Question, nothing for a closed or unknown one)
// and the checks of the messages on "loupe:class-mode". No browser globals:
// everything here runs in Node.
//
// Messages on "loupe:class-mode":
//   screen -> all phones, retained under QUESTION_KEY:
//     { q: id, prompt, open: true }   a Question is open
//     { q: id, open: false }          the Question is closed
//   phone -> screen:
//     { q: id, p: [x, y] }            the Answer: the Aim_Point in Scene_Coordinates
// A Question id is a non-empty string of at most MAX_ID_LENGTH characters or a
// safe integer.

/** The retained key of the current Question. */
export const QUESTION_KEY = 'question';
export const MAX_ID_LENGTH = 64;
export const MAX_PROMPT_LENGTH = 500;
/** Most Questions the book remembers; the oldest closed ones go first. */
export const MAX_QUESTIONS = 100;
/** Most Answers one Question keeps (one per Phone). */
export const MAX_ANSWERS = 1000;

const COORDINATE_LIMIT = 1e6;
const finite = (...values) => values.every((v) => typeof v === 'number' && Number.isFinite(v));
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for a valid Question id. */
export function isQuestionId(id) {
  if (typeof id === 'string') return id.length > 0 && id.length <= MAX_ID_LENGTH;
  return Number.isSafeInteger(id);
}

/** A point { x, y } with finite coordinates inside the coordinate limit, or null. */
function checkPoint(point) {
  if (!point || !finite(point.x, point.y)) return null;
  if (Math.abs(point.x) > COORDINATE_LIMIT || Math.abs(point.y) > COORDINATE_LIMIT) return null;
  return { x: point.x, y: point.y };
}

/** The retained message of an open Question. */
export function openMessage(id, prompt) {
  return { q: id, prompt, open: true };
}

/** The retained message of a closed Question. */
export function closedMessage(id) {
  return { q: id, open: false };
}

/** The Answer message of a phone, rounded to 0.1 scene units. */
export function answerMessage(id, point) {
  return { q: id, p: [Math.round(point.x * 10) / 10, Math.round(point.y * 10) / 10] };
}

/**
 * Checks a Question message from the screen.
 * Returns { id, prompt, open: true }, { id, open: false } or null.
 */
export function parseQuestionMessage(body) {
  if (!isPlainObject(body) || !isQuestionId(body.q)) return null;
  if (body.open === false) return { id: body.q, open: false };
  if (body.open !== true || typeof body.prompt !== 'string' || body.prompt.length > MAX_PROMPT_LENGTH) return null;
  return { id: body.q, prompt: body.prompt, open: true };
}

/** Checks an Answer message from a phone. Returns { id, x, y } or null. */
export function parseAnswerMessage(body) {
  if (!isPlainObject(body) || !isQuestionId(body.q)) return null;
  if (!Array.isArray(body.p) || body.p.length !== 2) return null;
  const point = checkPoint({ x: body.p[0], y: body.p[1] });
  return point ? { id: body.q, x: point.x, y: point.y } : null;
}

/**
 * createAnswerBook() -> book
 *   open(id)                  starts Question `id` with no Answers (an id
 *                             opened again starts over)
 *   close(id) -> boolean      closes an open Question; its Answers stay
 *   isOpen(id), knows(id)
 *   answer(phoneId, id, point, extra)
 *                          -> 'kept' (first Answer of the Phone), 'replaced'
 *                             (a later Answer of the Phone) or 'discarded'
 *                             (closed or unknown Question, bad point or phone)
 *                             `extra` (e.g. { color }) is stored with the Answer.
 *   answers(id)               copies [{ phoneId, x, y, ...extra }], in the
 *                             order of each Phone's latest Answer; [] for an
 *                             unknown id
 */
export function createAnswerBook({ maxQuestions = MAX_QUESTIONS, maxAnswers = MAX_ANSWERS } = {}) {
  const questions = new Map(); // id -> { open, answers: Map(phoneId -> answer) }

  function forget() {
    // Drops the oldest closed Questions first, then the oldest open ones.
    while (questions.size > maxQuestions) {
      let victim;
      for (const [id, q] of questions) {
        if (!q.open) {
          victim = id;
          break;
        }
      }
      if (victim === undefined) victim = questions.keys().next().value;
      questions.delete(victim);
    }
  }

  return {
    open(id) {
      if (!isQuestionId(id)) throw new TypeError('openQuestion: id must be a non-empty string of at most 64 characters or an integer');
      questions.delete(id);
      questions.set(id, { open: true, answers: new Map() });
      forget();
    },
    close(id) {
      const q = questions.get(id);
      if (!q || !q.open) return false;
      q.open = false;
      return true;
    },
    isOpen: (id) => questions.get(id)?.open === true,
    knows: (id) => questions.has(id),
    answer(phoneId, id, point, extra = {}) {
      const q = questions.get(id);
      if (!q || !q.open) return 'discarded';
      if (typeof phoneId !== 'string' || !phoneId) return 'discarded';
      const p = checkPoint(point);
      if (!p) return 'discarded';
      const had = q.answers.delete(phoneId);
      if (!had && q.answers.size >= maxAnswers) return 'discarded';
      q.answers.set(phoneId, { ...extra, phoneId, x: p.x, y: p.y });
      return had ? 'replaced' : 'kept';
    },
    answers(id) {
      const q = questions.get(id);
      return q ? [...q.answers.values()].map((a) => ({ ...a })) : [];
    },
  };
}
