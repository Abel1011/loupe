// Starts the loupe-sim MCP server of the Loupe checkout that is open in Kiro.
//
// Kiro installs a power as a copy (under ~/.kiro/powers/installed/), so the power cannot point at
// tools/loupe-sim-mcp.mjs with a relative path: that file lives in the Loupe checkout, not in the
// power. This launcher finds the checkout and runs the server there, with stdio passed straight
// through, so the MCP messages go to Kiro unchanged.
//
// Kiro starts a power's servers from the installed power's folder and tells them nothing about the
// open workspace, so it looks, in order, at LOUPE_ROOT, then the working directory and each folder
// above it, then the checkout noted in ~/.loupe/checkout. That note is written by the checkout's own
// loupe-sim server, which Kiro starts from the workspace through .kiro/settings/mcp.json. A folder is
// a Loupe checkout when it has tools/loupe-sim-mcp.mjs and lib/index.js. Each start is noted in
// loupe-sim-launch.log in the system temp folder (where it looked and what it found), so a failed
// connection in Kiro's MCP panel can be traced.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

/** The working directory and every folder above it, nearest first. */
function upwards(dir) {
  const out = [];
  let current = path.resolve(dir);
  for (;;) {
    out.push(current);
    const parent = path.dirname(current);
    if (parent === current) return out;
    current = parent;
  }
}

const isCheckout = (dir) => existsSync(path.join(dir, 'tools', 'loupe-sim-mcp.mjs')) && existsSync(path.join(dir, 'lib', 'index.js'));

/** The checkout the repo's own loupe-sim server last started from, or null. */
function notedCheckout() {
  try {
    return readFileSync(path.join(homedir(), '.loupe', 'checkout'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

const candidates = [process.env.LOUPE_ROOT, ...upwards(process.cwd()), notedCheckout()].filter(Boolean);
const root = candidates.find(isCheckout) ?? null;

try {
  const envSeen = Object.keys(process.env).filter((k) => /KIRO|WORKSPACE|PLUGIN|LOUPE/i.test(k)).sort().join(', ');
  appendFileSync(
    path.join(tmpdir(), 'loupe-sim-launch.log'),
    `${new Date().toISOString()} cwd=${process.cwd()} root=${root ?? 'not found'} env=[${envSeen}]\n`,
  );
} catch { /* the note is a convenience only */ }

if (!root) {
  process.stderr.write(
    `[loupe-sim] no Loupe checkout found from ${process.cwd()}: open the Loupe template folder in Kiro (its own loupe-sim server notes where it is), or set LOUPE_ROOT.\n`,
  );
  process.exit(1);
}

const child = spawn(process.execPath, [path.join(root, 'tools', 'loupe-sim-mcp.mjs')], { cwd: root, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (error) => {
  process.stderr.write(`[loupe-sim] could not start the server: ${error.message}\n`);
  process.exit(1);
});
