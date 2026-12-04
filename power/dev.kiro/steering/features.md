---
inclusion: fileMatch
fileMatchPattern: ['lib/features/**', 'lib/core/features/**']
---

# Writing a Feature

Rules on folders and imports are in `structure.md`, privacy and sound in `product.md`, tooling in `tech.md`. The list of Features and their options is the README Features table. The extension points are described in `.kiro/specs/loupe-features/design.md` (sections 3 to 7).

## Where a Feature lives

- `lib/features/<name>/index.js`: browser part. Extra files of the Feature go in the same folder.
- `lib/core/features/<name>/index.js`: pure logic that runs in Node (options check, messages, state machines). Tests load it with `await loadFeatureLogic('<name>')`.
- `<name>` must be a key of `FEATURE_REGISTRY` in `lib/core/features/registry.js`: `name: entry(requires, pages)` with pages from `'screen'`, `'lens'` (`'simulator'` is for `realistic-camera` only).
- A Feature touches pages only through its context. Do not edit `screen-page.js`, `lens-page.js`, `simulator-page.js`, `server.mjs` or other shared files. If a Feature seems to need one, stop and ask the user.
- `lib/index.js` and the pages never import Feature code statically. Only `layer3d` and `showcase` import `lib/vendor/three`.

## Module shape

```js
// lib/features/<name>/index.js
import { parseNameOptions } from '../../core/features/<name>/index.js';

export function start(ctx, options = {}) {
  const parsed = parseNameOptions(options);           // throws before anything is added
  return ctx.page === 'screen' ? startScreen(ctx, parsed) : startLens(ctx, parsed);
}
// each branch returns { api, stop }
```

- `lib/ui/feature-loader.js` imports `lib/features/<name>/index.js`, calls `start(ctx, options)` (it may be async) and expects `{ api, stop }`. Features start in app list order, required ones first, and stop in reverse order.
- A throw in `start` does not stop the app. The page shows `Feature "<name>" could not start: <message>` and `api.features.<name>` becomes `{ state: 'unavailable', error }`.
- `ctx.features` holds the apis of Features started before this one (use it for a required Feature).

## Options

- Check options by name in the pure module: not a plain object, an unknown name or a bad value throws a `TypeError` that names the Feature and the option. Pattern: `parseLanguageOptions` in `lib/core/features/language/index.js`.
- README says some older Features ignore unknown options. New Features do not.

## Feature_Context

Both pages: `page`, `name`, `scene`, `look` (`paper`, `background`), `root`, `document`, `window`, `metrics` (`set(name, value, unit)`), `features`, `guard(fn)`.

- `guard(fn)` wraps a callback: errors are logged with the Feature's name, and nothing runs after the page stopped. Wrap every callback you give to a timer, listener or sensor.
- `room`: the Feature's own channel `loupe:<name>` (`featureChannel(name)`). Screen: `sendToPhone`, `sendToAll`, `sendRetained`, `removeRetained`, `on(fn)`. Lens: `sendToHost`, `on(fn)`. Each Feature may send 30 messages per second. Extra sends are dropped with one warning. Pass `{ parts: true }` as the last argument only for the parts of one picture. A message over 64 KB throws an error naming the Feature.
- `buttonSlot(spec)` on both pages returns a remove function.

Screen: `roomId`, `onDrawUnderScene`, `onDrawOverScene`, `onDrawPage`, `markerFrame` (`getSize`, `getScale`, `setScale`, `setColors`, `setFaint`, `isShown`, `setShown`), `renderScene({ width, height, withFrame })`, `onPhoneJoin`, `onPhoneLeave`, `phones()`, `phoneColor(phoneId)`.

Lens: `onFrame`, `onHomography`, `onTracking`, `addTrackingSource`, `onDrawUnderLayer`, `onDrawOverLayer`, `addElement(el)`, `view` (`set`, `clear`, `get`), `inputClaim` (call with `{ predicate, onDown, onMove, onUp }`, or `.grab`, `.release`), `deliverGesture(kind, event)`, `toScene`, `toCss`, `cameraTrack()`, `sensors`, `markerLayout`, `detectorOptions.set`, `toolSlot(spec)`, `slots.setLayout`, `permissionButton({ label, request, name })`, `phoneColor()`, `screenNumber()`, `screens()`, `onScreenChange(fn)`, `truePose()`.

- Every `on…` hook returns an off function.
- Use only what the context offers. Reading the page's own variables or `globalThis.document` breaks tests that give a fake window.

## Feature_Api and state

- Return a frozen object. Expose state read-only (functions or getters) and actions as functions. Listener functions (`onChange(fn)`) return an off function.
- A Feature that needs a permission (microphone, motion, torch) uses `ctx.permissionButton`. The request runs only inside the button's click. `api.state` is one of `off`, `asking`, `on`, `unavailable`.
- When a capability is missing, set `unavailable`, show a message that names it, and keep the app running.

## Stop

`stop()` must be safe to call twice and must undo everything: remove elements and listeners, clear timers and animation frames, call every off function, stop media tracks, release sensors, release input claims, and `removeRetained` the retained keys the Feature set. The page also drops hooks, room subscriptions and claims when it stops, but do not rely on that.

## Privacy

Camera frames never leave the phone, and audio is measured and dropped, never stored or sent. Messages carry numbers, short strings, or a picture of the screen's own scene when the Feature's purpose is that.

## Files and tests for a new Feature

1. `lib/core/features/<name>/` and `lib/features/<name>/`, plus the registry entry.
2. Test_App `tests/apps/<name>-app.js`, minimal and valid, with large text for checks by hand. Add its link to `tests/manual.html` (`tests/manual.test.js` fails without it).
3. Logic tests `tests/features/<name>-*.test.js` through `loadFeatureLogic`. Page tests `tests/features/<name>-page.test.js` through the real server, as in `tests/features/language-page.test.js`. Include: bad options named in the error, `stop()` leaves no element, listener or timer, and the Feature failing to start leaves the app running. `tests/features/probe-feature.js` is a test Feature for loader and context tests.
4. Browser check `tests/browser/<name>.js` when pixels or real browser behaviour matter. Default export `async (kit) => { ... }`.
5. Update the README Features table (name, pages, what it does, api, options), the product Features list when the count or the groups change, and the tasks in `.kiro/specs/loupe-features/tasks.md`. The `check-feature-docs` hook verifies the docs.

See `tests.md` for how to write the tests.
