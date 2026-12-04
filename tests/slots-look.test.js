// The look of the phone controls: what a tool and a Button_Slot button show,
// the pressed state, the control look an App or a page gives through CSS
// custom properties, and the `thumb` option that sets it. The rules
// themselves are in lib/ui/loupe.css; these tests check that every custom
// property the code sets is one that stylesheet reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLensSlots, applyControlLook, CONTROL_LOOK } from '../lib/ui/slots.js';
import { createMount } from '../lib/ui/mount.js';
import { start as startThumb } from '../lib/features/thumb/index.js';
import { createFakeWindow } from './fake-dom.js';

const CSS_URL = new URL('../lib/ui/loupe.css', import.meta.url);
const pointer = (type, pointerId = 1) => ({ type, pointerId, preventDefault() {}, stopPropagation() {} });

/** A lens root of 400×800 in a fake window, with its slot manager. */
function lensSlots(options = {}) {
  const { win, doc } = createFakeWindow();
  const root = doc.createElement('div');
  root.clientWidth = 400;
  root.clientHeight = 800;
  doc.body.appendChild(root);
  const mount = createMount(root);
  const slots = createLensSlots(mount, options);
  return { win, root, mount, slots };
}

test('a tool shows its icon as its text and the first word of its label as the short label under it', () => {
  const { slots, mount } = lensSlots();
  slots.toolSlot({ label: 'Sharp copy', icon: '◩' });
  slots.toolSlot({ label: 'Numbers', icon: '#' });
  const [sharp, numbers] = slots.container.children;
  assert.equal(sharp.textContent, '◩');
  assert.equal(sharp.dataset.short, 'Sharp');
  assert.equal(sharp.getAttribute('aria-label'), 'Sharp copy', 'the full label stays the accessible name');
  assert.equal(numbers.textContent, '#');
  assert.equal(numbers.dataset.short, 'Numbers');
  mount.stop();
});

test('a tool without an icon shows its label and no short label, and a given short label wins over the first word', () => {
  const { slots, mount } = lensSlots();
  slots.toolSlot({ label: 'Clock' });
  const hand = slots.toolSlot({ label: 'Switch hand (now right)', icon: '✋', short: 'Right' });
  const [clock, handTool] = slots.container.children;
  assert.equal(clock.textContent, 'Clock');
  assert.equal(clock.dataset.short, undefined);
  assert.equal(handTool.dataset.short, 'Right');
  hand.update({ short: 'Left' });
  assert.equal(handTool.dataset.short, 'Left', 'update() changes the short label');
  mount.stop();
});

test('the on state of a tool is a class for the stylesheet, not an inline colour', () => {
  const { slots, mount } = lensSlots();
  const freeze = slots.toolSlot({ label: 'Freeze', icon: '❄', on: false, color: '#8fd3ff' });
  const el = slots.container.children[0];
  assert.equal(el.className, 'loupe-tool');
  assert.equal(el.style.background, undefined, 'no inline background hides the stylesheet');
  assert.equal(el.style[CONTROL_LOOK.accent], '#8fd3ff', 'the tool carries its own accent');
  freeze.update({ on: true });
  assert.equal(el.className, 'loupe-tool on');
  assert.equal(el.getAttribute('aria-pressed'), 'true');
  mount.stop();
});

test('a tool with a swatch shows that colour in place of its icon, and update changes it', () => {
  const { slots, mount } = lensSlots();
  const pick = slots.toolSlot({ label: 'Color', icon: '◐', short: 'COLOR', swatch: '#e53935' });
  const el = slots.container.children[0];
  assert.equal(el.className, 'loupe-tool swatch');
  assert.equal(el.style['--loupe-swatch'], '#e53935');
  pick.update({ swatch: '#111111' });
  assert.equal(el.style['--loupe-swatch'], '#111111');
  pick.update({ swatch: null });
  assert.equal(el.className, 'loupe-tool', 'without a swatch it is a plain tool again');
  assert.equal(el.style['--loupe-swatch'], undefined);
  mount.stop();
});

test('a Button_Slot button is pressed while any finger is on it, vibrates once and keeps its label as its text', () => {
  const { win, slots, mount } = lensSlots();
  const ticks = [];
  win.navigator.vibrate = (ms) => ticks.push(ms);
  const calls = [];
  slots.buttonSlot({ label: 'Fire', icon: '✸', size: 'big', onPress: () => calls.push('press'), onRelease: () => calls.push('release') });
  const el = slots.container.children[0];
  assert.equal(el.textContent, 'Fire');
  assert.equal(el.dataset.icon, '✸');
  el.fire('pointerdown', pointer('pointerdown', 1));
  assert.equal(el.className, 'loupe-button big pressed');
  el.fire('pointerdown', pointer('pointerdown', 2));
  el.fire('pointerup', pointer('pointerup', 1));
  assert.equal(el.className, 'loupe-button big pressed', 'the second finger still holds it');
  el.fire('pointercancel', pointer('pointercancel', 2));
  assert.equal(el.className, 'loupe-button big');
  assert.deepEqual(calls, ['press', 'release']);
  assert.equal(ticks.length, 1, 'one vibration per press');
  mount.stop();
});

test('a button press works on a phone that cannot vibrate', () => {
  const { win, slots, mount } = lensSlots();
  win.navigator.vibrate = () => {
    throw new Error('blocked');
  };
  let pressed = 0;
  slots.buttonSlot({ label: 'Jump', onPress: () => pressed++ });
  slots.container.children[0].fire('pointerdown', pointer('pointerdown'));
  assert.equal(pressed, 1);
  mount.stop();
});

test('applyControlLook sets the custom properties and gives the previous values back', () => {
  const { doc } = createFakeWindow();
  const el = doc.createElement('div');
  el.style['--loupe-accent'] = '#123456';
  const undo = applyControlLook(el, { accent: '#ffd54a', background: 'rgba(20, 10, 0, 0.6)', font: 'Georgia, serif' });
  assert.equal(el.style['--loupe-accent'], '#ffd54a');
  assert.equal(el.style['--loupe-button-bg'], 'rgba(20, 10, 0, 0.6)');
  assert.equal(el.style['--loupe-font'], 'Georgia, serif');
  undo();
  assert.equal(el.style['--loupe-accent'], '#123456');
  assert.equal('--loupe-button-bg' in el.style, false);
});

test('applyControlLook rejects unknown keys and values that are not CSS strings', () => {
  const { doc } = createFakeWindow();
  const el = doc.createElement('div');
  assert.throws(() => applyControlLook(el, { colour: 'red' }), /look\.colour: unknown key/);
  assert.throws(() => applyControlLook(el, { accent: 3 }), /look\.accent: expected a non-empty CSS string/);
  assert.throws(() => applyControlLook(el, 'red'), TypeError);
  assert.deepEqual(Object.keys(el.style), [], 'nothing is set when the look is wrong');
});

test('createLensSlots puts a look on its container', () => {
  const { slots, mount } = lensSlots({ look: { accent: '#ff7a59', radius: '16px' } });
  assert.equal(slots.container.style['--loupe-accent'], '#ff7a59');
  assert.equal(slots.container.style['--loupe-radius'], '16px');
  mount.stop();
});

test('the thumb look option styles the lens root and is taken away when the Feature stops', () => {
  const { win, root, slots, mount } = lensSlots();
  const ctx = { root, window: win, toolSlot: (spec) => slots.toolSlot(spec), slots: { setLayout: (fn) => slots.setLayout(fn) } };
  const thumb = startThumb(ctx, { look: { accent: '#ffd54a', text: '#fff8e0' } });
  assert.equal(root.style['--loupe-accent'], '#ffd54a');
  assert.equal(root.style['--loupe-button-fg'], '#fff8e0');
  const hand = slots.container.children[0];
  assert.equal(hand.textContent, '✋');
  assert.equal(hand.dataset.short, 'Right');
  thumb.api.setHoldingSide('left');
  assert.equal(hand.dataset.short, 'Left');
  thumb.stop();
  assert.equal('--loupe-accent' in root.style, false);
  assert.throws(() => startThumb(ctx, { look: { glow: 'red' } }), /look\.glow/);
  assert.equal(slots.container.children.length, 0, 'a wrong look adds no control');
  mount.stop();
});

test('loupe.css reads every custom property of a control look and styles the pressed and on states', async () => {
  const css = await readFile(CSS_URL, 'utf8');
  for (const name of Object.values(CONTROL_LOOK)) assert.ok(css.includes(`var(${name},`), `loupe.css reads ${name} with a default`);
  for (const selector of ['.loupe-tool.on', '.loupe-button.pressed', '.loupe-button.big', '.loupe-tool[data-short]::after', '.loupe-button[data-icon]::before']) {
    assert.ok(css.includes(selector), `loupe.css has ${selector}`);
  }
});
