# Design Document

## Overview

`loupe-sim` is one file, `tools/loupe-sim-mcp.mjs`, that exposes the Simulator to an agent as nine MCP tools. It adds nothing to `lib/`. It reuses what the template tests already use: the real relay (`startTestServer` from `tests/helpers.js`), the real `startScreen` and `startSimulator` from `lib/index.js`, and the fake DOM of `tests/fake-dom.js`.

The design is shaped by one limit: the fake canvas cannot paint. Each simulated camera picture is therefore replaced with a rendering of the screen's marker frame through the phone's True_Pose (the same trick as `tests/features/faint-markers-sim.test.js`). Tracking, touch and room traffic are real; the App's own drawing is not in the picture.

- **Runtime:** Node 22+, built-in modules only (`node:path`, `node:util`, `node:fs`, `node:readline`, `node:url`). No dependency (steering `tech.md`).
- **Transport:** stdio, one JSON-RPC 2.0 message per line. Protocol messages go to stdout, everything else to stderr.
- **Import rule:** a tool may import from `lib/index.js` and `tests/`; apps and the library never import from `tools/` (steering `structure.md`).

## Architecture

```mermaid
flowchart LR
  Kiro[Kiro / agent] -- "JSON lines on stdin" --> RPC[startMcpServer: line reader and queue]
  RPC -- "JSON lines on stdout" --> Kiro
  RPC --> H[handlers: nine tools]
  H --> S[Session]
  S --> R[Relay: startTestServer on 127.0.0.1]
  S --> SP[Screen page: startScreen, fake window 1920x1080]
  S --> SIM[Simulator: startSimulator, 1 to 3 phones, fake window]
  SIM -- "camera filter" --> MP[markerFramePicture]
  SP -- "canvas, frame, block" --> MP
  SP <-- "WebSocket on loopback" --> R
  SIM <-- "WebSocket on loopback" --> R
```

Two exports serve the tests and other code: `TOOLS` (the tool table) and `startMcpServer({ input, write, log, errors })`. When the file is run directly (`process.argv[1]` is this file) it also redirects `console` to stderr, collects warnings and errors, installs `uncaughtException` and `unhandledRejection` handlers that log as errors, starts the server on stdin and stdout, and, after stdin ends, arms an unref'd 2 s timer that calls `process.exit(0)`.

### Files

| File | Role |
|---|---|
| `tools/loupe-sim-mcp.mjs` | The whole server. |
| `.kiro/settings/mcp.json` | Registers `loupe-sim` (`node`, `tools/loupe-sim-mcp.mjs`, `autoApprove: ["status", "run_frames"]`). |
| `.kiro/agents/loupe-app-builder.md` | Lists `@loupe-sim`, sets the write and shell permissions, and has the Simulator step (workflow step 5). |
| `tests/loupe-sim-mcp.test.js` | Spawns the server and speaks JSON-RPC to it. |
| `README.md`, `.kiro/steering/structure.md` | Document the server and where it lives. |

## Components and interfaces

### JSON-RPC layer (`startMcpServer`)

- Reads lines with `readline` (`crlfDelay: Infinity`). Blank lines are skipped. Each parsed message is chained on a promise `queue`, so requests run one at a time in arrival order (Req 1.15, A2). A failure inside the queue is logged, never thrown.
- `handle(msg)` answers every request with `{ jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } }`.
- When stdin closes, the server waits for the queue, runs `close_app`, and resolves its promise.

| Message | Answer |
|---|---|
| line that is not JSON | error -32700 `Parse error`, id null |
| not a JSON-RPC 2.0 request object | error -32600 `Invalid Request` (a response object, with an `id` and no `method`, is ignored) |
| no `id` (notification) | none |
| `initialize` | version (asked one if in `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`, else `2025-11-25`), `capabilities.tools.listChanged: false`, `serverInfo { name: 'loupe-sim', version }`, `instructions` |
| `server/discover` | `supportedVersions` (`PROTOCOL_VERSIONS`), capabilities, server info under `_meta`, `instructions` |
| `ping` | `{ resultType: 'complete' }` |
| `tools/list` | `{ tools: TOOLS }` |
| `tools/call`, unknown tool | error -32602 `Unknown tool: <name>` |
| `tools/call`, tool throws | `{ content: [{ type: 'text', text: 'Error: <message>' }], isError: true }` |
| `tools/call`, tool returns | `{ content: [{ type: 'text', text: JSON.stringify(result) }], isError: false }` |
| any other method | error -32601 `Method not found: <method>` |

### Tool table

All numbers are as in `TOOLS` and the handlers.

| Tool | Input | Checks | What it does | Result |
|---|---|---|---|---|
| `open_app` | `app` (required), `phones` 1 to 3 (default 1) | path form, `..`, file exists, `validateApp`, phones | closes any open App, clears console errors, opens a Session, steps up to 90 frames until all phones track 3 frames in a row, settles | `app`, `id`, `features`, `featureResults`, `screenNumber`, `tracking`, `framesRun`, `phones[]`, `consoleErrors?` |
| `set_pose` | `phone?`, `distance` 0.2..3, `yaw` -1.2..1.2, `pitch` -1..1, `roll` -3.14..3.14, `x`, `y` -1..1 | each given value is a finite number in range | `setView`, 20 frames | phone summary |
| `run_frames` | `n` 1..600 | integer in range | `n` frames | `framesRun`, `phones[]` |
| `tap` | `phone?`, `x`, `y` | phone tracks, finite coordinates | down, up (50 ms apart), settle | summary + `css`, `received` |
| `drag` | `phone?`, `from`, `to` | same | down, 8 moves, up (16 ms apart), settle | summary + `received` |
| `pinch` | `phone?`, `x`, `y`, `scale` >0..5 | same, scale range | two fingers 40 px from the point, 6 moves, two ups, settle | summary + `received` |
| `gesture` | `phone?`, `kind` of `flick-up`, `flick-right`, `twist`, `shake` | kind | `phone.gesture(kind)`, up to 120 frames while it runs, settle | summary + `kind`, `received` |
| `status` | `phone?` | an App is open | reads only | `app`, `frame`, `screen`, `phones[]`, `consoleErrors` |
| `close_app` | none | none | closes the Session | `{ closed, app }` or `{ closed: false, note }` |

The phone summary is `{ phone, status, trackingErrorPx, screenNumber, view }`. `received` is `{ screen, phone1, ... }`, each `{ count, last }` with the last 3 messages after the Tool started.

Two points of the table are checked in the handler and not in the `inputSchema`: the view ranges of `set_pose` and the phone number (the schema says 1 to 3, the handler also checks that the phone is open).

### Session (`openSession`, `closeSession`)

`openSession(appInput, phoneCount, errors)`:

1. `appPathOf` checks the path against `^apps/[\w.-]+/[\w.-]+\.js$` or `^tests/apps/[\w.-]+-app\.js$`, rejects `..` segments and a missing file.
2. `validateApp(await import(file?loupe-sim=<n>&page=check))` runs before any server starts. The query string gives each import its own module copy.
3. `startTestServer({ phoneGraceMs: 100, graceMs: 2000 })` starts the relay on a free port.
4. The screen page: a fake window 1920 x 1080, `startScreen` with the App wrapped by `withMessageLog(app, 'screen', log)`. It waits for the page to host its room (client connected and Marker_Block known), then sets `body.dataset.room` so the Simulator finds the screen in its iframe.
5. The Simulator: a second fake window whose `iframeDocument` is the screen page's document. Its `importModule` returns a fresh copy of the App per phone (`page=lens-<n>`), wrapped with `withMessageLog(app, 'lens', log)`. `addPhone()` runs `phones - 1` times and phone 1 is selected.
6. Each phone's camera gets a filter, `markerFramePicture`. The Session then waits until every lens has heard which screen it looks at.
7. Any failure in steps 3 to 6 calls `closeSession` and rethrows, so a failed `open_app` leaves nothing running.

`closeSession` removes the camera filters and calls `sim.stop()`, `screen.stop()` and `server.close()`.

### Marker_Picture (`markerFramePicture`)

A camera filter gets `{ width, height, truePose }`. It reads the screen canvas size and the `data-scene` attribute (scene width and height, scale, offset), the frame (`size`, `win`, `faint`) and the Marker_Block. It paints, once per frame state, a gray canvas: the window as paper (255), the scene as gray 150, the area outside the window as 110, then the Markers from `buildWindowFrame(win, block, size, { faint })` with `drawMarker`. The cache key is the canvas size, scene string, size, window, faint flag and block. For each camera picture it calls `renderFrame` with `multiply3(truePose.H, canvasToScene)`, 2 samples per pixel and the value 70 outside the screen. It returns `undefined` (no filter effect) while the True_Pose, the scene attribute or the frame is missing.

### Message_Log (`withMessageLog`)

`withMessageLog(app, part, log)` returns a shallow copy of the App whose `screen` or `lens` `onMessage(body, info, api)` first logs `{ from?, retained?, screen?, body }` (plain data) and then calls the App's own `onMessage` with the same `this` and arguments. Each log keeps its last 5 entries, a running `total`, and a global sequence number and frame number on each entry. `logMark` and `messagesSince` turn the totals into the `count` and `last` of `received`.

### Time (`step`, `runFrames`, `settle`)

A `step` runs one animation frame on the screen window and the Simulator window with the same clock value, adds 33 ms, then yields once with `setImmediate`. `settle` steps and sleeps 5 ms until no log changed for `quietMs` of real time (200 by default, 100 in `open_app`) or `maxMs` passed (3000 by default, 1500 in `open_app`).

### Plain data (`toPlain`, `snapshotApi`)

`toPlain` copies JSON-safe data under the limits of Requirement 7.5. `snapshotApi` reads, for each own key of a Feature_Api: the data value, the getter result, or, for a zero-argument function whose name is in `READ_CALLS`, its result; anything that throws is skipped.

## Data models

```text
state    = { session: Session | null, errors: [{ level, text }] }     (one per server)
Session  = { id, app, appId, features[], clock, logSeq, pointerTime,
             server, screen, sim, screenWin, simWin,
             logs: { screen: Log, phones: [Log, Log, Log] },
             errors, picture: { key, pixels }, removeFilters[] }
Log      = Entry[] (max 5) with a numeric total
Entry    = { seq, frame, from?, retained?, screen?, body }
```

Constants: screen window 1920 x 1080, frame 33 ms, open limit 90 frames, pose frames 20, run limit 600, messages kept 5, messages shown 3, errors kept 20.

## Correctness properties

The tests check one session end to end; each property below is an invariant that the test asserts at several points of that run, not a generated-input property.

### Property 1: Stdout carries only answers

*For any* run of the server, every line on stdout is a JSON-RPC response whose `id` matches a request the client sent; no log line, page output or notification appears on stdout.

**Validates: Requirements 1.2, 1.3**

### Property 2: Every listed tool has an object schema

*For any* Tool in `tools/list`, the list holds exactly the nine names in the documented order, and the Tool has an `inputSchema` of type `object`.

**Validates: Requirements 2.1, 2.2**

### Property 3: A failing Tool does not stop the server

*For any* Tool call that fails, the answer is a result with `isError: true` and an `Error: ` message, and the next request is answered normally.

**Validates: Requirements 1.13, 3.1**

### Property 4: A successful open tracks within 1.5 px

*For any* valid Test_App opened with `open_app`, the answer reports `tracking: true`, lens status `tracking`, a Tracking_Error of at most 1.5 px, and the same Screen_Number as the screen page; after `set_pose` to `distance: 2.6` the status is still `tracking` within 1.5 px.

**Validates: Requirements 3.7, 3.8, 3.9, 5.1, 4.4**

### Property 5: Touch reaches the App and is reported

*For any* `tap` on a tracking phone, the screen App receives exactly the App's message, `received.screen` reports it, and `status` shows the reply in the phone's `lastMessages` with no console error.

**Validates: Requirements 6.1, 6.4, 6.9, 7.1, 7.3, 7.6**

### Property 6: The process ends with its input

*For any* run, closing stdin ends the process with exit code 0, and `close_app` before that answers `{ closed: true, app }`.

**Validates: Requirements 8.1, 8.3**

## Error handling

| Case | Behaviour |
|---|---|
| Bad path form, `..`, missing file, `validateApp` failure, bad `phones` | Tool_Error with the message, nothing started |
| Tool needs an App and none is open | Tool_Error `No App is open: call open_app first.` |
| Phone not open | Tool_Error naming the phone and the number opened |
| Phone without Homography for touch | Tool_Error, no event fired |
| Value out of range (`set_pose`, `n`, `scale`, `kind`) | Tool_Error naming the field and the range |
| Page start fails or room does not come up in 5 s | `closeSession`, Tool_Error, no App open |
| Page `console.warn` or `console.error` | Kept in `errors` (last 20), shown by `status`; `open_app` shows the last 5 |
| Unknown tool / unknown method / bad JSON / bad request | JSON-RPC errors -32602, -32601, -32700, -32600 |
| Uncaught exception or rejection | Logged to stderr as an error, process keeps running |
| Internal failure in the queue | Logged to stderr; the next request still runs |

## Testing strategy

One file, `tests/loupe-sim-mcp.test.js`, tests the server as Kiro uses it: it spawns `node tools/loupe-sim-mcp.mjs` with the project root as working directory, sends JSON lines and reads JSON lines. It uses only the public protocol. The server's stderr is kept and printed only when a check fails. The test is silent otherwise, with a 240 s timeout.

| Test name | Properties |
|---|---|
| `loupe-sim opens the counter Test_App, the lens tracks within 1.5 px, a tap reaches the screen App, and the process ends with stdin` | 1, 2, 3, 4, 5, 6 |

The single test goes through: `initialize` (version `2025-11-25`, server name, capabilities), `notifications/initialized`, `ping`, `tools/list`, a bad path (`lib/index.js`) that must be a Tool_Error naming `apps/<name>/app.js`, `open_app` on `tests/apps/counter-app.js`, `tap` at scene (960, 540), `status`, `set_pose` far, `close_app`, and stdin end with exit code 0.

Not covered by Node tests, and so left to the user (Requirement 10, task 5): Kiro starting the server from `mcp.json`, the agent's permission rules taking effect, and the agent's use of the tools. Also not covered: the other tools' error branches (`drag`, `pinch`, `gesture`, 2 and 3 phones, `phone` argument errors, `run_frames` limits), `server/discover`, and the -32700, -32600, -32601 and -32602 answers.
