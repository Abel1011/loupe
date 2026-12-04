// build-power: regenerates the files of power/ that are copies of other files in this repo.
//
// The sources of truth stay where they are (.kiro/steering, .kiro/agents). The MCP server
// tools/loupe-sim-mcp.mjs is not copied: it runs from the Loupe checkout.
//
// Run: node tools/build-power.mjs           write the copies
//      node tools/build-power.mjs --check   exit 1 if any copy differs from its source

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** [source, copy] pairs, relative to the repository root. */
export const COPIES = Object.freeze([
  ['.kiro/steering/apps.md', 'power/dev.kiro/steering/apps.md'],
  ['.kiro/steering/features.md', 'power/dev.kiro/steering/features.md'],
  ['.kiro/steering/tests.md', 'power/dev.kiro/steering/tests.md'],
  ['.kiro/agents/loupe-app-builder.md', 'power/skills/build-loupe-app/references/loupe-app-builder.agent.md'],
]);

const normalize = (text) => text.replace(/\r\n/g, '\n');

/** Copies whose file is missing or differs from the source (line endings ignored). */
export function outOfSync() {
  return COPIES.filter(([from, to]) => {
    const target = path.join(ROOT, to);
    return !existsSync(target) || normalize(readFileSync(path.join(ROOT, from), 'utf8')) !== normalize(readFileSync(target, 'utf8'));
  }).map(([, to]) => to);
}

export function build() {
  for (const [from, to] of COPIES) {
    const target = path.join(ROOT, to);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(path.join(ROOT, from)));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const stale = outOfSync();
    if (stale.length) {
      process.stderr.write(`Out of date (run node tools/build-power.mjs):\n${stale.map((f) => `  ${f}`).join('\n')}\n`);
      process.exit(1);
    }
    process.stdout.write('power/ copies are in sync.\n');
  } else {
    build();
    process.stdout.write(`Wrote ${COPIES.length} files under power/.\n`);
  }
}
