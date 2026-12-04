// faint-markers: the Faint_Contrast check of the two App colours, reached the
// way an App author reaches it: loadFeatureLogic('faint-markers').
//
// The test computes Rec. 601 luma on its own (in thousandths, with integers)
// and checks the Feature against it, so the oracle does not share code with
// what it checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, bool, pick } from '../rng.js';

const fm = await loadFeatureLogic('faint-markers');

const hex2 = (v) => v.toString(16).padStart(2, '0');
/** A CSS colour for r, g, b in one of the accepted forms. */
function css(rng, [r, g, b]) {
  const short = r % 17 === 0 && g % 17 === 0 && b % 17 === 0;
  const form = pick(rng, short ? ['hex', 'HEX', 'rgb', 'short'] : ['hex', 'HEX', 'rgb']);
  if (form === 'rgb') return `rgb(${r}, ${g}, ${b})`;
  if (form === 'short') return `#${(r / 17).toString(16)}${(g / 17).toString(16)}${(b / 17).toString(16)}`;
  const s = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return form === 'HEX' ? s.toUpperCase() : s;
}
const luma1000 = ([r, g, b]) => 299 * r + 587 * g + 114 * b;

// Pairs clustered around the 32-level boundary, plus fully random ones and grays.
function colourPair(rng) {
  const rgb = () => [int(rng, 0, 255), int(rng, 0, 255), int(rng, 0, 255)];
  let dark;
  let light;
  const kind = int(rng, 0, 2);
  if (kind === 0) {
    const d = int(rng, 0, 220);
    const step = int(rng, 28, 36);
    const l = Math.min(255, d + step);
    dark = [d, d, d];
    light = [l, l, l];
  } else if (kind === 1) {
    dark = rgb();
    light = dark.map((v) => Math.max(0, Math.min(255, v + int(rng, 20, 45))));
  } else {
    dark = rgb();
    light = rgb();
  }
  if (bool(rng, 0.1)) [dark, light] = [light, dark];
  // Some short-hex pairs, so '#rgb' is checked too.
  if (bool(rng, 0.1)) {
    dark = dark.map((v) => Math.round(v / 17) * 17);
    light = light.map((v) => Math.round(v / 17) * 17);
  }
  return { dark, light, darkCss: css(rng, dark), lightCss: css(rng, light) };
}

test('Feature: loupe-features, Property 21: Faint-markers luminance check rejects low-contrast pairs', async () => {
  // **Validates: Requirements 15.9, 15.11**
  let accepted = 0;
  let rejected = 0;
  await forAll(21001, colourPair, 300, ({ dark, light, darkCss, lightCss }) => {
    const diff = luma1000(light) - luma1000(dark);
    const contrast = diff / 1000;
    if (diff >= 32000) {
      const out = fm.checkFaintColors(darkCss, lightCss);
      assert.equal(out.dark, darkCss);
      assert.equal(out.light, lightCss);
      assert.equal(out.contrast, contrast, 'the measured Faint_Contrast');
      accepted++;
    } else {
      assert.throws(() => fm.checkFaintColors(darkCss, lightCss), (error) => {
        assert.ok(error.message.includes(darkCss), `the error names the dark colour: ${error.message}`);
        assert.ok(error.message.includes(lightCss), `the error names the light colour: ${error.message}`);
        assert.ok(error.message.includes(String(contrast)), `the error names the Faint_Contrast ${contrast}: ${error.message}`);
        return true;
      });
      // The Feature options go through the same check.
      assert.throws(() => fm.faintColors({ dark: darkCss, light: lightCss }), /Faint_Contrast/);
      rejected++;
    }
  });
  assert.ok(accepted > 50 && rejected > 50, `both sides are exercised: ${accepted} accepted, ${rejected} rejected`);
});

test('the boundary: 32 gray levels pass, 31 do not; the defaults are #10141c and #343840 at 36 levels', () => {
  assert.equal(fm.FAINT_MIN_CONTRAST, 32);
  assert.deepEqual(fm.checkFaintColors('#a8a8a8', '#c8c8c8').contrast, 32);
  assert.throws(() => fm.checkFaintColors('#a9a9a9', '#c8c8c8'), /"#a9a9a9".*"#c8c8c8".*31 gray levels/);
  assert.deepEqual(fm.faintColors(), { dark: '#10141c', light: '#343840', contrast: 36 });
  assert.deepEqual(fm.faintColors({}), fm.faintColors());
  assert.deepEqual(fm.faintColors({}, '#10141c'), fm.faintColors(), 'the default background gives the default colours');
  assert.equal(fm.luma('#a4a4a4'), 164);
  assert.equal(fm.luma('#c8c8c8'), 200);
});

test('without colours, the faint colours come from the App background, 36 levels apart', () => {
  // A dark background is the dark colour, lifted 36 levels on every channel for the light one.
  assert.deepEqual(fm.colorsFromBackground('#1d2b3a'), { dark: '#1d2b3a', light: '#414f5e' });
  assert.deepEqual(fm.colorsFromBackground('rgb(0, 0, 0)'), { dark: '#000000', light: '#242424' });
  // A light background is the light colour, lowered 36 levels for the dark one.
  assert.deepEqual(fm.colorsFromBackground('#f4f1ea'), { dark: '#d0cdc6', light: '#f4f1ea' });
  assert.equal(fm.faintColors({}, '#1d2b3a').contrast, 36);
  assert.equal(fm.faintColors({}, '#f4f1ea').contrast, 36);
  // Colours the App gives win over the background, and a background the check cannot read falls back to the defaults.
  assert.deepEqual(fm.faintColors({ dark: '#a8a8a8', light: '#c8c8c8' }, '#1d2b3a'), { dark: '#a8a8a8', light: '#c8c8c8', contrast: 32 });
  assert.deepEqual(fm.faintColors({}, 'navy'), fm.faintColors());
});

test('the options: both colours or neither, readable colours, no unknown keys', () => {
  assert.throws(() => fm.faintColors({ dark: '#000' }), /both colours/);
  assert.throws(() => fm.faintColors({ light: '#fff' }), /both colours/);
  assert.throws(() => fm.faintColors({ dark: '#000', light: '#fff', size: 3 }), /unknown option "size"/);
  assert.throws(() => fm.faintColors({ dark: 'grey', light: '#fff' }), /"grey"/);
  assert.throws(() => fm.faintColors({ dark: 'rgb(300, 0, 0)', light: '#fff' }), /rgb\(300, 0, 0\)/);
  assert.deepEqual(fm.faintColors({ dark: 'rgb(10, 20, 30)', light: '#FFF' }).light, '#FFF');
});

test('the Detector options for Faint_Markers are the Detector defaults, never lower than 15 and 8', () => {
  const options = fm.faintDetectorOptions();
  assert.deepEqual(options, { minContrast: 15, minEdgeContrast: 8, offset: 7 });
  options.minContrast = 0;
  assert.equal(fm.faintDetectorOptions().minContrast, 15, 'each call gives a fresh copy');
  assert.ok(Object.isFrozen(fm.FAINT_DETECTOR_OPTIONS));
});
