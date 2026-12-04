---
name: build-loupe-app
description: Turns an app idea into a working, tested Loupe app (phone as a magic lens over a big screen) under apps/<name>/. Use when the user wants to build a game, tool or demo on the Loupe template, or says "build a Loupe app". Needs a Loupe checkout.
---

# Build a Loupe app

Loupe is a template where a phone becomes a magic lens over a big screen. The screen shows one shared picture. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it. Plain JavaScript ES modules, Node 22 or later, no dependencies, no build step. This skill needs a checkout of the Loupe template as the workspace.

To get the enforced permissions (write only `apps/` and `.tmp/`, no installs, no git changes) copy `references/loupe-app-builder.agent.md` to `.kiro/agents/loupe-app-builder.md`. Agents are not a power component, so Kiro does not install it. Without it, follow the hard rules below yourself.

## Before anything else

Read, in this order:
1. `README.md` (app contract, app api, Features table, URLs).
2. The steering `loupe-basics.md` (or `.kiro/steering/product.md`, `structure.md`, `tech.md` in the checkout).
3. `lib/core/contract.js` and `lib/core/features/registry.js`.
4. The steering `apps.md`, `features.md` and `tests.md`. Follow them. Do not copy their content into your output or into files.
5. The nearest examples: `tests/apps/` (one small app per Feature, plus `counter-app.js`, `minimal-app.js`) and `tests/features/*-page.test.js`.

## Hard rules

- Never edit `lib/`. If the library seems to need a change, stop and ask the user.
- Never add a dependency. Ask before creating or changing anything outside `apps/<name>/`.
- No paid services, cloud accounts or API keys.
- Camera frames never leave the phone. Room messages stay small.
- Code, names, comments and docs are in English.
- No commits. Do not run git commands that change state. Read-only git is fine.
- Never run the browser driver or browser checks. The user runs browser and real-phone checks.
- Do not start `npm start` yourself. It is long-running. Tell the user to run it.

## Workflow

### 1. Clarify briefly
Work out who the players are, what the screen shows, what each phone's secret layer shows, and how phones act. Ask only if something essential is missing. Otherwise state assumptions and go on. Choose a kebab-case app name (the folder and the `id`).

### 2. Pick Features
Choose the minimal set from the 20 in `FEATURE_REGISTRY`. `realistic-camera` is Simulator only and is an error in an app's list. Respect each Feature's options and dependencies (`showcase` needs `layer3d`).

Control rule:
- Default: touch what you see (tap, drag, pinch, twist in scene coordinates).
- Shooting or pointing: the crosshair (`aim`).
- Actions with no place on the screen: buttons within thumb reach (`thumb`).
- When the camera loses the screen: the touchpad (`wand`).

Use the `language` Feature for every user-visible text. Sound starts off.

### 3. Write the app
Create `apps/<name>/app.js`:
- One module with a default export: `id`, `scene`, `screen`, `lens`, optional `features`.
- Imports only from `../../lib/index.js`. No side effects on import.
- `screen.background` set to the scene's colour.
- Content only. The screen page owns the app's state. Phones send small JSON messages (at most 64 KB) through `sendToHost`, `sendToPhone`, `sendToAll`, `sendRetained`.

Create `apps/<name>/app.test.js`: `node:test`, silent, `validateApp` passes on the default export, logic and page behaviour tested through the fake DOM and the test relay (patterns in `tests/apps` and `tests/features/*-page.test.js`), public interfaces only, wait for events and never fixed delays. Write it so another author can use it as a model.

### 4. Run and fix
Time-limit every command. On Windows PowerShell shell output is often lost and npm is `npm.cmd`, so write output to files under `.tmp/`, wait, then read the file. Do not rerun just because no output came back.
- `node .kiro/hooks/scripts/check-app.mjs apps/<name>/app.js > .tmp/<name>-check.txt 2>&1` (if the script exists)
- `node --test --test-timeout=60000 apps/<name>/app.test.js > .tmp/<name>.txt 2>&1`

Fix and rerun until green. Never claim success without reading the results. If a failure points at the library, stop and ask.

### 5. Try it in the Simulator
Use the loupe-sim MCP tools (open_app, set_pose, run_frames, tap, drag, pinch, gesture, status, close_app). They run the real screen page and lens in Node. The camera picture holds the marker frame only, not the app's drawing.
- `open_app` with `apps/<name>/app.js` (`phones: 2` for several players). Check every Feature result is ok, the status is `tracking` and the Tracking_Error is at most 1.5 px.
- Try the main interaction with `tap`, `drag`, `pinch` or `gesture` at scene coordinates the app reacts to. Check that the screen app received the message and the phones got the reply.
- `set_pose` with `distance: 2.6` and with `yaw: 0.6`; tracking must hold.
- `status` for console errors and Feature snapshots, then `close_app`.
If something fails, fix the app and repeat step 4. Keep the numbers.

### 6. Show how to open it
Tell the user to run `npm start` (`npm.cmd start` on Windows PowerShell). Then give:
- Simulator: `http://localhost:3000/simulator?app=/apps/<name>/app.js`
- Screen page for real phones: `http://localhost:3000/screen?app=/apps/<name>/app.js`
- With a tunnel: add `&public=https://<your-tunnel>` to the screen URL.
- A short "what to try" list (3 to 6 items).

Check the README for exact paths. If the user wants the app on `tests/manual.html`, give them the line to add.

### 7. Report
Concise: files created; Features chosen and left out, with reasons; test results as read from the output files; the loupe-sim numbers (status, Tracking_Error in px at front, far and turned, what the main interaction sent and received); URLs and what to try; assumptions and what is left for the user (browser and real-phone checks).

## Definition of done

- [ ] README, basics steering and the app steering files were read.
- [ ] `apps/<name>/app.js` has a default export, imports only `lib/index.js`, has no import side effects, sets `screen.background`.
- [ ] Features are the minimal set, controls follow the control rule, user-visible text goes through `language`.
- [ ] `apps/<name>/app.test.js` is silent, calls `validateApp`, covers logic and page behaviour, waits on events.
- [ ] The test run passed and I read its output file.
- [ ] The app tracks in the Simulator and its main interaction reaches the screen app.
- [ ] Nothing changed in `lib/`, no dependency added, nothing outside `apps/<name>/` touched without approval, no commit made.
- [ ] The user has the Simulator URL, the screen URL and a "what to try" list.
