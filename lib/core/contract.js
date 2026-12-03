// App contract: the fixed shape of a Loupe app, and its validator.
//
// An app is one module whose default export is:
// {
//   id: 'my-app',                        // channel name in the room
//   scene: { width: 1920, height: 1080 }, // optional, scene coordinate size
//   meta: { ... },                        // optional
//   screen: { setup(api), draw(g, api, time),
//             onMessage?(body, info, api), onJoin?(phoneId, api), onLeave?(phoneId, api) },
//   lens:   { setup(api), draw(g, api, time),
//             onTap?(e, api), onDrag?(e, api), onPinch?(e, api), onTwist?(e, api),
//             onMessage?(body, info, api) },
// }

import { LIBRARY_CHANNEL } from './protocol.js';

export { LIBRARY_CHANNEL };

export const DEFAULT_SCENE = Object.freeze({ width: 1920, height: 1080 });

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
  } else if (app.id === LIBRARY_CHANNEL) {
    faults.push(`id: expected a name other than "${LIBRARY_CHANNEL}", which is reserved for the library`);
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
  part('lens', ['setup', 'draw'], ['onTap', 'onDrag', 'onPinch', 'onTwist', 'onMessage']);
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
  if (faults.length) throw new Error(`Invalid app: ${faults.join('; ')}`);
  return { id: app.id, scene: { ...scene }, screen: app.screen, lens: app.lens, meta: app.meta };
}
