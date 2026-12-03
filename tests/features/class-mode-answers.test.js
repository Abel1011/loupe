// Property 29: Class-mode keeps the latest answer and discards invalid ones.
// **Validates: Requirements 19.5, 19.6**
//
// A random stream of opens, closes and Answers (some for Questions never
// opened) is fed to the Answer book through loadFeatureLogic, the way the
// screen feeds it. The expected Answers are worked out from the stream
// itself: an Answer counts only inside the window between a Question's last
// open and the close after it, and only a Phone's latest Answer in that
// window is kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, float, pick } from '../rng.js';

const classMode = await loadFeatureLogic('class-mode');

const IDS = ['q1', 'q2', 7, 'never'];
const OPENED = ['q1', 'q2', 7];
const PHONES = ['p1', 'p2', 'p3', 'p4'];

function streamOf(rng) {
  const n = int(rng, 1, 80);
  const ops = [];
  for (let i = 0; i < n; i++) {
    const r = rng();
    if (r < 0.15) ops.push({ kind: 'open', id: pick(rng, OPENED) });
    else if (r < 0.25) ops.push({ kind: 'close', id: pick(rng, IDS) });
    else ops.push({ kind: 'answer', phoneId: pick(rng, PHONES), id: pick(rng, IDS), point: { x: float(rng, -100, 2000), y: float(rng, -100, 1200) } });
  }
  return ops;
}

/** Whether Question `id` is open just before op `i`: its last open or close before i was an open. */
function openBefore(ops, i, id) {
  for (let j = i - 1; j >= 0; j--) {
    if (ops[j].id !== id) continue;
    if (ops[j].kind === 'open') return true;
    if (ops[j].kind === 'close') return false;
  }
  return false;
}

/** The latest Answer per Phone inside the window after the last open of `id`, ordered by that latest Answer. */
function expectedAnswers(ops, id) {
  const start = ops.findLastIndex((o) => o.kind === 'open' && o.id === id);
  if (start < 0) return [];
  let end = ops.findIndex((o, j) => j > start && o.kind === 'close' && o.id === id);
  if (end < 0) end = ops.length;
  const latest = new Map();
  for (let j = start + 1; j < end; j++) {
    const o = ops[j];
    if (o.kind === 'answer' && o.id === id) latest.set(o.phoneId, j);
  }
  return [...latest.entries()].sort((a, b) => a[1] - b[1]).map(([phoneId, j]) => ({ phoneId, x: ops[j].point.x, y: ops[j].point.y }));
}

test('class-mode Property 29: the latest Answer per Phone for an open Question, nothing for a closed or unknown one', async () => {
  await forAll(2900, streamOf, 300, (ops) => {
    const book = classMode.createAnswerBook();
    const seenBy = new Map(); // `${id}\0${phoneId}` -> answered since the last open
    ops.forEach((o, i) => {
      if (o.kind === 'open') {
        book.open(o.id);
        for (const key of [...seenBy.keys()]) if (key.startsWith(`${o.id}\u0000`)) seenBy.delete(key);
      } else if (o.kind === 'close') {
        assert.equal(book.close(o.id), openBefore(ops, i, o.id), `close ${o.id} at ${i}`);
      } else {
        const result = book.answer(o.phoneId, o.id, o.point);
        if (!openBefore(ops, i, o.id)) assert.equal(result, 'discarded', `Answer ${i} for a closed or unknown Question`);
        else {
          const key = `${o.id}\u0000${o.phoneId}`;
          assert.equal(result, seenBy.has(key) ? 'replaced' : 'kept', `Answer ${i}`);
          seenBy.set(key, true);
        }
      }
    });
    for (const id of IDS) assert.deepEqual(book.answers(id), expectedAnswers(ops, id), `Answers of ${id}`);
    assert.deepEqual(book.answers('never'), []);
    assert.equal(book.knows('never'), false);
  });
});

test('class-mode: Answers with a bad point or phone are discarded, and the Answer messages are checked', () => {
  const book = classMode.createAnswerBook();
  book.open('q');
  assert.equal(book.answer('p1', 'q', { x: NaN, y: 1 }), 'discarded');
  assert.equal(book.answer('p1', 'q', { x: 1e7, y: 1 }), 'discarded');
  assert.equal(book.answer('', 'q', { x: 1, y: 1 }), 'discarded');
  assert.equal(book.answer('p1', 'q', { x: 1, y: 2 }, { color: '#f00' }), 'kept');
  assert.deepEqual(book.answers('q'), [{ phoneId: 'p1', color: '#f00', x: 1, y: 2 }]);
  assert.throws(() => book.open(''), /id/);

  assert.deepEqual(classMode.parseAnswerMessage(classMode.answerMessage('q', { x: 10.04, y: 20.06 })), { id: 'q', x: 10, y: 20.1 });
  for (const bad of [null, [], { q: 'q' }, { q: '', p: [1, 2] }, { q: 'q', p: [1] }, { q: 'q', p: [1, 'a'] }, { q: 1.5, p: [1, 2] }]) {
    assert.equal(classMode.parseAnswerMessage(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(classMode.parseQuestionMessage(classMode.openMessage(3, 'Which?')), { id: 3, prompt: 'Which?', open: true });
  assert.deepEqual(classMode.parseQuestionMessage(classMode.closedMessage(3)), { id: 3, open: false });
  assert.equal(classMode.parseQuestionMessage({ q: 3, open: true }), null, 'an open Question needs a prompt');
  assert.equal(classMode.parseQuestionMessage({ q: 3, prompt: 'x'.repeat(501), open: true }), null);
});

test('class-mode: the book forgets the oldest closed Questions first', () => {
  const book = classMode.createAnswerBook({ maxQuestions: 3 });
  book.open('a');
  book.open('b');
  book.close('a');
  book.open('c');
  book.open('d');
  assert.equal(book.knows('a'), false, 'the closed Question went first');
  assert.ok(['b', 'c', 'd'].every((id) => book.isOpen(id)));
});
