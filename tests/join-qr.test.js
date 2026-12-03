// Join QR code: the screen shows a QR code for the join URL, built by the
// vendored qrcode-generator, and falls back to the URL as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildJoinQr, renderJoinQr, buildJoinUrl } from '../lib/index.js';
import qrcode from '../lib/vendor/qrcode.mjs';
import { createFakeDocument } from './fake-dom.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url));

function spyFactory() {
  const calls = [];
  const factory = (typeNumber, level) => {
    const call = { typeNumber, level, data: [] };
    calls.push(call);
    const real = qrcode(typeNumber, level);
    return {
      addData: (d) => {
        call.data.push(d);
        real.addData(d);
      },
      make: () => real.make(),
      getModuleCount: () => real.getModuleCount(),
      isDark: (r, c) => real.isDark(r, c),
    };
  };
  return { factory, calls };
}

test('the join URL is what the QR module encodes, with room, app and the right origin', () => {
  const cases = [
    { publicParam: null, origin: 'http://localhost:3000' },
    { publicParam: 'https://bright-fox.trycloudflare.com', origin: 'https://bright-fox.trycloudflare.com' },
  ];
  for (const { publicParam, origin } of cases) {
    const { url } = buildJoinUrl({ ownOrigin: 'http://localhost:3000', publicParam, roomId: 'abc123', appPath: '/tests/apps/counter-app.js' });
    const spy = spyFactory();
    const result = buildJoinQr(url, spy.factory);
    assert.equal(result.ok, true);
    assert.equal(spy.calls.length, 1);
    assert.equal(spy.calls[0].typeNumber, 0, 'the QR module picks the version');
    assert.equal(spy.calls[0].level, 'M');
    assert.deepEqual(spy.calls[0].data, [url]);
    const u = new URL(spy.calls[0].data[0]);
    assert.equal(u.origin, origin);
    assert.equal(u.searchParams.get('room'), 'abc123');
    assert.equal(u.searchParams.get('app'), '/tests/apps/counter-app.js');
  }
});

test('the vendored QR module produces a QR code and the screen draws it with the URL', () => {
  const url = 'https://bright-fox.trycloudflare.com/lens?room=abc123&app=%2Ftests%2Fapps%2Fcounter-app.js';
  const qr = buildJoinQr(url);
  assert.equal(qr.ok, true);
  assert.ok(qr.moduleCount >= 21);
  assert.equal(qr.isDark(0, 0), true, 'top-left finder pattern');
  const doc = createFakeDocument();
  const shown = renderJoinQr(doc.body, url);
  assert.equal(shown.ok, true);
  const canvas = doc.body.findAll('loupe-join-qr')[0];
  assert.ok(canvas.ops.some((o) => o.fillStyle === '#000'), 'dark modules are drawn');
  assert.equal(doc.body.findAll('loupe-join-url')[0].textContent, url);
});

test('when the QR module fails, the screen shows the URL and says the QR code could not be built', () => {
  const url = 'http://localhost:3000/lens?room=r&app=%2Fx.js';
  const broken = () => {
    throw new Error('too long');
  };
  assert.equal(buildJoinQr(url, broken).ok, false);
  const doc = createFakeDocument();
  const shown = renderJoinQr(doc.body, url, broken);
  assert.equal(shown.ok, false);
  assert.match(doc.body.findAll('loupe-error')[0].textContent, /QR code could not be built/);
  assert.equal(doc.body.findAll('loupe-join-url')[0].textContent, url);
  assert.equal(doc.body.findAll('loupe-join-qr').length, 0);
});

test('the vendored files are unmodified and there are no package dependencies', () => {
  assert.equal(typeof qrcode, 'function', 'qrcode.mjs is an ES module with a default export');
  const recorded = read('lib/vendor/qrcode.sha256').toString('utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(recorded.length, 2);
  for (const line of recorded) {
    const [hash, name] = line.trim().split(/\s+/);
    const actual = createHash('sha256').update(read(`lib/vendor/${name}`)).digest('hex');
    assert.equal(actual, hash, `${name} matches its recorded SHA-256`);
  }
  assert.match(read('lib/vendor/qrcode.LICENSE').toString('utf8'), /^MIT License/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});
