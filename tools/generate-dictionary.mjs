// Generates lib/core/markers/dictionary.js, the fixed table of marker codes.
//
// Greedy search over all 65,536 4x4 codes, visited in an order shuffled by a
// seeded random generator. A code is kept when it differs from each of its own
// three other rotations in at least MIN_DISTANCE bits, and from every kept code
// in at least MIN_DISTANCE bits in all four rotations.
//
// Run: node tools/generate-dictionary.mjs
// The output is checked in; a test checks that this script reproduces it.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRng, shuffle } from '../tests/rng.js';
import { MIN_DISTANCE, rotate4x4, hamming } from '../lib/core/markers/bits.js';

// Seed 26 gave the largest table (197 codes) among seeds 1 to 60, which ranged
// from 111 to 197 codes.
export const DICTIONARY_SEED = 26;

export function generateDictionary(seed = DICTIONARY_SEED) {
  const all = Array.from({ length: 65536 }, (_, i) => i);
  const order = shuffle(createRng(seed), all);
  const kept = [];
  // All four rotations of every kept code, for the pairwise check.
  const keptRotations = [];
  for (const code of order) {
    let ok = true;
    for (let r = 1; r < 4 && ok; r++) if (hamming(code, rotate4x4(code, r)) < MIN_DISTANCE) ok = false;
    for (let i = 0; i < keptRotations.length && ok; i++) if (hamming(code, keptRotations[i]) < MIN_DISTANCE) ok = false;
    if (!ok) continue;
    kept.push(code);
    for (let r = 0; r < 4; r++) keptRotations.push(rotate4x4(code, r));
  }
  return kept;
}

export function renderDictionarySource(codes, seed = DICTIONARY_SEED) {
  const hex = codes.map((c) => '0x' + c.toString(16).padStart(4, '0'));
  const lines = [];
  for (let i = 0; i < hex.length; i += 10) lines.push('  ' + hex.slice(i, i + 10).join(', ') + ',');
  return [
    '// Marker dictionary: fixed table of 4x4 marker codes. Marker_Id = index in DICTIONARY.',
    '//',
    '// GENERATED FILE. Do not edit by hand.',
    `// Produced by tools/generate-dictionary.mjs with seed ${seed}: a greedy search over all`,
    `// 65,536 codes in which any two codes differ in at least 4 bits in every rotation, and`,
    '// every code differs in at least 4 bits from its own other rotations.',
    '',
    'export const DICTIONARY = Object.freeze([',
    ...lines,
    ']);',
    '',
    "export { MARKER_BITS, MIN_DISTANCE, rotate4x4, hamming, bitsToGrid, gridToBits } from './bits.js';",
    '',
  ].join('\n');
}

const target = fileURLToPath(new URL('../lib/core/markers/dictionary.js', import.meta.url));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const codes = generateDictionary(DICTIONARY_SEED);
  writeFileSync(target, renderDictionarySource(codes, DICTIONARY_SEED));
  console.log(`Wrote ${codes.length} codes to ${target}`);
}
