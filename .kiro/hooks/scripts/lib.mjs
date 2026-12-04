// Shared helpers for the Kiro hook scripts: read the hook event from stdin,
// find the file path in it, and run `node --test` with a time limit.
// Plain Node built-ins only. Output stays short because hook stdout goes to the model.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = process.cwd();
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export { pathToFileURL };

const PATH_KEYS = ['path', 'filePath', 'file', 'uri', 'targetFile', 'file_path'];
const FILE_LIKE = /\.(m?js|html|md)$/i;

/** Reads all of stdin as JSON. Returns {} for empty, invalid or missing input. */
export function readEvent() {
  let text = '';
  try {
    if (!process.stdin.isTTY) text = readFileSync(0, 'utf8');
  } catch { /* no stdin */ }
  try {
    // A shell may put a byte order mark before the JSON (PowerShell does): drop it.
    text = text.replace(/^﻿/, '');
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

const clean = (value) => {
  let v = String(value).trim();
  if (v.startsWith('file://')) {
    try { v = fileURLToPath(v); } catch { v = decodeURIComponent(v.replace(/^file:\/\/\/?/, '')); }
  }
  return v;
};

/** Finds the file path in an event object. Returns a string or undefined. */
export function findPath(event) {
  const seen = new Set();
  const candidates = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 6 || seen.has(node)) return;
    seen.add(node);
    for (const key of PATH_KEYS) {
      if (typeof node[key] === 'string' && node[key].trim()) candidates.push(clean(node[key]));
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(event, 0);
  // Prefer a candidate that exists in the workspace, else the first one found.
  const direct = candidates.find((c) => existsSync(path.resolve(ROOT, c))) ?? candidates[0];
  if (direct) return direct;
  // Last resort: first string value that looks like a path to a source file.
  let last;
  const scan = (node, depth) => {
    if (last || depth > 6 || node === null) return;
    if (typeof node === 'string') {
      if (FILE_LIKE.test(node.trim()) && !/\s{2,}|\n/.test(node)) last = clean(node);
    } else if (typeof node === 'object') {
      for (const value of Object.values(node)) scan(value, depth + 1);
    }
  };
  scan(event, 0);
  return last;
}

/**
 * Resolves the target path: argv (first non-flag argument) wins, then the event.
 * Returns { abs, rel } with `rel` in forward slashes relative to the workspace root, or undefined.
 */
export function targetPath(argv = process.argv.slice(2), event = undefined) {
  const arg = argv.find((a) => !a.startsWith('--'));
  const raw = arg ?? findPath(event ?? readEvent());
  if (!raw) return undefined;
  const abs = path.resolve(ROOT, raw);
  return { abs, rel: path.relative(ROOT, abs).split(path.sep).join('/') };
}

/** Keeps the first `max` lines of a text, noting how many were cut. */
export function clip(text, max) {
  const lines = String(text).split(/\r?\n/);
  if (lines.length <= max) return lines.join('\n');
  return [...lines.slice(0, max), `... (${lines.length - max} more lines)`].join('\n');
}

/**
 * Runs `node --test` on the given files (relative paths) with an overall time limit.
 * Returns { status: 'OK' | 'FAIL' | 'TIMEOUT', lines: string[] }.
 */
export function runNodeTests(files, { limitMs = 120000, testTimeoutMs = 60000, maxLines = 38 } = {}) {
  const run = spawnSync(
    process.execPath,
    ['--test', `--test-timeout=${testTimeoutMs}`, '--test-reporter=spec', ...files],
    // stdin is ignored: the hook's own stdin (the event JSON) must not reach the test processes, or on Windows
    // they wait on it and the run never ends.
    // LOUPE_HOOK_RUN marks tests started by a hook, so a test of the hooks does not start them again.
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LOUPE_HOOK_RUN: '1' }, timeout: limitMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  if (run.error && run.error.code === 'ETIMEDOUT') {
    return { status: 'TIMEOUT', lines: [`TIMEOUT: tests did not finish within ${limitMs / 1000} s and were killed`] };
  }
  const out = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const count = (name) => Number((out.match(new RegExp(`^.?\\s*(?:ℹ|#)\\s*${name}\\s+(\\d+)`, 'm')) ?? [])[1] ?? 0);
  const tests = count('tests');
  const pass = count('pass');
  const fail = count('fail');
  const failed = run.status !== 0 || fail > 0;
  const summary = `${tests} tests, ${pass} passed, ${fail} failed`;
  if (!failed) return { status: 'OK', lines: [summary] };
  const lines = [summary];
  const idx = out.search(/failing tests:/);
  const detail = idx >= 0 ? out.slice(idx) : out;
  // One block per failing test, at most 15 lines each.
  const blocks = detail.split(/\n(?=\s*✖ )/).filter((b) => /✖/.test(b)).slice(0, 4);
  for (const block of blocks) {
    const useful = block.split(/\r?\n/).filter((l) => l.trim() && !/^\s+at\s/.test(l));
    lines.push(...useful.slice(0, 15));
  }
  if (blocks.length === 0) lines.push(...out.split(/\r?\n/).filter((l) => l.trim()).slice(-15));
  if (run.status === null && run.signal) lines.push(`killed by ${run.signal}`);
  return { status: 'FAIL', lines: lines.slice(0, maxLines) };
}

/** Prints the report: first line starts with OK/FAIL/TIMEOUT. */
export function report(status, lines) {
  const text = [status === 'OK' ? `OK ${lines[0] ?? ''}`.trim() : `${status} ${lines[0] ?? ''}`.trim(), ...lines.slice(1)];
  const out = clip(text.join('\n'), 40);
  process.stdout.write(`${out}\n`);
  if (status !== 'OK') process.stderr.write(`${out}\n`);
}

export const exists = (rel) => existsSync(path.resolve(ROOT, rel));
