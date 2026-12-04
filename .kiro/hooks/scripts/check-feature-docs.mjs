// Checks that a Feature agrees across the registry, folders, README, tasks.md and product.md.
// Usage: node .kiro/hooks/scripts/check-feature-docs.mjs [path | --all]
// The path (argv[2] or the hook event) must be under lib/features/<name>/ or lib/core/features/<name>/.
// With no Feature path, or with --all, every registry Feature is checked.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { REPO, ROOT, exists, pathToFileURL, readEvent, findPath, report } from './lib.mjs';

const read = (rel) => {
  try { return readFileSync(path.resolve(ROOT, rel), 'utf8'); } catch { return undefined; }
};
const dirNames = (rel) => {
  try {
    const abs = path.resolve(ROOT, rel);
    return readdirSync(abs).filter((n) => statSync(path.join(abs, n)).isDirectory());
  } catch { return []; }
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function checkFeature(name, ctx) {
  const problems = [];
  if (!ctx.registry.includes(name)) {
    problems.push(`${name}: not in FEATURE_REGISTRY (add it in lib/core/features/registry.js)`);
  }
  if (!exists(`lib/features/${name}/index.js`)) {
    problems.push(`${name}: lib/features/${name}/index.js is missing (create the browser part)`);
  }
  const n = escapeRe(name);
  const row = new RegExp(`^\\|\\s*\`?${n}\`?\\s*\\|`, 'm');
  if (ctx.readme === undefined) problems.push('README.md not found');
  else if (!row.test(ctx.readme)) problems.push(`${name}: no row in the Features table of README.md (add | \`${name}\` | ... |)`);
  if (ctx.tasks === undefined) {
    problems.push('.kiro/specs/loupe-features/tasks.md not found');
  } else {
    const lines = ctx.tasks.split(/\r?\n/);
    const title = new RegExp(`^- \\[.\\] \\d+\\. .*\\(\`${n}\`\\)`);
    const at = lines.findIndex((l) => title.test(l));
    if (at < 0) problems.push(`${name}: no task titled (\`${name}\`) in .kiro/specs/loupe-features/tasks.md`);
    else {
      let subs = 0;
      for (let i = at + 1; i < lines.length && !/^- \[.\] /.test(lines[i]) && !/^#/.test(lines[i]); i++) {
        if (/^\s+- \[.\] \d+\.\d+/.test(lines[i])) subs++;
      }
      if (subs === 0) problems.push(`${name}: the task for \`${name}\` has no sub-tasks in tasks.md`);
    }
  }
  if (ctx.product === undefined) problems.push('.kiro/steering/product.md not found');
  else if (!new RegExp(`^\\|\\s*\`?${n}\`?\\s*\\|`, 'm').test(ctx.product)) {
    problems.push(`${name}: not listed in .kiro/steering/product.md (add a row to its Features table)`);
  }
  return problems;
}

async function main() {
  const { FEATURE_REGISTRY } = await import(pathToFileURL(path.join(REPO, 'lib', 'core', 'features', 'registry.js')).href);
  const registry = Object.keys(FEATURE_REGISTRY);
  const ctx = {
    registry,
    readme: read('README.md'),
    tasks: read('.kiro/specs/loupe-features/tasks.md'),
    product: read('.kiro/steering/product.md'),
  };
  const argv = process.argv.slice(2);
  const raw = argv.find((a) => !a.startsWith('--')) ?? (argv.includes('--all') ? undefined : findPath(readEvent()));
  const match = raw && path.relative(ROOT, path.resolve(ROOT, raw)).split(path.sep).join('/')
    .match(/^lib\/(?:core\/)?features\/([^/]+)\//);
  const all = argv.includes('--all') || !match;
  if (raw && !match && !argv.includes('--all') && !/^lib\//.test(path.relative(ROOT, path.resolve(ROOT, raw)).split(path.sep).join('/'))) {
    // A path outside the Feature folders: nothing Feature-specific to check.
    report('OK', ['nothing to check: not a Feature file']);
    return;
  }
  const names = all ? registry : [match[1]];
  const problems = [];
  for (const name of names) problems.push(...checkFeature(name, ctx));
  const folders = new Set([...dirNames('lib/features'), ...dirNames('lib/core/features')]);
  if (folders.size !== registry.length) {
    const extra = [...folders].filter((f) => !registry.includes(f));
    const missing = registry.filter((f) => !folders.has(f));
    problems.push(`folder count ${folders.size} differs from registry length ${registry.length}`
      + `${extra.length ? `; folders not in registry: ${extra.join(', ')}` : ''}`
      + `${missing.length ? `; registry names without a folder: ${missing.join(', ')}` : ''}`
      + ' (fix registry.js or the folder names)');
  }
  if (problems.length) {
    report('FAIL', [`${problems.length} mismatch(es):`, ...problems.map((p) => `- ${p}`)]);
  } else if (all) {
    report('OK', [`all ${registry.length} Features: registry, README, tasks and product.md agree`]);
  } else {
    report('OK', [`${names[0]}: registry, README, tasks and product.md agree`]);
  }
}

await main();
