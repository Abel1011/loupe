// Small on-page messages (errors and status), built through the root's own
// document so the same code runs in a page and in a test with a fake document.

/** Shows an error panel inside root and returns the element. */
export function showError(root, text) {
  const doc = root.ownerDocument;
  const panel = doc.createElement('div');
  panel.className = 'loupe-error';
  panel.setAttribute('role', 'alert');
  panel.textContent = text;
  root.appendChild(panel);
  return panel;
}

/** A status line that can be shown, changed and hidden. */
export function createStatus(root, className = 'loupe-status') {
  const doc = root.ownerDocument;
  const el = doc.createElement('div');
  el.className = className;
  el.hidden = true;
  root.appendChild(el);
  return {
    element: el,
    show(text) {
      el.textContent = text;
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
    get visible() {
      return !el.hidden;
    },
    get text() {
      return el.textContent;
    },
  };
}
