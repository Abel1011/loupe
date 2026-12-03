# Design Document

## Overview

Loupe is a dependency-free template for "magic lens" apps. One big screen shows a shared scene; each phone, pointed at the screen through its camera, sees an app-specific layer glued to the screen in perspective and acts on it by touch. This design turns the 28 requirements into a concrete architecture built from plain JavaScript ES modules that run on Node 22+ and in Chrome, with no build step and no package dependencies.

The whole system is split along one line that the steering docs insist on: **pure, Node-runnable logic in `lib/core/`** versus **browser code grouped by role**. Everything an app touches is re-exported from the single public entry `lib/index.js`. The server is one file, `server.mjs`, that serves static files over plain HTTP and hosts a hand-written RFC 6455 WebSocket relay. Phones reach the laptop over a user-run HTTPS tunnel whose public URL is handed to the screen page and embedded in the join QR code. The one third-party file is the ES module build of `qrcode-generator` (MIT), vendored as `lib/vendor/qrcode.mjs`, checked into the repository, used unmodified and imported directly; it is not an npm dependency.

### Technology choices (all from the brief and steering, restated for traceability)

- **Runtime:** Node 22+ (built-in modules only) and Chrome (browser APIs only). No TypeScript, no bundler. The files in the repo are the files that run (Req 1.4, 1.5, 26.2).
- **Transport:** a WebSocket relay written by hand on `node:http` upgrade handling, following RFC 6455 (Req 3).
- **QR:** the ES module build of `qrcode-generator` (MIT), `lib/vendor/qrcode.mjs` from upstream tag `js2.0.4`, unmodified with its licence file beside it, imported by a thin library module at EC level M (Req 12). No hand-written encoder.
- **Vision:** a hand-written ArUco-style 4×4 marker detector and a hand-written least-squares homography solver (Req 10, 13, 14).
- **Phones:** no install. They load the lens page over the HTTPS tunnel (the camera needs a secure context); the laptop itself serves plain HTTP (Req 11.6, 13.1, 13.2).
- **Tests:** `node:test` only, run silently (Req 24). Property-based tests use a small seeded RNG written in `tests/` (no `fast-check`).

### Adjustments to provisional values from requirements

The requirements invited the design to revise provisional numbers where justified. The following are decided here and flagged explicitly:

1. **Homography accuracy on simulated frames (Req 14.6).** Two tolerances are used, both now pinned by the requirements. The exact-pairs guarantee of **≤ 0.5 px** is **kept** for synthetic exact point pairs (Req 14.5). For the *detector → solver* path on rasterised simulated frames (Req 14.6, 24.4) the bound is **≤ 1.0 px RMS** at the default scene scale, measured over the scene corners of the `Marker_Frame` mapped into the Detection_Picture. Tests assert 0.5 px only on exact pairs and 1.0 px RMS on rasterised input.
2. **Marker dictionary size and block count (Req 10.2, 10.7).** The frame geometry is fixed here: a full `Marker_Frame` uses **`MARKERS_PER_FRAME = 24`** markers (see §4.2), so a `Marker_Block` is 24 ids. The dictionary holds **≥ 120 codes** (Req 10.2), all satisfying the ≥ 4-bit rotation-aware distance rule in every rotation including self-rotations. `Block_Count = floor(DICTIONARY.length / MARKERS_PER_FRAME)`, so with 120 codes `Block_Count ≥ 5` whole blocks (Req 10.7). The dictionary is produced by a checked-in generator script (see §4.1, A17, Req 10.5/10.6).
3. **Gesture thresholds (Req 18.2, 18.3).** Tap = lift within **300 ms** and movement **< 10 CSS px**; drag starts at **≥ 10 CSS px**. These provisional values are **kept** (they match common touch UIs) and are exported as named constants so an app or test can read them.
4. **Simulator two-finger input (Req 22.6).** Fixed here: hold **Shift** to place a fixed second finger mirrored across the pointer (pinch distance follows the pointer); hold **Alt** to make the pointer orbit the centre (twist). Stated because the requirement left the modifier unspecified.
5. **Out-of-scene touch flag (Req 18.6).** Fixed here as a boolean field **`outside`** on every gesture event, with the (possibly out-of-range) scene coordinates still filled in. Kept as provisional, named concretely.
6. **Reconnect timers (Req 28, A14, A15, A16).** The host `Grace_Period` and the `Phone_Grace_Period` are both **30 s**. The `Reconnect_Backoff` starts at **500 ms**, doubles after each failed attempt, caps at **8 s**, never gives up, and resets to 500 ms after a success. A test-only option on the server and the clients (`graceMs`, `phoneGraceMs`, `backoffMin/backoffMax`) shortens these so the reconnect tests finish within 10 s (Req 24.15); production code uses the fixed values.
7. **Block count (Req 10.7, 19.6, A19).** `BLOCK_COUNT = floor(DICTIONARY.length / 24)`, at least 5; the user accepted five screens per server. The generator's seed 26 gives 197 codes (the largest table among seeds 1 to 60, which gave 111 to 197), so `BLOCK_COUNT = 8`: up to eight Live_Hosts per server get disjoint blocks, and a ninth shares a block with an earlier one.

## Architecture

### Process and page topology

```
                    laptop (npm start -> node server.mjs, plain HTTP :3000)
                    ┌───────────────────────────────────────────────┐
                    │  server.mjs                                     │
                    │   ├─ static file handler  (Req 2)               │
                    │   └─ WebSocket relay       (Req 3,4,5,6,7)       │
                    └───────────▲───────────────────────▲─────────────┘
         ws (same origin)       │                        │  wss (via tunnel)
                    ┌───────────┴─────────┐   ┌──────────┴────────────┐
   big display ---> │ Screen_Page (Host)  │   │ Lens_Page (Phone)     │ <--- phone camera
                    │  scene + markers + QR│   │ camera->detector->    │
                    │  draws Marker_Frame  │   │ homography->layer     │
                    └──────────────────────┘   └───────────────────────┘
                    ┌──────────────────────────────────────────────────┐
                    │ Simulator page: Screen_Page + Simulated_Camera     │
                    │ running the REAL Lens_Page code (Req 22)           │
                    └──────────────────────────────────────────────────┘

   user-run tunnel:  cloudflared tunnel --url http://localhost:3000
   -> screen opened as  /screen?...&public=https://<tunnel-host>
   -> QR encodes        https://<tunnel-host>/lens?room=<id>&app=<path>
```

Why a tunnel instead of HTTPS in the server: the phone camera requires a secure context (Req 13.1/13.2), but the brief forbids paid services and keys and wants zero install. The simplest free path is a user-run tunnel that terminates TLS; the server stays plain HTTP (Req 11.6). The screen page is told the public base through `?public=` (A3) and nothing in the server needs certificates.

### Module layout (Req 26, steering `structure.md`)

```
lib/
  index.js              # the ONLY public entry; re-exports everything apps use (Req 21.4, 26.1)
  core/                 # pure, Node-runnable, no browser globals (Req 26.2)
    protocol.js         # build/parse Room messages; channel tagging (Req 5, 7.5)
    contract.js         # App_Contract + Contract_Validator (Req 20)
    markers/
      bits.js           # MARKER_BITS, MIN_DISTANCE, rotate4x4, hamming, bitsToGrid, gridToBits (Req 10.3/10.4)
      dictionary.js     # generated, checked-in Marker_Dictionary (>=120); re-exports the bits.js helpers (Req 10)
      frame.js          # buildMarkerFrame, corner coords, block allocation (Req 9, 19)
      detector.js       # find markers + read id/rotation/corners (Req 10.8/10.9, 13.5)
    geometry/
      homography.js     # solve, map, unmap, degeneracy test (Req 14)
    gestures.js         # pure gesture reducer over touch sequences + H (Req 18)
    tracking.js         # corner pairing, isTrackingLost, frame pairing, layer mesh (Req 14.2,15,16.2,17,19)
    sim/
      render-frame.js   # pure marker-scene and perspective frame renderer (Req 22.7, 24.4)
    url.js              # buildJoinUrl, public-param validation (Req 11)
    layout.js           # fitScene scale/offset math (Req 8.2)
    ws/
      handshake.js      # Sec-WebSocket-Accept, upgrade validation (Req 3.1/3.2)
      framing.js        # encode/decode frames, fragments, lengths (Req 3.3/4/8)
    staticfiles.js      # resolveStaticPath containment + content-type (Req 2)
    reconnect.js        # pure Reconnect_Backoff schedule + room-client state machine (Req 28, A15)
  vendor/
    qrcode.mjs          # vendored qrcode-generator js/dist/qrcode.mjs at tag js2.0.4 (MIT), unmodified ES module (Req 12.1)
    qrcode.LICENSE      # MIT licence (root LICENSE at the same tag), kept beside it (Req 12.2, 26.5)
    qrcode.sha256       # recorded SHA-256 of both vendored files, checked by a test (Req 24.17)
  screen/
    screen-page.js      # Host page controller (Req 8, 9, 11, 28)
    join-qr.js          # imports ../vendor/qrcode.mjs; encode Join_URL at level M, render, URL-text fallback (Req 12.4-12.6)
  lens/
    lens-page.js        # camera loop, tracking state, draw, reconnect UI (Req 13,15,16,17,28)
    camera.js           # getUserMedia + Detection_Picture downscale (Req 13.4)
    gesture-input.js    # DOM touch -> core gesture reducer (Req 18)
  network/
    room-client.js      # browser WebSocket wrapper, channel filter, auto-reconnect (Req 5, 15, 8, 28)
  ui/
    audio.js            # starts muted (Req 23.3)
    app-loader.js       # ?app import + validateApp + error panel (Req 20.7, 21)
  sim/
    simulated-camera.js # browser Simulated_Camera (Req 22)
    frame-generator.js  # thin re-export of core/sim/render-frame.js (Req 22.7)
    simulator-page.js   # side-by-side screen iframe + simulated phone (Req 22)
screen.html, lens.html, simulator.html   # served at /screen, /lens, /simulator
server.mjs              # static + relay wiring (Req 1,2,3,4,6,7,27,28)
tools/
  generate-dictionary.mjs  # seeded greedy search over all 65536 4x4 codes -> dictionary.js table (Req 10.5/10.6, A17)
tests/
  rng.js                # small seeded PRNG + generators for PBT
  *.test.js             # node:test suites (Req 24)
  apps/*.js             # minimal Test_Apps (Req 24.5)
  browser.html          # Browser_Test_Page, ?auto runs silently (Req 25)
package.json            # "start": "node server.mjs", "test": "node --test \"tests/**/*.test.js\"" (A13)
.gitattributes          # lib/vendor/** -text, so Git never rewrites the vendored bytes
```

`lib/core/` imports nothing from `lib/screen|lens|network|ui|sim`. Browser modules may import core. `lib/index.js` imports from both sides and is the only path apps are allowed to use.

## Components and Interfaces

### 1. Server: static files (Req 2)

`server.mjs` handles GET with `core/staticfiles.js`:

```js
// lib/core/staticfiles.js
// Pure decision: no fs here; the server performs the read.
export function resolveStaticPath(urlPath, rootDir) {
  // returns { status: 200, filePath, contentType } | { status: 404 } | { status: 403 }
}
export function contentTypeFor(ext) { /* .js/.mjs -> 'text/javascript', etc. (Req 2.4) */ }
```

Containment rule (Req 2.3): decode the URL path, resolve it against `rootDir`, and compare the *normalised absolute* result against `rootDir` with a path-separator-aware prefix check so that `..` escapes and absolute paths both yield `403`. The server reads the file only for a `200` decision.

### 2. Server: WebSocket relay (Req 3, 4, 5, 6, 7)

The relay lives in `server.mjs` and uses three core modules so the logic is unit-testable without a socket:

```js
// lib/core/ws/handshake.js
export function computeAcceptValue(secWebSocketKey) { /* base64(sha1(key + RFC6455_GUID)) */ }
export function readUpgrade(headers) { // { ok:true, accept } | { ok:false, status:400 }
}

// lib/core/ws/framing.js
export function decodeFrames(buffer) { // -> { frames:[{opcode,payload,fin,masked}], rest }
}
export function encodeServerText(str) { /* unmasked, 7/16/64-bit length (Req 3.8) */ }
export function encodeClose(code) {}
export function encodePong(payload) {}
```

Connection rules in the relay:

- Upgrade with no valid `Sec-WebSocket-Key` → `400` and close (Req 3.2).
- Client frame not masked → close `1002` (Req 3.7). Ping → pong echo (Req 3.5). Close → close echo (Req 3.6). Fragments reassembled before processing (Req 3.4).

Rooms are kept in an in-memory map keyed by `Room_Id`:

```js
// relay state (inside server.mjs)
class Room {
  host = null;            // the live Host connection, or null while Host_Gone (Req 4.1/4.2)
  phones = new Map();     // phoneId -> { conn | null, token, graceTimer | null } (Req 4.3, 4.8, 4.12, A16)
  tokens = new Map();     // resume token -> phoneId, valid only in this room (Req 28.16-28.18)
  retained = new Map();   // key -> last retained message (Req 6)
  screenNumber = null;    // assigned on first host; reserved while Live_Host (Req 27)
  state = 'live';         // 'live' | 'host-gone' (Req 4.9)
  graceTimer = null;      // Grace_Period timer handle while host-gone (A14)
}
const rooms = new Map();        // roomId -> Room, strictly isolated (Req 4.10)
const usedNumbers = new Set();  // Screen_Numbers held by Live_Hosts, server-wide (Req 27.1)
```

Routing (Req 4.5–4.9) is message-type driven using `core/protocol.js`; the relay never inspects app payload bodies beyond the envelope (Req 4.11). Retained delivery to a fresh or rejoining phone happens before any other room message (Req 6.3/6.6).

**Screen_Number assignment (Req 27, 19.3–19.5, A7).** When a connection first hosts a room, the relay picks `screenNumber` as the lowest non-negative integer not in `usedNumbers`, adds it to `usedNumbers`, reserves it on the room, and sends it to the host in a library message (`screen` envelope, see §3) on the reserved `loupe` channel. The `Marker_Block` index the host must draw is `screenNumber mod Block_Count`, computed on the screen page. Every phone that joins or rejoins is sent the room host's `screenNumber` the same way (Req 27.3). The number is never derived from app data and is carried only in library protocol messages (Req 27.6). This replaces the earlier random block choice.

**Room lifecycle and Grace_Period (Req 4.9, 6.4–6.6, 27.4/27.5, 28.5–28.7, A14).** The relay runs this state machine per room:

1. `live` → host connection open. On a duplicate host request the relay rejects it, naming the room (Req 4.2); on a reconnecting host that another connection already holds, the same error ends that client's reconnect (Req 28.15).
2. On host close the room enters `host-gone`: the relay starts a 30 s `Grace_Period` timer, keeps the retained store and the reserved `screenNumber` (Req 4.9, 6.4, 27.4), and sends every phone a `host-left` announcement (Req 4.9).
3. If a connection hosts the same room while `host-gone`, the relay re-attaches it as host with the **same** `screenNumber` the room held (Req 28.5), cancels the grace timer, returns to `live`, resends all retained messages to the host (Req 6.6), and sends every phone a `host-back` announcement (Req 28.6).
4. If the grace timer fires first, the relay deletes the retained store (Req 6.5), releases `screenNumber` from `usedNumbers` for reuse (Req 27.5), sends every phone a `room-closed` announcement (Req 28.7), and removes the room.

**Phone resume (Req 4.3, 4.4, 4.8, 4.12, 4.13, 28.16–28.19, A16).** Each phone runs a small lifecycle inside its room:

1. **New join** (`join` with no token, or a token that is unknown, expired or from another room): the relay picks a fresh phone id, creates a token with `crypto.randomUUID()` (from `node:crypto`), stores it in `room.tokens`, sends the phone `welcome {phoneId, token}`, the Screen_Number and the retained messages, and sends the host `joined {phoneId}` (Req 4.3, 4.4, 28.17).
2. **Drop:** when the phone connection closes, the relay sets the entry's `conn` to `null` and starts a 30 s `Phone_Grace_Period` timer. The host is told nothing (Req 4.8). Host messages addressed to that phone id are discarded while it is reserved (Req 4.13); `to-all` skips it.
3. **Resume within grace** (`join` with a valid token for this room whose phone id is reserved): the relay re-attaches the new connection to the same phone id, cancels the timer, keeps the token, and sends `welcome {phoneId, token, resumed: true}`, the Screen_Number and the retained messages. The host is told nothing (Req 28.16).
4. **Expiry:** when the timer fires, the relay deletes the entry and its token and sends the host `left {phoneId}` (Req 4.12).

Tokens are never written to the log and are valid only in the room that issued them (Req 28.18). When a room is removed after host grace expiry, all its tokens go with it.

Validation (Req 7): every inbound message is parsed by `core/protocol.js`. Oversize (> 64 KB, `Message_Limit`) → reject with a limit error (Req 7.2); invalid JSON or a missing protocol field → discard + named error (Req 7.3); an app message before host/join → discard + error (Req 7.4).

### 3. Core protocol (Req 5, 7.5)

One module builds and parses every envelope so the relay, screen and lens share exactly one wire format.

```js
// lib/core/protocol.js
export const MESSAGE_LIMIT = 64 * 1024;

// envelope types (the "t" field is the required protocol field)
//  host         {t:'host', room}
//  join         {t:'join', room, token?}     // token present when resuming (Req 28.4)
//  welcome      {t:'welcome', phoneId, token, resumed?:true, hostGone?:true}   // relay -> phone; hostGone when the room is in Host_Gone
//  joined       {t:'joined', phoneId}        // relay -> host
//  left         {t:'left', phoneId}          // relay -> host
//  host-left    {t:'host-left'}              // relay -> phones (host-gone entered, Req 4.9)
//  host-back    {t:'host-back'}              // relay -> phones (host rejoined in grace, Req 28.6)
//  room-closed  {t:'room-closed'}            // relay -> phones (grace expired, Req 28.7)
//  screen       {t:'screen', number}         // relay -> host & phones, library channel 'loupe' (Req 27)
//  to-phone     {t:'to', phoneId, channel, body}
//  to-all       {t:'all', channel, body, retain?:key}
//  to-host      {t:'up', channel, body}      // phone -> host (relay adds from:phoneId)
//  error        {t:'error', reason}

// The 'screen' envelope is a library message on the reserved LIBRARY_CHANNEL ('loupe');
// apps never see it and may not use that channel id (Req 20.2, 27.6).

export function build(msg) { /* -> JSON string, throws if too large */ }
export function parse(text) { /* -> {ok,msg} | {ok:false, reason} */ }
export function channelOf(msg) {}
export function acceptForApp(msg, appChannel) { // Req 5.2
  return msg.channel === appChannel;
}
```

### 4. Markers

#### 4.1 Dictionary (Req 10)

```js
// lib/core/markers/bits.js  (hand-written; imported by the generator and by dictionary.js)
export const MARKER_BITS = 16;            // 4x4
export const MIN_DISTANCE = 4;            // Req 10.3/10.4
export function rotate4x4(code, quarterTurns) {}          // rotate the 4x4 grid
export function hamming(a, b) {}
export function bitsToGrid(code) {} export function gridToBits(grid) {}

// lib/core/markers/dictionary.js  (generated in full by tools/generate-dictionary.mjs)
export const DICTIONARY = Object.freeze([ /* >= 120 uint16 hex literals */ ]);  // §Adjustment 2, Req 10.2
export { MARKER_BITS, MIN_DISTANCE, rotate4x4, hamming, bitsToGrid, gridToBits } from './bits.js';
```

The dictionary is a fixed array of 16-bit codes checked into the library (Req 10.1); the library never regenerates it at run time (A17). It is produced once by the checked-in generator script `tools/generate-dictionary.mjs`:

- The script walks all `65536` possible 4×4 codes in an order shuffled by the seeded RNG in `tests/rng.js` (fixed seed), and runs a **greedy accept**: it keeps a candidate only if, against every already-kept code, the Hamming distance is ≥ `MIN_DISTANCE` in all four rotations, and it discards any code whose distance to one of its own three non-zero rotations is < `MIN_DISTANCE` (so self-rotations stay separable too) (Req 10.3, 10.4, A17).
- It emits the resulting array in the exact source form of `dictionary.js`, yielding **≥ 120 codes** (Req 10.2).
- Running the script with the fixed seed reproduces the checked-in table byte-for-byte; a Node test regenerates and compares against the shipped `DICTIONARY` (Req 10.5, 10.6, 24.10).

The shipped array is the source of truth at run time; the distance guarantees over the whole checked-in table (every pair ≥ 4 bits in all four rotations; every code ≥ 4 bits from each of its own rotations; size ≥ 120) are also asserted directly by a property test (Req 24.9).

#### 4.2 Frame and blocks (Req 9, 19)

```js
// lib/core/markers/frame.js
export const MARKERS_PER_FRAME = 24;      // §Adjustment 2: 7 top + 7 bottom + 5 each side
export const BLOCK_COUNT = Math.floor(DICTIONARY.length / MARKERS_PER_FRAME); // whole blocks (Req 10.7)
export function blockIndexForScreen(screenNumber) { return screenNumber % BLOCK_COUNT; } // Req 9.5,19.5,A7
export function blockRange(blockIndex) {   // disjoint [start,end) into DICTIONARY (Req 9.5,19.3)
  const start = blockIndex * MARKERS_PER_FRAME;
  return { start, end: start + MARKERS_PER_FRAME };
}
export function buildMarkerFrame(sceneW, sceneH, blockIndex) {
  // -> [{ id, corners:[{x,y}x4] in Scene_Coordinates }]  (Req 9.1,9.3,9.4)
}
```

Markers are laid along all four sides on a white quiet zone with a black border around the 4×4 grid (Req 9.2). The screen draws the frame above the app scene (Req 9.6). The block is **not** chosen at random: the screen waits for its `Screen_Number` from the relay and draws the block at index `Screen_Number mod BLOCK_COUNT` (Req 9.5, 19.5, A7). With `DICTIONARY.length ≥ 120` and `MARKERS_PER_FRAME = 24`, `BLOCK_COUNT ≥ 5`, so up to 5 Live_Hosts get disjoint blocks (Req 19.4).

#### 4.3 Detector (Req 10.8/10.9, 13.5)

```js
// lib/core/markers/detector.js
export function detectMarkers(gray, width, height, allowedIds /* Set | null */) {
  // -> [{ id, rotation, corners:[{x,y}x4] in picture coords }]  (Req 13.5)
}
export function readMarkerCode(sampledGrid /* 4x4 bits */) {
  // -> { id, rotation } | null   (Req 10.8 match in a rotation; 10.9 discard non-match)
}
```

Pipeline: adaptive threshold → contour/quad finding → perspective-unwarp each quad to a 6×6 sample (4×4 payload + border) → read bits → `readMarkerCode` matches against the dictionary allowing up to `(MIN_DISTANCE-1)/2 = 1` bit of correction. `allowedIds` lets the lens restrict to its joined block (Req 13.6, 19.1).

### 5. Geometry: homography (Req 14)

```js
// lib/core/geometry/homography.js
export function solveHomography(pairs /* [{from:{x,y}, to:{x,y}}] >=4 */) {
  // DLT + least squares; -> { ok:true, H } | { ok:false, reason:'degenerate' } (Req 14.1,14.3)
}
export function mapPoint(H, p) {}     // Req 14.4
export function unmapPoint(H, p) {}   // inverse (Req 14.4)
export function isDegenerate(pairs) {} // collinear/coincident guard (Req 14.3)
```

`solveHomography` builds the 2n×9 DLT matrix, solves by normal equations / SVD-free Jacobi eigenvector of AᵀA (hand-written, no deps), and normalises. For exact pairs from a known H it recovers H so that every input maps within **0.5 px** (Req 14.5). On the detector → solver path over rasterised `Simulated_Camera` frames (with or without partial occlusion) it maps the `Marker_Frame` scene corners to within **1.0 px RMS** of their rendered positions in the Detection_Picture (Req 14.6).

### 6. Gestures (Req 18)

```js
// lib/core/gestures.js
export const TAP_MAX_MS = 300, TAP_MAX_PX = 10;   // §Adjustment 3
// Pure reducer: fold a sequence of touch samples into gesture events.
export function createGestureReducer(H, sceneW, sceneH) {
  return { push(sample), events(), setHomography(H), setActive(bool) };  // samples carry {id, x, y, t} in CSS px
}
export function toScene(H, cssPoint, sceneW, sceneH) {
  const p = unmapPoint(H, cssPoint);
  return { x: p.x, y: p.y, outside: p.x<0||p.y<0||p.x>sceneW||p.y>sceneH };  // Req 18.6
}
// Events (all positions in Scene_Coordinates, each with `outside`):
//  tap {x,y,outside}
//  dragstart/dragmove/dragend {x,y,outside}
//  pinch {scale, cx, cy, outside}        // Req 18.4
//  twist {rotation /*rad*/, cx, cy, outside}  // Req 18.5
```

Coordinate spaces: the solver's `H` maps Scene_Coordinates to Detection_Picture pixels. The lens composes `H` with the Detection_Picture→canvas CSS-pixel scale (and the inverse for touches) before passing it to the reducer or the layer mesh, so touches and drawing use the same transform.

The reducer is pure and Node-runnable (Req 18.7); the browser side (`lib/lens/gesture-input.js`) only feeds it DOM `TouchEvent` data. While `Tracking_Lost`, `Reconnecting` or Host_Gone holds, the lens calls `setActive(false)`: samples are ignored, open gestures are dropped and no events are produced (Req 17.3, 28.8, 28.9).

### 7. QR: vendored module and join wrapper (Req 12)

There is **no hand-written QR encoder and no test-side QR reader**. The join code is produced by the ES module build of `qrcode-generator` (MIT), stored as a single unmodified file `lib/vendor/qrcode.mjs` with its licence `lib/vendor/qrcode.LICENSE` beside it (Req 12.1, 12.2, 26.5). It is not an npm dependency; `package.json` lists no dependencies and no devDependencies (Req 12.3, 1.4).

**Source.** The vendored file is `js/dist/qrcode.mjs` from the upstream repository `kazuhikoarase/qrcode-generator` at tag `js2.0.4`, the newest release tag that ships it. The licence is the root `LICENSE` at the same tag. Both are saved byte for byte; their SHA-256 values are computed at vendoring time and recorded in `lib/vendor/qrcode.sha256`, and a test checks the files against those values (Req 24.17). `.gitattributes` marks `lib/vendor/** -text` so Git never rewrites line endings.

**Loading.** The file is a real ES module: it defines its helpers as module-scoped constants and ends with `export default qrcode` (plus named `qrcode` and `stringToBytes` exports). Importing it touches no globals and starts no work, so the library imports it directly:

- `lib/screen/join-qr.js` has `import qrcode from '../vendor/qrcode.mjs';`. No `<script>` tag, no global and no `node:vm` loading anywhere.
- `lib/index.js` re-exports the wrapper, and Node tests import it normally.
- The lens page code does not import `join-qr.js`. An app that imports `lib/index.js` on the phone loads the QR module too; that costs one ~52 KB module fetch and has no side effects.

A thin library module wraps the factory and is the only code that calls it:

```js
// lib/screen/join-qr.js
import qrcode from '../vendor/qrcode.mjs';
// Encode at EC level M and let the QR module pick the version (type number 0, A12, Req 12.4).
// qrFactory defaults to the vendored module; tests may pass a throwing factory to check the fallback.
export function buildJoinQr(joinUrl, qrFactory = qrcode) {
  try {
    const qr = qrFactory(0, 'M');
    qr.addData(joinUrl);          // byte mode (default for a URL string)
    qr.make();
    return { ok: true, moduleCount: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) };
  } catch (error) {
    return { ok: false, error };
  }
}
// Draw the modules on a canvas created through container.ownerDocument, with a 4-module
// quiet zone, and always show the Join_URL as text (Req 11.7, 12.5). On failure show the
// Join_URL text with "QR code could not be built" (Req 12.6).
export function renderJoinQr(container, joinUrl, qrFactory = qrcode) {}
```

The screen page calls `renderJoinQr(container, joinUrl)`. The vendored file is used exactly as published; only `join-qr.js` imports it, so updating the vendored version touches one file plus its recorded hashes.

### 8. URL building (Req 11)

```js
// lib/core/url.js
export function buildJoinUrl({ ownOrigin, publicParam, roomId, appPath }) {
  // valid https public -> base on it; absent -> ownOrigin; invalid https -> ownOrigin + error
  // -> { url, error? }   query carries room + app (Req 11.2)
}
export function isValidHttpsUrl(s) {}
```

### 9. Layout (Req 8.2)

```js
// lib/core/layout.js
export function fitScene(sceneW, sceneH, displayW, displayH) {
  // -> { scale, offsetX, offsetY } letterboxed, aspect preserved, centred
}
```

### 10. App contract (Req 20, 21)

```js
// lib/core/contract.js
export const DEFAULT_SCENE = { width: 1920, height: 1080 };  // A6, Req 20.5
export function validateApp(mod) {
  // mod.default must be { id, screen:{setup,draw, onMessage?, onJoin?, onLeave?},
  //                       lens:{setup,draw, onTap?,onDrag?,onPinch?,onTwist?, onMessage?},
  //                       scene?:{width,height}, meta? }
  // -> normalized app (scene defaulted) | throws Error listing every failed property (Req 20.6)
}
export const LIBRARY_CHANNEL = 'loupe';  // reserved for library messages (Marker_Block); apps may not use it as id
```

Both pages import the app module by URL (A4, Req 21.1), call `validateApp`, and on failure show the message and start no app code (Req 20.7, 21.2). The validator uses no browser globals (Req 20.8). Importing an app has no side effects; the library only calls contract functions (Req 21.3).

### 11. Screen page (Host) (Req 8, 9, 11, 28)

`lib/screen/screen-page.js`:
- validates the app, runs `screen.setup` once, then `screen.draw` once per `requestAnimationFrame` (Req 8.1), scaling via `fitScene` (Req 8.2);
- generates a random `Room_Id` (A2) and hosts the room through `room-client.js`;
- waits for the `Screen_Number` from the relay (library `screen` message), then draws the `Marker_Frame` at block index `blockIndexForScreen(screenNumber)` above the scene (Req 9.1/9.5/9.6). No random block is chosen;
- builds the `Join_URL` with `buildJoinUrl` and renders the QR via `renderJoinQr` (which imports the vendored `qrcode.mjs`, §7) plus the URL text; on a QR error it shows the URL text with the error message (Req 11.1/11.2/11.7, 12.4–12.6);
- hands the app `sendToPhone`, `sendToAll`, `sendRetained(key, body)` (Req 8.5) and routes phone messages / join / leave to the app's handlers (Req 8.3/8.4);
- while `Reconnecting`, keeps drawing the scene and the `Marker_Frame` and shows a "reconnecting" message (Req 28.12); on reconnect it re-hosts the same `Room_Id` (Req 28.3), keeps its reserved `Screen_Number` so the same block is drawn (Req 28.5), replays retained messages received on the app channel to the app (Req 28.14), and resets the backoff (Req 28.13). If the relay rejects the re-host because another connection already hosts the room, it stops reconnecting and shows an error naming the `Room_Id` (Req 28.15).

### 12. Lens page (Phone) (Req 13, 15, 16, 17, 19, 23)

`lib/lens/lens-page.js` main loop:

```
each animation frame:
  frame = camera.grab()                    // Detection_Picture ~540x960 (Req 13.4)
  markers = detectMarkers(frame.gray, w, h, joinedBlockIds)   // Req 13.5/13.6/19.1
  if markers give >= minPairs:
     H = solveHomography(markerCornerPairs) // Req 14.2
     Hc = scale(picture->canvas CSS px) * H  // §6 coordinate spaces
     draw frame; app.lens.draw(offscreen scene ctx); warp with layerMesh(Hc)  // Req 15.2/15.3 SAME frame
     // 2D canvas transforms are affine only, so the layer is warped per triangle
     feed gesture reducer                    // Req 18
  else:
     trackingLost -> show live frame + "point at the screen"; skip app draw; no touches (Req 17)
```

Key invariant (Req 15.3, 16.2, Property 18): the layer is always drawn over the *same* camera frame whose markers produced the homography in use; if detection lags, the last analysed frame and its layer are held together (Req 16.2). Before the `Screen_Number` arrives the lens has no block and stays `Tracking_Lost` (Req 19.2). Camera frames never leave the phone (Req 23.1): `network/room-client.js` exposes only message sends, no frame API. The lens page code never builds a QR code and does not import `join-qr.js` itself (§7).

Phone resume (Req 28.4, 28.16, 28.19, 28.20): the lens keeps the `token` from `welcome` in memory only. On reconnect it sends `join {room, token}`. If the welcome says `resumed: true`, the lens keeps its phone id and the app's lens state and does not call `lens.setup` again; otherwise it records the new phone id and carries on with the same app instance.

The lens reacts to the room lifecycle messages (Req 28.8–28.11): while its own link is `Reconnecting` it shows a "reconnecting" message and delivers no touch events (Req 28.8); on `host-left` it enters the host-gone view and shows "screen disconnected, waiting" and delivers no touch events (Req 28.9); on `host-back` it hides that message and resumes touch delivery, tracking the same `Marker_Block` again because the relay preserved the `Screen_Number` (Req 28.10); on `room-closed` it stops reconnecting and asks the player to scan the join QR code again (Req 28.11). After any reconnect it replays retained app-channel messages to the app (Req 28.14).

#### Full-resolution picture and tracking filter (Req 13.4, 15.6–15.8)

`createCameraSource` copies each video frame once into a full-resolution picture canvas (the camera is asked for 1920×1080), then reduces that same canvas to the Detection_Picture (longer side 960 px) and reads its gray levels. The lens shows the full picture. The solver's homography maps scene → Detection_Picture; `scaleHomography(H, detW, detH, picW, picH)` multiplies it by the size ratio to map scene → full picture, and the CSS cover transform follows. The layer is therefore drawn on the frame it was computed from, at camera sharpness.

`lib/core/smoothing.js` holds a One-Euro filter (Casiez, Roussel and Vogel, 2012). `createHomographyFilter` projects the four scene corners through the new homography, filters each of the 8 Detection_Picture coordinates, and solves the homography again from the filtered corners. Defaults: `minCutoff` 1.5 Hz, `beta` 0.1 per px/s, `dCutoff` 1 Hz. The steady-motion lag is at most 1/(2π·beta) ≈ 1.6 px. The filter restarts when tracking is lost or after a 500 ms gap. Filtering happens in Detection_Picture pixels, so the tuning does not depend on the camera resolution. The simulator's frames are already Detection_Picture size, so its scale factor is 1.

#### Mounting in frameworks (Req 29)

`startScreen`, `startLens` and `startSimulator` take `{ root, app, relay, ... }` and resolve to a handle with `ok` and `stop()`. A `createMount(root)` helper (`lib/ui/mount.js`) records every element added to root, every listener, every root data attribute and style change, and every cleanup (animation frame, room client, gesture listeners, camera tracks, ResizeObserver); `stop()` undoes them in reverse and is idempotent. `app` may be a module, the app object or a path. `startLens` opens the camera itself when no `frameSource` is given. `relay` names the relay server; `roomUrl(location, relay)` turns http(s) into ws(s) and adds `/ws` to a bare origin. `startScreen` takes `publicUrl` and `lensPath` so the join link can point to a framework's own lens page; the `app` parameter is left out when the app was passed as a module. The standalone pages call the same functions with `document.body`. `package.json` exports `.`, `./loupe.css` and `./server`.

#### Real-phone fixes (Req 3.9, 13.7–13.9, 14.7, 15.7, 15.9, 15.10, 17.5, 28.21)

- **Detector** (`detectMarkers`): fine pass with a threshold window of about min(w, h)/10 (radius min/20) and offset 7; markers are read when the median quiet-zone gray minus the median border gray is at least 15, and edges are refined at a contrast of 8. A coarse pass on the picture reduced 4 times, with a window of about min/2 of that picture, finds markers too large for the fine window; their corners are refined twice on the full picture, and they are kept only when refinement succeeds and the fine pass did not already find that id.
- **Outliers** (`lib/core/geometry/robust.js`, `solveMarkerHomography`): solve with all markers, then drop the marker whose largest corner error is the largest multiple of max(2.5 px, 0.06 × its side), while that multiple is over 1, up to 3 times, keeping at least one marker. One Gauss-Newton step on the reprojection error (8 unknowns, normalised coordinates) follows, kept only when it lowers the error. The result carries `ref`, the centroid of the used markers in scene coordinates, which tells the lens which side of the camera is in front.
- **Hold** (`createTrackingHold`): a frame without markers reuses the last homography for up to 600 ms; tracking (and so the gesture reducer) stays active meanwhile.
- **Smoothing**: the One-Euro filters run on the scene points seen by 4 fixed image points (25% and 75% of the Detection_Picture width and height), one 2D filter per point with a shared cutoff, and the speed is converted to picture pixels with the local scale, so beta keeps its meaning in pixels per second. The homography is solved again from those 4 pairs.
- **Layer**: `layerRegion` picks the scene region the view shows and a resolution k (layer pixels per scene unit) of at least the largest magnification times dpr, capped at 2048 px along the longer side. The app draws into that region; `adaptiveLayerMesh` covers the scene with 8 cells along its longer side, splits a cell while its error (edge midpoints and centroids of its triangles) is over 0.4 CSS px, up to depth 3, skips cells whose image misses the view, and drops cells with a corner behind the camera (`homogeneousW` sign differs from `ref`'s).
- **Frames**: `createCameraSource` counts frames presented by `requestVideoFrameCallback` and `grab()` returns null until a new one arrives, so each camera frame is analysed once; without the callback it watches `currentTime`. The frame carries the callback's time for the filter.
- **Keep-alive**: the server pings every connection every 25 s (`pingMs`, test-only shorter) and drops a connection that sent nothing since the previous ping; the usual grace period follows.
- **Outbox**: `sendToHost` queues messages (up to 200) while the phone is not connected or the screen is gone, and sends them in order after `welcome` or `host-back`. A `welcome` with `hostGone: true` puts the phone straight into host-gone, so a phone that resumes while the screen is away keeps its queue until `host-back`.
- **Touch timing**: `attachGestures` takes `isActive()` and asks it on every pointer event, so a touch counts as soon as tracking and the room allow it, not at the next drawn frame.

### 13. Network client and reconnect state machine (Req 5, 8, 15, 28)

`lib/network/room-client.js` wraps the browser `WebSocket`, tags outgoing app messages with the app channel (Req 5.1) and drops inbound messages whose channel differs (Req 5.2 via `acceptForApp`). It surfaces `hostRoom`, `joinRoom`, `send*`, and events for `joined`/`left`/`host-left`/`host-back`/`room-closed`/`screen`. It owns automatic reconnect for both roles, using the pure schedule in `lib/core/reconnect.js`:

```js
// lib/core/reconnect.js  (pure, Node-runnable)
export const GRACE_MS = 30_000;            // A14, Req 28 grace period
export const BACKOFF_MIN_MS = 500;         // A15 first wait
export const BACKOFF_MAX_MS = 8_000;       // A15 cap
// Backoff schedule: start at min, double after each FAILED attempt, cap at max,
// never give up, reset to min after a SUCCESS.
export function createBackoff({ min = BACKOFF_MIN_MS, max = BACKOFF_MAX_MS } = {}) {
  return { nextDelay(), onSuccess(), onFailure() };  // nextDelay = min, min*2, ..., capped at max
}
// Client connection state machine (role = 'host' | 'phone'):
//   connected --link drop (A18: ws close/error)--> reconnecting
//   reconnecting --attempt fails--> reconnecting (wait createBackoff.nextDelay())
//   reconnecting --attempt succeeds--> rehosting/rejoining (reset backoff, Req 28.13)
//   rehosting --accepted--> connected (host keeps Screen_Number, Req 28.5)
//   rehosting --rejected 'host-conflict'--> stopped (Req 28.15)
//   rejoining (sends join with the stored token) --welcome resumed--> connected (same phone id, A16)
//   rejoining --welcome new id--> connected (grace expired or token unknown; new phone id)
//   any --room-closed--> stopped (Req 28.11)
//   phone: connected --host-left--> host-gone --host-back--> connected
export function createRoomClientState({ role, roomId }) {
  /* -> { state, on(event) -> actions ('open-socket' after a wait, 'send-host', 'send-join', 'show', 'stop'),
          touchesAllowed() }  false while reconnecting, host-gone or stopped; the caller supplies time */
}
```

On a dropped link (detected via the WebSocket `close`/`error` event, A18) the client enters `Reconnecting` and retries following the backoff, never giving up until the page closes (Req 28.1, 28.2). On a successful attempt it re-hosts (Req 28.3) or re-joins (Req 28.4) the same `Room_Id` and resets the backoff (Req 28.13). A phone that rejoins within its Phone_Grace_Period presents its token and gets the same phone id back, and the host sees nothing; after the Phone_Grace_Period it gets a new id and the host sees a leave for the old id (at expiry) and a join for the new id (A16). The grace periods, first wait and cap are overridable through a test-only option (`graceMs` and `phoneGraceMs` on the server, `backoffMin`/`backoffMax` on the client) so reconnect tests finish within 10 s (Req 24.15); the reconnect schedule logic is pure and unit-testable without sockets (Req 28, A15).

### 14. Simulator (Req 22)

`lib/sim/simulated-camera.js` renders the real screen scene + markers through a chosen perspective homography (Req 22.2), optionally occludes a region (Req 22.4), and produces frames for the real lens code (Req 22.5). Mouse drives the perspective (Req 22.3); mouse→touch mapping adds the modifier-key second finger (§Adjustment 4, Req 22.6). The pure Node frame generator used by tests:

```js
// lib/sim/frame-generator.js  (re-exports a core-pure renderer)
export function renderFrame({ scenePixels, sceneW, sceneH, H, width, height, occlusion? }) {
  // -> { gray, width, height }  deterministic; feeds detectMarkers (Req 22.7, 24.4)
}
```

### 15. Audio (Req 23.3)

`lib/ui/audio.js` starts every page muted; sound is opt-in only.

## Data Models

```js
// Marker (scene space, from frame.js)
{ id: number, corners: [{x,y},{x,y},{x,y},{x,y}] }        // clockwise from top-left

// DetectedMarker (picture space, from detector.js)
{ id: number, rotation: 0|1|2|3, corners: [{x,y}x4] }

// Homography
{ H: [h00,h01,h02, h10,h11,h12, h20,h21,h22] }            // row-major 3x3, h22 ~ 1

// PointPair (solver input)
{ from: {x,y} /* scene */, to: {x,y} /* picture */ }

// GestureEvent (scene space)
{ type:'tap'|'dragstart'|'dragmove'|'dragend'|'pinch'|'twist',
  x?, y?, cx?, cy?, scale?, rotation?, outside: boolean }

// Room protocol envelope: see §3 (the `t` field is required)

// Normalized App (from validateApp)
{ id:string, scene:{width,height}, screen:{...}, lens:{...}, meta? }

// Screen number (library metadata, channel 'loupe')
{ number: number /* >=0, Screen_Number; block = number % BLOCK_COUNT */ }

// Backoff state (lib/core/reconnect.js): delays min, min*2, ... capped at max; reset on success
```

The QR code is produced by the vendored `qrcode-generator` object (its own `QRCode` shape); the library does not define a QR data model of its own.

## Error Handling

| Condition | Component | Response | Req |
|---|---|---|---|
| Path escapes project root | staticfiles | `403`, no body | 2.3 |
| No such file | staticfiles | `404` | 2.2 |
| Bad `Sec-WebSocket-Key` | relay handshake | `400`, close | 3.2 |
| Unmasked client frame | relay framing | close `1002` | 3.7 |
| Duplicate host | relay | error naming the room | 4.2 |
| Message > 64 KB | relay | reject + limit error | 7.2 |
| Invalid JSON / missing field | relay | discard + named error | 7.3 |
| App message before host/join | relay | discard + error | 7.4 |
| Wrong channel | core / client | silently dropped | 5.2 |
| Degenerate point pairs | homography | `{ok:false, reason:'degenerate'}` | 14.3 |
| Grid matches no code | detector | discard candidate | 10.9 |
| QR module throws for the Join_URL | join-qr / screen | show Join_URL as text + "QR could not be built" message | 12.6 |
| Invalid `public` param | url / screen | fall back to own origin + show error | 11.5 |
| App fails contract | contract / pages | throw listing failed properties; start no app code | 20.6/20.7 |
| Missing app param / import fails | pages | error naming the app path | 21.2 |
| Insecure context / no camera | lens | explanatory message (HTTPS/localhost; permission) | 13.2/13.3 |
| Too few markers / no block yet | lens | `Tracking_Lost` hint, no layer, no touches | 17, 19.2 |
| Own link dropped | room-client | enter Reconnecting, retry with backoff, show "reconnecting", no touches | 28.1/28.2/28.8/28.12 |
| Host gone (grace) | relay / lens | keep room + retained + Screen_Number; phones shown "screen disconnected, waiting", no touches | 4.9/6.4/27.4/28.9 |
| Host rejoins in grace | relay / lens | same Screen_Number, resend retained, `host-back`; lens resumes | 28.5/28.6/28.10 |
| Grace expires | relay / lens | delete retained, release Screen_Number, `room-closed`, remove room; lens asks to rescan | 6.5/27.5/28.7/28.11 |
| Reconnecting host rejected (conflict) | relay / screen | error naming the Room_Id; stop reconnect | 28.15 |
| Phone link drops | relay | reserve phone id for Phone_Grace_Period; host told nothing; host messages to it discarded | 4.8/4.13 |
| Phone resumes with valid token in grace | relay / lens | same phone id, `welcome {resumed:true}`, retained re-sent; host told nothing; app state kept | 28.16/28.20 |
| Phone grace expires | relay | remove phone, drop token, host gets `left` | 4.12 |
| Unknown, expired or foreign token | relay | treated as a new join: new id + token, host gets `joined` | 28.17 |

## Testing Strategy

Two layers, both silent (Req 23, 24.6):

Every test named in Requirements 24 and 25 is a mandatory deliverable; none is optional.

- **Node suite (`node:test`, `npm test`).** Exercises Core through `lib/index.js` only (Req 24.2/24.7): dictionary, detector, homography, contract, gestures, protocol, reconnect schedule. It checks the whole checked-in `Marker_Dictionary` against the `Marker_Distance_Rule` over every pair and every code's own rotations and that it holds ≥ 120 codes (Req 24.9), and that `tools/generate-dictionary.mjs` with the fixed seed reproduces the checked-in table (Req 24.10). It starts the real server on a free port for relay tests (Req 24.3), tears everything down with no leftover server, socket or timer (Req 24.8), and runs detector+homography on `Simulated_Camera` frames including partial occlusion against the **1.0 px RMS** bound of Req 14.6 (Req 24.4). It checks that the `Join_URL` given to the QR module carries the `Room_Id`, the app selection and the expected origin and that a QR code is rendered, using the real vendored module imported directly (Req 24.11), that `package.json` lists no dependencies and the vendored QR file and its licence exist in `lib/vendor/` (Req 24.12), and that both vendored files match the SHA-256 values recorded in `lib/vendor/qrcode.sha256` (Req 24.17). It checks phone resume: same id and no host announcement within the Phone_Grace_Period, `left` at expiry, and a new id with `joined` after expiry or with an unknown token (Req 24.16). It checks Screen_Number assignment: unique numbers for Live_Hosts, reuse only after a host left and the grace expired, and delivery to the room's phones (Req 24.13). It checks automatic reconnect with the shortened timers: a host rejoining within grace keeps its Screen_Number and receives the retained messages, a rejoining phone receives the retained messages, phones get the host-left and host-back announcements, and the backoff waits follow A15 (Req 24.14), using the test-only timer option so the suite finishes within 10 s (Req 24.15). Test apps under `tests/apps/` all pass the validator (Req 24.5).
- **Browser page (`tests/browser.html`).** Opens the real screen and lens with a test app and the simulated camera, drives synthetic tap/drag/pinch, checks retained delivery to a late joiner, the `Tracking_Lost` transition, the rendered join QR code (Req 25.8), the drop/reconnect flow where the lens shows the host-gone message and then, after the screen reconnects, hides it and tracks the same `Marker_Block` again (Req 25.9), and a lens drop and resume within the Phone_Grace_Period that keeps the same phone id and the test app's per-phone state (Req 25.10); it reports pass/fail counts and `?auto` runs at load with no sound (Req 25).

**Property-based testing without a library.** `tests/rng.js` provides a seeded PRNG (a small, well-mixed generator such as mulberry32/xorshift) plus generators (`int`, `float`, `string`, `point`, `homography`, `appObject`, `retainSequence`, `hostSchedule`, …) and a `forAll(seed, gen, n, prop)` helper running **≥ 100 iterations** per property (workflow minimum). No `fast-check` or other dependency is used. On failure the helper prints the failing seed and generated value so runs are reproducible; there is no shrinking, but the seed reproduces the case. Each property test is tagged **`Feature: loupe-core, Property N: <text>`**.

Dual approach: property tests cover universal behaviour; example/integration tests cover specific wire rules (duplicate-host error text, close codes, insecure-context message, host-conflict on reconnect), the vendored-QR structure checks, and structure checks (public surface of `lib/index.js`; `lib/core` modules free of browser globals).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is written for property-based tests driven by the seeded RNG in `tests/rng.js`, run for ≥ 100 iterations.

### Property 1: Static path containment

*For any* request path (including ones built from `..` segments, encoded separators, and absolute paths), `resolveStaticPath(path, root)` returns a `403` decision if and only if the normalised resolved path is not contained within `root`; otherwise it returns a `200`/`404` decision that never points outside `root`.

**Validates: Requirements 2.1, 2.3**

### Property 2: WebSocket accept is the RFC function of the key

*For any* 16-byte key encoded as base64, `computeAcceptValue(key)` equals `base64(sha1(key + RFC6455_GUID))` computed independently in the test.

**Validates: Requirements 3.1**

### Property 3: Frame encode/decode round trip across length classes

*For any* UTF-8 string (including empty, and lengths that cross the 125/126 and 65535/65536 boundaries), decoding a freshly encoded frame yields the original string, for both client-masked and server-unmasked encodings; and splitting a message into arbitrary fragments then reassembling yields the original message.

**Validates: Requirements 3.3, 3.4, 3.8**

### Property 4: Ping payload echo

*For any* control payload up to 125 bytes, the pong produced in answer to a ping carries exactly the same bytes.

**Validates: Requirements 3.5**

### Property 5: Protocol build/parse round trip

*For any* well-formed protocol message of any envelope type, `parse(build(m))` deep-equals `m`; and `build` throws for any message whose serialized size exceeds `MESSAGE_LIMIT`.

**Validates: Requirements 7.1, 7.5, 7.2**

### Property 6: Malformed messages are rejected, well-formed accepted

*For any* input that is not valid JSON, or is valid JSON but lacks the required `t` field, `parse` reports a failure with a reason; *for any* message built by `build`, `parse` accepts it.

**Validates: Requirements 7.3**

### Property 7: Channel isolation

*For any* pair of channel names `(c1, c2)`, a message tagged with `c1` is accepted by an app whose channel is `c2` if and only if `c1 === c2`.

**Validates: Requirements 5.1, 5.2**

### Property 8: Retained store equals last-value-per-key

*For any* random sequence of retained sends `(key, value)` by the host, the set of messages a freshly joined phone receives equals, for each key seen, exactly the last value sent for that key (compared against a reference `Map`), and is delivered before any non-retained message; after the host closes, the store is kept unchanged during the Grace_Period (it is emptied only when the Grace_Period expires, see Property 27).

**Validates: Requirements 6.1, 6.2, 6.3, 6.4**

### Property 9: Room message routing

*For any* room with a host and a random set of phones, a host message addressed to one phone id reaches only that phone, a host message addressed to all reaches every phone and no non-member, and a phone→room message reaches only the host carrying that phone's id; messages of one room never appear in another room.

**Validates: Requirements 4.5, 4.6, 4.7, 4.10, 4.11**

### Property 10: Marker dictionary distance guarantee

*For all* pairs of dictionary codes `(i, j)` and *all* rotations `r ∈ {0,1,2,3}`, `hamming(code_i, rotate(code_j, r)) ≥ 4`; and *for all* codes `i` and rotations `r ∈ {1,2,3}`, `hamming(code_i, rotate(code_i, r)) ≥ 4`; and the dictionary holds `≥ 120` codes, so `BLOCK_COUNT = floor(120 / 24) ≥ 5` whole blocks. (The generator script reproducing the checked-in table under the fixed seed is verified by an exact example test, not this property — Req 10.5, 10.6, 24.10.)

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.7, 24.9**

### Property 11: Marker decode round trip and rejection

*For any* dictionary code rendered as a 4×4 grid in *any* rotation, with up to one bit flipped, `readMarkerCode` returns that code's `Marker_Id` and the applied rotation; *for any* grid whose distance to every dictionary code in every rotation exceeds the correction margin, `readMarkerCode` returns `null`.

**Validates: Requirements 10.8, 10.9**

### Property 12: Marker frame ids are distinct, within block, and in scene

*For any* scene size and block index, `buildMarkerFrame` returns `MARKERS_PER_FRAME` markers whose ids are pairwise distinct and all inside `blockRange(blockIndex)`, with every corner coordinate inside the scene rectangle; and *for any* two distinct block indices the ranges are disjoint and inside the dictionary.

**Validates: Requirements 9.3, 9.4, 9.5, 19.3**

### Property 13: Homography recovers exact pairs within 0.5 px

*For any* non-degenerate homography `H` and *any* set of ≥ 4 scene points, solving from the exact pairs `(p, map(H, p))` returns a homography that maps every input point to within 0.5 px of its image.

**Validates: Requirements 14.1, 14.5**

### Property 14: Map/unmap are mutual inverses

*For any* non-degenerate homography `H` and *any* point `p`, `unmapPoint(H, mapPoint(H, p))` and `mapPoint(H, unmapPoint(H, p))` both equal `p` within a small numeric tolerance.

**Validates: Requirements 14.4**

### Property 15: Degenerate inputs report no homography

*For any* set of point pairs whose source points are collinear or coincident, `solveHomography` returns `{ ok: false }` rather than a transform.

**Validates: Requirements 14.3**

### Property 16: Detector + solver recover the perspective from simulated frames

*For any* plausible perspective homography `H` and optional occlusion rectangle, rendering the marker frame through `H` with `renderFrame`, detecting markers (restricted to the block), and solving yields a homography that maps the frame's scene corners to within **1.0 px RMS** of their rendered image positions in the Detection_Picture; occlusion removes only the covered markers and the rest still solve.

**Validates: Requirements 13.5, 13.6, 14.2, 14.6, 22.7, 24.4**

### Property 17: Layer transform matches the detected corners

*For any* homography in use, the scene→picture transform the lens applies maps each scene marker corner to its detected picture corner within tolerance, i.e. the drawn layer aligns with the same frame's markers.

**Validates: Requirements 15.2, 15.3**

### Property 18: Frame and layer stay paired under lag

*For any* schedule of camera frames and detection delays driven by a mock clock, the frame index of the homography used to draw the layer always equals the frame index of the image shown beneath it (never a mismatched pair).

**Validates: Requirements 16.2**

### Property 19: Tracking-lost predicate follows the marker count

*For any* set of detected markers and a minimum pair count, `isTrackingLost` is true if and only if the number of detected markers belonging to the joined block is below the minimum; while no block is set it is always true; while it is true, the gesture reducer produces no events.

**Validates: Requirements 17.1, 17.2, 17.3, 19.1, 19.2**

### Property 20: Gesture classification by thresholds

*For any* homography and single-finger touch that lifts within 300 ms having moved < 10 CSS px, the reducer emits exactly one `tap` at the inverse-mapped scene point; *for any* single-finger touch that moves ≥ 10 CSS px, it emits a `dragstart`, zero or more `dragmove`, and one `dragend`, in that order, with scene positions.

**Validates: Requirements 18.1, 18.2, 18.3**

### Property 21: Pinch scale and twist rotation are metamorphic

*For any* two-finger interaction, the `pinch.scale` reported equals the ratio of current to initial finger distance (within tolerance), and the `twist.rotation` equals the signed change in the angle of the line between the fingers (within tolerance); both carry the centre point in scene coordinates.

**Validates: Requirements 18.4, 18.5**

### Property 22: Out-of-scene flag matches the scene rectangle

*For any* homography and touch point, the gesture event's `outside` flag is true if and only if the mapped scene coordinates fall outside the scene rectangle, and the (possibly out-of-range) coordinates are still provided.

**Validates: Requirements 18.6, 18.7**

### Property 23: Join URL composition and fallback

*For any* room id, app path, and own origin: with a valid HTTPS `public` value the join URL has that value's origin and carries `room` and `app`; with no `public` value it uses the own origin; with a present-but-invalid (non-HTTPS) `public` value it falls back to the own origin and reports an error naming the value.

**Validates: Requirements 11.2, 11.3, 11.4, 11.5**

> The QR code itself is produced by the vendored `qrcode-generator` (MIT), not library code, so it carries no correctness property. Its wrapper is covered by example/integration tests: the success render, the URL-text error fallback (Req 12.6), the `Join_URL` carrying room/app/origin with a code rendered (Req 24.11), and the presence of the vendored file plus licence with no `package.json` dependencies (Req 24.12).

### Property 24: Scene fit preserves aspect and centres

*For any* scene size and display size, `fitScene` returns a single uniform `scale` and offsets such that the scaled scene fits within the display in both dimensions, touches at least one dimension, and is centred (equal margins on the unfilled axis).

**Validates: Requirements 8.2**

### Property 25: Contract validation accepts valid apps and names every fault

*For any* generated app object with all required fields of the right types, `validateApp` returns a normalized app with the scene size defaulted to 1920×1080 when absent; *for any* app with one or more required fields removed or given a wrong type, `validateApp` throws an error whose message names every offending property; and an `id` equal to the reserved library channel `loupe` is rejected.

**Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6**

### Property 26: Screen numbers are the lowest free integers, reserved and reused correctly

*For any* random schedule of hosts joining, leaving and grace periods expiring, the relay's Screen_Number assignment matches a reference model that gives each new host the lowest non-negative integer not held by any current Live_Host: at every step the Live_Hosts hold pairwise-distinct numbers, a number is released for reuse only after its holder's connection closed and its Grace_Period expired, and while a host is a Live_Host its number stays reserved; and whenever at most `BLOCK_COUNT` hosts are live, their blocks `number mod BLOCK_COUNT` are pairwise distinct. Each room's phones are sent the room host's Screen_Number as a library message on the `loupe` channel.

**Validates: Requirements 27.1, 27.3, 27.4, 27.5, 27.6, 19.3, 19.4, 19.5**

### Property 27: Retained store survives grace and is rebuilt on rejoin

*For any* random sequence of retained sends by the host interleaved with a host drop, rejoin-within-grace or grace-expiry: while the room is in Host_Gone the stored retained set equals the last-value-per-key model unchanged; a host that rejoins within the Grace_Period receives exactly that set before any other message, and so does any phone that joins or rejoins; after the Grace_Period expires without a rejoin the store is empty.

**Validates: Requirements 6.3, 6.4, 6.5, 6.6**

### Property 28: Reconnect backoff doubles, caps and resets

*For any* sequence of failed and successful attempts, `createBackoff` yields waits that start at `BACKOFF_MIN_MS`, double after each failure, never exceed `BACKOFF_MAX_MS`, never stop being produced (it never gives up), and reset to `BACKOFF_MIN_MS` immediately after any success, matching a reference schedule generator.

**Validates: Requirements 28.1, 28.2, 28.13**

### Property 29: Room lifecycle on host drop, rejoin and expiry

*For any* schedule of host drop, rejoin and grace timing driven by a mock clock: a connection that re-hosts a room while it is in Host_Gone becomes host with the **same** Screen_Number the room held and every phone receives exactly one `host-back`; if instead the Grace_Period expires first, every phone receives exactly one `room-closed`, the room is removed and the Screen_Number is released for reuse; phones receive `host-left` exactly when the host connection closes into Host_Gone.

**Validates: Requirements 4.9, 28.5, 28.6, 28.7**

### Property 30: Phone resume keeps the id within the Phone_Grace_Period

*For any* schedule of phone joins, drops, rejoins (with the issued token, with an unknown token, or with a token from another room) and timer expiries driven by a mock clock: a phone that rejoins within its Phone_Grace_Period with its own token gets the same phone id and the host receives neither `left` nor `joined` for it; while the id is reserved, host messages addressed to it reach no connection; when the Phone_Grace_Period expires the host receives exactly one `left` for that id; and any rejoin after expiry or with an invalid or foreign token yields a phone id distinct from every reserved or connected id in the room and exactly one `joined` to the host. Issued tokens are pairwise distinct.

**Validates: Requirements 4.3, 4.4, 4.8, 4.12, 4.13, 28.16, 28.17, 24.16**

### Property 31: The tracking filter removes jitter when still and adds little lag when moving

*For any* camera rate from 24 to 60 frames per second, a still value with Gaussian noise of 0.2 to 1.0 px comes out of the One-Euro filter with less than 0.6 times the input's standard deviation; *for any* steady motion of 50 to 1500 px/s, the filtered value stays within 2 px of the true value from 0.5 s on; after a gap longer than 500 ms the filter returns the new value unchanged; and the homography filter returns a constant homography unchanged.

**Validates: Requirements 15.7, 15.8, 24.18**

### Property 32: A homography found on the reduced picture lands on the full picture

*For any* homography, Detection_Picture size, full picture size and scene point, mapping the point through `scaleHomography(H, detW, detH, picW, picH)` equals mapping it through `H` and multiplying by the size ratios.

**Validates: Requirements 13.4, 15.6, 24.18**

### Property 33: Markers are read on a low-contrast screen

*For any* simulated view of the screen, with or without occlusion, whose gray levels are squeezed into a range of 20 to 30 levels with noise, the detector reads at least 80% of the fully visible, uncovered markers and the solved homography is within 1.0 px RMS.

**Validates: Requirements 13.7, 24.19**

### Property 34: A large marker is read when the phone is close

*For any* close-up view in which one marker with its quiet zone spans 60% to 90% of the picture width, with mild perspective, the detector finds it and every corner is within 1.0 px of its true position.

**Validates: Requirements 13.8, 24.19**

### Property 35: Markers that do not fit are dropped

*For any* view with 1 to 3 markers whose corner is 10 to 30 px off, `solveMarkerHomography` drops those markers (and at most 3), and the result is within 0.5 px RMS of the true homography and better than a fit to all markers; with ordinary noise no marker is dropped, and the Gauss-Newton step never raises the reprojection error.

**Validates: Requirements 14.7, 24.19**

### Property 36: The last homography is kept through losses up to 600 ms

*For any* sequence of frames with and without markers, the hold returns the last homography while less than 600 ms have passed since it was found and reports tracking lost after that; a drag continues through a loss shorter than 600 ms and is dropped after a longer one.

**Validates: Requirements 17.5, 24.19**

### Property 37: The adaptive mesh follows the perspective within 0.4 px where it is seen

*For any* far or close view, every mesh triangle maps its vertices exactly, has no vertex behind the camera, belongs to a cell whose image reaches the view, and below the depth limit has an error within 0.4 px at its edge midpoints and centroid.

**Validates: Requirements 15.9, 24.19**

### Property 38: The layer is drawn at screen sharpness for the part in view

*For any* far or close view, the layer region lies inside the scene, contains the scene point at the view centre, and has at least one layer pixel per device pixel there unless the 2048 px limit applies; up close it is finer than the former fixed 1024 px layer.

**Validates: Requirements 15.10, 24.19**

### Property 39: Smoothing on fixed image points follows a moving phone, also up close

*For any* far or close view sliding steadily at 50 to 800 px/s, after 0.5 s each of the 4 fixed image points is mapped by the filtered homography to within 2 px of where it truly looks.

**Validates: Requirements 15.7, 24.19**
