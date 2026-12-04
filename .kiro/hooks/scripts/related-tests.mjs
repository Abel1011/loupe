// Runs the Node tests related to a saved file under lib/ or tests/.
// Usage: node .kiro/hooks/scripts/related-tests.mjs [path] [--list]
// The path comes from argv[2] or from the hook event on stdin. `--list` prints the mapped files only.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, exists, report, runNodeTests, targetPath } from './lib.mjs';

const globToRegExp = (glob) =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);

function expand(patterns) {
  const found = new Set();
  for (const pattern of patterns) {
    if (!pattern.includes('*')) {
      if (exists(pattern)) found.add(pattern);
      continue;
    }
    const dir = path.posix.dirname(pattern);
    const re = globToRegExp(path.posix.basename(pattern));
    let names = [];
    try { names = readdirSync(path.resolve(ROOT, dir)); } catch { /* folder missing */ }
    for (const name of names) if (re.test(name)) found.add(`${dir}/${name}`);
  }
  return found;
}

function importers(rel) {
  const base = path.posix.basename(rel);
  const stem = base.replace(/\.(m?js)$/, '');
  const found = [];
  for (const dir of ['tests', 'tests/features']) {
    let names = [];
    try { names = readdirSync(path.resolve(ROOT, dir)); } catch { continue; }
    for (const name of names.filter((n) => n.endsWith('.test.js'))) {
      const text = readFileSync(path.resolve(ROOT, dir, name), 'utf8');
      for (const [, spec] of text.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        if (spec.startsWith('.') && path.posix.basename(spec).replace(/\.(m?js)$/, '') === stem
          && path.posix.normalize(path.posix.join(dir, spec)) === rel) found.push(`${dir}/${name}`);
      }
    }
  }
  return found;
}

/** Returns the patterns and extra files that map a repo-relative path to its tests. */
function mapTests(rel) {
  const patterns = [];
  const extra = [];
  if (/^tests\/.*\.test\.js$/.test(rel)) return { files: expand([rel]) };
  let m;
  if (!rel.startsWith('lib/') && rel !== 'server.mjs') return { files: new Set() };
  if ((m = rel.match(/^lib\/(?:core\/)?features\/([^/]+)\//))) {
    patterns.push(`tests/features/${m[1]}-*.test.js`);
  } else if (rel.startsWith('lib/core/markers/')) {
    patterns.push('tests/marker*.test.js', 'tests/markers.test.js', 'tests/simulator-frame.test.js');
  } else if (rel.startsWith('lib/screen/')) {
    patterns.push('tests/screen-hooks.test.js', 'tests/app-api-screen.test.js', 'tests/several-screens*.test.js');
  } else if (rel.startsWith('lib/lens/')) {
    patterns.push('tests/lens-hooks.test.js', 'tests/app-api-lens.test.js', 'tests/input-claim.test.js');
  } else if (rel.startsWith('lib/network/') || rel === 'server.mjs') {
    patterns.push('tests/websocket.test.js', 'tests/relay-retained.test.js', 'tests/feature-channels.test.js', 'tests/several-screens.test.js');
  } else if (rel.startsWith('lib/ui/')) {
    patterns.push('tests/slots-look.test.js', 'tests/lens-viewport.test.js');
  } else if (rel.startsWith('lib/sim/')) {
    patterns.push('tests/simulator-hooks.test.js', 'tests/simulator-tools.test.js');
  } else if (rel === 'lib/core/contract.js' || rel === 'lib/index.js') {
    patterns.push('tests/contract.test.js', 'tests/feature-contract.test.js', 'tests/structure.test.js');
  } else if (/\.m?js$/.test(rel)) {
    extra.push(...importers(rel));
  }
  if (rel.startsWith('lib/')) patterns.push('tests/structure.test.js');
  const files = expand(patterns);
  for (const f of extra) files.add(f);
  return { files };
}

function main() {
  const target = targetPath();
  if (!target) {
    report('OK', ['nothing to run (no file path found)']);
    return;
  }
  const { files } = mapTests(target.rel);
  const list = [...files].sort();
  if (process.argv.includes('--list')) {
    process.stdout.write(`${list.length ? 'OK' : 'OK nothing to run'} ${target.rel}\n${list.join('\n')}${list.length ? '\n' : ''}`);
    return;
  }
  if (!target.rel.startsWith('lib/') && !target.rel.startsWith('tests/') && target.rel !== 'server.mjs') {
    report('OK', ['nothing to run']);
    return;
  }
  if (list.length === 0) {
    report('OK', [`nothing to run: no related tests found for ${target.rel}`]);
    return;
  }
  const result = runNodeTests(list);
  report(result.status, [`${target.rel}: ${result.lines[0]} (${list.length} test files)`, ...result.lines.slice(1)]);
}

main();
