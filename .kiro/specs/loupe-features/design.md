# Design Document

## Overview

This design turns the 27 requirements of `loupe-features` into a concrete architecture that adds the capabilities of the requirements, built as 19 optional App Features (the last two, `language` and `aim`, were added after the first design) plus the Simulator Feature `realistic-camera`, to the Loupe template built in `loupe-core`, without a build step, without npm dependencies, and with one approved vendored dependency (three.js).

The design is deliberately split in two halves, matching the build order of assumption A4:

1. **Extension points (Requirements 1–7).** A fixed `Feature_Registry`, a `features` field on the App_Contract, a `Feature_Loader` driven by dynamic `import()`, and a set of `Feature_Hooks` on the Screen_Page, the Lens_Page, the Simulator and the Room_Client. These are the only shared files that change. They are specified precisely so that, once built, each Feature touches only its own folders, Test_App and tests (Req 7.10).
2. **The Features (Requirements 8–21).** Each Feature lives in `lib/features/<name>/` (browser) and `lib/core/features/<name>/` (pure logic), talks on its own `loupe:<name>` channel, and reaches the App through `api.features[<name>]`.

Everything pure runs in Node and is tested directly; everything browser-facing is driven through page handles and the fake DOM the template already uses (`tests/fake-dom.js`). Property-based tests use the seeded generator in `tests/rng.js` (no fast-check). The relay in `server.mjs` gets one app-agnostic change during the extension points: a Host may remove a Retained_Message by channel and key (Req 6.9, §6). After that it needs no change for any Feature (Req 6.7). A later, Feature-agnostic change lets one Room hold up to three screens (Requirement 25, §"Several screens in one Room").

Every timing target is measured on the development laptop in Node (decision D11); the user checks the numbers on real phones with the Measurement_Run.

### Technology choices (restated for traceability)

- **Runtime:** Node 22+ (built-in modules only) and Chrome on Android (browser APIs only). No TypeScript, no bundler, no build step (steering `tech.md`).
- **Dependencies:** none in `package.json`. three.js is vendored unmodified under `lib/vendor/three/` and imported only by the 3D Features (decision D1). It is the only addition and was user-approved.
- **Tests:** `node:test` only, silent, through public interfaces. Property tests use `tests/rng.js`.
- **Code examples below** are plain JavaScript ES modules, matching the existing `lib/` style (flat 9-element homography arrays `[a,b,c,d,e,f,g,h,i]`, `{ x, y }` points, `createX()` factories returning plain objects).

### Relationship to `loupe-core`

The core pages already own the camera loop, the marker detector, the robust homography solver (`solveMarkerHomography`), the frame/homography pairing (`createFramePairing`), the tracking hold (`createTrackingHold`), the smoothing filter, the layer mesh (`adaptiveLayerMesh`, `layerRegion`), the gesture reducer (`createGestureReducer`), and the room client with its outbox and retained-message handling. Features never re-implement these; the hooks expose them. Terms from `loupe-core` keep their meaning.

## Adjustments to the provisional values from requirements

The requirements left several numbers to the design. Each decision below is stated explicitly.

1. **three.js release tag (D1, A13).** Pinned to **`r187`** of `mrdoob/three.js`. The layout was checked against the tag: `build/three.module.js` starts with the MIT `@license` header and a single `import { … } from './three.core.js'`, `build/three.core.js` starts with the same header and `const REVISION = '187'` (no import at its top), and the repository `LICENSE` at the tag is MIT ("Copyright © 2010-2026 three.js authors"). Task 21.1 still checks the whole files when vendoring. Its ES module build splits into two files that must both be vendored: `three.module.js` (the WebGL build entry) and `three.core.js`, which `three.module.js` imports with `import { ... } from './three.core.js'` and re-exports from. No other file is imported by the build (the WebGPU/TSL entry `three.webgpu.js` and the addons are **not** vendored, because `layer3d` and `showcase` need only the classic WebGL renderer). Vendored files, all unmodified:
   - `lib/vendor/three/three.module.js`
   - `lib/vendor/three/three.core.js`
   - `lib/vendor/three/three.LICENSE` (the repository `LICENSE` from tag `r187`)
   - `lib/vendor/three/three.sha256` (names the repository `mrdoob/three.js`, the tag `r187`, and the SHA-256 of each of the three files above), mirroring `lib/vendor/qrcode.sha256`.

   The existing structure test expects `<base>.LICENSE` next to each `.mjs`/`.js` vendor file. Because the vendored three.js files keep their published names and live in a sub-folder, the structure test is extended to accept a licence per **vendor sub-folder** (`lib/vendor/three/*.LICENSE` covers the folder). This is a test change inside the extension-point wave, listed in §"Files that change".

2. **Sharp_Copy encoding and parts (D7, A3, Req 13.3, 13.4, 13.12, 13.13).** JPEG at quality **0.82**, longer side fixed at **1600 px**, encoded from the Screen_Page's own scene canvas (`ctx.renderScene({ width, height, withFrame: false })`) with `canvas.toBlob('image/jpeg', 0.82)` → `ArrayBuffer` → base64. There is no lower-quality fallback and no cap on the part count.
   - **Part size.** Each part carries at most **60,000 base64 characters** (45,000 bytes of JPEG). The envelope around it (`{"t":"all","channel":"loupe:sharp","retain":"sc:12","body":{"v":"…","i":12,"n":13,"w":1600,"h":900,"data":"…"}}`) adds under 200 bytes, so every message stays under the 65,536-byte Message_Limit. The split function checks each built message with `byteLength(build(msg))` and throws if one would not fit, so the limit is enforced, not assumed.
   - **Parts per copy and bandwidth.** A 1600×900 JPEG at q0.82 is about 120–250 KB for flat UI and text scenes and 350–500 KB for photo-like scenes. That is 160–670 KB of base64, so **3–12 parts** per copy (typically 4–6). At the cap of one copy per second (Req 13.2) a scene that changes all the time costs each Phone 0.2–0.7 MB/s (about 1.6–5.3 Mbit/s); with 8 Phones the relay sends 13–43 Mbit/s, which a home or classroom Wi-Fi can carry. A still scene costs one copy and nothing more. The relay holds one copy per room (at most about 0.7 MB).
   - **Keys and versions.** Part `i` is retained under the fixed key `sc:<i>` (`sc:0`, `sc:1`, …). Each part body is self-describing: `{ v, i, n, w, h, data }`, where `v` is the copy's version, `n` its part count and `w`×`h` its pixel size. `v` is the string `<epoch>-<seq>`: `epoch` is a random 6-character id chosen when the Screen_Page starts, `seq` counts copies from 1. No manifest message is needed.
   - **Removing older parts (Req 13.13).** Sending copy `v` with `n` parts overwrites keys `sc:0` … `sc:<n-1>`, which removes those parts of the earlier copy from the relay (a retained key holds only its latest message). After the last part, the Screen_Page removes the surplus keys `sc:<n>` … `sc:<m-1>` of the earlier copy, `m` being the largest part count sent before, through the relay's retained removal (Adjustment 10, Req 6.9). The pure function `staleKeys(prevCount, newCount, prefix)` returns that list. So after every complete send the relay holds exactly the `n` parts of the current copy, and a Phone that joins or rejoins receives only those (Req 13.8). The Screen_Page keeps `m` in `sessionStorage` under the room id, so a reloaded Screen_Page still removes the surplus keys of the copy sent before the reload.
   - **Joining (Req 13.9, 13.12).** The lens collects parts by `v` and joins a version only when it holds all `n` parts with that same `v`. Parts are never mixed across versions. A newly complete version replaces the drawn copy and drops the buffers of every other version; an incomplete version leaves the last complete copy on screen. While a new copy is being sent, a Phone that joins can receive a mix of new and old parts under the fixed keys; neither version is complete, so it waits for the rest of the new copy, which is already on its way.
   - Splitting, joining, `staleKeys` and the scene change check are pure functions in `lib/core/features/parts.js` (shared, built with the extension points), re-exported by `lib/core/features/sharp/index.js` (Req 13.11). `picture-tracking` uses the same file for the Scene_Fingerprint (A20, Req 15.17–15.21).

3. **Focal_Length default (D10, Req 8.14).** When neither the camera nor the `layer3d` options give a Focal_Length or a field of view, assume a field of view of **68°** across the **longer side** of the camera picture: `f = (max(pictureWidth, pictureHeight) / 2) / tan(34°) ≈ 0.741 × max(pictureWidth, pictureHeight)` in Detection_Picture pixels, so `f ≈ 712` for a 540×960 picture. When `layer3d` options give `fovDeg`, that value is used across the longer side in the same way. The Simulator supplies its known `f` (see `viewHomography`, where `f = 0.9 * min(w,h) * 1.25`) so the pose test (Req 8.4) has a known intrinsic. The design uses an estimate-or-assume path: if four or more frames of a static pose are available, `f` is refined by minimising reprojection of the decomposed pose, otherwise the assumed `f` stands.

4. **Marker_Scale and the Marker layout (D6, A15–A18, Req 14).**
   - **Scale.** `Marker_Size = markerSize(W, H, { scale, projector })` of the window in device pixels: `round(min(W, H) · base · scale / 6) · 6` with `base` 0.068 (0.10 for a projector), kept between 36 and `floor(min(W, H) · 0.22 / 6) · 6`; `scale` runs from 1 to 2.6, starting at 1. At scale 1 this is `markerSize(W, H)` of `loupe-core`. A grow step multiplies the scale by **1.2** (capped at 2.6), a shrink step divides it by **1.12** (floored at 1). From 1, the grow steps are 1, 1.2, 1.44, 1.728, 2.074, 2.488, 2.6. There are no fixed percentage steps and no special 16-Marker frame.
   - **Grow rule (Req 14.4, A15, A17).** Grow when any connected Phone has gone 2.5 s without finding Markers, or reports a median Marker side below **18** Detection_Picture pixels. "Without finding Markers" is counted only while the Marker_Frame is shown, so hidden markers under Picture_Tracking never make them grow.
   - **Shrink rule (Req 14.5, A16).** Shrink when every connected Phone tracks the screen and reported a median Marker side above 30 Detection_Picture pixels in its latest report since the last change, so the Markers settle just big enough for the farthest Phone (30 / 1.12 stays above 18, so they never bounce). A Phone that does not see the screen holds the size, so a blind Phone and a close one never make the Markers grow and shrink in turn. Grow wins when both rules hold.
   - **Stale reports and keys (Req 14.12, 14.13).** A report older than `STALE_MS` = 5 s is left out of both rules. The `+`/`=` and `-`/`−` keys on the Screen_Page call `stepMarkerScale(state, up, now)`, which multiplies by 1.2 (cap 2.6) or divides by 1.12 (floor 1), sets `lastChange = now` and clears every Phone's `largeSince`; so a step by hand counts as a change and the automatic rule waits 1.5 s before it follows the Phones again. The key handler ignores keys meant for a text field and keys with Ctrl, Alt or Meta (A24).
   - **Rate (Req 14.10, A16).** At most one change every **1.5 s**, so shrinking back from 2.6 takes about 13 s. After a grow, a Phone that still finds nothing triggers the next grow 2.5 s later, because its time without Markers counts from the change.
   - **Layout (Req 14.3, 14.8, 14.11, A18).** `markerLayout(w, h, blockIndex, size, { faint })` is pure and lays out a rectangle `w x h`: the screen's window (Adjustment 12), not the scene. With the quiet zone `q = size/6` the strip is `strip = size + 2q` deep (plus `0.75·size` with `faint`), and the marker centres lie on the strip's centre line, `strip/2` in from every edge. Along an edge the centres run from one corner centre to the next, a span `E − strip`; two neighbouring quiet-zone boxes (side `4·size/3`) do not overlap when the centres are at least `4·size/3` apart, so `fit(E) = floor((E − strip) / (4·size/3)) + 1` Markers fit on an edge and are spaced evenly, corners included. The frame has at most 24 Markers, that is 12 gaps (`nx − 1` along the top, `ny − 1` down a side). With `gx = fit(W) − 1` and `gy = fit(H) − 1`:
     - if `gx + gy ≤ 12`, every edge takes its fit (`nx = gx + 1`, `ny = gy + 1`);
     - otherwise the 12 gaps are shared in proportion to the two spans: `gx′ = clamp(round(12·(W − strip) / (W + H − 2·strip)), 1, gx)`, `gy′ = 12 − gx′`, and when `gy′` exceeds `gy` it is limited to `gy` and `gx′` takes the rest;
     - total `2·(nx + ny) − 4 ≤ 24`, and the gaps along the long and the short edge come out close to each other.
     The four corner Markers always fit, because the side is at most 22% of the shorter side (`strip ≤ 0.46·S` even with faint colours); the screen does not cap the scale any further (`maxMarkerScale` is gone). `fit` only decreases as the size grows, so the total never increases when the scale grows. Ids are `start + k` clockwise from the top-left Marker, with `k < 24`, so they always stay within the Screen_Page's Marker_Block. Examples on 1920×1080 (side 72 at scale 1): scales 1, 1.2, 1.44, 1.728 and 2.074 give 24 Markers, 2.6 gives 18 (14 with faint colours); on 1366×768: side 54, strip 72, 24 Markers (9 along the top and bottom, 5 down each side), 18 at scale 2.6 with a 711 × 400 scene.
   - `buildMarkerFrame(W, H, block, size?)` in `lib/core/markers/frame.js` calls `markerLayout` with `size` defaulting to `markerSize(W, H)`, so existing callers and tests are unchanged. `lib/core/features/marker-size/index.js` re-exports it with the controller (Req 14.9).
   - **How the layout reaches the Phones.** The layout is a pure function of the window rectangle, the Marker_Block and the Marker_Size, so only those travel (Adjustment 12: the frame is a strip around the whole window, not on the scene). When `ctx.markerFrame.setScale(scale)` or a window resize changes them, the Screen_Page library sends `{ size, seq, win }` (`win = [x, y, w, h]`, the window rectangle in scene units) as a retained `all` message under the key `marker-frame` on the library channel `loupe:phone` (Adjustment 13), and only then draws the new frame from the next animation frame (Req 14.6). Late and rejoining Phones receive it from the relay's replay. The lens computes the layout itself with `buildWindowFrame(win, block, size)` (a message without `win` means the window is the scene itself, `buildMarkerFrame`).
   - **Solving during a change (Req 14.7, 4.14).** For a short time after a change, a Phone may see the old frame or the new one, and the same id sits at a different scene place in each. The `marker-size` lens part therefore sets two layouts through `ctx.markerLayout.set([old, new])`. For each frame the lens solves `solveMarkerHomography` once per layout, using only the detected ids that the layout contains, and keeps the solve with the lower RMS reprojection error over the detected corners. The wrong layout puts the detected corners at inconsistent scene places, so its error is large and it loses. When the new layout wins on 3 frames in a row, or 2 s pass, the Feature sets `[new]` alone. The cost is one extra solve per frame for about 0.1–2 s (well under 1 ms each).

5. **Feature message rate cap (Req 6.8).** 30 messages/second/Feature/page, enforced by the `Feature_Context` sender with a one-second sliding window. The parts of one Sharp_Copy, the parts of one Scene_Fingerprint and the retained removals that follow each of them are sent with `{ parts: true }` and bypass the cap. Both are also limited to one send per second by their own rules (Req 13.2, 15.18).

6. **Touchpad gain (A11).** Confirmed: one third of the scene width per 200 CSS px of finger travel. No change.

7. **Stroke send cadence and rounding (Req 9.5).** Confirmed: at least every 50 ms, coordinates rounded to 0.1 scene units. No change.

8. **Wand pointer / aim send rate (Req 10.1).** Confirmed at up to 30 messages/second, sharing the Feature rate cap. No change.

9. **Clock poll interval (Req 17.9).** Confirmed: at least every 10 s, offset estimated from the shortest round trip among the last 8 pairs. No change.

10. **Retained removal in the relay (A3, Req 6.9).** The relay of `loupe-core` keeps every retained key of a room until the room ends. A new client message type lets the Host remove one key, without knowing anything about Features:
    - Wire (`lib/core/protocol.js`): `{ t: 'unretain', channel: string, retain: string }`, client → relay, Host only. It is added to the protocol's type table with both fields required.
    - Relay (`server.mjs`): `case 'unretain'` checks that the sender is the Host (otherwise it sends `error` `not-in-room`, "Host a room before removing retained messages"), then calls `room.retained.delete(`${msg.channel}\u0000${msg.retain}`)`. It forwards nothing to Phones, and removing a missing key does nothing. Phones that join or rejoin afterwards get no replay of that key, because `sendRetained` replays only what the map holds. This is about 6 lines of code, with no channel or Feature names.
    - Room_Client: `client.removeRetained(key)` on the App channel and `feature(name).removeRetained(key)` on a Feature_Channel. While the Host is disconnected, a removal deletes any queued retained send for that key from `pendingRetained` and queues the `unretain` itself, so that it goes out on reconnect in order with the other queued retained sends.
    - Tested through the real Server (Req 22.4, Property 5).

11. **Scene_Fingerprint and Picture_Tracking parameters (D9, A20, Req 15.1–15.5, 15.11, 15.14–15.21).** Details in §15. Summary:
    - Screen: the scene is rendered without the Marker_Frame at 1280 px on its longer side, converted to gray, and turned into a pyramid of 5 levels with factor 0.7 (1280, 896, 627, 439, 307 px). FAST-9 corners with threshold 20, non-maximum suppression in 3×3, 1100 Keypoints in total spread over a 16×9 grid per level, orientation by intensity centroid, a 256-bit steered BRIEF descriptor on a 31×31 patch. Positions are stored in Scene_Coordinates with their level.
    - Packing: per Keypoint `x`, `y` as Uint16 (scaled by `65535 / max(W, H)`), level as Uint8 and 32 descriptor bytes, 37 bytes in total. 1100 Keypoints make 40.7 KB, which is 54.3 KB in base64, so usually **1 part** (2 if a later tuning raises the count). One fingerprint per second at most costs each Phone under 55 KB/s while the scene changes.
    - Parts: the same versioned-part scheme as the Sharp_Copy (`fp:<i>` keys, `{ v, i, n, data }`), split, joined and cleaned up by `lib/core/features/parts.js`.
    - Lens: a 3-level frame pyramid (scale 1, 0.7, 0.5), FAST threshold 20, a 16×16-bit popcount table for Hamming distances, ratio test 0.8 and at most 64 bits apart. Tracking mode searches within **12 px** of each predicted position (one retry at 32 px), runs at most **32 RANSAC** iterations and refines with least squares plus 2 Gauss–Newton steps. First_Search matches the whole frame and runs adaptive RANSAC with up to **400** iterations at 99% confidence.
    - Targets on this laptop in Node: median ≤ **17 ms** per 540×960 frame while tracking (target 11–17), First_Search median < **85 ms**, median Reprojection_Error of the inliers ≤ **1.2 px** (target about 1). Markers return when a Phone has not found the screen by picture for **2.5 s** (A17).
    - `picture-tracking` requires no other Feature. It uses the scene render function of Req 3.5 and the scene change check from `lib/core/features/parts.js`, which is shared Core code (A20, Req 15.21). The Feature_Registry lists `requires: []`.

12. **Faint_Markers contrast (D8, A19, Req 15.9, 15.10, 15.12, 15.13).** Faint_Contrast is the difference in Rec. 601 luma (`0.299 R + 0.587 G + 0.114 B`, 0–255) between the two colours. Without colours the pair comes from the App's `screen.background`, a contrast of **36**: a dark background (luma below 150) is the dark colour and the light one is 36 levels above it on every channel; a light background is the light colour and the dark one is 36 levels below (`colorsFromBackground`). The default background `#10141c` gives `#10141c` and `#343840`. Taking the colours from a dark background keeps the dark surroundings of a real screen (bezel, room) from looking darker than the Markers to the Detector's local threshold: in the Simulator's picture faint Markers on `#10141c` are read from 12 px, like black ones, where a mid-gray pair such as `#a4a4a4`/`#c8c8c8` needed 34 px. The Feature reads the background from `ctx.look.background` (the Feature_Context carries the App's `look`); when that is a CSS colour the check cannot parse (a colour name), `faintColors` falls back to `FAINT_DEFAULT_COLORS`, `#10141c` and `#343840`. The minimum is **32**: below it the options are rejected with an error naming both colours and the measured contrast, never raised silently. The Detector defaults stay unchanged (`offset 7, minContrast 15, minEdgeContrast 8`); the `faint-markers` lens part sets them explicitly through the Detector options hook and never lowers them. §15 gives the contrast budget under the Realistic_Camera. *Light band (geometry).* The dark surround of the screen pulls the Detector's local mean below the faint dark gray when a Marker's quiet zone reaches the window edge. While faint colours are on, the strip is therefore `0.75 · size` deeper than the regular `size + 2·size/6` (`stripDepth(size, { faint: true })`, `FAINT_EXTRA` = 0.75) and the Markers stay centred in it, so `0.375 · size` of light margin lies outside each quiet zone. The screen turns this on with `ctx.markerFrame.setFaint(true)` (the Feature does it with `setColors`) and tells the phones with `faint: true` in the `marker-frame` message. The strip is the same for every Marker colour; there is no separate band and no `setBand`. With faint colours the strip is the light faint colour (the paper) and the Markers are the dark one (`setColors(dark, light)` sets both; `light` defaults to the App's `screen.paper`). The plain faint tests run at Marker_Scale 1. The Realistic_Camera's blur and noise cost faint Markers a few pixels of range, so the realistic faint tests use one Marker_Size step (×1.2), the first growth the marker-size Feature makes for a blind phone.

   *Frame geometry (screen.paper, screen.background).* The frame is drawn around the whole window (the screen canvas, in device pixels), not on the scene. `side = markerSize(W, H, { scale, projector })` = `round(min(W, H) · base · scale / 6) · 6` with `base` = 0.068 (0.10 on a projector, the `projector` start option or URL parameter), kept between 36 and `floor(min(W, H) · 0.22 / 6) · 6`; the quiet zone is `q = side / 6`; `strip = side + 2q`, plus `0.75 · side` while faint colours are on. `inner = { x: strip, y: strip, w: W − 2·strip, h: H − 2·strip }` and the scene keeps its aspect ratio, `s = min(inner.w / sceneW, inner.h / sceneH)`, centred in `inner`. The page paints the whole canvas in the paper colour, `inner` in the App's background colour, the scene (clipped to the scene rectangle), then the Markers in ink on paper. The strip holds the Markers centred on its middle line, evenly spaced (corners included), at most 24 in all (`markerLayout`, Adjustment 4); there is no cap on the scale other than the 22% limit on the side. Examples: 1366×768 gives side 54, strip 72, a 1109×624 scene and 24 Markers (a 711×400 scene and 18 Markers at scale 2.6); 1920×1080 gives side 72, strip 96 and a 1579×888 scene. The App declares the colours as optional `screen.paper` (CSS colour of the strip and of the Markers' light colour, default `#ece6d8`, a soft cream with less glare than white; the Markers' dark ink is black unless a Feature sets another) and `screen.background` (CSS colour of the letterbox, default `#10141c`; the Test_Apps set their own scene colour); `validateApp` checks them (a non-empty string) and returns them as `app.look = { paper, background }`. Marker positions are scene coordinates that lie outside the scene rectangle; the window rectangle in scene units is `win = [x, y, w, h]` (`x` and `y` negative), which the retained `marker-frame` message `{ size, seq, win, faint? }` carries to the phones (Adjustment 13) so the homography solve and every touch and layer mapping stay exact in scene coordinates. The Simulator's `data-scene` attribute is unchanged in form (scene unit to canvas pixel), so the True_Pose still maps the scene exactly.

13. **Library channel `loupe:phone`.** The reserved library channel `loupe:phone` (A2) carries every library message from the Screen_Page to the Phones: the Phone_Colour (`to`, body `{ color }`) and the Marker_Frame size and window (`all`, retained key `marker-frame`, body `{ size, seq, win }`: the Marker side and the window rectangle `[x, y, w, h]` in scene units; the screen sends it when it starts and whenever size or window change). It is not a Feature_Channel, so neither message counts against a Feature's rate cap or reaches a Feature or the App directly. The lens page gives each message to every Feature_Context through `phoneColor()` and `markerLayout.onFrame(fn)`.

14. **How timing targets are measured (D11).** Each timing test runs in Node on the development laptop: 5 warm-up runs, then the median of at least 30 timed runs with `performance.now()`, on Simulated_Camera frames of a textured Test_App scene. The bounds are checked by the Node_Test_Suite; the user checks real phones with the Measurement_Run.

15. **Keys on the Screen_Page (A24, Req 9.11, 14.12, 20.12, 25.10).** Four Features and the page listen to `keydown` on the page's window and share one rule: ignore the key when `event.target` is editable (`isContentEditable`, `INPUT`, `TEXTAREA`, `SELECT`) or Ctrl, Meta or Alt is held. The page itself takes **Q** (show or hide the Join_Panel; also ignores key repeat). `draw` takes **C** (clear the Board), `numbers` takes **D** (toggle the Numbers_Panel; also ignores key repeat) and `marker-size` takes **+ / =** and **- / −** (Adjustment 4). Each listener is removed on `stop()`.

16. **Timing in tests (Req 22.16).** The page tests that follow time avoid races in three ways: the frame time is driven by hand (a test calls the page's frame function with the time it wants, instead of waiting for the real animation frame), an event is awaited with a generous limit (the test waits until the event happened or a long limit passes, never a fixed short pause), and no test relies on a count of the timers of the whole process, which other tests in the same process can change. The timing targets of Adjustment 14 are unchanged.

## Architecture

### Where the new code lives (steering `structure.md`)

```
lib/
  core/
    features/
      <name>/index.js        pure Feature_Logic_Module (Node-runnable, no browser globals)
      registry.js            Feature_Registry: names, requires, pages  (NEW, pure)
      channels.js            featureChannel(name) -> "loupe:<name>"     (NEW, pure)
      parts.js               versioned parts, staleKeys, scene hash     (NEW, pure, shared by sharp + picture-tracking)
    markers/frame.js         + markerLayout(W, H, block, size)          (CHANGED)
    contract.js              + features validation                      (CHANGED)
    protocol.js              + feature-channel helpers, `unretain` type (CHANGED)
  features/
    <name>/index.js          browser Feature_Module (startScreen/startLens/startSim hooks)
    <name>/...               the Feature's own browser helpers
  vendor/three/              three.module.js, three.core.js, licence, sha256  (NEW, vendored)
  screen/screen-page.js      + Feature_Context + feature loader call     (CHANGED)
  lens/lens-page.js          + Feature_Context + feature loader call     (CHANGED)
  sim/simulator-page.js      + realistic-camera + true-pose/error report (CHANGED)
  network/room-client.js     + per-feature channel send/subscribe        (CHANGED)
  ui/
    feature-loader.js        Feature_Loader (dynamic import + lifecycle)  (NEW, browser)
    slots.js                 Tool_Column, Button_Slots, screen buttons    (NEW, browser)
    metrics.js               Metrics_Store                                (NEW, browser)
  index.js                   + loadFeatureLogic, FEATURE_REGISTRY         (CHANGED)
server.mjs                   + `unretain` case (Host removes a retained key)  (CHANGED)
tests/
  apps/<name>-app.js         one small Test_App per Feature
  features/*.test.js         per-Feature tests
  <shared>.test.js           extension-point tests
```

`lib/core/features/*` imports only from `lib/core/` and `node:` built-ins, so the existing "pure core" structure test keeps passing. `lib/features/*` is browser code and may import from `lib/core/`, the role folders and — for `layer3d`/`showcase` only — `lib/vendor/three/`. `lib/index.js` and the page modules contain **no static import** of `lib/features/` or `lib/vendor/three/` (Req 2.3); those arrive only through dynamic `import()`.

### Build order (A4)

1. Extension points: Requirements 1–7 (this design's §"Extension points"), one PR.
2. First wave (no cross-Feature deps): `zoom`, `thumb`, `draw`, `numbers`, `mic`, `tilt`, `flashlight`, `clock`, `realistic-camera`, `marker-size`.
3. Second wave: `layer3d`, `wand`, `sharp`, `picture-tracking`+`faint-markers`, `showcase` (after `layer3d`), `class-mode`, `measure` (after `layer3d`). `picture-tracking` does not require `sharp` (A5) and does not wait for it: the scene change check and the part helpers it shares with `sharp` live in `lib/core/features/parts.js`, built with the extension points (A20). The `faint-markers` tests use the `realistic-camera` logic from the first wave.
4. Third wave (no cross-Feature deps, added after the second wave): `language` and `aim`. `aim` reads the Holding_Side of `thumb` through `ctx.features.thumb` when the App lists `thumb` before it, and needs nothing else. Alongside it, the library gained the changes of Requirements 25 to 27 (several screens in a Room, the App `api` members, the control look) and the Simulator tools of Requirement 21 criteria 11 to 16.

Because the hooks are stable after step 1, every Feature in steps 2–3 is added by creating only its own files (Req 7.10).

## Components and Interfaces

The components divide into two groups: the **extension points** (Requirements 1–7), built first, and **the Features** (Requirements 8–21), built on top of them.

### Extension points (Requirements 1–7)

#### 1. Feature_Registry (Req 1.7, 1.8)

`lib/core/features/registry.js` — pure, no browser globals.

```js
// Each entry: requires (Features that must load first), pages it runs on.
export const FEATURE_REGISTRY = Object.freeze({
  layer3d:           { requires: [],          pages: ['lens'] },
  draw:              { requires: [],          pages: ['screen', 'lens'] },
  wand:              { requires: [],          pages: ['screen', 'lens'] },
  thumb:             { requires: [],          pages: ['lens'] },
  zoom:              { requires: [],          pages: ['lens'] },
  sharp:             { requires: [],          pages: ['screen', 'lens'] },
  'marker-size':     { requires: [],          pages: ['screen', 'lens'] },
  'picture-tracking':{ requires: [],          pages: ['screen', 'lens'] },
  'faint-markers':   { requires: [],          pages: ['screen', 'lens'] },  // lens part sets the Detector options
  mic:               { requires: [],          pages: ['lens'] },
  tilt:              { requires: [],          pages: ['lens'] },
  flashlight:        { requires: [],          pages: ['lens'] },
  clock:             { requires: [],          pages: ['screen', 'lens'] },
  showcase:          { requires: ['layer3d'], pages: ['screen', 'lens'] },
  'class-mode':      { requires: [],          pages: ['screen', 'lens'] },
  numbers:           { requires: [],          pages: ['screen', 'lens'] },
  measure:           { requires: [],          pages: ['screen', 'lens'] },  // screen shows and stores the summary
  language:          { requires: [],          pages: ['screen', 'lens'] },  // the screen counts the languages being read
  aim:               { requires: [],          pages: ['lens'] },
  'realistic-camera':{ requires: [], pages: ['simulator'], simulatorOnly: true },
});

export function isFeatureName(name) { return Object.hasOwn(FEATURE_REGISTRY, name); }
export function featuresForPage(normalized, page) { /* filter by pages */ }
```

`lib/core/features/channels.js`:

```js
export const FEATURE_CHANNEL_PREFIX = 'loupe:';
export function featureChannel(name) { return FEATURE_CHANNEL_PREFIX + name; }
export const PHONE_CHANNEL = 'loupe:phone';  // library channel (Phone_Colour, Marker_Frame size), not a Feature_Channel
export function isFeatureChannel(ch) {
  return typeof ch === 'string' && ch.startsWith(FEATURE_CHANNEL_PREFIX) && isFeatureName(ch.slice(FEATURE_CHANNEL_PREFIX.length));
}
export function featureOfChannel(ch) { return isFeatureChannel(ch) ? ch.slice(FEATURE_CHANNEL_PREFIX.length) : null; }
```

Both are re-exported from `lib/index.js` as `FEATURE_REGISTRY` and `featureChannel` so tests use public interfaces only (Req 22.1, 22.12).

#### 2. `features` in the App_Contract (Req 1.1–1.6)

`validateApp` in `lib/core/contract.js` gains a `features` normaliser that runs after the existing checks and before returning. The `id` reservation already rejects `id === 'loupe'`; it is widened to reject any id starting with `loupe` in any case (Req 1.6, A2).

Normalisation algorithm:

1. Absent `features` → `features: []` (Req 1.1).
2. Not an array → fault `features: expected an array`.
3. For each entry: a string `name`, or `{ name, options }` with `isPlainObject(options)`. Any other shape, or `options` not a plain object, is a fault that names the entry index and value (Req 1.3).
4. Unknown `name` (not in `FEATURE_REGISTRY`) → fault naming it (Req 1.3). Duplicate `name` → fault naming it (Req 1.3). `realistic-camera` → fault explaining it is Simulator-only (Req 1.4).
5. Collect all faults and throw **one** error listing every faulty entry (Req 1.3), consistent with the existing "Invalid app: a; b; c" format.
6. Expand requires (Req 1.5, A5): build the normalized list by visiting each listed Feature and, depth-first, inserting every transitive required Feature **before** it, de-duplicated, preserving first-seen order otherwise. Options default to `{}`. Result: `features: [{ name, options }]` with every required Feature present and ordered before its dependents.

```js
// in validateApp, after scene/meta checks:
const features = normalizeFeatures(app.features, faults); // pushes faults, returns [] on fault
...
return { id, scene, screen: app.screen, lens: app.lens, meta: app.meta, features };
```

Pure; no browser globals (Req 1.8).

#### 3. Feature_Loader (Req 2)

`lib/ui/feature-loader.js` (browser). Started by each page after the App is validated and before the App's `setup` is called (Req 2.2).

```js
// startFeatures({ page, app, makeContext, importFeature }) -> handle
//   page         'screen' | 'lens'
//   makeContext  (name, options) -> Feature_Context  (page-specific, below)
//   importFeature(name) -> Promise<module>  (default: dynamic import of lib/features/<name>/index.js)
// handle: { api, results, stopAll() }
//   api      map name -> Feature_Api, given to the App as api.features
//   results  [{ name, ok, error }]
```

Behaviour:
- For each `{ name, options }` of `app.features` whose registry `pages` include `page` (Req 2.1), in list order (Req 2.2): `const mod = await importFeature(name)`, then `const started = await mod.start(context, options)`. `start` returns `{ api, stop }`.
- Only listed Features that run on the page are imported; no other module is touched (Req 2.1, 2.4). `importFeature` resolves `lib/features/<name>/index.js` relative to the page module's own URL; the path is computed, never statically imported, so bundler-free Node import analysis sees no static edge (Req 2.3).
- On import failure, option rejection, or a throwing `start`, the loader records `{ name, ok: false, error }`, shows the message in the page (through the page's error panel), and continues with the next Feature; the page handle's `features[name]` is a stub `Feature_Api` with `state: 'unavailable'` and the error. The page-level `start` still resolves to a running page handle; its `results` carry `{ name, ok: false, error }` for the failed Feature (Req 2.5), and the App and the other Features keep running. The shown message is removed on `stop()` (Req 2.5) because it is adopted by the mount.
- `stopAll()` stops started Features in **reverse** order (Req 2.6); each Feature's `stop` removes its own elements/listeners/timers/sensor subscriptions/media tracks/room subscriptions. The loader asserts (in tests) that after `stopAll` the page mount has no residual Feature elements or listeners.
- `api.features` holds a `Feature_Api` per started Feature under its name, and nothing for unlisted Features (Req 2.8).

`lib/index.js` adds (Req 2.7, A7):

```js
export async function loadFeatureLogic(name) {
  if (!isFeatureName(name)) throw new Error(`Unknown feature "${name}"`);
  return import(`./core/features/${name}/index.js`);
}
```

Because the path is a template string, `lib/index.js` statically imports no Feature logic (Req 2.3, 2.4).

#### 4. Feature_Context on the Screen_Page (Req 3)

`startScreen` builds, per started Feature, a `Feature_Context` object. The draw stages are plugged into the existing render loop: the loop today clips to the scene, fills white, calls `app.screen.draw`, then draws the marker frame last. The Feature stages wrap this:

```
for each frame (inside the scene clip, scene coordinates):
  featureDrawUnder(g, time)        // Req 3.1 under-scene stage, all features in load order
  app.screen.draw(g, api, time)
  featureDrawOver(g, time)         // Req 3.1 over-scene stage
(after restore, CSS pixels, above the marker frame:)
  drawMarkerFrame(g, markers)      // unless a feature hid it (marker-size, picture-tracking)
  featureDrawPage(gCss, time)      // Req 3.2 page overlay stage (panels/buttons outside scene)
```

`Feature_Context` (screen) shape:

```js
{
  page: 'screen',
  scene: { width, height },
  look: { paper, background },              // the App's colours (Req 3.10); faint-markers derives its colours from `background`
  // draw stages (register a callback; returns an unregister fn)
  onDrawUnderScene(fn), onDrawOverScene(fn), onDrawPage(fn),   // Req 3.1, 3.2
  // marker frame settings (Req 3.3, 3.4)
  markerFrame: {
    getSize(), getScale(), setScale(scale),  // marker-size (scale 1 to 2.6; the size is in scene units); isFaint(), setFaint(on) for faint-markers (deeper strip)
    getColors(), setColors(darkCss, lightCss),  // faint-markers (the light colour is also the strip colour)
    isShown(), setShown(bool),             // picture-tracking
  },
  renderScene({ width, height, withFrame }) -> canvas,  // Req 3.5 (used by sharp and picture-tracking)
  onPhoneJoin(fn), onPhoneLeave(fn),        // Req 3.6
  room: { /* see §6 screen */ },
  metrics: metricsStore,                    // §7
  buttonSlot(spec) -> removeFn,             // Req 5.6
  phoneColor(phoneId),                      // Phone_Colour of a Phone (Req 7.7); null for a Phone it does not know (Req 26.6)
  phones(),                                 // ids of the connected Phones
  features,                                 // Feature_Apis of the Features started before this one (A5)
  guard(fn)                                 // returns fn wrapped in the page guard: errors are logged with the Feature's name, calls after stop() do nothing (Req 3.7 / 4.12)
}
```

The frame is painted as Req 3.8 says (the whole window in Paper, the inside of the strip in the App's background, the scene, then the Markers); the page's own keyboard handling is in Adjustment 15.

`setScale` sets a pending Marker_Scale (Req 3.4; it replaces `setSize`: the size now follows the window, see Adjustment 12). The page computes `frameGeometry` for its window, announces `{ size, seq, win, faint? }` as the retained library message `marker-frame` on `loupe:phone` (Adjustment 13, Req 14.6) when size or window changed, then rebuilds `markers = buildWindowFrame(win, block, size)` and draws it from the next animation frame. There is no cap on the scale: the side is limited to 22% of the window's shorter side by the formula. (`markerLayout(w, h, block, size)` lays out a rectangle, so the number of Markers follows the size; see Adjustment 4 and §14.) `renderScene({ withFrame: true })` returns the whole window as shown, `withFrame: false` the scene alone. `setColors`/`setShown` set fields the marker-frame drawing reads. `renderScene` draws the current app scene (optionally with the frame) into an offscreen canvas of the requested size by replaying `app.screen.draw` under a scaled transform; it reuses the same guarded call path. Every Feature draw stage runs inside the existing `call()` guard so a throwing Feature is logged and the page keeps drawing (Req 3.7).

#### 5. Feature_Context on the Lens_Page (Req 4)

The lens loop today: grab frame → detect → solve → hold → pair → draw shown picture → compute `Hcss` → draw app layer through the mesh → set gestures. The Feature hooks splice in at named points:

```
analysed frame ready:
  ctx.onFrame({ gray, width, height, time, markers, Hdetection|null })   // Req 4.1
tracking source resolution (when markers give no H):
  H = firstNonNull(featureTrackingSources(frame))                        // Req 4.4  (picture-tracking)
homography in use changes:
  ctx.onHomography({ Hdetection, Hcss, source })  source: markers|picture|held  // Req 4.2
tracking state changes:
  ctx.onTracking(trackingBool)                                           // Req 4.3
view resolution (zoom/freeze):
  { shownFrame, Hcss, zoom, center } = applyViewHooks(...)               // Req 4.7
drawing:
  featureDrawUnderLayer(gScene, time)   // over camera, under app layer, scene coords (Req 4.5)
  app.lens.draw(lg, api, time)
  featureDrawOverLayer(gCss, time)      // over app layer, CSS px (Req 4.5)
input:
  claim = featureInputClaim(touchPoints)  // Req 4.8, 4.9
```

`Feature_Context` (lens) shape:

```js
{
  page: 'lens',
  scene: { width, height },
  look: { paper, background },  // the App's colours, as on the screen (Req 3.10)
  root, document, window,  // the page's mount element, its document and its window (the same ones the lens page uses; fake ones in tests)
  onFrame(fn), onHomography(fn), onTracking(fn),     // Req 4.1–4.3
  addTrackingSource(fn),   // fn(frame) -> { Hdetection, ref, source } | null  (Req 4.4)
  onDrawUnderLayer(fn), onDrawOverLayer(fn),         // Req 4.5
  addElement(el),          // own canvas above camera, below Tool_Column (Req 4.6)
  view: { set({ zoom, center, frozen }), clear() },  // Req 4.7
  inputClaim: { grab(predicate), release() },        // Req 4.8, 4.9
  deliverGesture(kind, event),  // tap|drag|pinch|twist into app handlers, source=name (Req 4.10)
  cameraTrack(),           // MediaStreamTrack when lens opened the camera, else null (Req 4.11)
  toScene(cssPoint), toCss(scenePoint),  // through the Homography in use (incl. view)
  room: { sendToHost, on },                // §6 lens
  toolSlot(spec) -> removeFn,              // Req 5.1
  buttonSlot(spec) -> removeFn,            // Req 5.2
  slots: { setLayout(layoutFn) },          // Req 5.7 (used by thumb)
  sensors,                                 // Sensor_Source, replaceable by the start option `sensors` (Req 4.13)
  markerLayout: { set(layouts), onFrame(fn) },  // layouts to pair detected Markers against; fn({ size, seq, win, layout }) on each
                                           // Marker_Frame message from the screen (Req 4.14, Adjustments 4 and 13)
  detectorOptions: { set(options) },       // Detector options from the next frame (Req 4.15)
  phoneColor(),                            // this Phone's Phone_Colour from the screen in view (Req 7.7, 26.5)
  screenNumber(), screens(),               // the screen in view and every screen of the Room (Req 25, 26.5)
  onScreenChange(fn) -> off,               // fn({ screen, previous }) when the lens turns to another screen, and once on joining (Req 25.8)
  features,                                // Feature_Apis of the Features started before this one (A5)
  truePose(),                              // True_Pose under the Simulator, else null (Req 7.8)
  metrics: metricsStore,                   // §7
  permissionButton(spec),                  // §7.2 helper
  guard(fn),                               // returns fn wrapped in the page guard: errors are logged with the Feature's name, calls after stop() do nothing (Req 3.7 / 4.12)
}
```

**View hook (Req 4.7, used by `zoom`).** The view state `{ zoom (1..6), center (CSS point), frozen (bool), frozenFrame, frozenHcss }` is owned by the lens and applied once per frame to three things identically:
- the shown picture: when `zoom>1`, draw the magnified region of the camera picture around `center`; when `frozen`, draw `frozenFrame` instead of the live frame;
- the App layer: `Hcss` used for the mesh becomes `view ∘ Hbase` where `Hbase` is the live or frozen homography and `view` is the zoom-about-center affine `scaleAbout(center, zoom)`;
- touch mapping: `gestures.setHomography(view ∘ Hbase)`, so a touch maps to the scene point drawn under the finger (Req 12.10). This reuses `scaleHomography`-style composition via `multiply3`.

The detector keeps running on the **full** camera frame even while `zoom>1` (Req 12.7): zoom affects only display and mapping, never detection input.

**Input claim (Req 4.8, 4.9).** `gesture-input.js` gains a claim layer: before the reducer sees a pointer sample, the lens asks each active claim's `predicate(point)`; if a claim takes a pointer id, that id's events go to the claiming Feature via a callback and are withheld from the reducer (so the App never sees them). A claim is `{ predicate, onDown, onMove, onUp }`. Only one claim may hold a given pointer; claims are tried in Feature load order. Releasing returns pointers to the reducer. This is the single edit to `gesture-input.js`; after it, `draw`, `wand` (Touchpad), `zoom` (pinch) and `showcase` (pinch/twist) add claims without touching the file (Req 7.10).

#### 6. Feature channels and the Room_Client (Req 6)

`room-client.js` gains a **channel registry** parallel to the single app channel. Today it tags app sends with `appChannel` and drops inbound whose channel ≠ `appChannel`. The change:

- `client.feature(name)` returns a per-Feature handle bound to `featureChannel(name)`:
  - screen: `sendToPhone(id, body)`, `sendToAll(body)`, `sendRetained(key, body)` (Req 6.4) — same envelopes (`to`/`all`) but with the feature channel; retained keys are namespaced per channel by the relay already (`${channel}\u0000${key}`), so Features cannot collide with the App or each other. `removeRetained(key)` sends `unretain` for the Feature_Channel and key (Adjustment 10, Req 6.9).
  - lens: `sendToHost(body)` (Req 6.4) — uses the **same outbox and ordering** as app `up` messages (Req 6.5), so feature messages queue while Reconnecting/Host_Gone exactly like app messages.
  - both: `on(fn)` to receive messages on that channel only.
- Inbound routing (`onText`): `to`/`all`/`up` messages whose channel equals `appChannel` go to the app listener (unchanged, Req 6.3); whose channel is a feature channel go **only** to that feature's listener set (Req 6.2); anything else is dropped. A Feature never receives another Feature's or the App's messages (Req 6.2).
- **Rate cap (Req 6.8):** each feature handle holds a token counter allowing 30 sends/second (sliding one-second window); over-rate sends are dropped with a one-time console warning, except sends tagged `{ parts: true }` which bypass the cap (the parts of one Sharp_Copy or one Scene_Fingerprint and the removals that follow them, Adjustment 5, Req 6.8).
- **Size guard (Req 6.6):** each feature send runs `build()` first (as app sends already do); on `Message exceeds the ... limit`, the feature handle throws an error naming the Feature and the byte size and sends nothing.
- **Phone_Colour (Req 7.7).** The Relay alone sends the library `screen` message, so the colour cannot ride in it without a server change. Instead the Screen_Page sends each Phone, on join and on resume, a `to` message on the reserved library channel `PHONE_CHANNEL = 'loupe:phone'` (defined in `lib/core/features/channels.js`, re-exported by `lib/core/protocol.js`; `isFeatureChannel` is false for it) with body `{ color }`. `phone` is not a Feature_Name and App ids cannot start with `loupe`, so the channel never collides. The Room_Client routes it to the lens page, which gives it to every Feature_Context as `phoneColor()`.
- The relay (`server.mjs`) already routes `to`/`all`/`up` by opaque channel and never inspects channel names. Its only change is the Feature-agnostic `unretain` case of Adjustment 10, made with the extension points; after that, no Feature needs a server change (Req 6.7, 6.9). Retained feature messages are kept and replayed to late/rejoining phones by the existing retained map (Req 13.8, 18.7, 19.2), minus the keys the Host removed.

#### 7. Metrics, permissions, common rules (Req 7)

`lib/ui/metrics.js`:

```js
// createMetricsStore() -> { set(name, value, unit), entries(), clear() }
// entries(): [{ name, value, unit }] in insertion order; set() updates in place.
```

Both pages create one store and pass it in every `Feature_Context` and expose it on the page handle for tests (Req 7.1). The library seeds the baseline numbers (Req 20.3, 20.4) so the `numbers` Feature only reads.

**Permissions (Req 7.2–7.4).** `lib/ui/slots.js` provides `permissionButton({ label, request })` returning an element plus a small state machine `off → asking → on | unavailable`. The browser permission (mic/motion/torch) is requested **only inside the button's `click` handler** (a user gesture). On denial or missing capability it shows a named message, sets the Feature_Api `state` to `unavailable`, and leaves the App and other Features running (Req 7.3). Every permission-using Feature_Api exposes `state` ∈ `{off, asking, on, unavailable}` (Req 7.4).

**Common rules.** Features start with sound off (Req 7.5; the pages already start muted). Camera frames and mic audio never go to the room; feature send paths carry only numbers/strings/base64 of the screen's own scene, never camera pixels (Req 7.6). Isolation (Req 7.10) is guaranteed structurally: after the extension points, a Feature is added by creating `lib/features/<name>/`, `lib/core/features/<name>/`, its own vendored files, its Test_App and its tests — no shared file changes.

#### Tool_Column and Button_Slots (Req 5)

`lib/ui/slots.js` provides the shared slot manager used by both the lens default layout and the `thumb` Feature:

- `toolSlot({ label, icon, on, onPress }) -> remove` adds a tool; tools render in a column at the right edge by default (Req 5.3), each ≥ 48×48 CSS px, non-overlapping (Req 5.4). A tool press calls its handler once and is not delivered to any App touch handler (Req 5.5) — the tool element sits above the camera canvas and stops propagation.
- `buttonSlot({ label, size: 'big'|'small', onPress, onRelease }) -> remove` adds an action button; buttons render in a row at the bottom edge by default (Req 5.3), ≥ 48×48 CSS px.
- When `thumb` is enabled, it **takes over** slot placement (Req 11.4, 11.5): the slot manager exposes `setLayout(layoutFn)` and `thumb` installs its thumb-reach geometry; all other Features keep calling `toolSlot`/`buttonSlot` unchanged.
- Screen: `buttonSlot({ label, onPress }) -> remove` adds a button outside the scene area, ≥ 32×32 CSS px (Req 5.6), rendered in the page overlay stage.

#### Control look (Req 27)

`lib/ui/loupe.css` holds the whole look of the controls; `slots.js` sets only placement and touch handling inline. Every colour, font, radius and shadow is a custom property with a default, so the look is one set of names (`CONTROL_LOOK` in `lib/ui/slots.js` maps the key to the property):

| key | property | default use |
|---|---|---|
| `accent` | `--loupe-accent` | on tools, pressed buttons, Big_Button ring, focus ring (`#7cffb2`) |
| `accentText` | `--loupe-accent-fg` | text on an accent fill (`#000`) |
| `background` | `--loupe-button-bg` | control fill (`rgba(0,0,0,.55)`) |
| `text` | `--loupe-button-fg` | control text (`#fff`) |
| `border` | `--loupe-button-border` | control border (`rgba(255,255,255,.5)`) |
| `font`, `labelFont` | `--loupe-font`, `--loupe-label-font` | text, and the Short_Label font |
| `radius`, `shadow` | `--loupe-radius`, `--loupe-shadow` | corner radius (`50%`) and shadow |

`applyControlLook(el, look)` checks every key against `CONTROL_LOOK` and every value for a non-empty string (a `TypeError` names the key), sets the properties on `el.style`, and returns a function that puts the previous values back. `createLensSlots(mount, { look })` applies `app.lens.look` to its container (Req 27.5); `thumb` applies its `look` option to the page root, so that the Permission_Buttons and the Language_Picker follow too, and undoes it on stop. A tool spec takes `short` (the Short_Label drawn by `.loupe-tool[data-short]::after`, the first word of the label up to 7 characters when not given, and none for a tool without an icon), `color` (the tool's own `--loupe-accent`) and `swatch` (sets `--loupe-swatch`; `.loupe-tool.swatch::before` draws the white-ringed dot in place of the icon); a button spec takes `icon` (`data-icon`, drawn above the label) and `color`. The on state is the class `on`, a pressed button the class `pressed`. A Button_Slot press calls `navigator.vibrate(12)` inside a try, so a phone that cannot vibrate presses as before. The lens page sizes its body to `visualViewport` (or the window), uses `100dvh` in CSS, reads the safe-area insets through a hidden probe (`env(safe-area-inset-*)`), and lays the controls out again when the visible area changes (`mount.fitVisible()`, `mount.insets()`, `mount.watchView(fn)`, Req 27.7).

#### App `api` members (Req 26)

The lens page builds the mapping once per frame (`Hcss`, the scene-to-CSS Homography of what is shown, view included) and keeps `shownH` (scene to Detection_Picture), its picture size and the sign of the homogeneous `w` for points in front of the camera. From these, one set of functions serves the App `api` and every Feature_Context alike:

- `tracking()` is `Hcss !== null`.
- `toScene(p)` is `unmapPoint(Hcss, p)` and `toCss(p)` is `mapPoint(Hcss, p)`, both `null` without `Hcss`.
- `viewCenter()` is `toScene` of the middle of the lens view, or `null` when the result is not finite or lies behind the camera (`sign(w(Hcss, p)) ≠ shownFront`). Features that aim (`aim`, `wand`) call `toScene` of the view centre themselves.
- `pose()` is the Phone_Pose of `shownH` from `poseFromHomography` (the pure code of `layer3d`) with the Focal_Length of `resolveFocalLength` (the Simulated_Camera's `f`, scaled to the shown picture, else the 68° default), cached for one `shownH`. It returns `{ distance, position, angle, R, f }`: `distance = |position.z|`, `angle = acos(|matrix[8]|)` in degrees (the cosine between the optical axis and the screen's normal), `R` the quaternion, `f` the Focal_Length. `null` without a Homography.
- `myColor()` is the Phone_Colour of the screen in view (`current.color`, else the last colour received); `screenNumber()` and `screens()` follow §"Several screens".

The screen page gives its App `api` `phoneColor(phoneId)` (the colour this screen sent, `null` for an unknown or departed Phone) and `screenNumber()` (`client.screenNumber`).

#### Several screens in one Room (Req 25)

**Wire (`lib/core/protocol.js`).** `MAX_SCREENS = 3`. `host` takes `add: true` (join an existing Room as another screen, or create it) and `number` (the Screen_Number a returning screen held). `screen` takes `screens` (a non-empty list of at most 3 distinct Screen_Numbers, the Room's first first). `to`, `all` and `up` take `screen` (a Screen_Number). A Room with one screen sends none of the new fields, so a one-screen Room behaves as before.

**Relay (`server.mjs`).** A Room holds `screens: [{ conn, number, graceTimer, retained, pending, pendingUps }]` in joining order. A plain `host` stands for the first screen (the old behaviour: `host-conflict` while it is connected; a return within the grace period). `host` with `add` or with a `number` the Room no longer holds adds a screen, answering `room-full` when the Room already has 3. The new screen hears `joined` for every Phone in the Room, and the Phones hear the new `screen` message with `screens`. Retained messages are per screen: a Phone gets each screen's retained messages, tagged with that screen while there are several; a returning screen gets only its own. A screen's `to` and `all` messages are tagged `screen: number` while there are several screens. A Phone's `up` goes to the screen it names (else the first); for a screen that is gone, other screens keep the Room alive and the message waits in `pending` (at most 200 `up` messages, the oldest dropped), while in a one-screen Room the Phones keep their own queue until `host-back`. When a screen's grace period ends, `removeScreen` frees its number and tells the Phones the screens left, and the Room closes with its last screen. `dropConnections` filters get `number`.

**Room_Client.** `addScreen` (host) sends `add: true`, and a host that knows its Screen_Number sends it as `number` when it hosts again. `screens` is emitted after each `screen` message; `setTargetScreen(number)` makes a Phone's `up` messages carry `screen` while the Room has several screens and the number is one of them; inbound `message` and `library` events carry `screen` when the message had it. The `room-full` error stops a host client and shows the status `room-full`.

**Screen_Page.** A `room` start option or URL parameter is the Room to join; without it the page makes a random one. The page's join QR code is built for that Room. `Q` toggles the Join_Panel (Adjustment 15), and the handle reports `joinShown`. Each screen uses `blockIndexForScreen(Screen_Number)` for its Marker_Block.

**Lens_Page.** `screens` is a `Map` of Screen_Number to `{ number, block, frameMarkers, frameWin, frameFaint, frameSize, frameSeq, color }`; `ids` is the union of every block's ids, so the Detector looks for every screen. `primary` is the Room's first Screen_Number: library messages without a `screen` tag belong to it. After each detection, with several screens, `screenInView(markers)` picks the screen with most Markers in its block (the current one on a tie) and `turnTo` switches: it resets the smoothing filter and the tracking hold, clears `layoutOverride`, tells the Features the new Marker_Frame (`markerLayout.onFrame`), runs the `onScreenChange` hooks and `app.lens.onScreenChange`, and sets the Room_Client's target screen. Only that screen's Markers count for the Marker statistics, and `isTrackingLost` is asked for its block.

## The Features

Each Feature is one browser module `lib/features/<name>/index.js` exporting `start(ctx, options)` (and, for Simulator Features, a simulator entry), plus pure logic in `lib/core/features/<name>/index.js` reached by `loadFeatureLogic(name)`. `start` returns `{ api, stop }`; `api` is what the App sees at `api.features[<name>]`.

### 8. `layer3d` — 3D layer and Gyro_Bridge (Req 8)

**Layout.**
- `lib/core/features/layer3d/pose.js` — pure: `poseFromHomography(Hdetection, f, scene)` and `projectionFromPose(pose, f, viewport)`.
- `lib/core/features/layer3d/gyro.js` — pure: `createGyroBridge()` integrating device-orientation quaternions.
- `lib/features/layer3d/index.js` — browser: loads three.js, owns a WebGL canvas added through `ctx.addElement`, wires sensors.

**three.js loading (Req 8.1, 8.2).** `start` does `const THREE = await import('../../vendor/three/three.module.js')` (dynamic, so no static edge), exposes `api.THREE = THREE`. Only `layer3d`/`showcase` reach it; Apps use `api.features.layer3d.THREE` and never import vendor paths (A8).

**Pose from homography (Req 8.3–8.5, 8.13).** The scene plane is at z=0 in Scene_Space (x,y in scene units, z toward viewer). Given the 3×3 homography `H` (scene→detection pixels) and intrinsics `K` (focal `f`, principal point at picture centre), the plane-induced homography factorises as `H ≈ K [r1 r2 t]`. Algorithm (classic Zhang decomposition, pure):
1. `B = K⁻¹ H`. Columns `b1,b2,b3`.
2. `λ = 1 / ‖b1‖` (and average with `1/‖b2‖`). `r1 = λ b1`, `r2 = λ b2`, `r3 = r1 × r2`, `t = λ b3`.
3. Orthonormalise `[r1 r2 r3]` to the nearest rotation via a small polar step (Gram–Schmidt then cross-fix). Return `{ R (quaternion), t }`.
Without a given `f`, the default comes from a 68° field of view across the longer side of the camera picture (Adjustment 3, Req 8.14). Position accuracy within 2% and rotation within 1° of the Simulator True_Pose for known `f` (Req 8.4) is a pure test against `viewHomography`. The projection matrix built from `(R,t,f)` maps a z=0 scene point within 1 CSS px of the 2D `Hcss` mapping (Req 8.5) — tested by comparing `projectionFromPose` output to `mapPoint(Hcss, p)`.

**Depth windowing (Req 8.6, 8.7).** Objects at z>0 (in front of the screen, toward the viewer) render over the whole view including outside the screen outline. Objects at z<0 render only inside the screen outline (stencil = the screen quad), like a window. Implemented with a three.js stencil pass: draw the screen quad to the stencil buffer, render z<0 content with `stencilFunc` limiting to inside, render z>0 content unmasked.

**Gyro_Bridge (Req 8.8–8.12).** `createGyroBridge()` keeps the last tracked `{R,t}` and the device-orientation quaternion at that moment. While tracking is lost and orientation is available, the bridged pose = `Rtracked ∘ (Qnow · Qanchor⁻¹)`, position held at `ttracked` (Req 8.8). Integrating 2 s at 30°/s stays within 2° (Req 8.9) — pure test feeding a synthetic orientation stream. After 5 s bridged without a tracked frame, hide 3D content and show "point at the screen" (Req 8.10). On reacquire, interpolate (slerp R, lerp t) from bridged to tracked over 200 ms (Req 8.11). If orientation is unavailable/denied, hide 3D content while lost and show the motion-sensor message (Req 8.12).

**API.** `{ THREE, scene (THREE.Scene), add(obj), remove(obj), pose(), state }`.

### 9. `draw` — drawing board (Req 9)

**Layout.** `lib/core/features/draw/strokes.js` (pure: stroke buffering, 0.1-unit rounding, 50 ms batching, colour assignment), `lib/features/draw/index.js` (browser).

**Lens side.** A draw tool via `ctx.toolSlot` toggles drawing (Req 9.1). While on and a Homography is in use, hold an input claim for one-finger touches (Req 9.2); each claimed touch point maps to Scene_Coordinates through `ctx.toScene` (the inverse of the Homography in use for the shown frame, including zoom and freeze) (Req 9.2). Round-trip within 1 CSS px (Req 9.3) follows from using the same `Hcss` the lens draws with. The in-progress stroke is drawn immediately under the finger in the over-layer stage (Req 9.4). New points are flushed to the host at ≥ every 50 ms, rounded to 0.1 units (Req 9.5) on the `loupe:draw` channel. While Tracking_Lost and Frozen_View off, no points are added (Req 9.9).

**Screen side.** On stroke messages, draw each Stroke on the board over the app scene in the sending Phone's colour and the given scene-unit width (Req 9.6). Colours come from a palette of ≥ 8, assigned per Phone id deterministically (Req 9.7, shared palette helper). App functions: `listStrokes()`, `clear()`, `onStroke(cb)` with the Phone id (Req 9.8).

**Tools, erase, expiry and keys (Req 9.10–9.15).** The lens makes four tools in a row: Draw (✎), Erase (⌫), Size (●, only when `sizes` is not empty) and Color (◐, only when `colors` is not empty). Erase ends the open line, drops the lingering copies and sends `{ erase: true }`; the screen calls `board.erase(phoneId)` and sends `{ erased: phoneId }` to all Phones (the lens clears its lingering lines only on `{ cleared: true }` and on its own erase). **C** on the Screen_Page calls `board.clear()` and sends `{ cleared: true }` (Adjustment 15). Size steps `sizes` (multiples of `width`; `[0.5, 1, 2]` by default, shown as THIN, MID, THICK) and starts on the step equal to 1 when there is one; Color steps through `0` (the Phone_Colour, `null` in the buffer) and then `colors`, shown by the Tool_Swatch (Req 27.3). A Stroke message is `{ id, width, color?, points: [[x, y], …], end }`; the screen draws in `message.color ?? phoneColor(from) ?? fallback`. The Board keeps each Stroke's age from the first `expire(now, maxAge)` after its latest message, with `now` taken from the frame time of the over-scene stage, so a hidden page ages nothing; `expireMs` defaults to 180000 (0 keeps Strokes). The Board keeps at most 2000 Strokes and 20000 points per Stroke, and a message at most 200 points.

**API (screen).** `{ listStrokes, clear, erase(phoneId), onStroke }`. **API (lens).** `{ isDrawing(), setDrawing(bool), myColor(), erase(), width(), setWidth(w), color(), setColor(c) }`; `setWidth` takes scene units within 0.5 to 500 and `setColor` takes `'#rrggbb'` or `null` (the Phone_Colour).

### 10. `wand` — pointer, gestures, Touchpad (Req 10)

**Layout.** `lib/core/features/wand/index.js` (pure: Flick, Wand_Twist, Shake classifiers over timed samples; Touchpad movement), `lib/features/wand/index.js` (browser).

**Pointer (Req 10.1–10.3).** While on and the Phone has a pointer (the view centre mapped back to the scene by the camera's Homography, by the Pointer_Bridge, or by the Touchpad), send it to the host at ≤ 30 msg/s (Req 10.1), and one message with `p: null` when the pointer goes. The screen draws each Phone's Wand_Pointer in its colour with a 500 ms Trail (Req 10.2). Distinct colour per Phone from a ≥ 8 palette; the lens shows its own colour (Req 10.3).

**Gesture classifiers (pure, Req 10.14).**
- **Flick (Req 10.4):** Aim_Point speed > 1.5 scene-widths/s sustained < 250 ms then slowing → Flick with direction.
- **Wand_Twist (Req 10.5):** phone roll about the view axis > 45° within 400 ms → Twist with direction. Roll comes from device orientation, or from the homography when motion is unavailable (Req 10.13).
- **Shake (Req 10.6):** acceleration reverses ≥ 3 times within 1 s with magnitude > 12 m/s² → Shake. Needs motion; otherwise reported `unavailable` (Req 10.13).
Events are delivered to the App on both pages with Phone id and pointer position (Req 10.7).

**Pointer_Bridge, Edge_Arrow and Wrist_Line (Req 10.15–10.19).** `lib/core/features/wand/bridge.js` (pure) keeps the pointer while the camera does not see the screen. Each Homography the camera really saw (`source !== 'held'`) calibrates it with `bridge.calibrate({ H: Hcss, camera: cssCamera(...) }, time)`, where `cssCamera` finds the focal length and principal point in CSS px from the Homography pair of `onHomography`. After that `bridge.update(aim, centre, time)` returns `{ mode, pointer, H, gyroMs }`: `camera` while the camera gives an Aim_Point; else `gyro`, where the phone is taken to turn about its camera and the view moves by the rotation-only Homography `K Mᵀ K⁻¹` (`M` the rotation from now to the calibration, from the latest orientation reading when one came after the calibration, else from the integrated rotation rates, with the helpers of `layer3d/gyro.js`), and the pointer is where the view centre's ray meets the screen's plane; else `none`. Constants: `GYRO_MAX_MS` 60000, `SLIDE_MS` 300 (a switch between camera and gyroscope slides the pointer), `READING_FRESH_MS` 500, `FAR_SCENES` 20 (a bridged pointer further than 20 scene widths from the scene centre is pulled back along its direction). A phone that points away from the plane, or more than 60 s without the camera, has no pointer. The wrist roll `r` is `−rollFromHomography(H)` in whole degrees. `edgeArrow(point, scene, size)` returns `{ x, y, angle, points }` for a point outside the scene: the arrow's centre is the point clamped to 2.5 `size` inside the edge, `angle` points at the aim, `points` is the triangle; `null` inside. The screen draws the arrow in the Phone_Colour, the Wrist_Line (length 1.9 `size`, upright at roll 0, turned by `(roll − 90)°`) and a dashed ring for `m = 'gyro'`; the lens draws a crosshair at the view centre, dashed for `gyro`. The message is `{ p: [x, y] | null, g: [gesture], m, r }` (`m` and `r` only with a pointer; `parseWandMessage` refuses an unknown `m` and an `r` beyond ±360).

**Touchpad (Req 10.8–10.12).** The Touchpad turns on when the camera last gave the pointer `PAD_AFTER_LOST_MS` = 1200 ms ago and the Phone has no pointer since (`mode === 'none'`), or `PAD_AFTER_GYRO_MS` = 3000 ms ago while only the Pointer_Bridge carries it (Req 10.8); it stays on when tracking returns until the player turns it off with the pad tool (Req 10.9, latch). Wand and pad tools via `ctx.toolSlot` (Req 10.10). While on, hold an input claim and move the Wand_Pointer by relative finger movement with the A11 gain, clamped to the scene (Req 10.11). A pad tap delivers a tap at the pointer in Scene_Coordinates to the App's lens tap handler, source `wand` (Req 10.12, via `ctx.deliverGesture`).

**API.** screen: `{ onFlick, onTwist, onShake, pointers() }` with `pointers()` giving `[{ phoneId, color, x, y, mode, roll, outside, trail }]`; lens: `{ onFlick, onTwist, onShake, myColor(), wandOn(), setWand(on), padOn(), setPad(on), pointer(), pointerMode(), shakeState }` with `pointerMode()` one of `camera`, `gyro`, `pad` and `none`.

### 11. `thumb` — thumb-reach controls (Req 11)

**Layout.** `lib/core/features/thumb/layout.js` (pure: button geometry), `lib/features/thumb/index.js` (browser).

**Geometry (pure, Req 11.9).** `thumbLayout({ viewW, viewH, holdingSide, buttonCount })` returns positions: the Big_Button centre in the lowest 25% of height and within 30% of width from the Holding_Side edge (Req 11.1), ≥ 72×72 px (Req 11.2); Arc_Buttons on an arc around it, each ≥ 48×48 px, none overlapping each other or the Big_Button (Req 11.3); the Tool_Column along the Holding_Side edge above the arc (Req 11.4). Only enabled Features' tools appear (Req 11.5) because the column renders whatever `toolSlot` registered.

**Browser.** Installs itself as the slot layout (`slots.setLayout`). Holding_Side defaults to right, stored in `localStorage` (A10); a switch control mirrors everything to the other side and re-stores (Req 11.6). The App gets the Big_Button and Arc_Buttons via `ctx.buttonSlot` with press/release (Req 11.7). On view-size or button-count change, re-layout within one animation frame (Req 11.8). The side switch is a tool with the ✋ icon and the Short_Label `Right` or `Left`. Options: `holdingSide` and `look` (applied to the page root with `applyControlLook`, Req 27.5). Feature_Api: `{ state, holdingSide(), setHoldingSide(side), buttonSlot(spec) }`; `aim` reads `ctx.features.thumb.holdingSide()` (Req 11.11).

### 12. `zoom` — freeze and zoom (Req 12)

**Layout.** `lib/features/zoom/index.js` (browser). Logic is mostly the view hook (§5); the pure part is zoom-about-center composition, covered by `multiply3`/`scaleHomography` tests.

Freeze and zoom tools via `ctx.toolSlot` (Req 12.1). Freeze-on while a Homography is in use enters Frozen_View capturing the shown frame and its homography (Req 12.2); the lens keeps calling `app.lens.draw` each frame, draws the app layer glued to the frozen frame, and maps touches through the frozen homography even with the screen out of view (Req 12.3, via the view hook). Freeze-off returns to live (Req 12.4). Pressing freeze while Tracking_Lost stays live and shows the message (Req 12.5). Zoom tool sets Zoom_Factor 1..6 with a slider and a two-finger pinch held by an input claim (Req 12.6). While zoom>1: detector runs on the full frame (Req 12.7), the layer aligns within 1 CSS px of the magnified picture (Req 12.8, same `view ∘ Hbase`), the layer renders at ≥ one layer pixel per device pixel where the 2048 limit allows (Req 12.9, `layerRegion` already honours `maxPx`), and touches map through the magnified view within 1 CSS px (Req 12.10).

**API.** `{ frozen(), setFrozen(bool), zoom(), setZoom(n) }`.

### 13. `sharp` — sharp copy (Req 13)

**Layout.** `lib/core/features/parts.js` (shared pure helpers built with the extension points: versioned split and join, `staleKeys`, scene hash and change check), `lib/core/features/sharp/index.js` (pure: re-exports the part helpers with the Sharp_Copy constants `SHARP_LONG_SIDE = 1600`, `SHARP_QUALITY = 0.82`, `SHARP_PART_CHARS = 60000`, `SHARP_KEY_PREFIX = 'sc:'`), `lib/features/sharp/index.js` (browser).

**Screen (Req 13.1–13.6, 13.13).** Once per second at most (Req 13.2), the screen part renders a small gray copy of the scene (`ctx.renderScene({ width: 64, height: 36, withFrame: false })`, about 0.1 ms) and computes `sceneHash`. When the hash differs from the last sent one (Req 13.1, 13.2), it renders the scene at 1600 px on its longer side without the Marker_Frame (Req 13.3, 13.5), encodes it with `toBlob('image/jpeg', 0.82)`, converts it to base64 and calls `splitParts(base64, { version, prefix: 'sc:', maxChars: 60000, meta: { w, h } })`. It sends every part with `room.sendRetained(key, body, { parts: true })` (Req 13.4), then `room.removeRetained(key, { parts: true })` for every key of `staleKeys(previousMaxCount, n, 'sc:')` (Req 13.13, Adjustment 2). If the scene changes during an encode, the next check sends a newer copy; encodes never overlap. App `sendNow()` skips the hash check and the one-second wait once (Req 13.6).

**Lens (Req 13.7–13.10, 13.12).** A `createPartCollector()` from `parts.js` takes each part and returns a complete `{ v, data, meta }` only when all `n` parts of one `v` are present (Req 13.12). The lens decodes it with `createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))` (asynchronous, off the draw loop) and swaps it in when decoded. When a complete copy exists and a Homography is in use, it is drawn in the under-layer stage, in perspective over the screen area of the camera picture and under the App's layer (Req 13.7), using the same `Hcss` (scene→CSS) and `adaptiveLayerMesh` as the App layer. On join or rejoin, the relay's replay of the `sc:<i>` keys gives the current copy (Req 13.8). Incomplete or mixed parts leave the last complete copy on screen (Req 13.9). A tool via `ctx.toolSlot` toggles drawing on the lens (Req 13.10).

**Pure (Req 13.11).** `splitParts(text, { version, prefix, maxChars, meta, channel })` returns `[{ key, body }]`, one entry per part and as many as needed, each checked with `byteLength(build(...))` against the Message_Limit. `joinParts(parts)` returns the joined text or `null` unless all parts share one `v` and the count `n`. `staleKeys(prevMax, n, prefix)` returns the keys `prefix + i` for `n ≤ i < prevMax`. `sceneHash(gray, w, h)` is a 64-bit FNV-1a hash of the gray copy quantised to 32 levels (so JPEG-invisible noise does not count as a change), and `sceneChanged(a, b)` is `a !== b`.

### 14. `marker-size` — adaptive marker size (Req 14)

**Layout.** `lib/core/features/marker-size/index.js` (pure: the controller `decideMarkerScale` and a re-export of `markerLayout` from `lib/core/markers/frame.js`), `lib/features/marker-size/index.js` (browser). The layout function and its rule are in Adjustment 4.

**Lens → host (Req 14.1).** Once per second the lens part sends `{ tracking, medianPx, sinceMarkersMs }` on `loupe:marker-size`. `medianPx` is the median detected Marker side in Detection_Picture pixels (the mean of each Marker's four edge lengths), or `null` when no Marker is found. `sinceMarkersMs` is the time since this Phone last had a Homography from Markers (A17).

**Controller (pure, Req 14.2, 14.4, 14.5, 14.9, 14.10).** `decideMarkerScale(state, event) -> { state, scale, changed }` takes events `{ t: 'report', phoneId, report, now }`, `{ t: 'leave', phoneId, now }`, `{ t: 'frameShown', shown, now }` and `{ t: 'tick', now }`. The state holds the scale (starting at 1, Req 14.2), the time of the last change, and per Phone its last report and whether that report showed a median above 30 px. On each event:
1. If `now − lastChange < 1500`, nothing changes (Req 14.10).
2. **Grow** (Req 14.4): if any connected Phone has `sinceMarkersMs ≥ 2500` while the Marker_Frame is shown, or a `medianPx < 18`, then `scale = min(2.6, scale × 1.2)`.
3. Otherwise **shrink** (Req 14.5): if every connected Phone is tracking and its latest report, received after `lastChange`, has a median above 30 px (the Phone's `largeSince` is set, and `at > lastChange`), then `scale = max(1, scale / 1.12)`. There is no waiting time on the large reading: the 1.5 s between changes and the once-a-second reports set the pace.
4. On a change, `lastChange = now` and every Phone's large-reading mark is cleared. The size in device pixels is `markerSize(W, H, { scale })` of the window (Adjustment 4); the page turns it into scene units.
The screen part feeds it each report and a `tick` once per second, and takes the `+`/`-` keys through `stepMarkerScale` (Adjustment 4, Req 14.12). A report older than 5 s is ignored (Req 14.13).

**Apply (Req 14.3, 14.6–14.8, 14.11).** On a change, the screen part calls `ctx.markerFrame.setScale(scale)`. The page sends the retained library message `marker-frame` `{ size, seq, win }` on `loupe:phone` and then draws the new frame (Req 14.6, Adjustment 13). The frame is `buildWindowFrame(win, block, size)` (Req 14.3, 14.8, 14.11); a larger scale also makes the strip deeper and the scene smaller, so the scene's place in the picture moves when the frame changes, and the lens restarts its homography filter when the layout that matches switches. On the lens, the library applies the first `marker-frame` message it receives (including the replayed one after a join) as the single layout, so that tracking is right from the first frame. Later messages go to `ctx.markerLayout.onFrame`, and the `marker-size` lens part runs the two-layout solve of Adjustment 4 (`set([old, new])` until the new layout wins on 3 frames in a row or 2 s pass, then `set([new])`), which keeps the Tracking_Error within 1.0 px RMS on every frame of the change (Req 14.7). The Screen_Page keeps its join panel inside the scene, so it never covers a Marker. The Feature_Api on the screen is `{ scale, size, reports }`, where `reports` lists the latest report of each Phone.

### 15. `picture-tracking` + `faint-markers` (Req 15)

**Layout.** `lib/core/features/picture-tracking/` (pure): `fast.js` (pyramid, FAST-9, non-maximum suppression, grid spreading, sub-pixel refinement), `brief.js` (intensity-centroid orientation, steered 256-bit BRIEF), `match.js` (Hamming matching, RANSAC, refinement), `fingerprint.js` (Scene_Fingerprint computation and packing), `report.js` (the Marker_Frame shown decision) and `index.js`. It imports the part helpers and the scene hash from `lib/core/features/parts.js`. `lib/features/picture-tracking/index.js` (browser). `lib/features/faint-markers/index.js` (browser) and `lib/core/features/faint-markers/index.js` (pure: luminance check, default colours, Detector options).

`picture-tracking` requires no other Feature and does not use the Sharp_Copy (D9, A5, Req 15.21). It needs only the scene render function of Req 3.5 and the shared scene change check (A20).

**Scene_Fingerprint on the screen (Req 15.1, 15.14, 15.17–15.20).** The screen part checks the scene hash once per second, like `sharp` (Req 15.18). On a change it:
1. renders the scene with `ctx.renderScene({ withFrame: false })` at **1280 px** on its longer side and converts it to gray (Req 15.1);
2. builds a **5-level pyramid** with factor 0.7 (1280, 896, 627, 439, 307 px on the longer side), each level box-filtered from the one above, so that phones at different distances find Keypoints at a matching scale;
3. runs **FAST-9** (16-pixel Bresenham circle, threshold **20**, quick reject on pixels 1, 5, 9, 13) with 3×3 non-maximum suppression on the FAST score;
4. spreads Keypoints with a **16×9 grid** per level, keeping the best scores per cell, and splits the budget of **1100** Keypoints across levels by level area, so the scene's texture is covered evenly (at least 1000 on the textured Test_App scene, Req 15.14);
5. computes each Keypoint's orientation by intensity centroid over a radius-15 disc, and a **256-bit steered BRIEF** descriptor: 256 point pairs inside a **31×31** patch, drawn once from a seeded Gaussian (σ = 31/5) by the Core's seeded generator and stored as a constant, rotated to the Keypoint's orientation in 30 precomputed steps of 12°, sampled on the level smoothed with a 5×5 box filter;
6. stores positions in Scene_Coordinates with the level and packs them as in Adjustment 11 (37 bytes per Keypoint, about 54 KB of base64, usually 1 part);
7. sends the parts as retained `fp:<i>` messages with `{ parts: true }` and removes `staleKeys(prevMax, n, 'fp:')` (Req 15.17, 15.20).
On this laptop this takes about 30–60 ms in the browser, done at most once per second. If a fingerprint has fewer than 40 Keypoints, the screen still sends it, and the lens reports Picture_Tracking as unavailable (Req 15.5).

**Lens (Req 15.2, 15.19).** The lens part joins `fp:<i>` parts with the shared part collector and decodes a fingerprint only when all parts of one version are present. It keeps matching against the last complete fingerprint until a newer one is complete (Req 15.19). It registers `ctx.addTrackingSource(frame => track(frame))`, which the lens calls only when the Markers give no Homography (Req 15.2), with source `picture`.

**Tracking mode (previous Homography available, Req 15.4).** Budget per 540×960 frame on this laptop in Node, target 11–17 ms:
1. Project every fingerprint Keypoint through the previous Homography (scene → Detection_Picture). Keep those that land inside the picture with a 16 px margin and whose level matches the local scale of the Homography (the square root of its Jacobian determinant at that point, compared with the level's scale), capped at **400** by score with grid spreading (about 0.3 ms).
2. Pick the frame pyramid level (1, 0.7 or 0.5) whose scale best matches, build only that level (at most 1 ms), and smooth it with the 5×5 box filter through an integral image (about 2 ms).
3. Run FAST-9 (threshold 20) only in the **24×24** windows around the predicted positions, which together cover a fraction of the frame (about 3–5 ms).
4. Compute steered BRIEF for the found corners (about 1–2 ms), and match each predicted Keypoint to the best corner within **12 px** of its prediction: Hamming distance by a 65,536-entry 16-bit popcount table (16 lookups per pair), at most 64 bits, and a ratio of 0.8 to the second best (under 1 ms).
5. Test the previous Homography as the first hypothesis, then run at most **32 RANSAC** iterations with 4-point solves and an inlier threshold of 3 px (about 1 ms).
6. Refine on the inliers with normalised DLT least squares and then **2 Gauss–Newton** steps on the reprojection error (under 1 ms).
If fewer than 20 inliers remain, retry once with a **32 px** window. If that fails as well, the next frame runs the First_Search. The estimate is 9–14 ms in total, inside the 17 ms bound.

**First_Search (no previous Homography, Req 15.15).** Target under 85 ms median:
1. Build the full 3-level frame pyramid (1, 0.7, 0.5; about 900,000 pixels, about 3 ms) and smooth it.
2. Run FAST-9 (threshold 20) on every level and keep at most **1000** corners, spread over a 12×20 grid (about 8–10 ms).
3. Compute orientation and steered BRIEF for each corner (about 3–4 ms).
4. Match all frame corners against all fingerprint Keypoints by brute force through the popcount table, with the 0.8 ratio test and at most 64 bits (1000 × 1100 pairs, about 20–30 ms).
5. Run adaptive RANSAC with at most **400** iterations, stopping at 99% confidence, with an inlier threshold of 4 px (about 3 ms).
6. Run the tracking path once with the result as its prior, which gives the precision of the tracking path (about 10 ms).
The estimate is 50–60 ms in total, under the 85 ms bound.

**Accuracy (Req 15.3, 15.16).** FAST positions are refined to sub-pixel precision by a parabola fit of the FAST score over the 3×3 neighbourhood, on both the fingerprint and the frame. Together with the Gauss–Newton refinement, this keeps the median Reprojection_Error of the inliers near 1 px (bound 1.2 px) and the Tracking_Error within 2.0 px RMS on textured Simulated_Camera frames.

**Unavailable (Req 15.5).** With fewer than 40 Keypoints in the fingerprint, or fewer than 20 inliers in the First_Search, the tracking source returns `null`, the Feature_Api state is `unavailable` with a message, and the Markers stay shown.

**Showing and hiding the Marker_Frame (Req 15.6, 15.7, A17).** While Markers are shown, the lens finds the screen by Markers, so Picture_Tracking would never be asked. To learn whether it would work, the lens part also runs one tracking-mode pass every 5th frame, seeded with the Markers' Homography. The pass counts as a success when it has at least 20 inliers and its Tracking_Error against the Markers' Homography is at most 2 px. When the Markers give no Homography, every frame's own result counts. Once per second the lens sends `{ ok, sinceOkMs }` on `loupe:picture-tracking`, where `sinceOkMs` is the time since the last success. The screen runs the pure `decideFrameShown(state, event)` of `report.js`:
- **hide** when every connected Phone has had `ok` reports for 3 s (Req 15.6);
- **show** as soon as a report arrives with `sinceOkMs ≥ 2500`, within the same animation frame (Req 15.7), and also on a one-second `tick` when a connected Phone has sent no report for 2.5 s;
- a Phone that leaves is dropped from the decision, and with no Phone connected the Markers are shown.
While the frame is hidden, `marker-size` ignores "no Markers found" (Adjustment 4).

**Faint markers (Req 15.8–15.10, 15.12, 15.13).** When enabled, the screen draws Markers in the App's two given colours instead of black and white via `ctx.markerFrame.setColors` (Req 15.8). Without colours it takes the pair from the App's background with a Faint_Contrast of 36 (`#10141c`/`#343840` for the default background; Req 15.13, Adjustment 12). `checkFaintColors(dark, light)` computes the Rec. 601 luma difference and throws, naming both colours and the measured Faint_Contrast, when it is below 32 (Req 15.9, A19). The lens part sets, through the Detector options hook, the Detector defaults `{ offset: 7, minContrast: 15, minEdgeContrast: 8 }` explicitly and never lowers them (Req 15.10).

*Contrast budget.* The Detector reads a Marker when the median quiet-zone gray minus the median border gray is at least 15, refines an edge when its step is at least 8, and marks a pixel dark when it is 7 below its local mean.
- At 32 levels on plain frames, the border sits about 16 levels below its local mean, and the quiet zone minus the border is 32, so all three tests pass with margin (Req 15.10).
- Under the Realistic_Camera (Req 15.12), the 30% corner vignette scales the contrast to about 22 levels at 32 and 25 at 36 near the corners, still above 15. Noise of σ 6 makes single pixels cross the local-mean threshold, but the medians in `readQuad` and the averaging along edges in `refineCorners` absorb it. When the fine pass finds nothing, the `coarse: 'auto'` pass reads a 4× box-averaged picture where the noise drops to σ 1.5. Blur of σ 1.0 px lowers the step of thin cells only slightly.
- The tests are the gate: plain frames at 32 levels within 1.0 px RMS (Req 15.10), and Realistic_Camera frames (blur σ 1.0 px, noise σ 6 levels, 30% vignette, seeded) at 32 and 36 levels within 1.5 px RMS over several views (Req 15.12). They render Markers in the two colours (built by the `faint-markers` logic module) through `renderFrame` and apply the effects from `loadFeatureLogic('realistic-camera')`. If the 32-level case misses its bound, the fix belongs in the Detector design with the user. It does not belong in a lower threshold, because the Detector defaults stay unchanged.

Pure functions are exported for Req 15.11: FAST, BRIEF, matching, RANSAC, `computeFingerprint`, `packFingerprint`/`unpackFingerprint`, the part split and join (from `parts.js`), `decideFrameShown` and `checkFaintColors`.

### 16. `mic` — microphone blow (Req 16)

**Layout.** `lib/core/features/mic/blow.js` (pure blow detection over sample blocks), `lib/features/mic/index.js` (browser; Web Audio).

Permission button requests the mic inside the press (Req 16.1). A Level_Meter updates ≥ 20×/s while on (Req 16.2). Blow detection (pure, Req 16.3–16.6, 16.9): broadband energy above threshold, mostly < 2 kHz, sustained ≥ 150 ms → Blow start with strength 0..1 (Req 16.3); strength reported ≥ 10×/s while it lasts (Req 16.4); below threshold for 150 ms → end (Req 16.5); a pure 440 Hz tone or silence → no Blow (Req 16.6, the low-frequency-broadband test distinguishes breath noise from a tone). `detectBlow(block, sampleRate, state) -> { event, strength, state }`. Audio stays on the phone, nothing recorded or played (Req 16.8). App events + `off()` (Req 16.7).

### 17. `tilt`, `flashlight`, `clock` (Req 17)

**`tilt`.** `lib/core/features/tilt/index.js` (pure Tilt_Reading from gravity), `lib/features/tilt/index.js` (browser). Permission button starts motion sensors (Req 17.1). Report Tilt_Reading ≥ 30×/s: roll about the axis perpendicular to the display, pitch as forward/back lean, each −90..90° (Req 17.2). Relative to the last calibrate press, or the first reading if uncalibrated (Req 17.3). Computed for the current screen orientation (Req 17.4). `tiltFromGravity(g, orientation, reference)` within 1° of known values (Req 17.5, pure).

**`flashlight`.** `lib/features/flashlight/index.js` (browser only). Permission button toggles the rear camera track Torch via `applyConstraints({ advanced: [{ torch: true/false }] })` on `ctx.cameraTrack()` (Req 17.6). If the track lacks torch support or frames come from a given frame source (`ctx.cameraTrack()` is null), show the not-available message (Req 17.7).

**`clock`.** `lib/core/features/clock/offset.js` (pure NTP-style offset estimate), `lib/features/clock/index.js` (browser). `now()` on both pages returns the Room_Clock in ms with the Screen_Page as reference (Req 17.8, A9). The lens exchanges timed request/reply pairs with the host on `loupe:clock` at least every 10 s, keeping the pair with the shortest round trip among the last 8 (Req 17.9). `estimateOffset(pairs)` uses `offset = ((t1 − t0) + (t2 − t3)) / 2` for the shortest-RTT pair: within 5 ms for symmetric delays (Req 17.10), within half the shortest RTT for asymmetric delays (Req 17.11). `scheduleAt(roomTime, cb)` (Req 17.12). Pure parts exported (Req 17.13).

### 18. `showcase` — 3D showcase (Req 18)

**Layout.** `lib/core/features/showcase/index.js` (pure: hold arbitration, Held/Dropped transforms), `lib/features/showcase/index.js` (browser; requires `layer3d`, A5).

App adds a Showcase_Object with id, a three.js object and a resting position at z≤0 (Req 18.1). Tapping an unheld object, or starting a drag on it, asks the host to hold it; the host grants to the first Phone to ask (Req 18.2, arbitration pure). **Pull-out and finger control (Req 18.3–18.5).** A hold is `{ offset, quaternion, scale }` in the camera frame. `pickOut(pose, transform, pixel, project)` makes the hold at `HOLD_DISTANCE` = 600 scene units along the ray through the touched pixel (`offsetAtPixel` solves for the ray with Newton's method on the projection), and `flightTransform` blends from the resting transform to the hold's transform over `FLIGHT_MS` = 333 ms with the ease-out `1 − (1 − p)³`, so the object flies out toward the player and then stays fixed in the phone's camera frame (`heldTransform`). The flight starts on the first frame after the grant. While held, one finger that starts on the object moves it (`dragHold` moves the hold's `offset` sideways at constant distance) and the object glides to the place the finger asks for: each frame `followOffset(from, to, dt)` closes the share `1 − e^(−14·dt)` (`FOLLOW_RATE` = 14) of the gap, so it never jumps with one touch event; a finger that starts elsewhere turns the object about the view's vertical axis by `TURN_RAD_PER_PX` = 0.01 rad per CSS px (`turnHold`); two fingers pinch it (`pinchScale`, 0.25..4) and twist it about the view axis (`twistHold`). With the option `tilt` false, `orientHold` replaces the hold's rotation so the object keeps its room orientation while it follows the phone. The holder reports its transform at most every 100 ms. Options `drag`, `turn`, `pinch`, `tilt` (all true by default, `checkOptions` refuses anything else, Req 18.12). Drop leaves it as a Dropped_Object at current pose (Req 18.6); the new state is sent to all Phones retained so every Phone shows the drop at the same Scene_Space place (Req 18.7). **Return (Req 18.8).** Return sends `{ t: 'return', id }`, and the lens flies the object back from where it showed it to its resting transform over `RETURN_MS` = 500 ms (`blendTransform`, with the pick-up easing stretched to 500 ms), then places it at rest; a tap during the flight picks it up from where it is, and a retained `rest` state that arrives meanwhile waits for the flight to end. If the holder leaves, its Held_Object becomes Dropped at the last reported position (Req 18.9). The screen App is told which objects are held/dropped (Req 18.10). Transforms + arbitration pure (Req 18.11).

### 19. `class-mode` (Req 19)

**Layout.** `lib/core/features/class-mode/index.js` (pure: answer bookkeeping), `lib/features/class-mode/index.js` (browser).

Screen App: `openQuestion(id, prompt, { live })`, `closeQuestion(id)`, `readAnswers(id)` (Req 19.1). Opening sends the Question to all Phones retained (Req 19.2). While open and a Homography is in use, the lens shows a crosshair at the view centre and an answer button via `ctx.buttonSlot` (Req 19.3). Pressing answer sends the Aim_Point as the Answer (Req 19.4). A Phone's second Answer replaces its first (Req 19.5, pure). Answers for a closed/unknown Question are discarded (Req 19.6). On close, show each Answer as a dot in the answering Phone's colour at its scene point (Req 19.7); with the live option, show each dot as it arrives (Req 19.8). On close, tell Phones and hide the crosshair and answer button (Req 19.9). Pressing answer while Tracking_Lost sends nothing and shows the hint (Req 19.10).

### 20. `numbers` + `measure` (Req 20)

**`numbers`.** `lib/features/numbers/index.js` (browser). A `#` tool on the lens (`ctx.toolSlot`) and a `#` button on the screen (`ctx.buttonSlot`) each open/close that page's Numbers_Panel (Req 20.1). While open, show every Metrics_Store number with its unit, updated ≥ 2×/s (Req 20.2). The library seeds the lens metrics (fps, detection ms, markers found, reprojection error, median marker px, tracking source, link state — Req 20.3) and the screen metrics (fps, phone count, Marker_Size, room msgs/s — Req 20.4). Starts closed (Req 20.5). On the screen the **D** key toggles the panel too (Req 20.12, Adjustment 15).

**`measure`.** `lib/core/features/measure/summary.js` (pure summary computation), `lib/features/measure/index.js` (browser; lens-led, D3). The Measurement_Run guides five steps, each with an instruction, progress bar and skip: hold still 5 s, move sideways 5 s, come closer until lost, step back until lost, turn to the steepest tracking angle (Req 20.6). On finish, compute the Measurement_Summary: median & 95th-percentile detection time, fps, still-phone jitter (px RMS), tracked-frame share while moving, largest/smallest tracked median marker side, steepest tracked angle, camera resolution, view size (Req 20.7, pure, Req 20.11). Send it to the host as one message ≤ 4 KB, numbers and short labels only (Req 20.8). The screen shows it with the Phone id, stores it in `localStorage`, and offers a JSON download of all stored summaries (Req 20.9, A14; server stores nothing). Only the summary leaves the phone (Req 20.10).

### 21. `realistic-camera` — realistic simulator (Req 21)

**Layout.** `lib/core/features/realistic-camera/effects.js` (pure blur/noise/vignette on gray frames), `lib/features/realistic-camera/index.js` (simulator entry). Turned on in the Simulator, never listed by Apps (A1; the contract rejects it in `features`, Req 1.4).

The Simulator gains a Realistic_Camera control and a `realistic` URL parameter (Req 21.1). While on, the Simulated_Camera post-processes each gray frame with Gaussian blur, Gaussian noise and vignette, each with its own control (Req 21.2). Noise is drawn from a seeded PRNG (`createRng` from `tests/rng.js` has a library-side twin in `lib/core/features/realistic-camera/` so the Feature does not import from `tests/`), so the same seed+view+scene give the same frame (Req 21.3). The Simulator knows the True_Pose of every frame (from `viewHomography` and its view) and computes the Tracking_Error of the lens homography for that frame (Req 21.4): RMS over the four scene corners of `‖mapPoint(Hlens, corner) − mapPoint(Htrue, corner)‖` in Detection_Picture pixels. It shows the current Tracking_Error and writes it to the lens Metrics_Store (Req 21.5). With `layer3d` enabled, it also reports rotation error (°) and position error (share of camera-to-screen distance) between Phone_Pose and True_Pose (Req 21.6). It supplies simulated rotation/motion readings following its view controls so `layer3d`, `wand`, `tilt` work without a phone (Req 21.7). The Simulator handle exposes True_Pose and Tracking_Error for tests (Req 21.8). At blur σ=1.0 px, noise σ=6 levels, vignette 30% corner darkening, Tracking_Error stays ≤ 1.5 px RMS (Req 21.9). Effects are pure on gray frames (Req 21.10).

The Simulator passes the lens a Sensor_Source through the lens start option `sensors` (Req 4.13), whose readings follow its view controls. No globals are set, and sensor-reading Features read only `ctx.sensors`, so no Feature imports simulator code.

**Simulator tools (Req 21.11–21.16).** `lib/sim/simulator-page.js` runs the real screen page in an iframe and up to `MAX_PHONES` = 3 phones, each `{ camera (createSimulatedCamera), sensors (createSimulatedSensors), lens (startLens), held view, shake, hand, gesture }`, all in the same Room. The button `+ Second phone` (then `+ Third phone`) calls `addPhone()`; the `Phone` selector and a press or the wheel on a phone choose the selected phone, which the panel and the mouse drive. A canvas over the screen view (`.loupe-sim-outline`) draws each phone's camera outline (`viewOutline`, null when the phone looks away) in `#7cffb2`, `#ffb347` and `#c79bff`. Mouse: drag is one finger, Shift+drag two fingers mirrored around a centre (pinch), Alt+drag two fingers turning around a centre (twist), right drag moves the camera, the wheel changes its distance (0.2 to 3). Presets `front`, `corner` (close to a corner), `steep` and `far` are `VIEW_PRESETS` of `simulated-camera.js`. Gestures `SIM_GESTURES` (`flick-up`, `flick-right`, `twist`, `shake`) move the held view for about 1.1 to 1.2 s with `turnInPlace` (a hand turning the phone about its own camera) and a sine for the shake (5.5 Hz, 3 cm, about 36 m/s²), so the simulated sensors and the lens see the gesture. **Hand shake** adds `handTremor` to the view and turning it off puts the held view back; **Hand in front of the screen** sets an occlusion rectangle in the camera picture, moved by a slider. **Blow (hold)** calls `sensors.setBlow(0.8)`: while it is above 0 the simulated microphone reads `createBreathNoise(seed)`, noise low-passed at 800 Hz whose RMS is `strength × BLOW_FULL_LEVEL`, the same samples for the same seed; otherwise it passes on the browser's microphone from the base Sensor_Source, and reads silence when the browser refuses it. The `realistic-camera` frame filter runs on every phone, also on one added later. The handle's own camera, lens, sensors and view calls are the first phone's; `phones` lists every phone with the same calls plus `gesture(name)`, `setHandShake(on)`, `setBlow(strength)` and `preset(name)`. `stop()` removes the phones, controls and listeners and closes every microphone the sensors opened.

### 23. `language` — language picker (Req 23)

**Layout.** `lib/core/features/language/index.js` (pure), `lib/features/language/index.js` (browser), Test_App `tests/apps/language-app.js`, tests `tests/features/language-logic.test.js` and `language-page.test.js`. Registry: `requires: []`, pages `screen` and `lens`.

**Options (Req 23.8, 23.9).** `{ languages: [[code, label], …], picker: boolean }`. `parseLanguageOptions` throws a `TypeError` that names the option for an unknown name, a `picker` that is not a boolean, a `languages` value that is not a list of 1 to `MAX_LANGUAGES` = 24 distinct `[code, label]` pairs, a code that does not match `^[a-z]{2,3}(-[a-z0-9]{2,8})*$` (at most 35 characters, so `en` and `pt-BR` pass) and a label that is not 1 to `MAX_LABEL_LENGTH` = 12 non-blank characters. The default list is `DEFAULT_LANGUAGES` = EN, ES, PT, FR.

**Choice and storage (Req 23.2, 23.3, 23.10, A22).** `startLanguage({ stored, browser, codes })` returns the stored code when it is in `codes`; else the first entry of `navigator.languages` (or `navigator.language`) that equals a code or whose part before `-` equals one (case-insensitive); else `codes[0]`. The lens reads and writes `localStorage['loupe:language']` from the page's window (`STORAGE_KEY`), each call in a try, so blocked storage keeps the choice in memory until the page closes.

**Messages on `loupe:language` (Req 23.4, 23.5).** Phone to screen `{ lang: code }` (`languageMessage`), sent when the Feature starts, after each change, when the lens turns to another screen (`ctx.onScreenChange`, only when `previous` is not null, so the screen now in view hears the Phone) and on `{ ask: true }`. Screen to one Phone `{ ask: true }` (`ASK_MESSAGE`), sent from `onPhoneJoin` and, at start, to every Phone in `ctx.phones()`. `parseLanguageMessage(body, codes)` returns the code only when it is one of `codes`; `isAskMessage` recognises the ask.

**Picker (Req 23.1, 27.8).** One `div.loupe-language` (`role="radiogroup"`, label "Language") holds one `button.loupe-language-option` per language (`role="radio"`, `data-lang`, `lang`, `aria-checked`, class `on` for the Phone_Language). The buttons stop `pointerdown/move/up` and `touchstart/move/end` so no touch reaches the App's handlers, and sit at least 48×48 CSS px. `loupe.css` places the row at the top, below the status pill and clear of the Tool_Column (`padding: 0 68px`), moves it up and to the right on a landscape phone under 560 px high, and reads the Control_Look properties. `picker: false` creates no element.

**Reader_Book (Req 23.6).** `createReaderBook()` maps a phone id to its code: `set(phoneId, code)` returns whether it changed, `remove(phoneId)` whether the phone was counted, `phoneLanguage(phoneId)`, and `count(languages)` returns `[{ code, label, phones }]` for the languages read now, most phones first and ties in list order. The screen emits `onChange` with `languages()` when a count changes.

**Feature_Api.** Lens: `{ language(), languages(), setLanguage(code), onChange(fn) → off }`; `setLanguage` throws a `TypeError` for a code outside the list and does nothing for the current one. Screen: `{ languages(), phoneLanguage(phoneId), onChange(fn) → off }`. The App keeps its texts; the Test_App maps each code to a greeting and the screen lists `English ×2 · Español` style counts. Listeners run inside `ctx.guard`.

**Cost.** The Feature uses no sensor and no permission, so it has no `state`.

### 24. `aim` — crosshair and arrow buttons (Req 24)

**Layout.** `lib/core/features/aim/index.js` (pure), `lib/features/aim/index.js` (browser, lens only; the screen part returns an empty Feature_Api), Test_App `tests/apps/aim-app.js`, tests `tests/features/aim-logic.test.js` and `aim-page.test.js`. Registry: `requires: []`, pages `lens`. There is no Feature_Channel traffic.

**Options (Req 24.11).** `{ mode, modes, speed, crosshair }` checked by `parseAimOptions(options, scene)`: `modes` is a non-empty list of `phone` and `arrows` without repeats (both by default), `mode` is one of `modes` (default the first), `speed` is a positive number of scene units per second (default `DEFAULT_SPEED_SHARE` = 0.22 of the scene width) and `crosshair` a boolean (default true). A wrong value throws a `TypeError` that names the option.

**Modes (Req 24.2–24.4).** In `phone` mode the Aim_Point is `ctx.toScene(view centre)` and the Crosshair is drawn at the view centre. In `arrows` mode the Feature keeps `point` in Scene_Coordinates (starting at the scene centre, or at the last phone aim when the player switches from `phone`, clamped to the scene), draws the Crosshair at `ctx.toCss(point)` and gives `point` as the Aim_Point; both need a scene point under the view centre, so without a Homography both are `null` and nothing is drawn (Req 24.8). `nextMode(modes, mode)` cycles the tool, a Tool_Slot with the icon 🎯 (`Aim`) or ✛ (`Arrows`) and the label `Aim mode (now <mode>)`; it is not added when `modes` has one entry.

**Arrow_Pad (Req 24.5–24.7).** One `div.loupe-aim-pad` of four `button.loupe-aim-arrow` (`up`, `down`, `left`, `right`, icons ▲ ▼ ◀ ▶) added with `ctx.addElement`, 144 px wide (120 px under 340 px wide or 420 px high) with 48 px buttons (40 px), hidden in `phone` mode. The class `left` or `right` (`padSide(holdingSide)`) puts it in the corner opposite the shooting hand: `holdingSide()` reads `ctx.features.thumb.holdingSide()` (so `thumb` must be listed before `aim`), else `right`, so the pad sits at the bottom left (A23). Each button tracks its pointers in a set: `pointerdown` takes pointer capture, the first finger holds the arrow (and calls `navigator.vibrate(8)` in a try), the last one up, cancelled or lost releases it; `contextmenu` is blocked and every event stops propagation. A held arrow is filled with `--loupe-aim-color`, set to `ctx.phoneColor()`. `arrowStep({ point, held, dt, heldMs, speed, scene })` sums the held directions, normalises the vector (so two arrows move along the diagonal at the same speed), counts at most `MAX_STEP_S` = 0.1 s, multiplies the speed by `1 + min(1, heldMs / 600) × (2.6 − 1)` (`ARROW_RAMP_MS`, `ARROW_BOOST`) and clamps to the scene. Switching to `phone` mode releases every arrow.

**Crosshair (Req 24.1, 24.10).** `drawCrosshair(g, x, y, color)` draws a ring of radius 16, four ticks from 22 to 34 px and a 2.5 px dot, first with a dark outline (`rgba(0,0,0,.55)`, 4 px) and then in the colour. The colour is `--loupe-accent` read from `.loupe-slots` (or the root) once a second, `#7cffb2` when unset. `crosshair: false` draws nothing.

**Every frame.** The over-layer stage reads the frame time, moves the arrows crosshair, computes the Aim_Point and, when it differs from the last one (`samePoint`), calls the `onAim` listeners once with a copy and `{ mode }`.

**Feature_Api (lens).** `{ aimPoint(), mode(), setMode(mode), onAim(fn) → off, shown() }`. `setMode` accepts any Aim_Mode, also one that `modes` does not offer, and throws a `TypeError` for another value. `stop()` removes the draw hook, the pad, the tool and the listeners.

## Data Models

```js
// Normalized App (contract output), new fields:
{ id, scene: { width, height }, look: { paper, background }, screen, lens, meta, features: [{ name, options }] }
// lens may carry onScreenChange(fn) and look { accent, accentText, background, text, border, font, labelFont, radius, shadow }

// Feature message envelopes reuse the core protocol (to/all/up) with channel "loupe:<name>".

// Retained-message removal (host -> relay only, Adjustment 10):
{ t: 'unretain', channel, retain /* key */ }

// Versioned part (shared by Sharp_Copy and Scene_Fingerprint, lib/core/features/parts.js),
// retained under the fixed key `${prefix}${i}`:
{ v /* "<epoch>-<seq>" */, i /* 0..n-1 */, n /* part count, no maximum */, data /* <= 60,000 base64 chars */, ...meta }
// Sharp_Copy: channel loupe:sharp, prefix "sc:", meta { w, h } (1600 px on the longer side, JPEG q0.82)
// Scene_Fingerprint: channel loupe:picture-tracking, prefix "fp:", meta { count /* <= 1100 */, sceneW, sceneH, q /* 65535 / max(sceneW, sceneH) */ }

// Keypoint record inside the fingerprint data (37 bytes, little-endian):
// x: Uint16 (scene x * q), y: Uint16 (scene y * q), level: Uint8 (0..4), descriptor: 32 bytes (256-bit BRIEF)
// Unpacked Keypoint (pure): { x, y, level, desc: Uint32Array(8) }   // x, y in Scene_Coordinates

// Picture_Tracking report (lens -> host, loupe:picture-tracking, once per second):
{ ok: bool, sinceOkMs: number }

// Library messages on "loupe:phone" (screen -> phones, Adjustment 13):
//   Phone_Colour: `to` one phone, body { color }
//   Marker_Frame: `all`, retained key "marker-frame", body { size /* scene units */, seq, win /* [x, y, w, h] */, faint? }
// With several screens (Req 25) each screen's `to`/`all` carries `screen: number`, a Phone's `up` may carry `screen`,
// and the `screen` message may carry `screens: [number, …]`.

// Marker_Report (lens -> host, loupe:marker-size, once per second):
{ tracking: bool, medianPx: number | null, sinceMarkersMs: number }
// Marker controller state (pure): { scale /* 1..2.6 */, lastChange, shown, shownAt, phones: Map<phoneId, { at, tracking, medianPx, sinceMarkersMs, largeSince }> }
//   largeSince is set while the Phone tracks with a median above 30 px, and cleared on every change
// Marker layout (pure): [{ id, x, y, size, corners: [TL, TR, BR, BL] }], 4 to 24 entries, ids in the Marker_Block

// Draw (loupe:draw): phone -> screen { id, width, color?, points: [[x, y], …], end } or { erase: true };
//   screen -> all { erased: phoneId } | { cleared: true }
// Wand (loupe:wand): phone -> screen { p: [x, y] | null, g?: [gesture], m?: 'camera' | 'gyro' | 'pad', r?: degrees }
// Language (loupe:language): phone -> screen { lang: code }; screen -> one phone { ask: true }
// Aim: no messages.

// Clock pair (pure): { t0, t1, t2, t3 }  // send, host-recv, host-send, recv

// Measurement_Summary (lens -> host, loupe:measure, <= 4 KB):
{ phone, detMedianMs, detP95Ms, fps, jitterRmsPx, movingTrackedShare,
  maxMarkerPx, minMarkerPx, steepestAngleDeg, cameraW, cameraH, viewW, viewH }

// Phone_Pose (pure): { R: [x,y,z,w] quaternion, t: { x, y, z } }  // Scene_Space
```

## Error Handling

| Condition | Component | Response | Req |
|---|---|---|---|
| `features` not array / bad entry / unknown / duplicate | contract | one error naming every faulty entry | 1.3 |
| `realistic-camera` in `features` | contract | error: Simulator-only | 1.4 |
| App id starts with `loupe` | contract | error: reserved for the library | 1.6 |
| Feature import/options/start fails | feature-loader | record, show message naming the Feature, keep others running; `api.state='unavailable'` | 2.5 |
| Feature message > Message_Limit | feature context | throw naming Feature + size, send nothing | 6.6 |
| A built part would exceed the Message_Limit | `splitParts` | throw before anything is sent (cannot happen with 60,000-character parts) | 6.6, 13.4, 15.17 |
| Feature exceeds 30 msg/s | feature context | drop over-rate sends (except `{ parts: true }` sends), warn once | 6.8 |
| `unretain` from a Phone | relay | `not-in-room` error, nothing removed | 6.9 |
| `unretain` for a key that is not held | relay | nothing happens | 6.9 |
| Parts incomplete or of two versions | sharp, picture-tracking (lens) | join nothing; keep the last complete copy or fingerprint | 13.9, 13.12, 15.19 |
| Marker layout asked for a size where 2 Markers do not fit on the shorter edge | `markerLayout` | throw (cannot happen: the screen limits the side to 22% of the shorter side) | 14.8 |
| Fingerprint under 40 Keypoints, or under 20 inliers in the First_Search | picture-tracking | tracking source returns null, `state='unavailable'` with a message, Markers stay shown | 15.5 |
| Faint colours with a Faint_Contrast below 32 levels | faint-markers | reject options naming both colours + measured Faint_Contrast | 15.9 |
| Permission denied / sensor or capability missing | feature | named message, `state='unavailable'`, App + others keep running | 7.3 |
| A Feature draw/hook throws | page guard | log, keep drawing | 3.7, 4.12 |
| Orientation unavailable (layer3d) | layer3d | hide 3D while lost, motion-sensor message | 8.12 |
| Motion unavailable (wand) | wand | twist from homography, shake `unavailable`, message | 10.13 |
| Freeze pressed while Tracking_Lost | zoom | stay live, show message | 12.5 |
| Pure 440 Hz tone / silence | mic | no Blow | 16.6 |
| Torch unsupported / no camera track | flashlight | not-available message | 17.7 |
| Answer to closed/unknown Question | class-mode | discard | 19.6 |
| Answer pressed while Tracking_Lost | class-mode | send nothing, show hint | 19.10 |
| `screen.paper` or `screen.background` not a non-empty string | contract | error naming it | 1.9 |
| `lens.look` not an object, or a look key or value wrong | contract, `applyControlLook` | error naming the key | 1.10, 27.6 |
| Room already has 3 screens | relay, screen page | `room-full` error, the page stops and shows a message | 25.3 |
| Another screen holds the Room's first place | relay | `host-conflict` as before | 25.3 |
| `language` or `aim` option wrong | the Feature | `TypeError` naming the option; the Feature does not start | 23.9, 24.11 |
| `setLanguage` with a code outside the list | `language` | `TypeError` | 23.3 |
| `setMode` with a value that is no Aim_Mode | `aim` | `TypeError` | 24.9 |
| Local storage blocked | `language` | keep the choice until the page closes | 23.10 |
| `draw` / `showcase` option wrong | the Feature | `RangeError` / `TypeError` naming the option | 9.15, 18.12 |
| The browser cannot vibrate | slots, `aim` | the press works without it | 24.6, 27.4 |

## Files that change for the extension points

Only these shared files change; after this, Features are self-contained (Req 7.10, 7.11):

- `lib/core/contract.js` — `features` normalisation + widened `loupe` id reservation.
- `lib/core/protocol.js` — the `unretain: { channel, retain }` client type (Adjustment 10); `featureChannel` re-export convenience (channels are plain strings the existing `to`/`all`/`up` already carry) and `PHONE_CHANNEL`.
- `server.mjs` — one `unretain` case, Host only, that deletes `${channel}\u0000${retain}` from the room's retained map and forwards nothing (Adjustment 10, Req 6.9). No channel or Feature names.
- `lib/core/features/registry.js`, `channels.js`, `palette.js` — new, pure. The registry lists `picture-tracking` with `requires: []`.
- `lib/core/features/parts.js` — new, pure: versioned `splitParts`/`joinParts`/`createPartCollector`, `staleKeys`, `sceneHash`/`sceneChanged`, shared by `sharp` and `picture-tracking` (Adjustments 2 and 11, A20).
- `lib/core/markers/frame.js` — pure `markerLayout(w, h, block, size)` (Adjustment 4) for a rectangle, `buildMarkerFrame(w, h, block, size?)`, `buildWindowFrame(win, block, size)` for the window rectangle in scene coordinates, and `frameGeometry` (Adjustment 12). The old fixed 24-Marker loop is replaced; no 16-Marker layout exists.
- `lib/network/room-client.js` — `client.feature(name)` handle (send/subscribe/rate/size, `removeRetained`), `client.removeRetained(key)` on the App channel, queued removals while disconnected, inbound routing by feature channel, library messages on `loupe:phone` (Phone_Colour, Marker_Frame size).
- `lib/screen/marker-frame.js` — draw with an explicit size, two colours, or hidden.
- `lib/screen/screen-page.js` — build the Feature_Context, call the Feature_Loader before App setup, splice draw hooks, send the retained `marker-frame` library message before drawing a new Marker_Size, expose `metrics` and `features` on the handle.
- `lib/lens/lens-page.js` — build the Feature_Context, call the Feature_Loader before App setup, splice draw/input/view/tracking-source hooks, apply the first `marker-frame` message, solve against every layout set through the Marker layout hook and keep the lower-error solve, take Detector options from the hook, expose `metrics` and `features` on the handle.
- `lib/lens/gesture-input.js` — input-claim layer.
- `lib/sim/simulator-page.js`, `lib/sim/simulated-camera.js` — frame filter hook, control slot, Feature_Loader on page `simulator` (started by a control and the `realistic` URL parameter), True_Pose and Tracking_Error, simulated Sensor_Source. The blur, noise and vignette themselves live in `realistic-camera`.
- `lib/ui/feature-loader.js`, `lib/ui/slots.js`, `lib/ui/metrics.js` — new, browser.
- `lib/index.js` — export `loadFeatureLogic`, `FEATURE_REGISTRY`, `featureChannel`; the structure test's API list grows accordingly.
- `tests/rng.js` — `appObject` must stop producing ids that start with `loupe` (today it maps `loupe` to `loupe-app`, which the widened rule rejects).
- `tests/structure.test.js` — accept a licence per vendor sub-folder (for `lib/vendor/three/`); keep "no dependencies" and "pure core" checks.
- `tests/fake-dom.js`, `tests/browser-tests.js`, `tests/browser/kit.js`, the probe Feature and `tests/apps/features-app.js` — shared test doubles and the per-Feature browser check loader (Req 7.11).
- A server test for `unretain` through the real Server (Req 22.4), next to the existing relay tests.

### Later changes to shared files

Five groups of library changes came after the Features were built. They are not Feature-specific and are covered by the tests named here:

- **Several screens in one Room (Req 25):** `lib/core/protocol.js` (`MAX_SCREENS`, `host.add`, `host.number`, `screen.screens`, `screen` on `to`/`all`/`up`), `server.mjs` (screens per Room, per-screen retained messages, grace periods and pending messages), `lib/network/room-client.js` (`addScreen`, `screens`, `setTargetScreen`, `room-full`), `lib/screen/screen-page.js` (`room` option, `Q` key, `screenNumber`, `joinShown`), `lib/lens/lens-page.js` (per-screen Marker_Frame and colour, `screenInView`, `turnTo`, `onScreenChange`). Tests: `tests/several-screens.test.js` (Relay and Room_Client) and `tests/several-screens-pages.test.js` (pages).
- **App `api` members and Feature_Context additions (Req 26):** `lib/lens/lens-page.js` and `lib/screen/screen-page.js`. Tests: `tests/app-api-lens.test.js`, `tests/app-api-screen.test.js`.
- **Control look and visible area (Req 27):** `lib/ui/loupe.css`, `lib/ui/slots.js` (`CONTROL_LOOK`, `applyControlLook`, `short`, `color`, `swatch`, `icon`), `lib/ui/mount.js` (`visibleSize`, `fitVisible`, `insets`, `watchView`), `lib/core/contract.js` (`lens.look`, `lens.onScreenChange`, `look`). Tests: `tests/slots-look.test.js`, `tests/lens-viewport.test.js`, `tests/contract.test.js`.
- **Simulator tools (Req 21.11–21.16):** `lib/sim/simulator-page.js`, `lib/sim/simulated-camera.js`, `lib/sim/simulated-sensors.js`, `simulator.html`. Tests: `tests/simulator-tools.test.js`, `tests/simulator-frame.test.js`.
- **Marker frame colours and strip (Req 3.8–3.10, 14, 15):** `lib/core/markers/frame.js` (`markerSize`, `stripDepth`, `markerLayout`, `frameGeometry`), `lib/screen/screen-page.js`, `lib/core/contract.js` (`screen.paper`, `screen.background`). Tests: `tests/marker-layout.test.js`, `tests/markers.test.js`, `tests/screen-hooks.test.js`, `tests/contract.test.js`.

## Testing Strategy

Two layers, both silent (Req 22.8), through public interfaces only (Req 22.12).

- **Node (`node:test` + `tests/rng.js`).** Contract `features` checks, registry, reserved prefix via `lib/index.js` (Req 22.1). Loading: exactly the right Feature_Modules load, and importing `lib/index.js`/a Test_App loads none and no three.js file (Req 22.2) — verified with an `importFeature` spy. Every hook of Req 3–6 with a Test_App and a test Feature under `tests/`, including the throwing-Feature guard and cleanup on `stop()` (Req 22.3). Feature channels through the **real server** (`tests/helpers.js`): messages travel on their channel, reach only their Feature, and queue while Reconnecting, and a Retained_Message removed by the Host is replayed to no Phone that joins afterwards (Req 22.4). Pure logic of every Feature via `loadFeatureLogic(name)` against the measurable bounds of Req 8–21 (Req 22.5). Page behaviour of every Feature with its own Test_App under `tests/apps/`, driven by touches, tool presses and room messages through the fake DOM (Req 22.6). SHA-256 of the three.js files and licence match, and `package.json` lists no dependencies (Req 22.7). Mic/motion/torch/camera-track replaced by test doubles; no sound; no output beyond the report (Req 22.8). No server/socket/timer/sensor left running after the suite (Req 22.9).
- **Hand-driven Test_Apps and `tests/manual.html` (Req 22.13–22.15).** Each Test_App shows large status text and the buttons a check needs, built by exported pure functions of the Feature's state (for example `describeMic`, the `marker-size` screen and phone texts, `describeReaders`, `describePhone`, `describeScreen`), which `tests/app-texts.test.js` and the Feature tests check without a page. `tests/manual.html` is a static page with one link per Test_App to `/screen?app=…`; a small script adds the `public` URL parameter to every link; `tests/manual.test.js` checks the links, the App contract of each linked file, that every Feature with a Test_App is named, the `public` pass-through and that the Server serves the page.
- **Timing (Req 22.16, Adjustment 16).** Page tests that follow time drive the frame time by hand, wait for events with generous limits and rely on no process-wide timer count.
- **Browser (`tests/browser.html`, extends `tests/browser-tests.js`).** With the Simulated_Camera: a drawn Stroke lands under the finger; the layer stays glued at Zoom_Factor 6; the Sharp_Copy is drawn over the screen area; a 3D point at z=0 lands on the 2D layer; the Touchpad turns on after the camera loses the screen and stays on until turned off (Req 22.10). An App without a `features` list runs as before and loads no Feature_Module (Req 22.11).

Property tests use the seeded RNG for ≥ 100 iterations and are tagged **`Feature: loupe-features, Property N: <text>`**. Example/integration tests cover specific wire rules, the three.js SHA-256 check, and structure checks.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is written for property-based tests driven by the seeded RNG in `tests/rng.js`, run for ≥ 100 iterations, and tagged `Feature: loupe-features, Property N: <text>`. After the prework analysis, redundant checks were consolidated: contract normalisation and requires-expansion are one property; the three gesture classifiers are one property family over generated streams; the versioned-part split, join and collection shared by the Sharp_Copy and the Scene_Fingerprint are one property, and their relay cleanup is another; the Marker_Scale controller is one property and the Marker layout is one invariant; the Marker_Frame show/hide decision is one property; Picture_Tracking accuracy (Tracking_Error, Reprojection_Error, unavailable) is one property.

### Property 1: Contract normalises valid feature lists and expands requires

*For any* app with a `features` list of known Feature_Name strings and `{ name, options }` objects (options a plain object), `validateApp` returns a normalized `features` list of `{ name, options }` entries with no duplicate name, in which every required Feature of the Feature_Registry appears before the Feature that requires it (`showcase` after `layer3d`; `picture-tracking` adds nothing).

**Validates: Requirements 1.1, 1.2, 1.5**

### Property 2: Contract rejects every faulty feature list and reserved id in one error

*For any* `features` value that is not an array, or that contains an entry that is neither a string nor a `{ name, options }` object with a plain-object `options`, or an unknown Feature_Name, or `realistic-camera`, or a Feature_Name twice — and *for any* app id that starts with `loupe` in any letter case — `validateApp` throws exactly one error whose message names every faulty entry (and, for ids, states that `loupe` is reserved).

**Validates: Requirements 1.3, 1.4, 1.6, 2.7**

### Property 3: The loader imports exactly the page's features, in order, and cleans up fully

*For any* normalized `features` list and page, `startFeatures` imports (through the injected `importFeature`) exactly the Feature_Modules of the list whose registry `pages` include that page, in list order and none other, exposes `api.features` with a key for each started Feature and nothing else, and after `stopAll()` leaves no element, listener, timer or room subscription the Features added; importing `lib/index.js` or a Test_App imports no Feature_Module.

**Validates: Requirements 2.1, 2.2, 2.4, 2.6, 2.8, 22.2**

### Property 4: Feature channels are isolated and size-guarded

*For any* set of messages sent on an App channel, on the library channel `loupe:phone` and on Feature_Channels `loupe:<name>` through the real server, each Feature receives only its own channel's messages and neither the App's, the library's nor another Feature's; and *for any* body whose built message exceeds the Message_Limit, the Feature send throws an error naming the Feature and the size and sends nothing.

**Validates: Requirements 6.2, 6.3, 6.6**

### Property 5: The relay replays exactly the retained keys the Host has not removed

*For any* sequence of retained sends and `unretain` removals by the Host over a few channels and keys, run through the real Server, a Phone that joins afterwards receives exactly one message per key that is still held — the latest one sent to it — and no message for a key whose last operation was a removal; an `unretain` sent by a Phone removes nothing.

**Validates: Requirements 6.9, 22.4**

### Property 6: The Feature rate cap drops only over-rate, non-part sends

*For any* timed stream of Feature sends from one page, at most 30 sends without `{ parts: true }` go out in any one-second window, the dropped ones are exactly those over that count, and every send with `{ parts: true }` goes out regardless of the rate.

**Validates: Requirements 6.8**

### Property 7: Phone_Pose recovers the simulator's true pose and projection

*For any* Simulated_Camera view with a known Focal_Length, decomposing `viewHomography` with `poseFromHomography` returns a rotation within 1 degree and a position within 2% of the camera-to-screen distance of the True_Pose, and the projection built from that pose maps every z = 0 scene point within 1 CSS pixel of the same point mapped by the 2D homography in use.

**Validates: Requirements 8.3, 8.4, 8.5, 8.13**

### Property 8: Gyro_Bridge keeps orientation within bound while tracking is lost

*For any* rotation-only angular-velocity stream, the Gyro_Bridge integrated orientation stays within 2 degrees of the analytically integrated orientation; in particular a 2-second stream at 30 degrees per second ends within 2 degrees of the true orientation.

**Validates: Requirements 8.8, 8.9**

### Property 9: Drawing maps touches under the finger

*For any* Homography in use (including a zoomed or frozen view) and *any* touch point, mapping the point to Scene_Coordinates and back through that same homography lands within 1 CSS pixel of the original touch point.

**Validates: Requirements 9.2, 9.3**

### Property 10: Stroke buffering flushes on cadence and rounds coordinates

*For any* timed stream of one-finger points, the `draw` buffer emits the new points to the host at least every 50 ms and emits every coordinate rounded to 0.1 scene units, and adds no points while Tracking_Lost holds with the Frozen_View off.

**Validates: Requirements 9.5, 9.9**

### Property 11: Wand gesture classifiers fire above threshold and stay silent below

*For any* timed motion/aim stream that meets a gesture's threshold, the matching pure classifier reports that gesture (Flick, Wand_Twist or Shake) with its direction, and *for any* stream below the threshold it reports none; a steady aim, a pure rotation under 45 degrees, and a single smooth move produce no false gesture.

**Validates: Requirements 10.4, 10.5, 10.6, 10.14**

### Property 12: Touchpad moves the pointer by the fixed gain, clamped to the scene

*For any* sequence of relative finger movements, the Touchpad moves the Wand_Pointer by one third of the scene width per 200 CSS pixels of travel and keeps the pointer inside the scene rectangle.

**Validates: Requirements 10.11, 10.14**

### Property 13: Thumb layout keeps buttons reachable, large enough and non-overlapping

*For any* view size, Holding_Side and button count, `thumbLayout` places the Big_Button centre in the lowest 25% of the view height and within 30% of the view width from the Holding_Side edge, sizes the Big_Button at least 72×72 and every Arc_Button at least 48×48 CSS pixels, and leaves no two buttons (or a button and the Big_Button) overlapping.

**Validates: Requirements 11.1, 11.2, 11.3, 11.9**

### Property 14: Zoom keeps the layer and touches aligned with the magnified picture

*For any* base homography, Zoom_Factor between 1 and 6 and view centre, the composed view-homography maps each scene point to within 1 CSS pixel of where that scene point appears in the magnified camera picture, and maps a touch back to the scene point drawn under the finger within 1 CSS pixel.

**Validates: Requirements 12.8, 12.10**

### Property 15: Versioned parts round-trip within the limit and never mix versions

*For any* sequence of payloads (base64 text of any length, as for a Sharp_Copy or a packed Scene_Fingerprint), each split with `splitParts` under its own version, every built part message stays within the Message_Limit and the part count is the least that fits; and *for any* delivery of those parts in any order, with any parts dropped or duplicated, a `createPartCollector` yields a payload only when it holds all `n` parts of one version, every yielded payload equals the original of that version exactly, and after a drop it keeps yielding nothing new so that the last complete payload stays current.

**Validates: Requirements 13.4, 13.9, 13.11, 13.12, 15.17, 15.19**

### Property 16: After each complete send the relay holds only the current parts

*For any* sequence of copies with part counts `n1, n2, …` (each 1 or more, no maximum), applying to a retained-key model the part sends of each copy followed by the removals `staleKeys(prevMax, n, prefix)` leaves, after each copy, exactly the keys `prefix + 0 … prefix + (n − 1)`, each holding a part of that copy's version and none of an earlier one.

**Validates: Requirements 13.13, 15.20**

### Property 17: Scene-change check sends only on change

*For any* pair of gray scene pictures, `sceneChanged(sceneHash(a), sceneHash(b))` is false when the pictures are equal after quantising to 32 levels and true for pictures that differ in that quantised form (up to hash collisions, which the generated cases exclude), so an unchanged scene produces no new Sharp_Copy or Scene_Fingerprint and a changed scene produces one.

**Validates: Requirements 13.2, 13.11, 15.18**

### Property 18: Marker_Scale controller grows, shrinks and waits correctly

*For any* stream of Marker_Reports, joins, leaves, Marker_Frame visibility changes and times from one or more Phones, `decideMarkerScale` starts at a Marker_Scale of 1 and keeps it within 1 to 2.6; it multiplies the scale by 1.2 (capped at 2.6) exactly when any connected Phone has gone 2.5 seconds without Markers while the Marker_Frame is shown, or reports a median below 18 px; otherwise it divides the scale by 1.12 (floored at 1) exactly when every connected Phone tracks and its latest report since the last change has a median above 30 px; and it never changes the scale twice within 1.5 seconds. A reference model written directly from these rules gives the same scale after every event.

**Validates: Requirements 14.2, 14.4, 14.5, 14.9, 14.10**

### Property 19: The Marker layout fits the scene at every scale and loses Markers as it grows

*For any* window size, Marker_Block and Marker_Scale from 1 to 2.6, `markerLayout` returns between 4 and 24 Markers with a Marker at each of the four window corners and ids taken from the Marker_Block, every Marker centred on the middle line of the strip with its quiet zone (one cell, a sixth of the side) inside the window rectangle, and no two quiet zones overlapping; at a Marker_Scale of 1 it returns 24 Markers on the usual window sizes; and for any two scales `a < b` the layout at `b` has no more Markers than the layout at `a`.

**Validates: Requirements 14.3, 14.8, 14.9, 14.11**

### Property 20: The two-layout solve keeps tracking exact through a Marker_Size change

*For any* Simulated_Camera view of the Marker_Frame and any Marker_Scale step (grow or shrink) between two valid scales, solving each frame against both the old and the new layout and keeping the lower-error solve gives a Tracking_Error within 1.0 Detection_Picture pixel RMS, whether the frame shows the old or the new Marker_Frame.

**Validates: Requirements 14.7, 4.14**

### Property 21: Faint-markers luminance check rejects low-contrast pairs

*For any* pair of colours, the `faint-markers` check accepts them if and only if their Faint_Contrast (Rec. 601 luma difference) is at least 32 gray levels, and on rejection throws an error naming both colours and the measured Faint_Contrast.

**Validates: Requirements 15.9, 15.11**

### Property 22: Scene_Fingerprint packing round-trips

*For any* list of up to 1100 Keypoints with positions inside the scene, levels 0 to 4 and 256-bit descriptors, `unpackFingerprint(packFingerprint(list))` returns the same levels and descriptors and positions within half a quantisation step (`0.5 / q` scene units) of the originals, and the packed size is 37 bytes per Keypoint plus the header.

**Validates: Requirements 15.1, 15.11, 15.17**

### Property 23: Picture_Tracking recovers the perspective from textured frames

*For any* plausible perspective view of a textured Test_App scene rendered without Markers, Picture_Tracking against its Scene_Fingerprint (at most 1100 Keypoints) yields, in both the First_Search and the tracking path, a homography whose Tracking_Error stays within 2.0 Detection_Picture pixels RMS and whose inliers have a median Reprojection_Error within 1.2 pixels; and *for any* scene with too little texture (fewer than 40 Keypoints) it reports unavailable and returns no homography.

**Validates: Requirements 15.2, 15.3, 15.5, 15.11, 15.16**

### Property 24: The Marker_Frame is hidden only while every Phone tracks by picture

*For any* stream of Picture_Tracking reports, joins, leaves and ticks from one or more Phones, `decideFrameShown` hides the Marker_Frame only when every connected Phone has sent successful reports for the last 3 seconds, shows it on the same event that brings any report with `sinceOkMs ≥ 2500` or any connected Phone 2.5 seconds without a report, and shows it whenever no Phone is connected.

**Validates: Requirements 15.6, 15.7**

### Property 25: Blow detection distinguishes breath from tone and silence

*For any* synthetic audio block whose energy is broadband and mostly below 2 kHz above the Blow threshold, `detectBlow` reports a Blow with a strength in 0 to 1, and *for any* pure 440 Hz tone or silence it reports no Blow.

**Validates: Requirements 16.3, 16.5, 16.6, 16.9**

### Property 26: Tilt reading recovers known roll and pitch

*For any* roll and pitch and *any* screen orientation (portrait or landscape), the gravity vector they produce yields a Tilt_Reading within 1 degree of the known roll and pitch relative to the reference orientation.

**Validates: Requirements 17.5, 17.13**

### Property 27: Clock offset estimate stays within its delay-dependent bound

*For any* true offset and set of request/reply pairs, the clock offset estimate from the shortest-round-trip pair is within 5 ms of the true offset when the pair's delays are symmetric, and within half the shortest round-trip time of the true offset when they are asymmetric.

**Validates: Requirements 17.10, 17.11, 17.13**

### Property 28: Showcase hold arbitration grants the first asker and transforms stay bounded

*For any* order of concurrent hold requests for an unheld Showcase_Object, exactly one Phone — the first to ask — becomes the holder; scaling stays within 0.25 to 4 times the original size; and when the holder leaves, the object becomes a Dropped_Object at its last reported pose.

**Validates: Requirements 18.2, 18.4, 18.9, 18.11**

### Property 29: Class-mode keeps the latest answer and discards invalid ones

*For any* stream of Answers, the `class-mode` bookkeeping keeps only the latest Answer per Phone for an open Question and discards every Answer for a closed or unknown Question.

**Validates: Requirements 19.5, 19.6**

### Property 30: Measurement_Summary statistics are correct and fit the budget

*For any* set of timed measurement samples, the Measurement_Summary's median and 95th-percentile detection time, frames per second, still-phone jitter and moving tracked-frame share equal their reference computations over the samples, and the serialized summary is at most 4 KB.

**Validates: Requirements 20.7, 20.8, 20.11**

### Property 31: Realistic_Camera effects are deterministic and shaped correctly

*For any* gray frame, seed, view and scene, the Realistic_Camera produces an identical frame for the same seed and a different frame for a different seed, the vignette darkens the corners more than the centre, and under blur sigma 1.0 px, noise sigma 6 levels and 30% corner vignette the resulting Tracking_Error of the lens homography stays within 1.5 Detection_Picture pixels RMS.

**Validates: Requirements 21.3, 21.4, 21.9, 21.10**

### Property 32: The Pointer_Bridge follows the phone's rotation while the camera is lost

*For any* orientation reading of the phone after a calibration with a Homography the camera saw, a Pointer_Bridge with no slide (`slideMs` 0) updated without a camera Aim_Point gives mode `gyro` and the Wand_Pointer at the scene point where the rotated camera's view-centre ray meets the screen's plane, equal to a reference computed directly from the same rotation, with the time on the gyroscope equal to the time since the calibration.

**Validates: Requirements 10.15, 10.16**

### Property 33: The Edge_Arrow lies inside the scene and points at the aim

*For any* point outside the scene (any direction, from 1.05 to 20 times the scene's half diagonal away), `edgeArrow` returns an arrow whose centre and three triangle points lie inside the scene, whose centre is within 2.5 arrow sizes of the scene edge, and whose tip lies on the line from the centre to the point, on the point's side; for a point inside the scene or on its edge it returns null.

**Validates: Requirements 10.14, 10.18**

### Property 34: A glided Held_Object only gets closer to the finger, and `tilt` false shows the room orientation

*For any* camera-frame position of a Held_Object, any place the finger asks for and any frame time from 0 to 200 ms, `followOffset` never moves the object farther from that place, and its distance from the camera stays between the two distances; and *for any* two phone poses, a Hold passed through `orientHold` with a room orientation shows that orientation at the same place and size for either pose.

**Validates: Requirements 18.3, 18.5, 18.12**

### Example and integration tests (not property-based)

These acceptance criteria are verified by example or integration tests, noted here for completeness:

- Feature messages queue in order while the Lens_Page is Reconnecting (Req 6.5), and a removal made while the Screen_Page is disconnected goes out on reconnect (Adjustment 10) — real-server reconnect scenarios.
- The relay holds no Feature names (Req 6.7) — a structure check that `server.mjs` contains no Feature_Name.
- Hook presence and the throwing-Feature guard and cleanup on the Screen_Page and Lens_Page (Req 3.*, 4.*, 5.*, 3.7, 4.12) — a Test_App plus a test Feature that throws.
- The default Focal_Length comes from 68° across the longer side: `f = 480 / tan(34°)` for both 540×960 and 960×540 pictures (Req 8.14).
- The Sharp_Copy is encoded at 1600 px on its longer side with JPEG quality 0.82 (Req 13.3), sent at most once per second and not while the scene is unchanged (Req 13.2), and drawn from the retained parts after a join (Req 13.8) — a Test_App with a `toBlob` spy and the real Server.
- A Phone that joins after several scene changes receives only the current Sharp_Copy and Scene_Fingerprint parts (Req 13.13, 15.20) — through the real Server.
- The Screen_Page sends the retained `marker-frame` message before it draws a new Marker_Size (Req 14.6).
- Picture_Tracking finishes within 17 ms median per tracked frame (target 11–17 ms) and within 85 ms median per First_Search on a 540×960 Detection_Picture (Req 15.4, 15.15) — timing examples in Node on the development laptop with the method of Adjustment 14 (D11).
- The Scene_Fingerprint of the textured Test_App scene has at least 1000 and at most 1100 Keypoints (Req 15.1, 15.14).
- A Test_App that enables only `picture-tracking` loads no `sharp` module and still tracks by picture (Req 15.21).
- Faint_Markers are found on plain Simulated_Camera frames at 32 levels within 1.0 px RMS (Req 15.10), and on Realistic_Camera frames (blur σ 1.0 px, noise σ 6 levels, 30% vignette) at 32 and 36 levels within 1.5 px RMS over several views (Req 15.12); the default pair has a Faint_Contrast of 36 (Req 15.13).
- "Show a message/hint" behaviours and panel open/close (Req 8.10, 8.12, 10.13, 12.5, 17.7, 19.10, 20.1, 20.5) — Test_App-driven examples.
- The three.js SHA-256 match and the no-dependencies check (Req 22.7) — exact example tests.
- `language`: the options check, the start language (stored, browser, first), the message checks and the Reader_Book counts (Req 23.2, 23.6, 23.9, 23.11), and a page test through the real Server with two Phones and a screen: picker buttons, storage, `ask`, counts, a Phone that leaves, `picker: false` (Req 23.1–23.10).
- `aim`: the options check, the arrow step (speed, speed-up, diagonal, stalled frame, clamp) and `samePoint` (Req 24.7, 24.11, 24.13), and a page test: modes, tool, Arrow_Pad side, held arrows with several fingers, `onAim`, null without a Homography, cleanup (Req 24.1–24.12).
- Several screens: the Relay and Room_Client with two and three screens, `room-full`, return within the grace period, per-screen retained messages, tags and pending messages (Req 25.2–25.6, 25.11), and the pages: a second and a third screen with their own blocks, the `Q` key, a lens that follows the screen in view, and a one-screen Room that sees no change (Req 25.1, 25.7–25.10).
- The App `api` members before tracking (all null), while tracking (round trips, view centre, pose) and with two screens (Req 26), and the `slots-look`, viewport and contract tests (Req 27, 1.9, 1.10).
- The keys `+`, `-`, `Q`, `C` and `D`, and the `draw` Erase, Size, Color and expiry behaviour, the wand bridge on a page, and the showcase pull-out, glide, options and return flight (Req 9.10–9.14, 10.15–10.19, 14.12, 18.3–18.12, 20.12, 25.10).
- The Simulator tools: a second phone, per-phone filters, presets, gestures, hand shake, Blow (hold) with and without the browser's microphone, the camera outline and `stop()` (Req 21.11–21.16).

### Browser-check additions (`tests/browser.html`)

With the Simulated_Camera, the browser page adds checks that: a drawn Stroke lands under the finger; the App layer stays glued at Zoom_Factor 6; the Sharp_Copy is drawn over the screen area of the camera picture; a 3D point at z = 0 lands on the 2D layer; the Touchpad turns on after the camera loses the screen and stays on until turned off; and an App without a `features` list runs as before and loads no Feature_Module.

**Validates: Requirements 22.10, 22.11**
