// Property 27: the clock offset estimate stays within its delay-dependent
// bound. Pairs are built from a known true offset and known one-way delays, so
// the estimate can be compared with the truth. Pure logic, no pages and no clock.
// Validates: Requirements 17.10, 17.11, 17.13
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, float } from '../rng.js';

const { estimateOffset, roundTrip, parseRequest, parseReply } = await loadFeatureLogic('clock');

/**
 * One request/reply pair. `offset` is the screen's clock minus the phone's,
 * `up` and `down` the one-way delays, `hold` the time the screen kept the request.
 */
function makePair({ offset, local, up, down, hold }) {
  const t0 = local;
  const t1 = t0 + up + offset;
  const t2 = t1 + hold;
  const t3 = t0 + up + hold + down;
  return { t0, t1, t2, t3 };
}

function scenario(rng) {
  const offset = float(rng, -1e6, 1e6);
  const count = int(rng, 1, 14);
  return { offset, count, local: float(rng, 0, 1e6), delays: Array.from({ length: count }, () => [float(rng, 0.5, 400), float(rng, 0.5, 400), float(rng, 0, 5)]) };
}

function pairsOf({ offset, local, delays }, symmetric) {
  return delays.map(([up, down, hold], i) => makePair({ offset, local: local + i * 1000, up, down: symmetric ? up : down, hold }));
}

test('with the same delay each way the estimate is within 5 ms of the true offset', async () => {
  await forAll(2701, scenario, 200, (s) => {
    const estimate = estimateOffset(pairsOf(s, true));
    assert.ok(Math.abs(estimate - s.offset) <= 5, `off by ${Math.abs(estimate - s.offset)} ms`);
  });
});

test('with different delays each way the estimate is within half the shortest round trip', async () => {
  await forAll(2702, scenario, 200, (s) => {
    const pairs = pairsOf(s, false);
    const estimate = estimateOffset(pairs);
    const shortest = Math.min(...pairs.slice(-8).map(roundTrip));
    const error = Math.abs(estimate - s.offset);
    assert.ok(error <= shortest / 2 + 1e-6, `off by ${error} ms, half the shortest round trip is ${shortest / 2} ms`);
  });
});

test('only the last 8 pairs count, and the one with the shortest round trip wins', () => {
  const offset = 250;
  const quick = makePair({ offset, local: 0, up: 1, down: 1, hold: 0 }); // would win, but is the 9th from the end
  const slow = (i) => makePair({ offset: offset + 40, local: 1000 * (i + 1), up: 300, down: 20, hold: 0 }); // 160 ms off
  const nine = [quick, ...Array.from({ length: 8 }, (_, i) => slow(i))];
  assert.equal(estimateOffset(nine), offset + 40 + (300 - 20) / 2, 'the old quick pair is out of the window');
  assert.equal(estimateOffset(nine.slice(0, 8)), offset, 'with it in the window it wins');
});

test('no pairs, or pairs that are not numbers, give null', () => {
  assert.equal(estimateOffset([]), null);
  assert.equal(estimateOffset(undefined), null);
  assert.equal(estimateOffset([{ t0: 1, t1: NaN, t2: 2, t3: 3 }, null, { t0: 5, t1: 5, t2: 5, t3: 1 }]), null, 'a negative round trip is ignored');
});

test('requests and replies from the room are checked', () => {
  assert.deepEqual(parseRequest({ k: 'req', n: 3, t0: 12.5 }), { n: 3, t0: 12.5 });
  assert.equal(parseRequest({ k: 'req', n: -1, t0: 1 }), null);
  assert.equal(parseRequest({ k: 'rep', n: 1, t0: 1 }), null);
  assert.equal(parseRequest({ k: 'req', n: 1, t0: 'x' }), null);
  assert.deepEqual(parseReply({ k: 'rep', n: 3, t0: 1, t1: 2, t2: 3 }), { n: 3, t0: 1, t1: 2, t2: 3 });
  assert.equal(parseReply({ k: 'rep', n: 3, t0: 1, t1: 3, t2: 2 }), null, 'the screen cannot reply before it received');
  assert.equal(parseReply({ k: 'rep', n: 3, t0: 1, t1: 2 }), null);
  assert.equal(parseReply(null), null);
});
