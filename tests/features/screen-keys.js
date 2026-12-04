// A keyboard for a fake window (tests/fake-dom.js): the window's `keydown`
// listeners are noted as the page adds and removes them, and press() calls
// them the way a key on the screen's keyboard would. Call it before the page
// starts, so the Features' listeners are seen.

/**
 * keyboardOf(win) -> press(key, event)
 * press('c') fires a `keydown` with that key on the page body; `event` adds or
 * replaces fields, for example { target: input } or { ctrlKey: true }.
 */
export function keyboardOf(win) {
  const listeners = new Set();
  const add = win.addEventListener;
  const remove = win.removeEventListener;
  win.addEventListener = (type, fn) => {
    if (type === 'keydown') listeners.add(fn);
    add(type, fn);
  };
  win.removeEventListener = (type, fn) => {
    if (type === 'keydown') listeners.delete(fn);
    remove(type, fn);
  };
  return (key, event = {}) => {
    const fired = { type: 'keydown', key, target: win.document.body, repeat: false, preventDefault() {}, ...event };
    for (const fn of [...listeners]) fn(fired);
  };
}
