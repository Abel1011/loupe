// Join URL: phones open the lens page through the HTTPS tunnel when one is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJoinUrl, isValidHttpsUrl } from '../lib/index.js';
import { forAll, string, pick, int } from './rng.js';

test('Feature: loupe-core, Property 23: Join URL composition and fallback', async () => {
  await forAll(9101, (rng) => ({
    roomId: string(rng, 4, 10),
    appPath: '/' + string(rng, 1, 6) + '/' + string(rng, 1, 8) + '.js',
    ownOrigin: pick(rng, ['http://localhost:3000', 'http://127.0.0.1:' + int(rng, 1024, 9999), 'http://192.168.1.20:3000']),
    kind: pick(rng, ['none', 'valid', 'invalid']),
    host: string(rng, 3, 10).toLowerCase() + '.trycloudflare.com',
    bad: pick(rng, ['http://example.com', 'ftp://x.y', 'not a url', 'https://', '']),
  }), 300, ({ roomId, appPath, ownOrigin, kind, host, bad }) => {
    const publicParam = kind === 'none' ? null : kind === 'valid' ? `https://${host}/` : bad;
    const result = buildJoinUrl({ ownOrigin, publicParam, roomId, appPath });
    const u = new URL(result.url);
    assert.equal(u.pathname, '/lens');
    assert.equal(u.searchParams.get('room'), roomId);
    assert.equal(u.searchParams.get('app'), appPath);
    if (kind === 'valid') {
      assert.equal(u.origin, `https://${host}`);
      assert.equal(result.error, undefined);
    } else {
      assert.equal(u.origin, new URL(ownOrigin).origin);
      if (kind === 'invalid') assert.ok(result.error.includes(JSON.stringify(bad)), 'error names the value');
      else assert.equal(result.error, undefined);
    }
  });
  assert.equal(isValidHttpsUrl('https://abc.trycloudflare.com'), true);
  assert.equal(isValidHttpsUrl('http://abc.trycloudflare.com'), false);
});
