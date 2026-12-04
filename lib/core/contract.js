// App contract: the fixed shape of a Loupe app, and its validator.
//
// An app is one module whose default export is:
// {
//   id: 'my-app',                        // channel name in the room
//   scene: { width: 1920, height: 1080 }, // optional, scene coordinate size
//   meta: { ... },                        // optional
//   screen: { setup(api), draw(g, api, time),
//             onMessage?(body, info, api), onJoin?(phoneId, api), onLeave?(phoneId, api),
//             paper?: '#ece6d8',     // CSS colour of the marker strip along the window edges (a soft cream: less glare than white)
//             background?: '#10141c' }, // CSS colour of the room between the strip and the scene
//   lens:   { setup(api), draw(g, api, time),
//             onTap?(e, api), onDrag?(e, api), onPinch?(e, api), onTwist?(e, api),
//             onMessage?(body, info, api), onScreenChange?({ screen, previous }, api),
//             look?: { accent: '#7cffb2', ... } }, // optional control look (see CONTROL_LOOK in lib/ui/slots.js)
//   features: ['draw', { name: 'zoom', options: { ... } }], // optional
// }

import { LIBRARY_CHANNEL } from './protocol.js';
import { FEATURE_REGISTRY, isFeatureName } from './features/registry.js';

export { LIBRARY_CHANNEL };

export const DEFAULT_SCENE = Object.freeze({ width: 1920, height: 1080 });

/**
 * Colours of the screen page outside the scene: `paper` is the light strip along the
 * window edges that holds the markers (and the markers' own light colour), `background`
 * fills the room between the strip and the scene.
 */
export const DEFAULT_LOOK = Object.freeze({ paper: '#ece6d8', background: '#10141c' });

const CHANNEL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const isFunction = (v) => typeof v === 'function';
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Checks an app module (or its default export) against the app contract.
 * Returns the normalized app, with the scene size defaulted to 1920x1080.
 * Throws one error that lists every failed property and its expected type.
 */
export function validateApp(mod) {
  const faults = [];
  // Accept a module namespace ({ default: app }) or the app object itself.
  let app = mod;
  const isModule = mod && typeof mod === 'object' && mod[Symbol.toStringTag] === 'Module';
  if (isModule || (isPlainObject(mod) && 'default' in mod)) app = mod.default;
  else if (isPlainObject(mod) && !('id' in mod) && !('screen' in mod) && !('lens' in mod)) app = undefined;
  if (!isPlainObject(app)) {
    throw new Error('Invalid app: default export: expected an object with id, screen and lens');
  }
  if (typeof app.id !== 'string' || !CHANNEL_NAME.test(app.id)) {
    faults.push('id: expected a non-empty string of letters, digits, "-", "_" or "." (at most 64 characters)');
  } else if (app.id.toLowerCase().startsWith(LIBRARY_CHANNEL)) {
    faults.push(`id: expected a name that does not start with "${LIBRARY_CHANNEL}": names starting with "${LIBRARY_CHANNEL}" are reserved for the library`);
  }
  const part = (name, required, optional) => {
    const value = app[name];
    if (!isPlainObject(value)) {
      faults.push(`${name}: expected an object with ${required.join(' and ')} functions`);
      return;
    }
    for (const fn of required) if (!isFunction(value[fn])) faults.push(`${name}.${fn}: expected a function`);
    for (const fn of optional) {
      if (value[fn] !== undefined && !isFunction(value[fn])) faults.push(`${name}.${fn}: expected a function or nothing`);
    }
  };
  part('screen', ['setup', 'draw'], ['onMessage', 'onJoin', 'onLeave']);
  // Optional screen colours: the paper of the marker strip and the background of the letterbox.
  const look = { ...DEFAULT_LOOK };
  if (isPlainObject(app.screen)) {
    for (const key of ['paper', 'background']) {
      const value = app.screen[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !value.trim()) faults.push(`screen.${key}: expected a CSS colour string or nothing`);
      else look[key] = value.trim();
    }
  }
  part('lens', ['setup', 'draw'], ['onTap', 'onDrag', 'onPinch', 'onTwist', 'onMessage', 'onScreenChange']);
  // Optional look of the phone's controls: an object of CSS strings, checked key by key when the lens applies it.
  if (isPlainObject(app.lens) && app.lens.look !== undefined && !isPlainObject(app.lens.look)) {
    faults.push('lens.look: expected an object of CSS strings or nothing');
  }
  let scene = DEFAULT_SCENE;
  if (app.scene !== undefined) {
    if (!isPlainObject(app.scene)) {
      faults.push('scene: expected an object { width, height } of positive numbers, or nothing');
    } else {
      if (!isPositive(app.scene.width)) faults.push('scene.width: expected a positive number');
      if (!isPositive(app.scene.height)) faults.push('scene.height: expected a positive number');
      scene = { width: app.scene.width, height: app.scene.height };
    }
  }
  if (app.meta !== undefined && !isPlainObject(app.meta)) faults.push('meta: expected an object or nothing');
  const features = normalizeFeatures(app.features, faults);
  if (faults.length) throw new Error(`Invalid app: ${faults.join('; ')}`);
  return { id: app.id, scene: { ...scene }, look, screen: app.screen, lens: app.lens, meta: app.meta, features };
}

const describe = (value) => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'function') return 'a function';
  try {
    const text = JSON.stringify(value);
    if (text !== undefined) return text.length > 60 ? `${text.slice(0, 57)}...` : text;
  } catch { /* fall through */ }
  return String(value);
};

/**
 * Checks and normalizes the optional `features` list. Pushes one fault per
 * faulty entry. Returns `[{ name, options }]` with every required Feature
 * inserted before the Feature that requires it, or `[]` when there is a fault.
 */
function normalizeFeatures(list, faults) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    faults.push('features: expected an array of Feature names or { name, options } objects, or nothing');
    return [];
  }
  const before = faults.length;
  const listed = [];
  const seen = new Set();
  list.forEach((item, i) => {
    let name;
    let options = {};
    if (typeof item === 'string') {
      name = item;
    } else if (isPlainObject(item) && typeof item.name === 'string') {
      name = item.name;
      if (item.options !== undefined) {
        if (!isPlainObject(item.options)) {
          faults.push(`features[${i}].options: expected a plain object or nothing, got ${describe(item.options)}`);
          return;
        }
        options = item.options;
      }
    } else {
      faults.push(`features[${i}]: expected a Feature name or a { name, options } object, got ${describe(item)}`);
      return;
    }
    if (name === 'realistic-camera') {
      faults.push(`features[${i}]: "realistic-camera" is turned on in the Simulator, not by apps`);
      return;
    }
    if (!isFeatureName(name)) {
      faults.push(`features[${i}]: unknown Feature "${name}"`);
      return;
    }
    if (seen.has(name)) {
      faults.push(`features[${i}]: Feature "${name}" is listed twice`);
      return;
    }
    seen.add(name);
    listed.push({ name, options });
  });
  if (faults.length > before) return [];
  // Depth-first: every required Feature goes before the Feature that needs it.
  const out = [];
  const placed = new Set();
  const optionsOf = new Map(listed.map((f) => [f.name, f.options]));
  const visit = (name, path) => {
    if (placed.has(name) || path.has(name)) return;
    path.add(name);
    for (const req of FEATURE_REGISTRY[name].requires) visit(req, path);
    path.delete(name);
    placed.add(name);
    out.push({ name, options: optionsOf.get(name) ?? {} });
  };
  for (const { name } of listed) visit(name, new Set());
  return out;
}
