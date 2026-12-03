// A very small fake document for Node tests of code that builds page elements
// through `container.ownerDocument`. Only what the library uses is here.

export function createFakeDocument() {
  const doc = {
    createElement(tag) {
      return createElement(doc, tag);
    },
  };
  doc.body = createElement(doc, 'body');
  return doc;
}

function createElement(doc, tag) {
  const el = {
    tagName: tag.toUpperCase(),
    ownerDocument: doc,
    children: [],
    attributes: {},
    dataset: {},
    className: '',
    textContent: '',
    hidden: false,
    style: {},
    appendChild(child) {
      el.children.push(child);
      child.parentNode = el;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value);
    },
    getAttribute(name) {
      return el.attributes[name] ?? null;
    },
    /** Every descendant whose class list contains `name`. */
    findAll(name) {
      const out = [];
      const walk = (e) => {
        for (const c of e.children) {
          if (String(c.className).split(/\s+/).includes(name)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  if (tag === 'canvas') {
    el.width = 300;
    el.height = 150;
    el.ops = [];
    const ctx = {
      fillStyle: '#000',
      fillRect: (x, y, w, h) => el.ops.push({ op: 'fillRect', fillStyle: ctx.fillStyle, x, y, w, h }),
    };
    el.getContext = () => ctx;
  }
  return el;
}
