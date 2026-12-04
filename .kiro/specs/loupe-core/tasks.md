# Implementation Plan: loupe-core

## Overview

The plan builds Loupe in plain JavaScript ES modules for Node 22+ and Chrome, with no build step and no package dependencies. The one third-party file is the unmodified ES module build of qrcode-generator (MIT), `lib/vendor/qrcode.mjs`, imported directly; it is checked into the repository and is not an npm dependency.

Pure `lib/core/` modules come first, each followed by its tests: protocol, homography, the marker dictionary (seeded generator script plus checked-in table), marker frame and code reading, gestures, lens tracking logic, detector on simulated frames, contract, join URL, layout and the reconnect schedule. After that come the server-side core (static files, WebSocket handshake and framing), `server.mjs` with the room relay (rooms, retained messages, Screen_Number assignment and the room lifecycle with its Grace_Period), the shared browser modules (room client with automatic reconnect, audio, app loader), the vendored QR module and its wrapper, the screen page, the lens page, the simulator, the test apps, the browser test page, and a final pass on the public surface of `lib/index.js`.

Each implementation task re-exports its app-facing functions from `lib/index.js`. Tests import from `lib/index.js`, reach the server through HTTP and WebSocket, or call the generator script and the vendored file where the requirements name them (Req 24.10, 24.12). Property tests use `forAll` from `tests/rng.js` with at least 100 iterations and are tagged `Feature: loupe-core, Property N: <text>`. Every test task in this plan is required.

## Tasks

- [x] 1. Set up the project skeleton and the seeded test RNG
  - Create `package.json` with `"type": "module"`, `"engines": { "node": ">=22" }`, `"start": "node server.mjs"`, `"test": "node --test \"tests/**/*.test.js\""`, and no `dependencies` or `devDependencies`
  - Create `lib/index.js` as the single public entry point, with a header comment stating that apps import only from it
  - Create `tests/rng.js`: a seeded PRNG (mulberry32), generators (`int`, `float`, `bool`, `pick`, `shuffle`, `string`, `utf8String`, `point`, `homography`, `appObject`, `retainSequence`, `hostSchedule`), and `forAll(seed, gen, n, prop)` that runs at least 100 iterations, prints nothing on success, and throws with the seed, the iteration and the generated value on failure
  - `shuffle` must be deterministic for a given seed, because `tools/generate-dictionary.mjs` uses it
  - _Requirements: 1.4, 1.5, 12.3, 24.1, 24.6, 26.1_

- [x] 2. Implement the room protocol
  - [x] 2.1 Implement `lib/core/protocol.js`
    - Export `MESSAGE_LIMIT` (64 KB), `build`, `parse`, `channelOf` and `acceptForApp` for the envelopes in design §3: `host`, `join` (optional `token`), `welcome` (`phoneId`, `token`, optional `resumed`), `joined`, `left`, `host-left`, `host-back`, `room-closed`, `screen` (library channel `loupe`, carries `number`), `to`, `all` with optional `retain`, `up`, `error`
    - `error` carries a `reason`; the reason `host-conflict` names the Room_Id in its text
    - `build` throws when the serialized message is larger than `MESSAGE_LIMIT`; `parse` returns `{ ok:false, reason }` naming invalid JSON, a missing `t` field or an unknown type
    - Re-export from `lib/index.js`
    - _Requirements: 5.1, 5.2, 7.1, 7.2, 7.3, 7.5, 27.6_

  - [x] 2.2 Write property test for protocol round trip
    - **Property 5: Protocol build/parse round trip**
    - **Validates: Requirements 7.1, 7.5, 7.2**
    - File: `tests/protocol.test.js`; cover every envelope type, including `host-back`, `room-closed` and `screen`

  - [x] 2.3 Write property test for malformed message rejection
    - **Property 6: Malformed messages are rejected, well-formed accepted**
    - **Validates: Requirements 7.3**
    - File: `tests/protocol.test.js`

  - [x] 2.4 Write property test for channel isolation
    - **Property 7: Channel isolation**
    - **Validates: Requirements 5.1, 5.2**
    - File: `tests/protocol.test.js`

- [x] 3. Implement the homography solver
  - [x] 3.1 Implement `lib/core/geometry/homography.js`
    - `solveHomography(pairs)`: normalise points, build the 2n×9 DLT matrix, take the eigenvector of AᵀA for the smallest eigenvalue with a hand-written Jacobi solver, denormalise, scale so `h22 = 1`
    - `isDegenerate(pairs)`: report fewer than 4 pairs, coincident points, or all source points on one line; `solveHomography` returns `{ ok:false, reason:'degenerate' }` in those cases
    - `mapPoint(H, p)` and `unmapPoint(H, p)` (through the inverse 3×3)
    - Re-export from `lib/index.js`
    - _Requirements: 14.1, 14.3, 14.4, 14.5_

  - [x] 3.2 Write property test for exact-pair recovery
    - **Property 13: Homography recovers exact pairs within 0.5 px**
    - **Validates: Requirements 14.1, 14.5**
    - File: `tests/homography.test.js`

  - [x] 3.3 Write property test for map/unmap inverses
    - **Property 14: Map/unmap are mutual inverses**
    - **Validates: Requirements 14.4**
    - File: `tests/homography.test.js`

  - [x] 3.4 Write property test for degenerate inputs
    - **Property 15: Degenerate inputs report no homography**
    - **Validates: Requirements 14.3**
    - File: `tests/homography.test.js`

- [x] 4. Implement the marker dictionary, marker frame and code reading
  - [x] 4.1 Implement the bit helpers in `lib/core/markers/bits.js`
    - Export `MARKER_BITS = 16`, `MIN_DISTANCE = 4`, `rotate4x4(code, quarterTurns)`, `hamming(a, b)`, `bitsToGrid(code)` and `gridToBits(grid)`
    - Pure, no imports outside `lib/core/`; both the generator script and `dictionary.js` import these helpers, so the generated file never has to contain them
    - _Requirements: 10.3, 10.4_

  - [x] 4.2 Implement the seeded greedy generator `tools/generate-dictionary.mjs`
    - Export `DICTIONARY_SEED` (a fixed integer), `generateDictionary(seed)` and `renderDictionarySource(codes)`
    - `generateDictionary`: visit all 65,536 4×4 codes in the order given by `shuffle` from `tests/rng.js` with the seed; reject a code whose distance to any of its own three non-zero rotations is < `MIN_DISTANCE`; accept it only if its distance to every kept code is ≥ `MIN_DISTANCE` in all four rotations; return the kept codes in acceptance order
    - `renderDictionarySource`: return the exact text of `lib/core/markers/dictionary.js` (header comment naming the script and seed, `DICTIONARY` as a frozen array of hex literals, re-exports of the helpers from `bits.js`)
    - When run directly (`node tools/generate-dictionary.mjs`), write that text to `lib/core/markers/dictionary.js`; importing the module has no side effects
    - Not imported by `lib/index.js` and never run by the library at run time
    - _Requirements: 10.1, 10.3, 10.4, 10.5, 10.6_

  - [x] 4.3 Generate and check in `lib/core/markers/dictionary.js`
    - Run `node tools/generate-dictionary.mjs` once and commit the generated file unchanged
    - The table must hold at least 120 codes; if the greedy search with `DICTIONARY_SEED` yields fewer, stop and ask the user instead of lowering `MIN_DISTANCE`
    - Re-export `DICTIONARY`, `MARKER_BITS`, `MIN_DISTANCE`, `rotate4x4`, `hamming`, `bitsToGrid` and `gridToBits` from `lib/index.js`
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x] 4.4 Implement `lib/core/markers/frame.js`
    - Export `MARKERS_PER_FRAME = 24`, `BLOCK_COUNT = Math.floor(DICTIONARY.length / MARKERS_PER_FRAME)`, `blockIndexForScreen(screenNumber)` (`screenNumber % BLOCK_COUNT`), `blockRange(blockIndex)` and `buildMarkerFrame(sceneW, sceneH, blockIndex)` returning 7 top, 7 bottom and 5 per side markers with clockwise corners in Scene_Coordinates, inside the scene rectangle, leaving room for the white quiet zone
    - Re-export from `lib/index.js`
    - _Requirements: 9.1, 9.3, 9.4, 9.5, 10.7, 19.3, 19.4, 19.5_

  - [x] 4.5 Write property test for the dictionary distance rule over the whole table
    - **Property 10: Marker dictionary distance guarantee**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.7, 24.9**
    - File: `tests/markers.test.js`; check every pair of codes in all four rotations and every code against its own three other rotations (exhaustive over the checked-in table), `DICTIONARY.length >= 120`, `BLOCK_COUNT >= 5`, and that the table is frozen

  - [x] 4.6 Write the generator reproduction test
    - Call `generateDictionary(DICTIONARY_SEED)` and assert it deep-equals `DICTIONARY`; assert `renderDictionarySource` of that result equals the text of `lib/core/markers/dictionary.js` byte for byte
    - File: `tests/dictionary-generator.test.js`
    - _Requirements: 10.5, 10.6, 24.10_

  - [x] 4.7 Implement `readMarkerCode` in `lib/core/markers/detector.js`
    - Match a 4×4 grid against every code in all four rotations, correcting up to 1 bit; return `{ id, rotation }` or `null`
    - Re-export from `lib/index.js`
    - _Requirements: 10.8, 10.9_

  - [x] 4.8 Write property test for marker decode round trip and rejection
    - **Property 11: Marker decode round trip and rejection**
    - **Validates: Requirements 10.8, 10.9**
    - File: `tests/markers.test.js`

  - [x] 4.9 Write property test for marker frame ids and corners
    - **Property 12: Marker frame ids are distinct, within block, and in scene**
    - **Validates: Requirements 9.3, 9.4, 9.5, 19.3**
    - File: `tests/markers.test.js`; also check `blockIndexForScreen(n)` equals `n % BLOCK_COUNT` and stays inside the dictionary

- [x] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Implement the gesture reducer
  - [x] 6.1 Implement `lib/core/gestures.js`
    - Export `TAP_MAX_MS = 300`, `TAP_MAX_PX = 10`, `toScene(H, cssPoint, sceneW, sceneH)` with the `outside` flag, and `createGestureReducer(H, sceneW, sceneH)` with `push(sample)`, `events()`, `setHomography(H)` and `setActive(bool)`
    - One finger: `tap` when lifted within 300 ms after moving < 10 CSS px, otherwise `dragstart` / `dragmove` / `dragend`; two fingers: `pinch` (scale vs. start distance) and `twist` (signed angle change in radians), each with the centre in Scene_Coordinates
    - When inactive (Tracking_Lost, Reconnecting or Host_Gone), samples are ignored, open gestures are dropped and no events are produced
    - Re-export from `lib/index.js`
    - _Requirements: 17.3, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 28.8, 28.9_

  - [x] 6.2 Write property test for gesture classification
    - **Property 20: Gesture classification by thresholds**
    - **Validates: Requirements 18.1, 18.2, 18.3**
    - File: `tests/gestures.test.js`

  - [x] 6.3 Write property test for pinch and twist
    - **Property 21: Pinch scale and twist rotation are metamorphic**
    - **Validates: Requirements 18.4, 18.5**
    - File: `tests/gestures.test.js`

  - [x] 6.4 Write property test for the out-of-scene flag
    - **Property 22: Out-of-scene flag matches the scene rectangle**
    - **Validates: Requirements 18.6, 18.7**
    - File: `tests/gestures.test.js`

- [x] 7. Implement the pure lens tracking logic
  - [x] 7.1 Implement `lib/core/tracking.js`
    - `markerCornerPairs(detected, frameMarkers)`: pair each detected corner (rotation-corrected) with its scene corner from `buildMarkerFrame`
    - `isTrackingLost(detected, block, minMarkers)`: true when no block is set or fewer markers of the block are detected than needed
    - `createFramePairing()`: keeps the last analysed frame and the homography computed from it together, so the shown frame and the layer always share one frame index under detection lag
    - `layerMesh(H, sceneW, sceneH, cells)`: split the scene into triangles with per-triangle affine transforms through `H`, since 2D canvas transforms are affine only
    - Re-export from `lib/index.js`
    - _Requirements: 14.2, 15.2, 15.3, 16.2, 17.1, 17.2, 19.1, 19.2_

  - [x] 7.2 Write property test for layer alignment
    - **Property 17: Layer transform matches the detected corners**
    - **Validates: Requirements 15.2, 15.3**
    - File: `tests/tracking.test.js`

  - [x] 7.3 Write property test for frame/layer pairing under lag
    - **Property 18: Frame and layer stay paired under lag**
    - **Validates: Requirements 16.2**
    - File: `tests/tracking.test.js` (mock clock, no real timers)

  - [x] 7.4 Write property test for the tracking-lost predicate
    - **Property 19: Tracking-lost predicate follows the marker count**
    - **Validates: Requirements 17.1, 17.2, 17.3, 19.1, 19.2**
    - File: `tests/tracking.test.js`

- [x] 8. Implement the simulated frame renderer and the marker detector
  - [x] 8.1 Implement `lib/core/sim/render-frame.js`
    - `renderMarkerScene(sceneW, sceneH, blockIndex, background?)`: grayscale scene picture with the Marker_Frame drawn (white quiet zone, black border, 4×4 bits)
    - `renderFrame({ scenePixels, sceneW, sceneH, H, width, height, occlusion? })`: deterministic inverse-mapped sampling into a `{ gray, width, height }` picture, with an optional occluding rectangle
    - Re-export from `lib/index.js`
    - _Requirements: 9.2, 22.2, 22.4, 22.7_

  - [x] 8.2 Implement `detectMarkers(gray, width, height, allowedIds)` in `lib/core/markers/detector.js`
    - Adaptive threshold, contour tracing, quad fitting, sub-pixel corner refinement, perspective unwarp of each quad to a 6×6 sample grid, border check, `readMarkerCode`, corner order by rotation, filter by `allowedIds`
    - Return `{ id, rotation, corners }` in picture coordinates; discard candidates that match no code
    - Re-export from `lib/index.js`
    - _Requirements: 10.8, 10.9, 13.5, 13.6_

  - [x] 8.3 Write property test for detection on simulated frames
    - **Property 16: Detector + solver recover the perspective from simulated frames**
    - **Validates: Requirements 13.5, 13.6, 14.2, 14.6, 22.7, 24.4**
    - File: `tests/detection.test.js`; tolerance **1.0 px RMS** over the Marker_Frame scene corners mapped into the Detection_Picture; include occluded frames, and a frame drawn with another block that yields no markers when restricted to the joined block

- [x] 9. Implement the app contract, join URL and scene layout
  - [x] 9.1 Implement `lib/core/contract.js`
    - Export `DEFAULT_SCENE`, `LIBRARY_CHANNEL = 'loupe'` and `validateApp(mod)` per design §10; reject an `id` equal to `LIBRARY_CHANNEL`; collect every failed property with its expected type into one thrown error; default the scene to 1920×1080; no browser globals
    - Re-export from `lib/index.js`
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.8_

  - [x] 9.2 Write property test for contract validation
    - **Property 25: Contract validation accepts valid apps and names every fault**
    - **Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6**
    - File: `tests/contract.test.js`

  - [x] 9.3 Implement `lib/core/url.js`
    - `isValidHttpsUrl(s)` and `buildJoinUrl({ ownOrigin, publicParam, roomId, appPath })` returning `{ url, error? }` with `/lens?room=&app=`, falling back to the own origin with an error naming the invalid value
    - Re-export from `lib/index.js`
    - _Requirements: 11.2, 11.3, 11.4, 11.5_

  - [x] 9.4 Write property test for join URL composition
    - **Property 23: Join URL composition and fallback**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5**
    - File: `tests/url.test.js`

  - [x] 9.5 Implement `lib/core/layout.js`
    - `fitScene(sceneW, sceneH, displayW, displayH)` returning a uniform `scale` and centring offsets
    - Re-export from `lib/index.js`
    - _Requirements: 8.2_

  - [x] 9.6 Write property test for scene fit
    - **Property 24: Scene fit preserves aspect and centres**
    - **Validates: Requirements 8.2**
    - File: `tests/layout.test.js`

- [x] 10. Implement the reconnect schedule and the room client state machine
  - [x] 10.1 Implement the backoff in `lib/core/reconnect.js`
    - Export `GRACE_MS = 30000`, `PHONE_GRACE_MS = 30000`, `BACKOFF_MIN_MS = 500`, `BACKOFF_MAX_MS = 8000` and `createBackoff({ min, max })` with `nextDelay()`, `onFailure()` and `onSuccess()`
    - Waits start at `min`, double after each failed attempt, cap at `max`, never stop being produced, and reset to `min` after a success; `min` and `max` default to the constants and are overridable only for tests
    - Pure: no timers, no browser globals
    - Re-export from `lib/index.js`
    - _Requirements: 28.1, 28.2, 28.13_

  - [x] 10.2 Write property test for the backoff schedule
    - **Property 28: Reconnect backoff doubles, caps and resets**
    - **Validates: Requirements 28.1, 28.2, 28.13**
    - File: `tests/reconnect.test.js`; compare against a reference schedule for random failure/success sequences, and check the default waits 500, 1000, 2000, 4000, 8000, 8000 ms

  - [x] 10.3 Implement `createRoomClientState({ role, roomId })` in `lib/core/reconnect.js`
    - States `connecting`, `connected`, `reconnecting`, `rehosting` / `rejoining`, `host-gone` (phone only) and `stopped`, with the transitions in design §13: link drop (WebSocket close or error) → `reconnecting`; failed attempt → `reconnecting` with the next backoff wait; successful attempt → `rehosting` (host) or `rejoining` (phone, `send-join` carries the stored resume token) with the backoff reset; accepted → `connected`, reporting for a phone whether the `welcome` was `resumed` (same phone id) or new; `error` with reason `host-conflict` → `stopped`; `room-closed` → `stopped`; `host-left` → `host-gone`; `host-back` → `connected`
    - Expose `state`, `on(event)` returning the actions to take (`open-socket` after a wait, `send-host`, `send-join`, `show`, `stop`) and `touchesAllowed()` (false while `reconnecting`, `host-gone` or `stopped`)
    - Pure: the caller supplies the time and runs the actions
    - Re-export from `lib/index.js`
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.8, 28.9, 28.10, 28.11, 28.13, 28.15, A18_

  - [x] 10.4 Write unit tests for the room client state machine
    - Host: drop → reconnecting → attempt fails twice (waits 500, 1000 ms) → succeeds → `send-host` with the same Room_Id and backoff reset; `host-conflict` error → stopped with no further `open-socket`
    - Phone: drop → rejoin with the same Room_Id and the stored token; a `welcome` with `resumed: true` keeps the phone id, a new `welcome` replaces it; `host-left` → host-gone with `touchesAllowed()` false; `host-back` → connected with touches allowed; `room-closed` → stopped with no further attempts
    - File: `tests/reconnect.test.js`
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.8, 28.9, 28.10, 28.11, 28.13, 28.15_

- [x] 11. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 12. Implement the server: static files and WebSocket protocol
  - [x] 12.1 Implement `lib/core/staticfiles.js`
    - `resolveStaticPath(urlPath, rootDir)`: decode, strip the query, resolve against the root, separator-aware containment check returning `403` for escapes and absolute paths; map extensionless `/screen`, `/lens` and `/simulator` to their `.html` files
    - `contentTypeFor(ext)`: `.js` and `.mjs` as `text/javascript`, plus `.html`, `.css`, `.json`, `.png`, `.svg`
    - Server-only module: not re-exported from `lib/index.js`
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 12.2 Implement `lib/core/ws/handshake.js` and `lib/core/ws/framing.js`
    - `computeAcceptValue` and `readUpgrade(headers)` returning `{ ok, accept }` or `{ ok:false, status:400 }`
    - `decodeFrames(buffer)` with unmasking, 7/16/64-bit lengths and partial-buffer `rest`; `encodeServerText`, `encodeClose`, `encodePong`
    - Server-only modules: not re-exported from `lib/index.js`
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.8_

  - [x] 12.3 Implement `server.mjs` static serving and the WebSocket connection loop
    - Export `startServer({ port, root, quiet })` resolving to `{ port, url, close() }`; `close()` ends every socket, clears every timer and closes the listener
    - GET handling through `resolveStaticPath` with `fs` reads only for `200`; upgrade through `readUpgrade` (400 and close on failure)
    - Per connection: reassemble fragments, answer ping with pong, echo close and end, close with 1002 on unmasked client frames
    - When run directly: listen on `PORT` or 3000 and print the Screen_Page and Simulator URLs; plain HTTP only
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 11.6, 24.8_

  - [x] 12.4 Create the test helpers in `tests/helpers.js`
    - `startTestServer(options)` on port 0 with `quiet: true`, passing test-only options (`graceMs`, `phoneGraceMs`, `timers`) through; `connect()` using Node's global `WebSocket`; `rawSocket()` over `node:net` that performs the handshake and writes masked or unmasked frames by hand; `nextMessage(ws, timeoutMs)` that clears its timer; `collect(ws)` that records every message in order; `createManualClock()` with `setTimeout`, `clearTimeout` and `advance(ms)`
    - Every helper returns something the test closes in `after`, so no server, socket or timer is left running
    - _Requirements: 24.3, 24.6, 24.7, 24.8, 24.15_

  - [x] 12.5 Write property test for static path containment
    - **Property 1: Static path containment**
    - **Validates: Requirements 2.1, 2.3**
    - File: `tests/static.test.js`; send raw request paths over `node:http` to the real server and check the status, plus examples for 404 and `text/javascript`

  - [x] 12.6 Write property test for the accept value
    - **Property 2: WebSocket accept is the RFC function of the key**
    - **Validates: Requirements 3.1**
    - File: `tests/websocket.test.js`; compute the expected value in the test with `node:crypto` and compare with the 101 response header

  - [x] 12.7 Write property test for frame round trip across length classes
    - **Property 3: Frame encode/decode round trip across length classes**
    - **Validates: Requirements 3.3, 3.4, 3.8**
    - File: `tests/websocket.test.js`; send masked, randomly fragmented protocol messages from a raw phone socket and decode what the raw host socket receives, covering the 125/126 and 65535/65536 boundaries

  - [x] 12.8 Write property test for ping echo
    - **Property 4: Ping payload echo**
    - **Validates: Requirements 3.5**
    - File: `tests/websocket.test.js`

  - [x] 12.9 Write unit tests for WebSocket error cases
    - Missing or malformed `Sec-WebSocket-Key` gives 400; an unmasked client frame closes with 1002; a close frame is echoed
    - File: `tests/websocket.test.js`
    - _Requirements: 3.2, 3.6, 3.7_

- [x] 13. Implement the room relay
  - [x] 13.1 Implement rooms, roles and routing in `server.mjs`
    - `Room` with `host`, a phone map, a retained map, `screenNumber`, `state` (`live` | `host-gone`) and `graceTimer`; rooms keyed by Room_Id and isolated
    - `host` (error naming the Room_Id while a connected Host holds the room), `join` without a valid token (`welcome` with a unique phone id and a token from `crypto.randomUUID()`, `joined` to the host), `up` routed to the host with `from`, `to` to one connected phone, `all` to every connected phone
    - Phone entries hold `{ conn, token, graceTimer }`; the phone-close and resume behaviour is task 13.12
    - Route on the envelope only; forward `body` untouched
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10, 4.11_

  - [x] 13.2 Implement retained messages and message validation in `server.mjs`
    - Store `all` messages with `retain` as last-value-per-key; deliver them to a joining phone right after `welcome` and before any other message
    - Reject messages over `MESSAGE_LIMIT` with an error stating the limit; discard invalid JSON or a missing `t` with an error naming the problem; discard app messages before `host` or `join` with an error
    - _Requirements: 6.1, 6.2, 6.3, 7.1, 7.2, 7.3, 7.4, 23.2_

  - [x] 13.3 Implement Screen_Number assignment in `server.mjs`
    - Server-wide `usedNumbers` set; a new Host gets the lowest non-negative integer not held by any Live_Host; the number is reserved on the Room while the Host is connected and during its Grace_Period
    - Send the number to the Host after `host` and to every Phone on `join` (and on rejoin) as a `screen` message on the `loupe` channel; the Marker_Block is `number mod BLOCK_COUNT`, computed by the pages with `blockIndexForScreen`
    - Read no App data to assign the number
    - _Requirements: 19.3, 19.4, 27.1, 27.2, 27.3, 27.4, 27.6, A7_

  - [x] 13.4 Implement the room lifecycle and the Grace_Period in `server.mjs`
    - On Host close: room enters `host-gone`, start the Grace_Period timer (`GRACE_MS`), keep the retained store and the reserved Screen_Number, send every Phone `host-left`
    - A `host` request while `host-gone`: attach as Host with the same Screen_Number, cancel the timer, return to `live`, send the Host its Screen_Number and every retained message before any other message, send every Phone `host-back`
    - A `host` request while a connected Host holds the room: reply `error` with reason `host-conflict` naming the Room_Id
    - Grace expiry: delete the retained store, release the Screen_Number from `usedNumbers`, send every Phone `room-closed`, remove the room
    - Test-only options on `startServer`: `graceMs` (shortens the Grace_Period) and `timers` (`{ setTimeout, clearTimeout }`, for a manual clock); production uses `GRACE_MS` and the global timers; `close()` clears every grace timer
    - Test-only `dropConnections(filter?)` on the returned server object: destroys matching sockets without a close frame, so clients see a dropped link while the room state stays on the server
    - _Requirements: 4.2, 4.9, 6.4, 6.5, 6.6, 24.8, 24.15, 27.4, 27.5, 28.5, 28.6, 28.7, 28.15, A14_

  - [x] 13.5 Write property test for room routing
    - **Property 9: Room message routing**
    - **Validates: Requirements 4.5, 4.6, 4.7, 4.10, 4.11**
    - File: `tests/relay.test.js`; random rooms and phones over real WebSocket connections

  - [x] 13.6 Write property test for the retained store
    - **Property 8: Retained store equals last-value-per-key**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4**
    - File: `tests/relay.test.js`; compare against a reference `Map`; after the Host closes, check the store is kept during the Grace_Period (it is emptied only on expiry, see Property 27)

  - [x] 13.7 Write property test for Screen_Number assignment
    - **Property 26: Screen numbers are the lowest free integers, reserved and reused correctly**
    - **Validates: Requirements 27.1, 27.3, 27.4, 27.5, 27.6, 19.3, 19.4, 19.5, 24.13**
    - File: `tests/screen-number.test.js`; random `hostSchedule` of joins, closes and grace expiries driven by the manual clock, compared with a reference model; check pairwise-distinct numbers among Live_Hosts, reuse only after close plus expiry, distinct blocks while at most `BLOCK_COUNT` hosts are live, and that each Phone receives its Host's number on the `loupe` channel

  - [x] 13.8 Write property test for retained messages through the Grace_Period
    - **Property 27: Retained store survives grace and is rebuilt on rejoin**
    - **Validates: Requirements 6.3, 6.4, 6.5, 6.6**
    - File: `tests/lifecycle.test.js`; manual clock; random `retainSequence` with a Host drop followed by rejoin-within-grace or expiry

  - [x] 13.9 Write property test for the room lifecycle
    - **Property 29: Room lifecycle on host drop, rejoin and expiry**
    - **Validates: Requirements 4.9, 28.5, 28.6, 28.7**
    - File: `tests/lifecycle.test.js`; manual clock; exactly one `host-left` per drop, one `host-back` per rejoin within grace with the same Screen_Number, one `room-closed` per expiry with the room removed and the number released

  - [x] 13.10 Write unit tests for relay announcements and errors
    - Duplicate host error names the room; join/leave/host-left announcements; two screens get separate rooms and different Screen_Numbers; oversize message error states 64 KB; invalid JSON, missing `t` and app message before join each return an error; a `host` request against a connected Host returns `host-conflict` naming the Room_Id
    - File: `tests/relay.test.js`
    - _Requirements: 4.2, 4.4, 4.8, 4.9, 7.2, 7.3, 7.4, 19.3, 28.15_

  - [x] 13.11 Write integration tests for reconnect on the relay
    - With `graceMs` and `phoneGraceMs` shortened and `dropConnections`: a Host that rejoins within the Grace_Period keeps its Screen_Number and receives the retained messages first; a Phone that rejoins with its token within its Phone_Grace_Period gets the same phone id with `resumed: true`, receives the retained messages first, and the Host sees neither `left` nor `joined`; a Phone that rejoins after its Phone_Grace_Period gets a new id, and the Host has seen `left` for the old id at expiry and then `joined` for the new id; Phones receive `host-left` and then `host-back`; after expiry Phones receive `room-closed`
    - The whole file finishes within 10 seconds and leaves nothing running
    - File: `tests/reconnect-relay.test.js`
    - _Requirements: 6.3, 6.6, 24.8, 24.14, 24.15, 24.16, 28.5, 28.6, 28.7, 28.16, A16_

  - [x] 13.12 Implement phone resume in `server.mjs`
    - Phone close: set the entry's `conn` to `null`, start the Phone_Grace_Period timer (`PHONE_GRACE_MS`, test-only `phoneGraceMs`), send the Host nothing; `to` messages for a reserved id and `all` deliveries to it are dropped
    - `join` with a token that maps to a reserved phone id in this room: attach the connection to that id, cancel the timer, keep the token, send `welcome { phoneId, token, resumed: true }`, the Screen_Number and every retained message first; send the Host nothing
    - `join` with a token that is unknown, expired or from another room: a normal new join (task 13.1)
    - Phone grace expiry: delete the entry and its token, send the Host `left { phoneId }`
    - Removing a room (host grace expiry) clears its phone timers and tokens; `close()` clears every phone timer; tokens are never logged
    - _Requirements: 4.3, 4.4, 4.8, 4.12, 4.13, 6.3, 28.16, 28.17, 28.18, A16_

  - [x] 13.13 Write property test for phone resume
    - **Property 30: Phone resume keeps the id within the Phone_Grace_Period**
    - **Validates: Requirements 4.3, 4.4, 4.8, 4.12, 4.13, 28.16, 28.17, 24.16**
    - File: `tests/phone-resume.test.js`; manual clock; random schedules of phone joins, drops, rejoins with the own token, an unknown token or a token from another room, and expiries, compared with a reference model; check that issued tokens are pairwise distinct

- [x] 14. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Implement the shared browser modules
  - [x] 15.1 Implement `lib/network/room-client.js` with automatic reconnect
    - `createRoomClient({ url, role, roomId, appChannel, WebSocketImpl = globalThis.WebSocket, backoffMin, backoffMax })`; read `globalThis.WebSocket` only when called, never at import; `backoffMin` / `backoffMax` are test-only
    - `hostRoom`, `joinRoom`, `sendToPhone`, `sendToAll`, `sendRetained`, `sendToHost` using `build` / `parse`; tag app messages with the app channel and drop other channels with `acceptForApp`
    - Handle the `loupe` channel (`screen`) in the library before the app channel filter; emit `welcome`, `joined`, `left`, `screen`, `host-left`, `host-back`, `room-closed`, `reconnecting`, `reconnected`, `stopped` and `error` events
    - Keep the resume token from `welcome` in memory only (never in storage or logs) and send it with every re-join; expose the current `phoneId` and whether the last welcome was `resumed`
    - Drive reconnect with `createRoomClientState` and `createBackoff`: on close or error, retry with the backoff, never give up, re-host or re-join the same Room_Id, reset the backoff on success, stop on `host-conflict` or `room-closed`; after a reconnect, pass every retained message received on the app channel to the app handler
    - `close()` stops reconnecting and clears every timer
    - No camera or frame API
    - Re-export from `lib/index.js`
    - _Requirements: 5.1, 5.2, 7.5, 8.3, 8.4, 8.5, 15.4, 15.5, 23.1, 27.6, 28.1, 28.2, 28.3, 28.4, 28.11, 28.13, 28.14, 28.15, 28.19, A18_

  - [x] 15.2 Write Node tests for the room client against the real server
    - File: `tests/room-client.test.js`; Node's global `WebSocket`, `startTestServer` with shortened `graceMs`, and short `backoffMin` / `backoffMax`
    - After `dropConnections`, a host client re-hosts the same Room_Id, keeps its Screen_Number and passes the retained messages to the app handler; a phone client re-joins with its token, keeps the same `phoneId` with `resumed` true, receives `host-left` and `host-back`, and passes retained messages to the app handler; the host client sees no `left` or `joined` for a resumed phone
    - While the server is unreachable the client keeps retrying with growing waits capped at `backoffMax`, then reconnects when the server is back and resets the backoff
    - A reconnecting host that meets `host-conflict` stops and reports the Room_Id; a phone that receives `room-closed` stops retrying
    - Messages on another app channel never reach the app handler
    - Finishes within 10 seconds and leaves no socket or timer running
    - _Requirements: 5.2, 24.14, 24.15, 24.16, 28.1, 28.2, 28.3, 28.4, 28.11, 28.13, 28.14, 28.15, 28.16_

  - [x] 15.3 Implement `lib/ui/audio.js` and `lib/ui/app-loader.js`
    - `audio.js`: sound off at start, opt-in only
    - `app-loader.js`: `loadApp(searchParams)` reads `app`, dynamically imports it, runs `validateApp`, and on a missing parameter, failed import or contract failure shows an error panel naming the app path or the validator message and returns without calling app code
    - Re-export from `lib/index.js`
    - _Requirements: 20.7, 21.1, 21.2, 21.3, 23.3_

- [x] 16. Vendor the QR module and implement the screen page
  - [x] 16.1 Vendor qrcode-generator into `lib/vendor/`
    - Download `js/dist/qrcode.mjs` from the official upstream repository `kazuhikoarase/qrcode-generator`, pinned to tag `js2.0.4`: `https://raw.githubusercontent.com/kazuhikoarase/qrcode-generator/js2.0.4/js/dist/qrcode.mjs`. Save it byte for byte, unmodified, as `lib/vendor/qrcode.mjs`
    - Download the root `LICENSE` from the same repository and tag (`https://raw.githubusercontent.com/kazuhikoarase/qrcode-generator/js2.0.4/LICENSE`, MIT) and save it unmodified as `lib/vendor/qrcode.LICENSE`
    - `js2.0.4` is the newest release tag that ships `js/dist/qrcode.mjs`. Do not take the file from npm, a CDN or a fork
    - Compute the SHA-256 of both files after saving and record them in `lib/vendor/qrcode.sha256` (one `<hex>  <file name>` line per file, plus a comment line naming the upstream repository, tag and paths). Do not copy hashes from this plan; the task computes them
    - Add `.gitattributes` with `lib/vendor/** -text` so Git never rewrites line endings in the vendored files
    - This is not an npm dependency: `package.json` keeps no `dependencies` and no `devDependencies`
    - _Requirements: 1.4, 12.1, 12.2, 12.3, 26.5_

  - [x] 16.2 Implement the QR wrapper `lib/screen/join-qr.js`
    - `import qrcode from '../vendor/qrcode.mjs';` (the upstream ES module: `export default qrcode`, no globals touched on import). No `<script>` tag, no global factory and no `node:vm` loading anywhere
    - `buildJoinQr(joinUrl, qrFactory = qrcode)`: call `qrFactory(0, 'M')`, `addData(joinUrl)`, `make()`; return `{ ok:true, moduleCount, isDark(row, col) }`, or `{ ok:false, error }` when the factory throws
    - `renderJoinQr(container, joinUrl, qrFactory = qrcode)`: create the canvas and text elements through `container.ownerDocument` (never the global `document`, so a Node test can pass a fake), draw the modules on the canvas with a 4-module quiet zone and always show the Join_URL as text next to it; on failure show the Join_URL text with the message "QR code could not be built"
    - Only this module imports the QR_Module
    - Re-export `buildJoinQr` and `renderJoinQr` from `lib/index.js`
    - _Requirements: 11.1, 11.7, 12.1, 12.4, 12.5, 12.6_

  - [x] 16.3 Write tests for the QR wrapper and the vendored files
    - File: `tests/join-qr.test.js`; import `buildJoinQr` and `renderJoinQr` from `lib/index.js`
    - URL passed to the QR module: a spy factory records the text it receives; for Join_URLs built by `buildJoinUrl` with and without a `public` Tunnel_URL, the recorded text equals the Join_URL and contains the Room_Id, the `app` selection and the expected origin; the factory is called with `(0, 'M')`
    - QR produced: with the default (vendored) factory, `buildJoinQr` returns `ok:true` with `moduleCount >= 21` and a dark top-left finder module; `renderJoinQr` with a small fake container and canvas draws modules and shows the URL text
    - Fallback: a factory that throws makes `buildJoinQr` return `ok:false`, and `renderJoinQr` shows the Join_URL text and "QR code could not be built"
    - Vendored files: `lib/vendor/qrcode.mjs` imports as an ES module with a default export function; `lib/vendor/qrcode.mjs` and `lib/vendor/qrcode.LICENSE` match the SHA-256 values in `lib/vendor/qrcode.sha256`; the licence text names the MIT licence; `package.json` has no `dependencies` or `devDependencies`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 24.11, 24.12, 24.17_

  - [x] 16.4 Implement `lib/screen/screen-page.js` and `screen.html`
    - Load the app, call `screen.setup` once and `screen.draw` once per `requestAnimationFrame`, scaled with `fitScene`
    - `screen.html` loads only the page module; the QR module comes in through `join-qr.js`
    - Generate a random Room_Id and host the room with `createRoomClient`; wait for the `screen` message, then draw the Marker_Frame at `blockIndexForScreen(number)` above the scene (white quiet zone, black border, 4×4 bits); draw no random block
    - Build the Join_URL with `buildJoinUrl` from `?public` and call `renderJoinQr`; show an error naming an invalid `public` value
    - Route phone messages, joins and leaves to the app; give the app `sendToPhone`, `sendToAll` and `sendRetained`; after a reconnect, pass retained app-channel messages to the app handler
    - While Reconnecting: keep drawing the scene and the Marker_Frame and show a "reconnecting" message; on success re-host the same Room_Id and keep the same block; on `host-conflict` stop and show an error naming the Room_Id
    - Test hook, active only with the `test` URL parameter: expose `dropLink()` that closes the socket as a dropped link (auto-reconnect runs), for `tests/browser.html`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 9.1, 9.2, 9.5, 9.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 12.4, 12.5, 12.6, 20.7, 21.1, 21.2, 28.1, 28.3, 28.12, 28.13, 28.14, 28.15_

- [x] 17. Implement the lens page
  - [x] 17.1 Implement `lib/lens/camera.js`
    - Show a message explaining HTTPS or localhost outside a secure context; request the rear camera (`facingMode: 'environment'`); show a message naming permission denial or a missing camera
    - Expose a frame source `{ grab() }` returning the shown image and a ~540×960 grayscale Detection_Picture; frames stay in the page
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 23.1_

  - [x] 17.2 Implement `lib/lens/gesture-input.js`
    - Give the reducer the homography composed with the Detection_Picture→canvas CSS-pixel scale (design §6), so touches map through the same transform the layer is drawn with
    - Turn DOM touch events into reducer samples in CSS px; call the app's `onTap`, `onDrag`, `onPinch` and `onTwist` with scene-space events; deliver nothing while the reducer is inactive
    - _Requirements: 17.3, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6_

  - [x] 17.3 Implement `lib/lens/lens-page.js` and `lens.html`
    - Export `startLens({ frameSource, canvas, touchTarget, search, backoffMin?, backoffMax? })` used by `lens.html` (real camera) and by the simulator
    - Load the app, call `lens.setup` once, join the room from `?room` with `createRoomClient`, stay Tracking_Lost until the `screen` message arrives, then track the block `blockIndexForScreen(number)`
    - Per frame: grab, `detectMarkers` restricted to the block, `isTrackingLost`, `solveHomography` on `markerCornerPairs`, store in `createFramePairing`, draw the paired frame, then draw the app layer into an offscreen scene canvas and warp it with `layerMesh`
    - While Tracking_Lost: live picture with a "point at the screen" hint, no app draw, reducer inactive; hide the hint on recovery
    - Pass host messages to `lens.onMessage`; give the app `sendToHost`
    - `lens.html` loads only the page module; the lens page code never builds a QR code
    - _Requirements: 13.5, 13.6, 14.2, 15.1, 15.2, 15.3, 15.4, 15.5, 16.1, 16.2, 17.1, 17.2, 17.3, 17.4, 19.1, 19.2, 19.5, 23.1_

  - [x] 17.4 Add the lens reconnect UI to `lib/lens/lens-page.js`
    - While Reconnecting: show "reconnecting", reducer inactive; on success re-join the same Room_Id
    - On `host-left`: show "screen disconnected, waiting", reducer inactive; on `host-back`: hide the message, resume touches and keep tracking the same Marker_Block from the preserved Screen_Number
    - On `room-closed`: stop reconnecting and show a message asking the player to scan the join QR code again
    - After a reconnect, pass retained app-channel messages to `lens.onMessage`
    - On a resumed `welcome`, keep the phone id and the app's lens state and do not call `lens.setup` again
    - Test hook, active only with the `test` URL parameter: expose `dropLink()` that closes the lens socket as a dropped link, and the current phone id on a `data-` attribute
    - Expose the current status (`tracking`, `tracking-lost`, `reconnecting`, `host-gone`, `room-closed`) and the tracked block on a `data-` attribute of the lens root, for the browser test page
    - _Requirements: 28.2, 28.4, 28.8, 28.9, 28.10, 28.11, 28.13, 28.14, 28.19, 28.20_

- [x] 18. Implement the simulator
  - [x] 18.1 Implement `lib/sim/frame-generator.js` and `lib/sim/simulated-camera.js`
    - `frame-generator.js` re-exports `renderFrame` and `renderMarkerScene` from core
    - `simulated-camera.js`: read the screen canvas pixels, build a perspective homography from position, distance, tilt and rotation, render with an optional author-placed occlusion rectangle, and expose the same `{ grab() }` frame source as the camera
    - _Requirements: 22.2, 22.4, 22.7_

  - [x] 18.2 Implement `simulator.html` and `lib/sim/simulator-page.js`
    - Show the screen page (same-origin iframe) and a simulated phone side by side; run the real `startLens` with the simulated frame source
    - Mouse drag and wheel change the perspective while running; an occlusion toggle
    - Map mouse input on the phone to touch samples; Shift adds a mirrored second finger (pinch), Alt makes the pointer orbit the centre (twist)
    - Pass the `test` parameter through to the screen iframe so `tests/browser.html` can use the screen test hook
    - _Requirements: 22.1, 22.3, 22.5, 22.6_

- [x] 19. Create the test apps
  - [x] 19.1 Write the test apps under `tests/apps/`
    - `minimal-app.js`: the smallest valid app, written as a model for authors
    - `counter-app.js`: the screen counts taps, drags and pinches from phones, in total and per phone id, and publishes the counts as a retained message `state`; the lens draws a target and forwards gestures to the host
    - No side effects at import
    - _Requirements: 21.3, 24.5_

  - [x] 19.2 Write unit tests for the test apps
    - Every module under `tests/apps/` passes `validateApp`; importing each in Node touches no browser globals
    - File: `tests/apps.test.js`
    - _Requirements: 20.8, 21.3, 24.5_

- [x] 20. Implement the browser test page
  - [x] 20.1 Implement `tests/browser.html` and `tests/browser-tests.js`
    - Open the real simulator with `counter-app.js` and the `test` parameter; read the Room_Id from the Join_URL text the screen shows
    - Check that the screen renders a join QR code (a canvas with drawn modules) and that the Join_URL text contains the Room_Id and the app selection
    - Drive the simulated phone with synthetic tap, drag and pinch input and check the counts from the retained `state` message, read by a room client joined as an observer phone
    - Check that a late-joining phone receives the retained messages; point the simulated camera away and check that the lens shows the Tracking_Lost hint
    - List each check as pass or fail with a total; `?auto` runs every check at load with sound off; no dependencies or extensions
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8_

  - [x] 20.2 Add the host-gone / host-back check to `tests/browser-tests.js`
    - Record the tracked block, call the screen test hook `dropLink()`, wait until the lens status is `host-gone` and the "screen disconnected, waiting" message is visible
    - Wait for the screen to reconnect; check that the message is hidden, the lens status returns to `tracking` and the tracked block equals the recorded block
    - Bound every wait with a timeout that fails the check instead of hanging
    - _Requirements: 25.5, 25.9, 28.9, 28.10_

  - [x] 20.3 Add the phone drop / resume check to `tests/browser-tests.js`
    - Tap once, record the lens phone id and its per-phone count from the retained `state`; call the lens test hook `dropLink()`, wait until the lens status is `reconnecting` and then `tracking` again
    - Check that the phone id is unchanged, the per-phone count is unchanged, and a new tap adds to that same phone's count; bound every wait with a timeout
    - _Requirements: 25.5, 25.10, 28.16, 28.20_

- [x] 21. Finalize the public surface
  - [x] 21.1 Finalize `lib/index.js`
    - Confirm it re-exports every app-facing function from core, network, screen (`buildJoinQr`, `renderJoinQr`) and UI, and nothing server-only (`staticfiles`, `ws/*`) or tool-only (`tools/generate-dictionary.mjs`)
    - Confirm importing it in Node touches no browser globals and starts no work (it loads `lib/vendor/qrcode.mjs` through `join-qr.js`, which only defines the factory)
    - _Requirements: 21.4, 26.1, 26.3, 26.4_

  - [x] 21.2 Write structure tests
    - The export list of `lib/index.js` matches the documented API; files under `lib/core/` reference no browser globals (`window`, `document`, `navigator`, `requestAnimationFrame`, `WebSocket`) and import nothing outside `lib/core/` or `node:`; `package.json` has no dependencies; third-party code exists only in `lib/vendor/`, each file with a `.LICENSE` file beside it
    - File: `tests/structure.test.js`
    - _Requirements: 1.4, 12.3, 24.2, 24.12, 26.1, 26.2, 26.3, 26.5_

- [x] 22. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 23. Sharp lens picture, tracking filter and project documents
  - [x] 23.1 Implement `lib/core/smoothing.js` and `scaleHomography` in `lib/core/tracking.js`
    - One-Euro filter with `minCutoff` 1.5 Hz, `beta` 0.1, `dCutoff` 1 Hz, restart after 500 ms; homography filter over the four projected scene corners; re-export from `lib/index.js`
    - _Requirements: 15.6, 15.7, 15.8_

  - [x] 23.2 Write property tests for the filter and the scaling
    - **Property 31: The tracking filter removes jitter when still and adds little lag when moving**
    - **Property 32: A homography found on the reduced picture lands on the full picture**
    - **Validates: Requirements 13.4, 15.6, 15.7, 15.8, 24.18**
    - Files: `tests/smoothing.test.js`, `tests/tracking.test.js`

  - [x] 23.3 Show the full camera frame on the lens
    - `createCameraSource` keeps the full frame and reduces that same copy for detection; the lens draws the full frame, scales the filtered homography to it, and resets the filter when tracking is lost
    - _Requirements: 13.4, 15.3, 15.6, 15.7, 15.8_

  - [x] 23.4 Add `LICENSE` (MIT, Abel Mendez) and `README.md`
    - What Loupe is, how to run it (with the tunnel), how to make an app, how to run the tests

- [x] 24. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 25. Fixes for the real-phone test
  - [x] 25.1 Low contrast and large markers in `lib/core/markers/detector.js`
    - Median white and border, contrast 15, window about min(w, h)/10, offset 7; coarse pass for large markers
    - Tests: Properties 33 and 34 in `tests/detection.test.js`
    - _Requirements: 13.7, 13.8, 24.19_

  - [x] 25.2 Short losses: `createTrackingHold` (600 ms), used by the lens so the gesture stays alive
    - Tests: Property 36 in `tests/hold.test.js`
    - _Requirements: 17.5, 24.19_

  - [x] 25.3 Layer accuracy: `adaptiveLayerMesh`, `layerRegion`, and the region-based `drawLayer`
    - Tests: Properties 37 and 38 in `tests/mesh.test.js`
    - _Requirements: 15.9, 15.10, 24.19_

  - [x] 25.4 Outliers: `lib/core/geometry/robust.js` and `solveMarkerHomography`
    - Tests: Property 35 in `tests/robust.test.js`
    - _Requirements: 14.7, 24.19_

  - [x] 25.5 Frames, smoothing, keep-alive and outbox
    - `requestVideoFrameCallback` in `createCameraSource`; smoothing on 4 fixed image points; server ping every 25 s; phone outbox in the room client
    - Tests: `tests/camera.test.js`, Property 39 in `tests/smoothing.test.js`, `tests/keepalive.test.js`, the outbox test in `tests/room-client.test.js`
    - _Requirements: 3.9, 13.9, 15.7, 28.21, 24.19_

  - [x] 25.6 Touches count from the moment they are allowed; `hostGone` in the welcome keeps the phone's queue
    - `attachGestures({ isActive })`, checked on every pointer event; the relay marks `welcome` with `hostGone` while the screen is gone
    - Tests: `tests/gesture-input.test.js`, the host-gone welcome test in `tests/reconnect.test.js`, the resume-while-screen-gone outbox test in `tests/room-client.test.js`
    - _Requirements: 28.21, 28.22, 28.23_

- [x] 26. Final checkpoint - Ensure all tests and browser checks pass

- [x] 27. Use from any framework
  - [x] 27.1 `lib/ui/mount.js` and mountable `startScreen`, `startLens`, `startSimulator` with `stop()`; `app`, `relay`, `publicUrl`, `lensPath`, `room` options; the lens opens its own camera; pages use the same functions; `package.json` exports
    - _Requirements: 29.1, 29.2, 29.3, 29.4, 29.5, 29.6, 29.7_
  - [x] 27.2 Tests in `tests/mount.test.js` with a fake window in `tests/fake-dom.js`
    - _Requirements: 29.8_
  - [x] 27.3 README section on frameworks, with React and Vue examples

- [x] 28. Final checkpoint - Node tests, then browser checks run by the user

- [x] 29. Performance and smoothness
  - [x] 29.1 Coarse pass only when needed; `createDetector()` reuses its arrays per picture size; the lens has its own detector
  - [x] 29.2 `layerSourceRect`: each mesh triangle copies only its part of the layer canvas
  - [x] 29.3 The hold keeps the smoothing filter; `resetFilter` once the last good fit is older than 250 ms
  - [x] 29.4 Tests in `tests/perf.test.js` and `tests/hold.test.js`; detection time measured before and after
  - [x] 29.5 The server survives a client resetting its connection after a refused upgrade (test in `tests/websocket.test.js`)
    - _Requirements: 3.10, 13.8, 15.8, 15.11_

- [x] 30. Final checkpoint - Node tests, then browser checks run by the user
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Every test task is required. None is optional, and none may be skipped. Checkpoints run the tests that exist at that point.
- Each task references requirement clauses for traceability. Property tests run at least 100 iterations through `forAll` in `tests/rng.js` and print the seed and value on failure.
- Server-side core modules (`lib/core/staticfiles.js`, `lib/core/ws/*`) are not re-exported from `lib/index.js`, because `lib/index.js` is loaded in the browser. Properties 1–4 are therefore tested through the real server over HTTP and raw WebSocket frames, which keeps Requirement 24.7 (public interfaces only).
- The QR module is a vendored, unmodified copy of `js/dist/qrcode.mjs` from `kazuhikoarase/qrcode-generator` at tag `js2.0.4`, with that repository's MIT `LICENSE` saved as `lib/vendor/qrcode.LICENSE` and both hashes recorded in `lib/vendor/qrcode.sha256`. It is an ES module, imported directly by `lib/screen/join-qr.js`. It is not an npm dependency, and `package.json` keeps no dependencies. There is no hand-written QR encoder and no test-side QR reader.
- Phone resume: a dropped phone keeps its id for a 30 s Phone_Grace_Period and resumes silently with a relay-issued token (tasks 13.12, 13.13, 15.1, 17.4, 20.3). Block_Count 5 is accepted: a sixth live screen shares a block.
- Decisions this plan adds on top of the design: `startServer` takes test-only `graceMs` and `timers` options and returns a test-only `dropConnections()`; the screen page exposes a `dropLink()` test hook only with the `test` URL parameter; the lens exposes its status and tracked block on a `data-` attribute; `lib/core/tracking.js` holds the pure lens logic for Properties 17–19; `lib/core/sim/render-frame.js` is the core renderer behind `lib/sim/frame-generator.js`; pages are `screen.html`, `lens.html` and `simulator.html`, served at `/screen`, `/lens` and `/simulator`.
- Requirement 16.1 (30 updates per second on a phone) is addressed by the ~540×960 detection size and the frame pairing in task 17.3; it is not checked by automated tests.
- Commits: Abel Mendez is the sole author. No `Co-authored-by:` trailers and no AI or tool attribution in commit messages. All code, comments, documents and commits are in English.

### Spec coverage

`node tools/spec-coverage.mjs` lists the criteria no task cites. Known on purpose:

- 19.6 (more than Block_Count hosts share a Marker_Block): accepted behaviour (assumption A19), the result of the assignment in 27.1, so no task builds or tests it separately.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "16.1"] },
    { "id": 2, "tasks": ["2.2", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.3", "3.2", "4.2"] },
    { "id": 4, "tasks": ["2.4", "3.3", "4.3"] },
    { "id": 5, "tasks": ["3.4", "4.4"] },
    { "id": 6, "tasks": ["4.5", "4.6", "4.7"] },
    { "id": 7, "tasks": ["4.8"] },
    { "id": 8, "tasks": ["4.9"] },
    { "id": 9, "tasks": ["5"] },
    { "id": 10, "tasks": ["6.1"] },
    { "id": 11, "tasks": ["6.2", "7.1"] },
    { "id": 12, "tasks": ["6.3", "7.2", "8.1"] },
    { "id": 13, "tasks": ["6.4", "7.3", "8.2"] },
    { "id": 14, "tasks": ["7.4", "8.3", "9.1"] },
    { "id": 15, "tasks": ["9.2", "9.3"] },
    { "id": 16, "tasks": ["9.4", "9.5"] },
    { "id": 17, "tasks": ["9.6", "10.1"] },
    { "id": 18, "tasks": ["10.2", "10.3"] },
    { "id": 19, "tasks": ["10.4"] },
    { "id": 20, "tasks": ["11"] },
    { "id": 21, "tasks": ["12.1", "12.2"] },
    { "id": 22, "tasks": ["12.3"] },
    { "id": 23, "tasks": ["12.4"] },
    { "id": 24, "tasks": ["12.5", "12.6"] },
    { "id": 25, "tasks": ["12.7"] },
    { "id": 26, "tasks": ["12.8"] },
    { "id": 27, "tasks": ["12.9", "13.1"] },
    { "id": 28, "tasks": ["13.2"] },
    { "id": 29, "tasks": ["13.3", "13.5"] },
    { "id": 30, "tasks": ["13.4", "13.6"] },
    { "id": 31, "tasks": ["13.7", "13.8", "13.10"] },
    { "id": 32, "tasks": ["13.9", "13.12"] },
    { "id": 33, "tasks": ["13.11", "13.13"] },
    { "id": 34, "tasks": ["14"] },
    { "id": 35, "tasks": ["15.1", "17.1"] },
    { "id": 36, "tasks": ["15.2", "15.3", "17.2"] },
    { "id": 37, "tasks": ["16.2"] },
    { "id": 38, "tasks": ["16.3", "16.4"] },
    { "id": 39, "tasks": ["17.3"] },
    { "id": 40, "tasks": ["17.4", "18.1", "19.1"] },
    { "id": 41, "tasks": ["18.2", "19.2"] },
    { "id": 42, "tasks": ["20.1"] },
    { "id": 43, "tasks": ["20.2"] },
    { "id": 44, "tasks": ["20.3"] },
    { "id": 45, "tasks": ["21.1"] },
    { "id": 46, "tasks": ["21.2"] },
    { "id": 47, "tasks": ["22"] },
    { "id": 48, "tasks": ["23.1", "23.4"] },
    { "id": 49, "tasks": ["23.2", "23.3"] },
    { "id": 50, "tasks": ["24"] },
    { "id": 51, "tasks": ["25.1", "25.2", "25.4"] },
    { "id": 52, "tasks": ["25.3", "25.5"] },
    { "id": 53, "tasks": ["25.6"] },
    { "id": 54, "tasks": ["26"] },
    { "id": 55, "tasks": ["27.1", "27.3"] },
    { "id": 56, "tasks": ["27.2"] },
    { "id": 57, "tasks": ["28"] },
    { "id": 58, "tasks": ["29.1", "29.2", "29.3", "29.5"] },
    { "id": 59, "tasks": ["29.4"] },
    { "id": 60, "tasks": ["30"] }
  ]
}
```
