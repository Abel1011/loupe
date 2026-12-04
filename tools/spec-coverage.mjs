// Spec coverage: for each spec in .kiro/specs/ report (a) design Properties that no test names and
// (b) requirement criteria that no task cites. A developer tool; apps and the library never import it.
//
//   node tools/spec-coverage.mjs [--spec <name>] [--json] [--strict]
//
// Property tags: `Feature: <spec>, Property N` counts for that spec only. A bare `Property N` (no
// `Feature:` prefix) counts by number alone for the specs in BARE_OK, and for other specs only in
// files whose path holds the spec's short name (loupe-sim-mcp -> "sim-mcp"). Citations in tasks.md
// are `_Requirements: ..._` and `**Validates: Requirements ...**`; lists and ranges are supported.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BARE_OK = ['loupe-core', 'loupe-features'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Property numbers (and titles) from `### Property N: ...` or `**Property N: ...**` lines of a design.
export function parseProperties(design) {
  const found = new Map();
  for (const line of design.split(/\r?\n/)) {
    const m = /^\s*(?:#{2,4}\s+|[-*]\s+)?(?:\*\*)?Property\s+(\d+)\s*[:.]\s*(.*?)(?:\*\*)?\s*$/.exec(line);
    if (m && !found.has(Number(m[1]))) found.set(Number(m[1]), m[2].replace(/\*\*/g, '').trim());
  }
  return [...found].map(([n, title]) => ({ n, title })).sort((a, b) => a.n - b.n);
}

// Does a test text name Property n for this spec? Whole-token match: Property 1 never matches Property 14.
export function namesProperty(text, n, spec, { filePath = '', bareOk = BARE_OK.includes(spec) } = {}) {
  const re = new RegExp(`(Feature:\\s*([\\w-]+),\\s*)?\\bProperty\\s+${n}\\b`, 'g');
  const short = spec.replace(/^loupe-/, '');
  for (const m of text.matchAll(re)) {
    if (m[2]) { if (m[2] === spec) return true; continue; }
    if (bareOk || filePath.includes(short)) return true;
  }
  return false;
}

// { number: { title, criteria: [1, 2, ...] } } from `### Requirement N: title` and numbered criteria lines.
export function parseRequirements(text) {
  const reqs = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^###\s+Requirement\s+(\d+)\s*[:.]?\s*(.*)$/.exec(line);
    if (h) { current = { title: h[2].trim(), criteria: [] }; reqs.set(Number(h[1]), current); continue; }
    if (/^#{1,3}\s/.test(line)) { current = null; continue; }
    const c = current && /^(\d+)\.\s/.exec(line);
    if (c) current.criteria.push(Number(c[1]));
  }
  return reqs;
}

// Set of cited ids: "N.M" for a criterion, "N" for a whole requirement.
export function parseCitations(tasks) {
  const cited = new Set();
  const lists = [];
  for (const m of tasks.matchAll(/_Requirements?:\s*([^_\n]*)_/g)) lists.push(m[1]);
  for (const m of tasks.matchAll(/Validates?:\s*Requirements?\s*([^*\n]*)\*\*/g)) lists.push(m[1]);
  for (const list of lists) {
    const text = list.replace(/\band\b/g, ',');
    for (const part of text.split(',')) {
      const p = part.trim();
      const r = /^(\d+)\.(\d+)\s*(?:to|–|—|-)\s*(?:(\d+)\.)?(\d+)$/.exec(p);
      if (r) { for (let i = Number(r[2]); i <= Number(r[4]); i++) cited.add(`${r[1]}.${i}`); continue; }
      const one = /^(\d+)(?:\.(\d+))?$/.exec(p);
      if (one) cited.add(one[2] ? `${one[1]}.${one[2]}` : one[1]);
    }
  }
  return cited;
}

// Ids listed as known on purpose: bullets "- N.M (reason)" under a "### Spec coverage" heading of tasks.md.
export function parseKnown(tasks) {
  const start = tasks.search(/^###\s+Spec coverage\s*$/m);
  if (start < 0) return new Set();
  const rest = tasks.slice(start).split(/\r?\n/).slice(1);
  const end = rest.findIndex((l) => /^#{1,3}\s/.test(l));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n');
  return new Set([...body.matchAll(/^-\s+(\d+(?:\.\d+)?)\s*\(/gm)].map((m) => m[1]));
}

// Criteria never cited, grouped by requirement. `whole` is true when the requirement has none cited.
export function uncitedCriteria(reqs, cited) {
  const out = [];
  for (const [n, { title, criteria }] of reqs) {
    if (cited.has(String(n))) continue;
    const missing = criteria.filter((c) => !cited.has(`${n}.${c}`));
    if (missing.length || criteria.length === 0) out.push({ requirement: n, title, missing, total: criteria.length, whole: missing.length === criteria.length });
  }
  return out;
}

export function analyzeSpec({ name, design, requirements, tasks, testFiles }) {
  const properties = parseProperties(design);
  const unnamed = properties.filter(({ n }) => !testFiles.some((f) => namesProperty(f.text, n, name, { filePath: f.path })));
  const reqs = parseRequirements(requirements);
  const known = [...parseKnown(tasks)];
  const uncited = uncitedCriteria(reqs, new Set([...parseCitations(tasks), ...known]));
  const criteriaTotal = [...reqs.values()].reduce((s, r) => s + r.criteria.length, 0);
  return {
    name, properties: { total: properties.length, unnamed },
    requirements: { known, total: reqs.size, criteriaTotal, uncited, uncitedCriteria: uncited.reduce((s, u) => s + u.missing.length, 0) },
  };
}

function walk(dir, keep, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === 'node_modules') continue;
    if (statSync(full).isDirectory()) walk(full, keep, out);
    else if (keep(full)) out.push(full);
  }
  return out;
}

export function loadTestFiles(root = ROOT) {
  const files = [...walk(path.join(root, 'tests'), (f) => f.endsWith('.js')), ...walk(path.join(root, 'apps'), (f) => f.endsWith('.js'))];
  return files.map((f) => ({ path: path.relative(root, f).split(path.sep).join('/'), text: readFileSync(f, 'utf8') }));
}

// Analyse every spec folder. Specs without design, requirements and tasks are reported as skipped.
export function analyzeAll({ root = ROOT, only = null } = {}) {
  const specsDir = path.join(root, '.kiro', 'specs');
  const testFiles = loadTestFiles(root);
  const results = [];
  for (const name of readdirSync(specsDir).sort()) {
    if (only && name !== only) continue;
    const dir = path.join(specsDir, name);
    if (!statSync(dir).isDirectory()) continue;
    const read = (f) => (existsSync(path.join(dir, f)) ? readFileSync(path.join(dir, f), 'utf8') : null);
    const [design, requirements, tasks] = [read('design.md'), read('requirements.md'), read('tasks.md')];
    if (design === null || requirements === null || tasks === null) {
      const kind = existsSync(path.join(dir, 'bugfix.md')) ? 'bugfix spec (bugfix.md, no requirements.md)' : 'missing design.md, requirements.md or tasks.md';
      results.push({ name, skipped: kind });
      continue;
    }
    results.push(analyzeSpec({ name, design, requirements, tasks, testFiles }));
  }
  return results;
}

export function formatReport(results) {
  const lines = [];
  for (const r of results) {
    lines.push(`== ${r.name}`);
    if (r.skipped) { lines.push(`  skipped: ${r.skipped}`, ''); continue; }
    const p = r.properties, q = r.requirements;
    lines.push(`  Properties: ${p.total - p.unnamed.length}/${p.total} named by a test`);
    for (const u of p.unnamed) lines.push(`    - Property ${u.n}: ${u.title}`);
    const known = q.known.length ? `, known on purpose: ${q.known.join(', ')}` : '';
    lines.push(`  Requirements: ${q.criteriaTotal - q.uncitedCriteria - q.known.length}/${q.criteriaTotal} criteria cited by a task (${q.total} requirements${known})`);
    for (const u of q.uncited) {
      lines.push(`    - Requirement ${u.requirement}${u.whole ? ' (whole requirement)' : ''}: ${u.title}`);
      if (!u.whole) lines.push(`        criteria ${u.missing.map((c) => `${u.requirement}.${c}`).join(', ')}`);
    }
    lines.push('');
  }
  lines.push('Note: a bare "Property N" (no "Feature: <spec>," prefix) counts by number only for loupe-core and loupe-features.');
  return lines.join('\n');
}

export const hasGaps = (results) => results.some((r) => !r.skipped && (r.properties.unnamed.length || r.requirements.uncited.length));

export function main(argv = process.argv.slice(2), out = (s) => process.stdout.write(`${s}\n`)) {
  const i = argv.indexOf('--spec');
  const only = i >= 0 ? argv[i + 1] : null;
  const results = analyzeAll({ only });
  out(argv.includes('--json') ? JSON.stringify(results, null, 2) : formatReport(results));
  return argv.includes('--strict') && hasGaps(results) ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
