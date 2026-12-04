// Validates a Loupe app against the app contract and runs the app's own tests.
// Usage: node .kiro/hooks/scripts/check-app.mjs [path] [--file <app module>] [--quick]
// `--quick` only validates the module (about 0.3 s), for hooks that fire on every save; the app's
// tests then run once when the agent stops (related-tests.mjs --changed).
// The path (argv[2] or the hook event) can be apps/<name>/app.js, apps/<name>.js or any
// other file in apps/<name>/ (the sibling app.js is checked). `--file` checks that module
// directly (used by tests); the tests then come from the module's own folder.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { REPO, ROOT, pathToFileURL, readEvent, report, findPath, runNodeTests } from './lib.mjs';

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/') || '.';

function locate() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--file');
  if (i >= 0 && argv[i + 1]) {
    const abs = path.resolve(ROOT, argv[i + 1]);
    return { appFile: abs, testDir: path.dirname(abs), direct: true };
  }
  const raw = argv.find((a) => !a.startsWith('--')) ?? findPath(readEvent());
  if (!raw) return undefined;
  const abs = path.resolve(ROOT, raw);
  const parts = rel(abs).split('/');
  if (parts[0] !== 'apps' || parts.length < 2) return null;
  if (parts.length === 2) {
    // apps/<name>.js (single-file app)
    return { appFile: abs, testDir: path.dirname(abs), single: true };
  }
  const dir = path.resolve(ROOT, 'apps', parts[1]);
  return { appFile: path.join(dir, 'app.js'), testDir: dir };
}

async function main() {
  const where = locate();
  if (where === undefined || where === null) {
    report('OK', [where === null ? 'nothing to run: file is not under apps/' : 'nothing to run (no file path found)']);
    return;
  }
  const lines = [];
  let failed = false;
  const { appFile, testDir } = where;
  let app;
  try {
    const { validateApp } = await import(pathToFileURL(path.join(REPO, 'lib', 'index.js')).href);
    let mod;
    try {
      mod = await import(pathToFileURL(appFile).href);
    } catch (error) {
      failed = true;
      lines.push(`cannot import ${rel(appFile)}: ${String(error?.message ?? error).split('\n')[0]}`);
    }
    if (mod) {
      try {
        app = validateApp(mod);
      } catch (error) {
        failed = true;
        const message = String(error?.message ?? error).replace(/^Invalid app:\s*/, '');
        lines.push(`${rel(appFile)} is not a valid app:`);
        for (const fault of message.split(/;\s+/)) lines.push(`  - ${fault}`);
      }
    }
  } catch (error) {
    failed = true;
    lines.push(`cannot load lib/index.js: ${String(error?.message ?? error).split('\n')[0]}`);
  }
  if (app) {
    const name = app.meta?.name ?? app.id;
    const features = app.features.map((f) => f.name).join(', ') || 'none';
    lines.push(`app "${name}" (id ${app.id}), features: ${features}`);
  }
  let tests = [];
  try {
    tests = readdirSync(testDir).filter((n) => n.endsWith('.test.js')).map((n) => rel(path.join(testDir, n)));
  } catch { /* no folder */ }
  if (process.argv.includes('--quick')) {
    lines.push(tests.length ? `${tests.length} test file(s), run when the agent stops` : 'no tests yet');
  } else if (tests.length === 0) {
    lines.push('no tests yet');
  } else {
    const result = runNodeTests(tests);
    if (result.status !== 'OK') failed = true;
    lines.push(`tests: ${result.lines[0]}`, ...result.lines.slice(1));
  }
  const head = `${rel(appFile)}:`;
  report(failed ? 'FAIL' : 'OK', [head, ...lines]);
}

await main();
