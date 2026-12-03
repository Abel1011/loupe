// Static files: the server only ever serves files inside the project folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startTestServer } from './helpers.js';
import { forAll, int, pick } from './rng.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server;

before(async () => {
  server = await startTestServer();
});
after(() => server.close());

// Sends the path exactly as written (no client-side normalisation).
function get(rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.port, method: 'GET', path: rawPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const SEGMENTS = ['lib', 'core', 'protocol.js', 'tests', 'rng.js', '..', '.', '%2e%2e', '%2E%2E', 'package.json',
  '%2f..', '%5c..%5c', '..%2f..', '.git', '.kiro', 'nope.txt', 'BRIEF.md', 'server.mjs', '%2e', 'lib%2findex.js'];

test('Feature: loupe-core, Property 1: Static path containment', async () => {
  await forAll(1001, (rng) => {
    const n = int(rng, 1, 5);
    return '/' + Array.from({ length: n }, () => pick(rng, SEGMENTS)).join('/');
  }, 150, async (rawPath) => {
    const res = await get(rawPath);
    const decoded = decodeURIComponent(rawPath);
    const resolved = path.resolve(ROOT, decoded.replace(/^\/+/, ''));
    const rel = path.relative(ROOT, resolved);
    const outside = rel.startsWith('..') || path.isAbsolute(rel);
    if (outside) {
      assert.equal(res.status, 403, `${rawPath} escapes the root`);
      return;
    }
    assert.ok(res.status === 200 || res.status === 404, `${rawPath} gave ${res.status}`);
    if (res.status === 200) {
      assert.ok(existsSync(resolved) && statSync(resolved).isFile());
      assert.deepEqual(res.body, readFileSync(resolved));
      assert.ok(!rel.split(path.sep).some((s) => s.startsWith('.')), 'hidden files are never served');
    }
  });
});

test('absolute and drive paths are refused', async () => {
  assert.equal((await get('/C:/Windows/win.ini')).status, 403);
  assert.equal((await get('/..%2f..%2fetc%2fpasswd')).status, 403);
  assert.equal((await get('/%2fetc%2fpasswd')).status, 404, 'a leading encoded slash stays inside the root');
  assert.equal((await get('/..%5c..%5cWindows')).status, 403);
});

test('missing files give 404 and scripts are served as text/javascript', async () => {
  assert.equal((await get('/no/such/file.js')).status, 404);
  assert.equal((await get('/.git/config')).status, 404);
  const js = await get('/lib/index.js');
  assert.equal(js.status, 200);
  assert.match(js.type, /^text\/javascript/);
  const page = await get('/screen');
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/html/);
});
