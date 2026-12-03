// The checked-in marker dictionary is exactly what the generator script produces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DICTIONARY } from '../lib/index.js';
import { generateDictionary, renderDictionarySource, DICTIONARY_SEED } from '../tools/generate-dictionary.mjs';

test('the generator with the fixed seed reproduces the checked-in dictionary', () => {
  const codes = generateDictionary(DICTIONARY_SEED);
  assert.deepEqual(codes, [...DICTIONARY]);
  const onDisk = readFileSync(new URL('../lib/core/markers/dictionary.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(renderDictionarySource(codes, DICTIONARY_SEED), onDisk);
});
