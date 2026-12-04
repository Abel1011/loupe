// Slots: the tools, action buttons and permission buttons that Features (and
// the App's lens code) add to a page, placed by one slot manager so controls
// from several Features never overlap (Requirement 5, Requirement 7.2–7.4).
//
// Lens:   createLensSlots(mount, options)   -> { toolSlot, buttonSlot, setLayout, ... }
// Screen: createScreenSlots(mount, options) -> { buttonSlot, ... }
// Both:   permissionButton(doc, spec)       -> { element, state, ... }
//
// Every control is an absolutely placed <button> inside one container element
// above the page canvases. A press calls its handler once and stops the
// pointer events there, so no App touch handler sees it.
//
// The look of the controls lives in loupe.css and reads CSS custom properties
// (--loupe-accent, --loupe-button-bg, ...), so a page or an App restyles them
// without touching this file: set the properties on the lens root, or pass a
// look object to applyControlLook (the `thumb` Feature takes one as an option).

import { visibleSize } from './mount.js';

/** Smallest lens control, CSS px (Req 5.4). */
export const LENS_MIN_PX = 48;
/** Smallest screen button, CSS px (Req 5.6). */
export const SCREEN_MIN_PX = 32;

const TOOL_PX = 52;
const BUTTON_PX = { small: 56, big: 72 };
const MARGIN = 12;
const GAP = 8;
const SCREEN_BUTTON_PX = 40;

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];

// Longest short label under a tool's icon: it has to fit a 52 px circle.
const SHORT_CHARS = 7;
// A short tick on a Button_Slot press, felt like a trigger.
const PRESS_VIBRATE_MS = 12;

/**
 * The keys of a control look and the CSS custom property each one sets.
 * Every value is a CSS string: a colour, a font family list, a length or a shadow.
 */
export const CONTROL_LOOK = Object.freeze({
  accent: '--loupe-accent',
  accentText: '--loupe-accent-fg',
  background: '--loupe-button-bg',
  text: '--loupe-button-fg',
  border: '--loupe-button-border',
  font: '--loupe-font',
  labelFont: '--loupe-label-font',
  radius: '--loupe-radius',
  shadow: '--loupe-shadow',
});

function setProperty(style, name, value) {
  if (typeof style.setProperty === 'function') style.setProperty(name, value);
  else style[name] = value;
}

function removeProperty(style, name) {
  if (typeof style.removeProperty === 'function') style.removeProperty(name);
  else delete style[name];
}

function readProperty(style, name) {
  return (typeof style.getPropertyValue === 'function' ? style.getPropertyValue(name) : style[name]) || '';
}

/**
 * Sets the CSS custom properties of a control look on an element, so every
 * control inside it follows: applyControlLook(root, { accent: '#ffd54a' }).
 * Unknown keys and values that are not non-empty strings throw a TypeError.
 * Returns a function that puts the element's previous values back.
 */
export function applyControlLook(el, look) {
  if (!look || typeof look !== 'object' || Array.isArray(look)) throw new TypeError('look: expected an object');
  const entries = Object.entries(look).filter(([, value]) => value !== undefined);
  for (const [key, value] of entries) {
    if (!Object.hasOwn(CONTROL_LOOK, key)) throw new TypeError(`look.${key}: unknown key (expected one of ${Object.keys(CONTROL_LOOK).join(', ')})`);
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(`look.${key}: expected a non-empty CSS string`);
  }
  const previous = entries.map(([key]) => [CONTROL_LOOK[key], readProperty(el.style, CONTROL_LOOK[key])]);
  for (const [key, value] of entries) setProperty(el.style, CONTROL_LOOK[key], value.trim());
  return () => {
    for (const [name, value] of previous) {
      if (value) setProperty(el.style, name, value);
      else removeProperty(el.style, name);
    }
  };
}

/** The word shown under a tool's icon: the given short label, else the first word of the label. */
function shortLabel(label, short) {
  if (typeof short === 'string') return short.trim().slice(0, SHORT_CHARS);
  return label.trim().split(/\s+/)[0].slice(0, SHORT_CHARS);
}

/** One control's own accent (`color` of its spec), over the page's --loupe-accent. */
function showColor(el, color) {
  if (color) setProperty(el.style, CONTROL_LOOK.accent, color);
  else removeProperty(el.style, CONTROL_LOOK.accent);
}

function defaultGuard(fn) {
  try {
    fn();
  } catch (error) {
    console.error('Loupe: control handler failed', error);
  }
}

function viewSize(mount) {
  const { root, win } = mount;
  const visible = visibleSize(win);
  return {
    viewW: root.clientWidth || visible.width,
    viewH: root.clientHeight || visible.height,
  };
}

/** Normalises an insets option (object, function or nothing) to four finite, non-negative numbers. */
function readInsets(insets) {
  let value = insets;
  if (typeof value === 'function') {
    try {
      value = value();
    } catch {
      value = null;
    }
  }
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  return { top: n(value?.top), right: n(value?.right), bottom: n(value?.bottom), left: n(value?.left) };
}

function shift(box, dx, dy) {
  return validBox(box) && (dx || dy) ? { ...box, left: box.left + dx, top: box.top + dy } : box;
}

function place(el, box) {
  el.style.left = `${box.left}px`;
  el.style.top = `${box.top}px`;
  el.style.width = `${box.width}px`;
  el.style.height = `${box.height}px`;
}

function makeControl(doc, parent, className) {
  const el = doc.createElement('button');
  el.className = className;
  el.setAttribute('type', 'button');
  // Only what the placement and the touch handling need; colours, border and font come from loupe.css.
  Object.assign(el.style, {
    position: 'absolute',
    margin: '0',
    padding: '0',
    boxSizing: 'border-box',
    pointerEvents: 'auto',
    touchAction: 'none',
    userSelect: 'none',
  });
  parent.appendChild(el);
  return el;
}

/** Adds listeners that keep pointer events on the control; returns a detach function. */
function holdPointerEvents(el, onEvent) {
  const handlers = POINTER_EVENTS.map((type) => {
    const fn = (e) => {
      e?.stopPropagation?.();
      e?.preventDefault?.();
      onEvent?.(type, e);
    };
    el.addEventListener(type, fn);
    return [type, fn];
  });
  return () => {
    for (const [type, fn] of handlers) el.removeEventListener(type, fn);
  };
}

function overlaps(a, b) {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

/**
 * The default lens placement (Req 5.3): buttons in a row at the bottom edge,
 * centred and wrapping upwards; tools in a column at the right edge from the
 * top, wrapping into more columns to the left above the buttons.
 * layout({ viewW, viewH, tools: [{ label, icon, on }], buttons: [{ label, size }] })
 *   -> { tools: [box], buttons: [box] }, box = { left, top, width, height } in CSS px.
 */
export function defaultSlotLayout({ viewW, viewH, tools, buttons }) {
  const out = { tools: [], buttons: [] };
  // Buttons: rows from the bottom up.
  const rowWidth = Math.max(viewW - 2 * MARGIN, 0);
  const rows = [];
  let row = { items: [], width: 0, height: 0 };
  buttons.forEach((b, i) => {
    const s = BUTTON_PX[b.size] ?? BUTTON_PX.small;
    const w = row.items.length ? row.width + GAP + s : s;
    if (row.items.length && w > rowWidth) {
      rows.push(row);
      row = { items: [], width: 0, height: 0 };
    }
    row.width = row.items.length ? row.width + GAP + s : s;
    row.height = Math.max(row.height, s);
    row.items.push({ i, s });
  });
  if (row.items.length) rows.push(row);
  let bottom = viewH - MARGIN;
  for (const r of rows) {
    let x = (viewW - r.width) / 2;
    for (const { i, s } of r.items) {
      out.buttons[i] = { left: x, top: bottom - r.height + (r.height - s) / 2, width: s, height: s };
      x += s + GAP;
    }
    bottom -= r.height + GAP;
  }
  // Tools: columns from the right, top to bottom, ending above the buttons.
  const limit = rows.length ? bottom : viewH - MARGIN;
  const perColumn = Math.max(1, Math.floor((limit - MARGIN + GAP) / (TOOL_PX + GAP)));
  tools.forEach((_, i) => {
    const column = Math.floor(i / perColumn);
    const index = i % perColumn;
    out.tools[i] = {
      left: viewW - MARGIN - TOOL_PX - column * (TOOL_PX + GAP),
      top: MARGIN + index * (TOOL_PX + GAP),
      width: TOOL_PX,
      height: TOOL_PX,
    };
  });
  return out;
}

function validBox(box) {
  return box && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite(box[k]));
}

/** Clamps a box to the smallest size, keeping its centre. */
function atLeast(box, min) {
  const width = Math.max(box.width, min);
  const height = Math.max(box.height, min);
  return { left: box.left - (width - box.width) / 2, top: box.top - (height - box.height) / 2, width, height };
}

function checkSpec(kind, spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError(`${kind}: expected an object`);
  if (typeof spec.label !== 'string' || !spec.label) throw new TypeError(`${kind}: label must be a non-empty string`);
  for (const key of ['icon', 'short', 'color', 'swatch']) {
    if (spec[key] !== undefined && spec[key] !== null && typeof spec[key] !== 'string') throw new TypeError(`${kind}: ${key} must be a string`);
  }
  for (const key of ['onPress', 'onRelease']) {
    if (spec[key] !== undefined && typeof spec[key] !== 'function') throw new TypeError(`${kind}: ${key} must be a function`);
  }
}

/**
 * createLensSlots(mount, { guard, parent, insets, look }) -> {
 *   container,                      the element holding every control
 *   toolSlot({ label, icon, short, color, swatch, on, onPress }) -> remove,   remove.update({ label, icon, short, color, swatch, on })
 *   buttonSlot({ label, icon, color, size, onPress, onRelease }) -> remove
 *   setLayout(layoutFn) -> clear,   one layout at a time; null clears it
 *   relayout(),                     places every control now
 *   layout(),                       { tools: [box], buttons: [box] } as placed
 *   destroy(),
 * }
 * `guard(fn)` wraps every handler call (the page passes its App guard).
 * Tools press on `click`; buttons call onPress on pointerdown and onRelease on
 * pointerup or pointercancel. Each press calls its handler once.
 * A tool shows its icon above a short label (`short`, else the first word of
 * `label`); a button shows its label, under its icon when it has one. `color`
 * is the control's own accent; `swatch` (a CSS colour) makes a tool show that
 * colour as a round swatch in place of its icon; `look` (see CONTROL_LOOK)
 * restyles them all.
 */
export function createLensSlots(mount, { guard = defaultGuard, parent = mount.root, insets = null, look = null } = {}) {
  const { doc, win } = mount;
  const container = doc.createElement('div');
  container.className = 'loupe-slots';
  Object.assign(container.style, { position: 'absolute', left: '0', top: '0', right: '0', bottom: '0', pointerEvents: 'none', zIndex: '5' });
  if (look) applyControlLook(container, look);
  parent.appendChild(container);
  if (parent === mount.root) mount.adopt(container);

  const tools = [];
  const buttons = [];
  let layoutFn = null;
  let placed = { tools: [], buttons: [] };
  let destroyed = false;

  function relayout() {
    if (destroyed) return placed;
    const full = viewSize(mount);
    const inset = readInsets(insets);
    // Layouts work inside the box the insets leave; their boxes are moved back by the insets below.
    const viewW = Math.max(full.viewW - inset.left - inset.right, 0);
    const viewH = Math.max(full.viewH - inset.top - inset.bottom, 0);
    const input = {
      viewW,
      viewH,
      tools: tools.map((t) => ({ label: t.label, icon: t.icon, on: t.on })),
      buttons: buttons.map((b) => ({ label: b.label, size: b.size })),
    };
    const fallback = defaultSlotLayout(input);
    let result = fallback;
    if (layoutFn) {
      try {
        result = layoutFn(input) ?? fallback;
      } catch (error) {
        console.error('Loupe: slot layout failed, using the default placement', error);
      }
    }
    const pick = (list, i, key) => shift(atLeast(validBox(list?.[i]) ? list[i] : fallback[key][i], LENS_MIN_PX), inset.left, inset.top);
    placed = {
      tools: tools.map((t, i) => pick(result.tools, i, 'tools')),
      buttons: buttons.map((b, i) => pick(result.buttons, i, 'buttons')),
    };
    const all = [...placed.tools, ...placed.buttons];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        if (overlaps(all[i], all[j])) {
          console.warn('Loupe: two controls overlap in the slot layout');
          i = all.length;
          break;
        }
      }
    }
    tools.forEach((t, i) => place(t.el, placed.tools[i]));
    buttons.forEach((b, i) => place(b.el, placed.buttons[i]));
    return placed;
  }

  function showTool(t) {
    t.el.textContent = t.icon || t.label;
    // The short label is drawn by loupe.css under the icon, so the text stays the icon alone.
    const short = t.icon ? shortLabel(t.label, t.short) : '';
    if (short) t.el.dataset.short = short;
    else delete t.el.dataset.short;
    t.el.setAttribute('aria-label', t.label);
    t.el.setAttribute('title', t.label);
    t.el.setAttribute('aria-pressed', t.on ? 'true' : 'false');
    // A tool with a swatch shows that colour in place of its icon (loupe.css), for example the colour a player draws with.
    t.el.className = `loupe-tool${t.on ? ' on' : ''}${t.swatch ? ' swatch' : ''}`;
    showColor(t.el, t.color);
    if (t.swatch) setProperty(t.el.style, '--loupe-swatch', t.swatch);
    else removeProperty(t.el.style, '--loupe-swatch');
  }

  function toolSlot(spec) {
    checkSpec('toolSlot', spec);
    if (destroyed) throw new Error('toolSlot: the page has stopped');
    const t = { label: spec.label, icon: spec.icon ?? '', short: spec.short ?? null, color: spec.color ?? '', swatch: spec.swatch ?? '', on: Boolean(spec.on), el: makeControl(doc, container, 'loupe-tool') };
    showTool(t);
    const detachPointer = holdPointerEvents(t.el);
    const onClick = (e) => {
      e?.stopPropagation?.();
      e?.preventDefault?.();
      if (spec.onPress) guard(() => spec.onPress());
    };
    t.el.addEventListener('click', onClick);
    t.detach = () => {
      detachPointer();
      t.el.removeEventListener('click', onClick);
    };
    tools.push(t);
    relayout();
    const remove = () => {
      const i = tools.indexOf(t);
      if (i < 0) return;
      tools.splice(i, 1);
      t.detach();
      t.el.remove();
      relayout();
    };
    /** Changes the tool's label, icon, short label, colour, swatch or on state. */
    remove.update = (changes = {}) => {
      if ('label' in changes && typeof changes.label === 'string' && changes.label) t.label = changes.label;
      if ('icon' in changes) t.icon = changes.icon ?? '';
      if ('short' in changes) t.short = typeof changes.short === 'string' ? changes.short : null;
      if ('color' in changes) t.color = typeof changes.color === 'string' ? changes.color : '';
      if ('swatch' in changes) t.swatch = typeof changes.swatch === 'string' ? changes.swatch : '';
      if ('on' in changes) t.on = Boolean(changes.on);
      showTool(t);
      if (tools.includes(t)) relayout();
    };
    return remove;
  }

  function buttonSlot(spec) {
    checkSpec('buttonSlot', spec);
    if (spec.size !== undefined && spec.size !== 'big' && spec.size !== 'small') throw new TypeError('buttonSlot: size must be "big" or "small"');
    if (destroyed) throw new Error('buttonSlot: the page has stopped');
    const size = spec.size ?? 'small';
    const b = { label: spec.label, size, el: makeControl(doc, container, `loupe-button ${size}`) };
    b.el.textContent = spec.label;
    b.el.setAttribute('aria-label', spec.label);
    if (spec.icon) b.el.dataset.icon = spec.icon; // drawn above the label by loupe.css
    showColor(b.el, spec.color);
    const down = new Set();
    // Pressed while any finger is on it: loupe.css fills it with the accent.
    const showPressed = () => {
      b.el.className = down.size ? `loupe-button ${size} pressed` : `loupe-button ${size}`;
    };
    b.detach = holdPointerEvents(b.el, (type, e) => {
      const id = e?.pointerId ?? 0;
      if (type === 'pointerdown') {
        if (down.has(id)) return;
        down.add(id);
        try {
          b.el.setPointerCapture?.(id);
        } catch {
          // synthetic events have no capture
        }
        if (down.size === 1) {
          showPressed();
          try {
            win?.navigator?.vibrate?.(PRESS_VIBRATE_MS);
          } catch {
            // no vibration motor, or the browser refuses it
          }
          if (spec.onPress) guard(() => spec.onPress());
        }
      } else if (type === 'pointerup' || type === 'pointercancel') {
        if (!down.delete(id)) return;
        if (down.size === 0) {
          showPressed();
          if (spec.onRelease) guard(() => spec.onRelease());
        }
      }
    });
    buttons.push(b);
    relayout();
    return () => {
      const i = buttons.indexOf(b);
      if (i < 0) return;
      buttons.splice(i, 1);
      b.detach();
      b.el.remove();
      relayout();
    };
  }

  /**
   * Replaces the placement (Req 5.7). layoutFn receives the same input as
   * defaultSlotLayout and returns { tools: [box], buttons: [box] }; a missing
   * or invalid box falls back to the default one, and every box is grown to
   * 48×48. Only one layout may be set; the returned function clears it.
   */
  function setLayout(fn) {
    if (fn === null || fn === undefined) {
      layoutFn = null;
      relayout();
      return () => {};
    }
    if (typeof fn !== 'function') throw new TypeError('setLayout: expected a function');
    if (layoutFn && layoutFn !== fn) throw new Error('setLayout: another Feature already set the slot layout');
    layoutFn = fn;
    relayout();
    return () => {
      if (layoutFn !== fn) return;
      layoutFn = null;
      relayout();
    };
  }

  // Follow the view size: the root's own size, and the visible area (toolbar, rotation).
  if (win?.ResizeObserver) {
    const observer = new win.ResizeObserver(() => relayout());
    observer.observe(mount.root);
    mount.onStop(() => observer.disconnect());
    if (win.visualViewport?.addEventListener) {
      mount.listen(win.visualViewport, 'resize', () => relayout());
      mount.listen(win.visualViewport, 'scroll', () => relayout());
    }
  } else if (win) {
    mount.watchView(() => relayout());
  }

  function destroy() {
    if (destroyed) return;
    for (const c of [...tools, ...buttons]) c.detach();
    tools.length = 0;
    buttons.length = 0;
    destroyed = true;
    container.remove();
  }
  mount.onStop(destroy);

  return {
    container,
    toolSlot,
    buttonSlot,
    setLayout,
    relayout,
    layout: () => ({ tools: placed.tools.map((b) => ({ ...b })), buttons: placed.buttons.map((b) => ({ ...b })) }),
    destroy,
  };
}

/**
 * Screen buttons outside the scene area (Req 5.6): a column in the wider side
 * margin, or a row in the bottom margin when the top and bottom margins are
 * the larger ones. Pure.
 * screenButtonPlacement({ viewW, viewH, scene: { left, top, width, height }, count })
 *   -> [box]; boxes are at least 32×32 and never overlap the scene.
 *   When no margin can hold a 32 px button, the boxes sit in a column at the
 *   page's right edge and `fits` is false so the page can leave a strip.
 */
export function screenButtonPlacement({ viewW, viewH, scene, count }) {
  const right = viewW - (scene.left + scene.width);
  const bottom = viewH - (scene.top + scene.height);
  const side = Math.max(scene.left, right);
  const ends = Math.max(scene.top, bottom);
  const gap = 6;
  const sizeFor = (space) => Math.min(SCREEN_BUTTON_PX, Math.floor(space - 2 * gap));
  const boxes = [];
  if (side >= ends && sizeFor(side) >= SCREEN_MIN_PX) {
    const s = sizeFor(side);
    const useRight = right >= scene.left;
    const x = useRight ? scene.left + scene.width + (right - s) / 2 : (scene.left - s) / 2;
    for (let i = 0; i < count; i++) boxes.push({ left: x, top: Math.max(scene.top, 0) + gap + i * (s + gap), width: s, height: s });
    return { boxes, fits: true };
  }
  if (sizeFor(ends) >= SCREEN_MIN_PX) {
    const s = sizeFor(ends);
    const useBottom = bottom >= scene.top;
    const y = useBottom ? scene.top + scene.height + (ends - s) / 2 : (scene.top - s) / 2;
    const end = Math.min(scene.left + scene.width, viewW);
    for (let i = 0; i < count; i++) boxes.push({ left: end - gap - s - i * (s + gap), top: y, width: s, height: s });
    return { boxes, fits: true };
  }
  for (let i = 0; i < count; i++) {
    boxes.push({ left: viewW - gap - SCREEN_MIN_PX, top: gap + i * (SCREEN_MIN_PX + gap), width: SCREEN_MIN_PX, height: SCREEN_MIN_PX });
  }
  return { boxes, fits: false };
}

/**
 * createScreenSlots(mount, { sceneRect, guard, parent, onChange }) -> {
 *   container, buttonSlot({ label, onPress }) -> remove, relayout(), boxes(), count, destroy()
 * }
 * `sceneRect()` returns the scene's box in CSS px of the root. The page calls
 * relayout() after its own layout changes. `onChange(count)` runs when a
 * button is added or removed.
 */
export function createScreenSlots(mount, { sceneRect, guard = defaultGuard, parent = mount.root, onChange = null } = {}) {
  if (typeof sceneRect !== 'function') throw new TypeError('createScreenSlots: sceneRect must be a function');
  const { doc } = mount;
  const container = doc.createElement('div');
  container.className = 'loupe-screen-slots';
  Object.assign(container.style, { position: 'absolute', left: '0', top: '0', right: '0', bottom: '0', pointerEvents: 'none', zIndex: '3' });
  parent.appendChild(container);
  if (parent === mount.root) mount.adopt(container);
  const buttons = [];
  let placed = [];
  let destroyed = false;

  function relayout() {
    if (destroyed) return placed;
    const { viewW, viewH } = viewSize(mount);
    const { boxes, fits } = screenButtonPlacement({ viewW, viewH, scene: sceneRect(), count: buttons.length });
    if (!fits && buttons.length) console.warn('Loupe: no room outside the scene for the screen buttons');
    placed = boxes;
    buttons.forEach((b, i) => place(b.el, boxes[i]));
    return placed;
  }

  function buttonSlot(spec) {
    checkSpec('buttonSlot', spec);
    if (destroyed) throw new Error('buttonSlot: the page has stopped');
    const b = { el: makeControl(doc, container, 'loupe-screen-button') };
    b.el.textContent = spec.label;
    b.el.setAttribute('aria-label', spec.label);
    b.el.setAttribute('title', spec.label);
    const detachPointer = holdPointerEvents(b.el);
    const onClick = (e) => {
      e?.stopPropagation?.();
      e?.preventDefault?.();
      if (spec.onPress) guard(() => spec.onPress());
    };
    b.el.addEventListener('click', onClick);
    b.detach = () => {
      detachPointer();
      b.el.removeEventListener('click', onClick);
    };
    buttons.push(b);
    relayout();
    onChange?.(buttons.length);
    return () => {
      const i = buttons.indexOf(b);
      if (i < 0) return;
      buttons.splice(i, 1);
      b.detach();
      b.el.remove();
      relayout();
      onChange?.(buttons.length);
    };
  }

  function destroy() {
    if (destroyed) return;
    for (const b of buttons) b.detach();
    buttons.length = 0;
    destroyed = true;
    container.remove();
  }
  mount.onStop(destroy);

  return {
    container,
    buttonSlot,
    relayout,
    boxes: () => placed.map((b) => ({ ...b })),
    get count() {
      return buttons.length;
    },
    destroy,
  };
}

/**
 * permissionButton(doc, { label, request, name, onState }) -> {
 *   element,        a <div class="loupe-permission"> holding the button and its message
 *   button, message,
 *   state,          'off' | 'asking' | 'on' | 'unavailable'
 *   onChange(fn) -> unsubscribe,  fn(state, messageText)
 *   fail(text),     marks the capability missing without asking (e.g. no sensor)
 *   destroy(),
 * }
 * `request()` is called only inside the button's click handler, synchronously,
 * so the browser sees the player's press (Req 7.2). It may return a value or a
 * promise: `false` or a rejection means unavailable, anything else means on.
 * On unavailable the message names `name` (default: label), the missing
 * permission or capability, with the error text when there is one (Req 7.3).
 * Pressing again while unavailable asks again; pressing while asking or on
 * does nothing.
 */
export function permissionButton(doc, { label, request, name = label, onState = null } = {}) {
  if (typeof label !== 'string' || !label) throw new TypeError('permissionButton: label must be a non-empty string');
  if (typeof request !== 'function') throw new TypeError('permissionButton: request must be a function');
  const element = doc.createElement('div');
  element.className = 'loupe-permission';
  const button = doc.createElement('button');
  button.className = 'loupe-permission-button';
  button.setAttribute('type', 'button');
  button.textContent = label;
  const message = doc.createElement('div');
  message.className = 'loupe-permission-message';
  message.setAttribute('role', 'alert');
  message.hidden = true;
  element.appendChild(button);
  element.appendChild(message);

  let state = 'off';
  let destroyed = false;
  const listeners = new Set();
  if (onState) listeners.add(onState);

  function set(next, text = '') {
    if (destroyed) return;
    state = next;
    element.setAttribute('data-state', next);
    button.setAttribute('aria-busy', next === 'asking' ? 'true' : 'false');
    button.disabled = next === 'asking' || next === 'on';
    message.textContent = text;
    message.hidden = !text;
    for (const fn of [...listeners]) {
      try {
        fn(next, text);
      } catch (error) {
        console.error('Loupe: permission listener failed', error);
      }
    }
  }
  const missing = (error) => {
    const detail = error && error.message ? `: ${error.message}` : '';
    return `${name} is not available${detail}`;
  };

  const onClick = (e) => {
    e?.stopPropagation?.();
    if (state === 'asking' || state === 'on' || destroyed) return;
    set('asking');
    let result;
    try {
      result = request();
    } catch (error) {
      set('unavailable', missing(error));
      return;
    }
    Promise.resolve(result).then(
      (value) => {
        if (state !== 'asking') return;
        if (value === false) set('unavailable', missing(null));
        else set('on');
      },
      (error) => {
        if (state === 'asking') set('unavailable', missing(error));
      },
    );
  };
  const stopPointer = (e) => e?.stopPropagation?.();
  button.addEventListener('click', onClick);
  for (const type of POINTER_EVENTS) button.addEventListener(type, stopPointer);
  element.setAttribute('data-state', state);

  return {
    element,
    button,
    message,
    get state() {
      return state;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    fail(text) {
      set('unavailable', text ? `${name} is not available: ${text}` : missing(null));
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      button.removeEventListener('click', onClick);
      for (const type of POINTER_EVENTS) button.removeEventListener(type, stopPointer);
      listeners.clear();
      element.remove?.();
    },
  };
}
