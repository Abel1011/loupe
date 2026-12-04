// Tests of the Kiro hook scripts in .kiro/hooks/scripts/, run as a hook would:
// `node <script>` with the hook event as JSON on stdin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = (name) => path.join(ROOT, '.kiro', 'hooks', 'scripts', name);

function run(name, args = [], event = undefined) {
  const result = spawnSync(process.execPath, [script(name), ...args], {
    cwd: ROOT,
    input: event === undefined ? '' : JSON.stringify(event),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  return { code: result.status, out: result.stdout.trim(), err: result.stderr };
}

test('related-tests maps a Feature file to the Feature tests (path from stdin, nested field)', () => {
  const { code, out } = run('related-tests.mjs', ['--list'], { tool_input: { path: 'lib/features/thumb/index.js' } });
  assert.equal(code, 0);
  assert.match(out, /^OK /);
  const files = out.split('\n').slice(1);
  assert.ok(files.includes('tests/features/thumb-layout.test.js'), out);
  assert.ok(files.includes('tests/features/thumb-page.test.js'), out);
  assert.ok(files.includes('tests/structure.test.js'), out);
});

test('related-tests accepts a file:// uri and a path in argv', () => {
  const uri = pathToFileURL(path.join(ROOT, 'lib', 'features', 'thumb', 'index.js')).href;
  const fromEvent = run('related-tests.mjs', ['--list'], { event: { uri } });
  const fromArgv = run('related-tests.mjs', ['lib/features/thumb/index.js', '--list']);
  assert.equal(fromEvent.out, fromArgv.out);
  assert.match(fromArgv.out, /thumb-page\.test\.js/);
});

test('related-tests maps a test file to itself and ignores files outside lib and tests', () => {
  const own = run('related-tests.mjs', ['tests/contract.test.js', '--list']);
  assert.equal(own.out, 'OK tests/contract.test.js\ntests/contract.test.js');
  const other = run('related-tests.mjs', ['README.md', '--list']);
  assert.match(other.out, /^OK nothing to run/);
});

test('related-tests tolerates empty and invalid stdin', () => {
  const empty = run('related-tests.mjs', ['--list']);
  assert.equal(empty.code, 0);
  assert.match(empty.out, /^OK/);
  const bad = spawnSync(process.execPath, [script('related-tests.mjs'), '--list'], { cwd: ROOT, input: '{not json', encoding: 'utf8' });
  assert.equal(bad.status, 0);
  assert.match(bad.stdout, /^OK/);
});

test('check-feature-docs reports OK for thumb on the current repo', () => {
  const { code, out } = run('check-feature-docs.mjs', [], { file: 'lib/features/thumb/index.js' });
  assert.equal(code, 0);
  assert.match(out, /^OK thumb: registry, README, tasks and product\.md agree/);
});

test('check-feature-docs --all checks every registry Feature and starts with OK or FAIL', () => {
  const { code, out } = run('check-feature-docs.mjs', ['--all']);
  assert.equal(code, 0);
  assert.match(out, /^(OK|FAIL)/);
});

test('check-app validates a valid and an invalid app module', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'loupe-hook-'));
  try {
    const lib = pathToFileURL(path.join(ROOT, 'lib', 'index.js')).href;
    const good = path.join(dir, 'good.js');
    writeFileSync(good, `import { DEFAULT_SCENE } from '${lib}';
export default {
  id: 'hook-good',
  scene: DEFAULT_SCENE,
  meta: { name: 'Good app' },
  features: ['thumb'],
  screen: { setup() {}, draw() {} },
  lens: { setup() {}, draw() {} },
};
`);
    const bad = path.join(dir, 'bad.js');
    writeFileSync(bad, 'export default { id: "", screen: {}, lens: { setup() {}, draw() {} } };\n');
    const ok = run('check-app.mjs', ['--file', good]);
    assert.equal(ok.code, 0);
    assert.match(ok.out, /^OK /, ok.out);
    assert.match(ok.out, /Good app/);
    assert.match(ok.out, /features: thumb/);
    assert.match(ok.out, /no tests yet/);
    const fail = run('check-app.mjs', ['--file', bad]);
    assert.equal(fail.code, 0);
    assert.match(fail.out, /^FAIL /, fail.out);
    assert.match(fail.out, /id: expected/);
    assert.match(fail.out, /screen\.setup: expected a function/);
    assert.match(fail.err, /^FAIL /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check-app ignores files outside apps/', () => {
  const { code, out } = run('check-app.mjs', ['lib/index.js']);
  assert.equal(code, 0);
  assert.match(out, /^OK nothing to run/);
});

test('related-tests really runs the mapped tests when the event comes on stdin, as Kiro sends it, and finishes', () => {
  const started = Date.now();
  const { code, out } = run('related-tests.mjs', [], { hook_event_name: 'PostFileSave', file_path: 'tests/structure.test.js' });
  assert.equal(code, 0);
  assert.match(out, /^OK tests\/structure\.test\.js: \d+ tests, \d+ passed, 0 failed/, out);
  assert.ok(Date.now() - started < 50000, 'the run ends on its own instead of waiting on the hook\'s stdin');
});

test('a byte order mark before the event JSON, as PowerShell writes it, is ignored', () => {
  const result = spawnSync(process.execPath, [script('related-tests.mjs'), '--list'], {
    cwd: ROOT,
    input: `﻿${JSON.stringify({ file_path: 'lib/features/thumb/index.js' })}`,
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^OK lib\/features\/thumb\/index\.js/, result.stdout);
});

test('check-app --quick only validates the app, so a hook on every save stays fast', () => {
  const started = Date.now();
  const { code, out } = run('check-app.mjs', ['--quick', '--file', 'tests/apps/aim-app.js']);
  assert.equal(code, 0);
  assert.match(out, /^OK tests\/apps\/aim-app\.js:/, out);
  assert.ok(!/tests: /.test(out), 'no test run in quick mode');
  assert.ok(Date.now() - started < 10000, 'it answers in a few seconds at most');
});

test('related-tests --changed runs the tests of every changed file once and reports one line first', () => {
  const { code, out } = run('related-tests.mjs', ['--changed'], { hook_event_name: 'Stop' });
  assert.equal(code, 0);
  assert.match(out.split('\n')[0], /^(OK|FAIL|TIMEOUT) /, out);
});
