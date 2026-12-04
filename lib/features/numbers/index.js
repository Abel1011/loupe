// numbers (Feature_Module): the Numbers_Panel. A `#` tool on the lens and a
// `#` button on the screen open and close the panel of that page. While open,
// it lists every number of the page's Metrics_Store with its unit, refreshed
// four times a second. It starts closed. It reads the store and writes
// nothing, sends nothing, and adds no touch target over the page. On the
// screen the **D** key opens and closes the panel too.

import { formatMetric } from '../../core/features/numbers/index.js';

/** Refresh period while open: 4 times a second, so at least twice (Req 20.2). */
export const REFRESH_MS = 250;

const PANEL_STYLE = {
  position: 'absolute',
  left: '8px',
  top: '8px',
  zIndex: '4',
  maxWidth: '60%',
  padding: '6px 10px',
  boxSizing: 'border-box',
  borderRadius: '8px',
  background: 'rgba(0, 0, 0, 0.7)',
  color: '#fff',
  font: '12px/1.4 ui-monospace, Menlo, Consolas, monospace',
  pointerEvents: 'none',
  whiteSpace: 'pre',
};

/**
 * start(context) -> { api, stop }
 * Feature_Api: { open, setOpen(bool), toggle() }
 */
export function start(context) {
  const { page, metrics } = context;
  const doc = context.document ?? context.root?.ownerDocument ?? globalThis.document;
  if (!doc) throw new Error('numbers: no document to draw the panel in');
  if (!metrics || typeof metrics.entries !== 'function') throw new Error('numbers: the page gave no Metrics_Store');

  let open = false;
  let panel = null;
  let removePanel = null;
  let timer = null;
  let removeControl = null;
  let stopped = false;

  function refresh() {
    if (!panel) return;
    const rows = metrics.entries().map(formatMetric);
    while (panel.children.length > rows.length) panel.removeChild(panel.children[panel.children.length - 1]);
    rows.forEach((row, i) => {
      let el = panel.children[i];
      if (!el) {
        el = doc.createElement('div');
        el.className = 'loupe-numbers-row';
        panel.appendChild(el);
      }
      if (el.textContent !== row.text) el.textContent = row.text;
    });
  }

  function show() {
    panel = doc.createElement('div');
    panel.className = 'loupe-numbers';
    panel.setAttribute('role', 'status');
    panel.setAttribute('data-page', page);
    Object.assign(panel.style, PANEL_STYLE);
    if (typeof context.addElement === 'function') removePanel = context.addElement(panel);
    else {
      (context.root ?? doc.body).appendChild(panel);
      removePanel = () => panel?.remove();
    }
    refresh();
    timer = setInterval(refresh, REFRESH_MS);
  }

  function hide() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    removePanel?.();
    removePanel = null;
    panel?.remove();
    panel = null;
  }

  function setOpen(value) {
    const next = Boolean(value);
    if (stopped || next === open) return open;
    open = next;
    if (open) show();
    else hide();
    removeControl?.update?.({ on: open });
    return open;
  }
  const toggle = () => setOpen(!open);

  const onPress = () => {
    toggle();
  };
  if (page === 'lens') removeControl = context.toolSlot({ label: 'Numbers', icon: '#', on: false, onPress });
  else removeControl = context.buttonSlot({ label: '#', onPress });

  // The screen's keyboard: D, unless the key is meant for a text field.
  const win = page === 'screen' ? context.window ?? doc.defaultView ?? null : null;
  const onKey = (event) => {
    const el = event.target;
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.key === 'd' || event.key === 'D') toggle();
  };
  win?.addEventListener?.('keydown', onKey);

  const api = Object.freeze({
    get open() {
      return open;
    },
    setOpen,
    toggle,
  });

  function stop() {
    if (stopped) return;
    setOpen(false);
    stopped = true;
    win?.removeEventListener?.('keydown', onKey);
    removeControl?.();
    removeControl = null;
  }

  return { api, stop };
}
