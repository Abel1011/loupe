// Room protocol: what goes on the wire between the relay, the screen and the phones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, parse, acceptForApp, channelOf, MESSAGE_LIMIT, MESSAGE_TYPES, LIBRARY_CHANNEL } from '../lib/index.js';
import { forAll, int, string, pick, bool, utf8String } from './rng.js';

function body(rng) {
  return pick(rng, [
    () => ({ x: int(rng, -1000, 1000), label: utf8String(rng, int(rng, 0, 10)) }),
    () => [int(rng, 0, 9), string(rng), bool(rng)],
    () => utf8String(rng, int(rng, 0, 20)),
    () => int(rng, -5, 5),
    () => null,
  ])();
}

// One well-formed message of every type, with random contents.
function message(rng, type = pick(rng, MESSAGE_TYPES)) {
  const id = () => string(rng, 1, 8);
  switch (type) {
    case 'host': return { t: 'host', room: id() };
    case 'join': return bool(rng) ? { t: 'join', room: id(), token: id() } : { t: 'join', room: id() };
    case 'welcome': {
      const w = { t: 'welcome', phoneId: id(), token: id() };
      if (bool(rng)) w.resumed = true;
      if (bool(rng)) w.hostGone = true;
      return w;
    }
    case 'joined': return { t: 'joined', phoneId: id() };
    case 'left': return { t: 'left', phoneId: id() };
    case 'host-left': return { t: 'host-left' };
    case 'host-back': return { t: 'host-back' };
    case 'room-closed': return { t: 'room-closed' };
    case 'screen': return { t: 'screen', channel: LIBRARY_CHANNEL, number: int(rng, 0, 50) };
    case 'to': return { t: 'to', phoneId: id(), channel: id(), body: body(rng) };
    case 'all': return bool(rng) ? { t: 'all', channel: id(), body: body(rng), retain: id() } : { t: 'all', channel: id(), body: body(rng) };
    case 'up': return bool(rng) ? { t: 'up', channel: id(), body: body(rng), from: id() } : { t: 'up', channel: id(), body: body(rng) };
    case 'unretain': return { t: 'unretain', channel: id(), retain: id() };
    case 'error': return { t: 'error', reason: id(), message: utf8String(rng, 10) };
    default: throw new Error(type);
  }
}

test('Feature: loupe-core, Property 5: Protocol build/parse round trip', async () => {
  await forAll(5001, (rng) => message(rng), 300, (m) => {
    const result = parse(build(m));
    assert.equal(result.ok, true);
    assert.deepEqual(result.msg, m);
  });
  for (const type of MESSAGE_TYPES) {
    const m = message(() => 0.3, type);
    assert.deepEqual(parse(build(m)).msg, m, `round trip for ${type}`);
  }
});

test('build refuses a message larger than the 64 KB limit', () => {
  assert.equal(MESSAGE_LIMIT, 65536);
  const big = { t: 'all', channel: 'demo', body: 'x'.repeat(MESSAGE_LIMIT) };
  assert.throws(() => build(big), /64 KB/);
  const fits = { t: 'all', channel: 'demo', body: 'x'.repeat(MESSAGE_LIMIT - 100) };
  assert.equal(parse(build(fits)).ok, true);
});

test('Feature: loupe-core, Property 6: Malformed messages are rejected, well-formed accepted', async () => {
  await forAll(5002, (rng) => ({ good: message(rng), junk: utf8String(rng, int(rng, 0, 20)), noType: { room: string(rng) } }), 200, (v) => {
    assert.equal(parse(build(v.good)).ok, true);
    const junk = parse('{' + v.junk);
    assert.equal(junk.ok, false);
    assert.equal(junk.reason, 'invalid-json');
    const missing = parse(JSON.stringify(v.noType));
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, 'missing-type');
    assert.match(missing.message, /"t"/);
  });
  assert.equal(parse(JSON.stringify({ t: 'host' })).reason, 'missing-field');
  assert.equal(parse(JSON.stringify({ t: 'nope' })).reason, 'unknown-type');
});

test('Feature: loupe-core, Property 7: Channel isolation', async () => {
  await forAll(5003, (rng) => {
    const c1 = string(rng, 1, 4);
    return { c1, c2: bool(rng) ? c1 : string(rng, 1, 4) };
  }, 300, ({ c1, c2 }) => {
    const m = { t: 'all', channel: c1, body: 1 };
    assert.equal(channelOf(m), c1);
    assert.equal(acceptForApp(m, c2), c1 === c2);
  });
  assert.equal(acceptForApp({ t: 'host-left' }, 'demo'), false);
});

test('unretain names one retained key by channel and carries no body', () => {
  const m = { t: 'unretain', channel: 'loupe:sharp', retain: 'part-3' };
  assert.deepEqual(parse(build(m)).msg, m);
  assert.equal(parse(JSON.stringify({ t: 'unretain', channel: 'demo' })).reason, 'missing-field');
  assert.equal(parse(JSON.stringify({ t: 'unretain', retain: 'k' })).reason, 'missing-field');
  assert.equal(parse(JSON.stringify({ t: 'unretain', channel: 'demo', retain: '' })).reason, 'invalid-field');
  assert.equal(parse(JSON.stringify({ ...m, body: 1 })).reason, 'invalid-field');
  assert.throws(() => build({ ...m, body: {} }), /invalid "body"/);
});
