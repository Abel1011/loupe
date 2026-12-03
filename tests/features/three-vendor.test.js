// three.js vendoring: the copy in lib/vendor/three/ is the unmodified r187
// release, under the MIT licence, and the project still has no package
// dependencies. Reads files only; three.js is never imported here.
// Validates: Requirements 8.2, 22.7
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url));

test('the vendored three.js files match their recorded SHA-256 values', () => {
  const lines = read('lib/vendor/three/three.sha256').toString('utf8').split('\n');
  const header = lines.find((l) => l.startsWith('#'));
  assert.match(header, /github\.com\/mrdoob\/three\.js/, 'the record names the repository');
  assert.match(header, /\btag r187\b/, 'the record names the tag');
  const recorded = new Map(lines.filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => l.trim().split(/\s+/).reverse()));
  assert.deepEqual([...recorded.keys()].sort(), ['three.LICENSE', 'three.core.js', 'three.module.js']);
  for (const [name, hash] of recorded) {
    const actual = createHash('sha256').update(read(`lib/vendor/three/${name}`)).digest('hex');
    assert.equal(actual, hash, `${name} matches its recorded SHA-256`);
  }
});

test('three.js is under the MIT licence', () => {
  const licence = read('lib/vendor/three/three.LICENSE').toString('utf8');
  assert.match(licence, /^The MIT License/);
  assert.match(licence, /Permission is hereby granted, free of charge/);
});

test('package.json lists no dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});
