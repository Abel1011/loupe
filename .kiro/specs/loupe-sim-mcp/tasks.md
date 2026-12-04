# Implementation Plan: loupe-sim-mcp

## Overview

The plan records the work of commit `d43b54c` ("Add the loupe-sim MCP server and use it from the loupe-app-builder agent"): one tool file, one test file, one config file and the agent's permissions and workflow step, and of commit `fa02e82` ("Fix the loupe-sim MCP connection in Kiro"): the cache fields of `tools/list`, the checkout note, the power launcher and the power's `mcp.json`. Tasks 1 to 4 are done. Task 5 is a real-use check that the user runs by hand in Kiro.

The code is plain JavaScript ES modules for Node 22+, with no build step and no dependency. Tests use `node:test` only, run silently and reach the server through its protocol (Req 1, 2).

## Tasks

- [x] 1. Build the server skeleton and the protocol layer in `tools/loupe-sim-mcp.mjs`
  - [x] 1.1 Create the line reader, the request queue and the answer helpers
    - `startMcpServer({ input, write, log, errors })` reads one JSON message per line and handles requests one at a time in arrival order
    - Answers carry `resultType: 'complete'`; notifications get no answer; response objects are ignored
    - Errors -32700 (parse), -32600 (invalid request), -32601 (method not found), -32602 (unknown tool)
    - _Requirements: 1.2, 1.8, 1.9, 1.10, 1.11, 1.12, 1.15_

  - [x] 1.2 Add `initialize`, `server/discover`, `ping` and `tools/list`
    - Version negotiation over `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (any other asked version gets `2025-11-25`); `PROTOCOL_VERSIONS` also lists `2026-07-28` for `server/discover`
    - Server info `loupe-sim`, capability `tools: { listChanged: false }`, instructions that state the Marker_Picture limit
    - _Requirements: 1.4, 1.5, 1.6, 1.7, 2.1, 4.8_

  - [x] 1.3 Add the tool-call wrapper and stdout and stderr discipline
    - A successful tool gives `isError: false` and its result as JSON text; a thrown error gives `isError: true` and `Error: <message>`, and the server keeps serving
    - When run directly: `console` goes to stderr, `warn` and `error` are kept (last 20) for `status`, uncaught exceptions and rejections are logged, stdin end closes the App and exits with code 0, with a 2 s unref'd fallback exit
    - Imports only Node built-ins, `lib/index.js` and `tests/fake-dom.js` and `tests/helpers.js`
    - _Requirements: 1.1, 1.3, 1.13, 1.14, 8.3, 8.4_

  - [x] 1.4 Add the cache fields to `tools/list`
    - `TOOLS_TTL_MS` (3600000); the answer is `{ tools, ttlMs, cacheScope: 'public' }`, because Kiro's MCP client (revision 2026-07-28) rejects a list result without them
    - _Requirements: 2.6_

- [x] 2. Build the Session and the nine tools
  - [x] 2.1 Build the Session: path check, validation, relay, screen page, Simulator and phones
    - `appPathOf` (path forms, `..`, missing file), `validateApp` before anything starts, `startTestServer` on a free local port, `startScreen` in a 1920 x 1080 fake window, `startSimulator` with a per-phone copy of the App, `addPhone` up to 3 phones
    - Close everything and rethrow on any start failure (`closeSession`)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.10, 4.1, 4.2, 4.3, 4.5, 4.6, 8.5_

  - [x] 2.2 Build the Marker_Picture camera filter and the frame stepping
    - `markerFramePicture` paints the strip, window, scene and Markers once per frame state and renders it through the True_Pose with `renderFrame`
    - `step`, `runFrames` and `settle` drive time by hand (33 ms a frame, one event-loop turn per frame)
    - _Requirements: 4.4, 4.7, 6.8_

  - [x] 2.3 Add the Message_Log wrapper and the plain-data snapshots
    - `withMessageLog` records what each page's App receives without changing its behaviour; `logMark` and `messagesSince` give `count` and the last 3
    - `toPlain` and `snapshotApi` with the `READ_CALLS` list
    - _Requirements: 4.5, 6.9, 7.4, 7.5, 7.7_

  - [x] 2.4 Add `open_app`, `close_app` and the tool table
    - `TOOLS` with the nine descriptions and input schemas; `open_app` closes the previous App, clears console errors, waits for tracking (90 frames at most) and returns the summaries; `close_app` returns `{ closed, app }` or `{ closed: false, note }`
    - _Requirements: 2.1, 2.2, 2.3, 3.5, 3.6, 3.7, 3.8, 3.9, 8.1, 8.2_

  - [x] 2.5 Add `set_pose` and `run_frames`
    - Range checks (`VIEW_LIMITS`, `n` 1..600), 20 frames after a pose, shared `needSession` and `pickPhone` checks
    - _Requirements: 2.4, 2.5, 5.1, 5.2, 5.3, 5.4, 5.5_

  - [x] 2.6 Add `tap`, `drag`, `pinch` and `gesture`
    - Scene point to lens point with the phone's Homography, real pointer events, the finger timings and counts of Requirement 6, the `scale` and `kind` checks, and the `received` report
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_

  - [x] 2.7 Add `status`
    - Reads without running a frame; screen and phone sections with Message_Logs, metrics, Feature results and snapshots; `consoleErrors` (last 20)
    - _Requirements: 7.1, 7.2, 7.3, 7.6_

  - [x] 2.8 Note the checkout on start
    - When run directly, `mkdirSync(~/.loupe)` and write the project root and a newline to `~/.loupe/checkout`; a failure is logged as `could not note the checkout: <message>` and never stops the server
    - _Requirements: 11.1, 11.2_

- [x] 3. Add the Kiro configuration and the agent integration
  - [x] 3.1 Create `.kiro/settings/mcp.json`
    - Server `loupe-sim`, `node tools/loupe-sim-mcp.mjs`, not disabled, `autoApprove` of `status` and `run_frames` only, no keys or absolute paths
    - _Requirements: 9.1, 9.2, 9.3_

  - [x] 3.2 Update `.kiro/agents/loupe-app-builder.md`
    - `@loupe-sim` in `tools` and `includeMcpJson: true`
    - Permission rules: write allowed in `apps/**` and `.tmp/**`, denied in `lib/**`, `.kiro/**`, `tests/**`, `server.mjs`, `package.json` and `*.html`; install commands and every git command that changes state denied (add, commit, push, pull, fetch, reset, checkout, switch, restore, rebase, merge, cherry-pick, revert, stash, clean, rm, mv, apply, am, tag, branch, worktree, submodule, config, init), with `git status`, `diff`, `log` and `show` allowed
    - Workflow step 5 (the Simulator step) and the matching report and definition-of-done lines
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x] 3.3 Document the server in `README.md` and `.kiro/steering/structure.md`
    - README section "Try an app from Kiro (loupe-sim MCP)" with the tool table, the relative path and the absolute-path fallback; `tools/` line in the structure steering
    - _Requirements: 9.4_

  - [x] 3.4 Add the power launcher and point the power's `mcp.json` at it
    - `power/bin/loupe-sim.mjs`: search `LOUPE_ROOT`, the working directory and its parents, then the note; a checkout has `tools/loupe-sim-mcp.mjs` and `lib/index.js`; one line per start in `loupe-sim-launch.log` in the temp folder; with no checkout, a stderr message and exit code 1; otherwise spawn the repo's server with the checkout as working directory and `stdio: 'inherit'`, exit with its code; Node built-ins only
    - `power/mcp.json`: `node` with the single argument `${PLUGIN_ROOT}/bin/loupe-sim.mjs` (was `tools/loupe-sim-mcp.mjs`, a relative path that does not resolve from the installed power)
    - `README.md`: the power section explains the search order and what to do when it fails; the Layout block lists `power/`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

- [x] 4. Write the test for the server
  - [x] 4.1 Write `tests/loupe-sim-mcp.test.js`
    - Spawns `tools/loupe-sim-mcp.mjs` and speaks JSON-RPC on stdin and stdout; keeps stderr and prints it only when a check fails; silent otherwise
    - Checks `initialize` (version, server name, capabilities), `notifications/initialized`, `ping`, the nine tool names in order with an object schema each, and that a path outside `apps/` and `tests/apps/` is a Tool_Error that names `apps/<name>/app.js`
    - Opens `tests/apps/counter-app.js` (id `counter`, no Features, `tracking`, Tracking_Error at most 1.5 px, Screen_Number equal to the screen's), taps (960, 540) and checks the screen App received one `tap` and the phone heard the count, with no console errors
    - `set_pose` to `distance: 2.6` still tracks within 1.5 px, `close_app` returns `{ closed: true, app }`, nothing stray on stdout, and the process exits with code 0 when stdin ends
    - Checks that the `tools/list` result has a finite `ttlMs` above 0 (`tools/list has ttlMs`) and a `cacheScope` of `public` or `private` (`tools/list has cacheScope`)
    - Tagged: Properties 1 to 6 of this design
    - _Requirements: 1.2, 1.3, 1.4, 1.7, 1.13, 2.1, 2.2, 3.1, 2.6, 3.7, 3.8, 3.9, 4.4, 5.1, 6.1, 6.4, 6.9, 7.1, 7.3, 7.6, 8.1, 8.3_

  - [x] 4.2 Update the power test in `tests/power.test.js`
    - Test `mcp.json matches the schema and starts the power's launcher, which runs the repo's server`: schema valid, type `stdio`, command `node`, args exactly `["${PLUGIN_ROOT}/bin/loupe-sim.mjs"]`, `power/bin/loupe-sim.mjs` exists, the workspace config's script exists, and the launcher source names `tools/loupe-sim-mcp.mjs`
    - _Requirements: 9.1, 12.1, 12.6_

- [x] 5. Real-use check of @loupe-sim with the loupe-app-builder agent in Kiro (run by the user, not automated)
  - Open the workspace in Kiro and check that the `loupe-sim` server starts from `.kiro/settings/mcp.json` (if the relative path does not resolve, put the absolute path in `args`) and that Kiro accepts its `tools/list` (no "Invalid result for tools/list")
  - Check that `~/.loupe/checkout` holds the path of the Loupe folder after that start
  - Install the power from `power/` and check that its `loupe-sim` server connects while the Loupe folder is open in Kiro, because the repo's own server noted where the checkout is; with no checkout found it must fail with the launcher's stderr message, and `loupe-sim-launch.log` in the temp folder must show the line of each start
  - Ask `loupe-app-builder` for a small App and check that it runs its Simulator step: `open_app`, an interaction, `set_pose` at `distance: 2.6` and `yaw: 0.6`, `status`, `close_app`, and reports the numbers
  - Check that `status` and `run_frames` run without an approval prompt and the other tools ask
  - Check that the agent cannot write outside `apps/` and `.tmp/` and cannot run the denied shell commands
  - _Requirements: 2.6, 9.1, 9.2, 11.1, 12.2, 12.4, 12.5, 12.6, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

## Notes

- The launcher's search order, its log and exit code, and the checkout note are not tested by Node (the power test only checks `mcp.json` and that the launcher exists and names the server file); they were checked by reading the code and are part of task 5.
- Every task above except 5 is done and its code is in the repository. Task 5 stays open until the user has tried the agent in Kiro.
- The server adds no package dependency and no vendored file. It runs with `node tools/loupe-sim-mcp.mjs` and needs no key, account or paid service.
- Tests are not run by agents in a browser. The Node test runs with `node --test` and writes its report to a file under `.tmp/` (see `tech.md`).
- Not covered by the Node test: `server/discover`, the -32600, -32601, -32602 and -32700 answers, `drag`, `pinch`, `gesture`, 2 and 3 phones, and the error branches of the tools. They are specified in the requirements and were checked by reading the code, not by tests.
