// Checks tools/spec-coverage.mjs on small in-memory specs: whole-token Property matching, spec tags,
// citation lists and ranges, uncited criteria, and that a run on the real specs does not throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProperties, namesProperty, parseRequirements, parseCitations, parseKnown, uncitedCriteria, analyzeSpec, analyzeAll, formatReport, main } from '../tools/spec-coverage.mjs';

const design = '### Property 1: First\n\ntext\n\n### Property 14: Fourteenth\n**Property 3: Bold one**\n';
const requirements = [
  '## Requirements', '### Requirement 1: A', '#### Acceptance Criteria',
  '1. THE X SHALL a', '2. THE X SHALL b', '3. THE X SHALL c', '4. THE X SHALL d',
  '### Requirement 2: B', '#### Acceptance Criteria', '1. THE Y SHALL a', '2. THE Y SHALL b',
  '### Requirement 3: C', '1. THE Z SHALL a',
].join('\n');
const tasks = '- [x] 1\n  - _Requirements: 1.1, 3.1_\n- [x] 2\n  - **Validates: Requirements 1.3 to 1.4 and 2.1**\n';

test('parses properties from headings and bold bullets', () => {
  assert.deepEqual(parseProperties(design).map((p) => p.n), [1, 3, 14]);
});

test('Property 1 does not match Property 14, and spec tags separate specs', () => {
  const onlyFourteen = 'test("Feature: loupe-core, Property 14: x")';
  assert.equal(namesProperty(onlyFourteen, 1, 'loupe-core'), false);
  assert.equal(namesProperty(onlyFourteen, 14, 'loupe-core'), true);
  assert.equal(namesProperty(onlyFourteen, 14, 'loupe-features'), false);
  assert.equal(namesProperty('// Property 5: bare', 5, 'loupe-features'), true);
  assert.equal(namesProperty('// Property 5: bare', 5, 'loupe-sim-mcp', { filePath: 'tests/other.test.js' }), false);
  assert.equal(namesProperty('// Property 5: bare', 5, 'loupe-sim-mcp', { filePath: 'tests/loupe-sim-mcp.test.js' }), true);
});

test('citation lists and ranges parse', () => {
  const cited = parseCitations(tasks);
  for (const id of ['1.1', '3.1', '1.3', '1.4', '2.1']) assert.ok(cited.has(id), id);
  assert.ok(!cited.has('1.2'));
  assert.ok(parseCitations('_Requirements: 2.1–2.3_').has('2.2'));
});

test('uncited criteria are listed per requirement, whole requirements flagged', () => {
  const list = uncitedCriteria(parseRequirements(requirements), parseCitations(tasks));
  assert.deepEqual(list.map((u) => [u.requirement, u.missing, u.whole]), [[1, [2], false], [2, [2], false]]);
  const whole = uncitedCriteria(parseRequirements(requirements), new Set(['1.1']));
  assert.equal(whole.find((u) => u.requirement === 3).whole, true);
});

test('criteria listed under "Spec coverage" are known on purpose, not gaps', () => {
  const withKnown = `${tasks}\n### Spec coverage\n\n- 1.2 (a statement)\n- 2.2 (out of scope)\n\n## Next\n- 3.1 (not in the section)\n`;
  assert.deepEqual([...parseKnown(withKnown)], ['1.2', '2.2']);
  const r = analyzeSpec({ name: 'x', design: '', requirements, tasks: withKnown, testFiles: [] });
  assert.equal(r.requirements.uncited.length, 0);
});

test('analyzeSpec reports unnamed properties', () => {
  const testFiles = [{ path: 'tests/a.test.js', text: "test('Feature: loupe-core, Property 14: x')" }];
  const r = analyzeSpec({ name: 'loupe-core', design, requirements, tasks, testFiles });
  assert.deepEqual(r.properties.unnamed.map((p) => p.n), [1, 3]);
  assert.equal(r.requirements.uncitedCriteria, 2);
});

test('a run on the real specs does not throw', () => {
  const results = analyzeAll();
  assert.ok(results.length > 0);
  assert.equal(typeof formatReport(results), 'string');
  const lines = [];
  assert.equal(main(['--json'], (s) => lines.push(s)), 0);
  assert.ok(Array.isArray(JSON.parse(lines[0])));
});
