// Automatic reconnect: the wait schedule and what the screen and phones do when the link drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackoff, createRoomClientState, BACKOFF_MIN_MS, BACKOFF_MAX_MS } from '../lib/index.js';
import { forAll, bool, int } from './rng.js';

test('Feature: loupe-core, Property 28: Reconnect backoff doubles, caps and resets', async () => {
  await forAll(10001, (rng) => Array.from({ length: int(rng, 1, 40) }, () => bool(rng, 0.7)), 300, (outcomes) => {
    const b = createBackoff();
    let model = BACKOFF_MIN_MS;
    for (const failed of outcomes) {
      const wait = b.nextDelay();
      assert.equal(wait, model);
      assert.ok(wait >= BACKOFF_MIN_MS && wait <= BACKOFF_MAX_MS);
      if (failed) {
        b.onFailure();
        model = Math.min(BACKOFF_MAX_MS, model * 2);
      } else {
        b.onSuccess();
        model = BACKOFF_MIN_MS;
      }
    }
  });
  const b = createBackoff();
  const waits = [];
  for (let i = 0; i < 7; i++) {
    waits.push(b.nextDelay());
    b.onFailure();
  }
  assert.deepEqual(waits, [500, 1000, 2000, 4000, 8000, 8000, 8000]);
});

const waitsOf = (actions) => actions.filter((a) => a.type === 'open-socket').map((a) => a.delay);
const sends = (actions) => actions.filter((a) => a.type === 'send').map((a) => a.msg);

test('a screen that loses its link retries with growing waits and re-hosts the same room', () => {
  const s = createRoomClientState({ role: 'host', roomId: 'r1' });
  assert.deepEqual(waitsOf(s.on({ type: 'start' })), [0]);
  assert.deepEqual(sends(s.on({ type: 'open' })), [{ t: 'host', room: 'r1' }]);
  s.on({ type: 'accepted' });
  assert.equal(s.state, 'connected');
  assert.deepEqual(waitsOf(s.on({ type: 'close' })), [500]);
  assert.equal(s.state, 'reconnecting');
  assert.deepEqual(waitsOf(s.on({ type: 'close' })), [1000]); // attempt 1 failed
  assert.deepEqual(waitsOf(s.on({ type: 'close' })), [2000]); // attempt 2 failed
  assert.deepEqual(sends(s.on({ type: 'open' })), [{ t: 'host', room: 'r1' }]);
  s.on({ type: 'accepted' });
  assert.equal(s.state, 'connected');
  assert.deepEqual(waitsOf(s.on({ type: 'close' })), [500], 'backoff was reset');
});

test('a screen stops reconnecting when another screen holds its room', () => {
  const s = createRoomClientState({ role: 'host', roomId: 'r1' });
  s.on({ type: 'start' });
  s.on({ type: 'open' });
  s.on({ type: 'accepted' });
  s.on({ type: 'close' });
  s.on({ type: 'open' });
  const actions = s.on({ type: 'error', reason: 'host-conflict' });
  assert.ok(actions.some((a) => a.type === 'stop'));
  assert.equal(s.state, 'stopped');
  assert.deepEqual(s.on({ type: 'close' }), []);
});

test('a phone rejoins with its token, keeps its id, and waits while the screen is gone', () => {
  const s = createRoomClientState({ role: 'phone', roomId: 'r2' });
  s.on({ type: 'start' });
  assert.deepEqual(sends(s.on({ type: 'open' })), [{ t: 'join', room: 'r2' }]);
  s.on({ type: 'accepted', phoneId: 'p1', token: 'tok' });
  assert.equal(s.phoneId, 'p1');
  assert.equal(s.touchesAllowed(), true);
  s.on({ type: 'close' });
  assert.equal(s.touchesAllowed(), false);
  assert.deepEqual(sends(s.on({ type: 'open' })), [{ t: 'join', room: 'r2', token: 'tok' }]);
  s.on({ type: 'accepted', phoneId: 'p1', token: 'tok', resumed: true });
  assert.equal(s.resumed, true);
  assert.equal(s.phoneId, 'p1');
  s.on({ type: 'host-left' });
  assert.equal(s.state, 'host-gone');
  assert.equal(s.touchesAllowed(), false);
  s.on({ type: 'host-back' });
  assert.equal(s.touchesAllowed(), true);
  // A rejoin after the phone's grace period gives a new id.
  s.on({ type: 'close' });
  s.on({ type: 'open' });
  s.on({ type: 'accepted', phoneId: 'p9', token: 'tok2' });
  assert.equal(s.resumed, false);
  assert.equal(s.phoneId, 'p9');
});

test('a phone that joins while the screen is gone starts out waiting for it', () => {
  const s = createRoomClientState({ role: 'phone', roomId: 'r4' });
  s.on({ type: 'start' });
  s.on({ type: 'open' });
  s.on({ type: 'accepted', phoneId: 'p1', token: 't', hostGone: true });
  assert.equal(s.state, 'host-gone');
  assert.equal(s.touchesAllowed(), false);
  s.on({ type: 'host-back' });
  assert.equal(s.state, 'connected');
});

test('a phone stops when the room is closed', () => {
  const s = createRoomClientState({ role: 'phone', roomId: 'r3' });
  s.on({ type: 'start' });
  s.on({ type: 'open' });
  s.on({ type: 'accepted', phoneId: 'p1', token: 't' });
  const actions = s.on({ type: 'room-closed' });
  assert.ok(actions.some((a) => a.type === 'show' && a.status === 'room-closed'));
  assert.equal(s.state, 'stopped');
  assert.deepEqual(s.on({ type: 'close' }), []);
});
