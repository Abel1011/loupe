---
inclusion: fileMatch
fileMatchPattern: 'tests/**'
---

# Writing tests

Runner, output file and scope rules are in `tech.md`. Folder rules are in `structure.md`. This file covers how tests are written.

## Basics

- Only `node:test` and `node:assert/strict`. No test library, no dependency.
- Files end in `.test.js`. Helpers and test apps do not, so the runner does not run them as tests.
- `npm.cmd test` runs `node --test --test-concurrency=4 "tests/**/*.test.js" "apps/**/*.test.js"`. Four files at a time keeps the camera and relay tests from starving each other on a laptop; with one file per core the whole suite can stall. Add `--test-timeout=<ms>` and an overall limit on the command when a tool runs it, and write the report to a file under `.tmp/` (see `tech.md`). Wait for the file and read it. Do not rerun because no output came back.
- A test run is silent: no sound, no console output. A test that triggers `console.error` on purpose replaces it first and restores it in `finally`:

```js
const original = console.error;
const logged = [];
console.error = (...args) => logged.push(args);
try { await fn(); } finally { console.error = original; }
```

(`tests/feature-guard.test.js`, `tests/lens-hooks.test.js` and `tests/screen-hooks.test.js` have `capturingErrors`.)

## Public interfaces only

Test through the library API (`lib/index.js`), the room's messages and what a person does on the page (click a button, read an element). Do not reach into private state. Tests are also the model authors copy, so keep them short and readable, with a header comment that says what the file checks.

## The fake DOM (`tests/fake-dom.js`)

- `createFakeWindow(options)` returns `{ win, doc }`. Options: `camera` (`{ ok, torch }`), `motion` (`'open' | 'granted' | 'denied' | 'missing'`), `microphone` (`{ ok, blocks }`), `storage` (initial items or `'blocked'`), `screenAngle`. Controls: `runFrames(n)`, `fireOrientation`, `fireMotion`, `feedAudio`. Records: `tracks`, `permissionRequests`, `downloads`.
- `createFakeSensorSource` is a sensor double; `createFakeStorage` is an in-memory `localStorage`.
- The fake canvas cannot paint or decode. Anything about pixels (what is drawn, JPEG decoding, WebGL) is checked in `tests/browser/` instead, or through the pure functions in `lib/core/`.
- Animation frames run only when the test calls `runFrames`.

## Rooms and pages

- `startTestServer()` (`tests/helpers.js`) starts the real server on a free port. Close it in `after`. Small grace options (`phoneGraceMs: 100, graceMs: 2000`) keep leave tests quick.
- Page tests start `startScreen` and `startLens` in fake windows against that server. Copy the `page()` helper from `tests/features/language-page.test.js`. Check `ok` and stop every page you started, also on failure.
- Wire-level tests use `connect`, `host`, `join` and `rawSocket` from `tests/helpers.js`.
- Tests that need tracking give `startLens` a `frameSource`. `tests/app-api-lens.test.js` renders marker pictures with `renderFrame`.
- `createManualClock()` fires timers only when the test calls `advance(ms)`.

## Time

- Wait with `until(predicate, timeoutMs, label)` from `tests/helpers.js`, or `client.next(type)`, and give generous limits (several seconds). Do not use fixed `sleep` delays to wait for something to happen.
- Drive time by hand where the code accepts a clock (`now` options, a manual clock, `runFrames`).
- Do not count timers process-wide. Wrap `setTimeout` and `setInterval` and count only calls whose stack is in the Feature's folder, as `tests/features/clock-page.test.js` does, and restore them in `finally`.

## Property tests

`tests/rng.js` has `createRng(seed)`, generators (`int`, `float`, `pick`, `string`, `appObject`, `homography`) and `forAll(seed, gen, n, prop)`. `n` is at least 100. A failure prints the seed, the iteration and the value, so a fixed seed replays it.

## Test apps and the manifest

- Feature tests use their own small apps in `tests/apps/<name>-app.js`: minimal, valid, importing only `../../lib/index.js`, no work on import. `tests/apps.test.js` checks every one.
- `tests/manual.html` links each Test_App for real phones. `tests/manual.test.js` checks the links.

## Browser checks

- `tests/browser.html?auto` runs `tests/browser-tests.js`, which loads every `tests/browser/<name>.js` (default export `async (kit) => {}`). The user runs them in a real browser. Never start the browser driver from an agent.
- In a check: `const { lens, hands } = await kit.startSimulator('/tests/apps/<name>-app.js')`, then `kit.check(name, async () => { kit.assert(cond, 'why'); })`. Use `await kit.frames(win, 2)` to let the lens draw after a change, `kit.until(...)` to wait, and `hands.tap/drag/pinch` for touches.
- Keep checks quiet: no sound, no `alert`.

## What `tests/structure.test.js` enforces

- `lib/index.js` exports exactly the documented list (adding an export means updating the list in that test, after asking).
- `lib/core/` uses no browser globals and imports only from `lib/core/`.
- `lib/` holds only the role folders, and files in `tests/apps/` import only `lib/index.js`.
- No package dependencies and no `node_modules`. Vendored files sit in `lib/vendor/` with a licence file, and no vendored code appears elsewhere.
- Features load only on demand: no static import path from `lib/index.js` or the pages to `lib/features/` or three.js. Only `layer3d` and `showcase` import three.js.
- Every folder in `lib/features/` and `lib/core/features/` is a registry name.
