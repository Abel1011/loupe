# Implementation Plan: loupe-features

## Overview

The plan adds the optional Loupe Features in plain JavaScript ES modules for Node 22+ and Chrome on Android, with no build step and no package dependencies. The one new third-party code is three.js, vendored unmodified in `lib/vendor/three/` (decision D1).

The plan has four parts, matching the build order of assumption A4 and decision D4:

1. **Extension points (tasks 1 to 9).** The Feature_Registry, the Feature_Channels, the `features` field of the App_Contract, `loadFeatureLogic`, the variable Marker layout in Core, the shared part helpers `lib/core/features/parts.js` (used by `sharp` and `picture-tracking`), the Relay's retained-removal rule in `server.mjs`, the Feature_Loader, the Screen_Page, Lens_Page and Simulator hooks, the input claim, the Tool_Slot and Button_Slot manager, the Room_Client channel guards, the Metrics_Store, the Marker layout, Detector options and slot layout hooks, and the shared test files (`tests/structure.test.js`, `tests/fake-dom.js`, the probe Feature and the per-Feature browser check loader). These are the only tasks that edit shared files (Req 7.10, 7.11).
2. **First wave (tasks 10 to 20).** `zoom`, `thumb`, `draw`, `numbers`, `mic`, `tilt`, `flashlight`, `clock`, `realistic-camera` and `marker-size`. The Realistic_Camera is built here, before the `faint-markers` tests that use it (A4, D8).
3. **Second wave (tasks 21 to 29).** The three.js vendoring, then `layer3d`, `wand`, `sharp`, `picture-tracking` (no longer after `sharp`: it uses its own Scene_Fingerprint, D9), `faint-markers`, `showcase` (after `layer3d`), `class-mode` and `measure` (after `layer3d`).
4. **Third wave (tasks 30 to 33).** The new Features `language` and `aim` (tasks 30 and 31), the library and Feature changes made after the second wave (task 32: marker frame colours, the `marker-size` shrink rule and keys, several screens in one Room, the App `api` members, the control look, `draw`, `wand`, `showcase` and `numbers` changes, the Simulator tools, the hand-driven Test_Apps and the test timing fixes), and the real-phone re-checks of the changed behaviour (task 33). Task 34 is the final checkpoint.

Each Feature task touches only `lib/features/<name>/`, `lib/core/features/<name>/`, its own vendored files, its own Test_App `tests/apps/<name>-app.js`, its own Node test files `tests/features/<name>-*.test.js` and, where a browser check is asked for, its own browser check file `tests/browser/<name>.js`. Every Feature has a Feature_Logic_Module `lib/core/features/<name>/index.js`, so `loadFeatureLogic(name)` resolves for every Feature_Name (Req 2.7).

Tests reach the code only through `lib/index.js`, `loadFeatureLogic(name)`, page handles, Room messages through the real Server, and what a person does on the page (Req 22.12). Property tests use `forAll` from `tests/rng.js` with at least 100 iterations and are tagged `Feature: loupe-features, Property N: <text>`. Every timing target is measured on the development laptop in Node (D11). Every test task in this plan is required; none is optional. Tasks marked "run by the user" are real-phone checks that the user performs by hand; they are not automated and no agent runs them.

## Tasks

- [x] 1. Build the pure extension points in Core
  - [x] 1.1 Create the Feature_Registry, the Feature_Channels and the Phone_Colour palette
    - Create `lib/core/features/registry.js` with the frozen `FEATURE_REGISTRY` (every Feature_Name of A1 with `requires` and `pages`; `showcase` requires `layer3d`, `picture-tracking` requires nothing; `realistic-camera` marked `simulatorOnly`), `isFeatureName(name)` and `featuresForPage(normalized, page)`
    - Create `lib/core/features/channels.js` with `FEATURE_CHANNEL_PREFIX = 'loupe:'`, `featureChannel(name)`, `isFeatureChannel(ch)`, `featureOfChannel(ch)` and the library channel `PHONE_CHANNEL = 'loupe:phone'` (not a Feature_Channel: `isFeatureChannel` is false for it)
    - Registry pages include `faint-markers`, `picture-tracking` and `measure` on both the screen and the lens
    - Create `lib/core/features/palette.js` with a frozen palette of at least 8 distinct Phone_Colours and `phoneColor(index)`
    - Pure, no browser globals, imports only from `lib/core/`
    - _Requirements: 1.7, 1.8, 6.1, 7.7, 15.21_

  - [x] 1.2 Add the `features` field and the reserved `loupe` prefix to `lib/core/contract.js`
    - Normalise `features`: absent → `[]`; strings and `{ name, options }` with plain-object `options` → `{ name, options }` with `options` defaulting to `{}`
    - Collect every fault (not an array, bad entry shape, non-plain `options`, unknown name, duplicate name, `realistic-camera` with the Simulator-only message) and throw one `Invalid app: …` error that names every faulty entry
    - Expand required Features depth-first, inserting each before the Feature that requires it, de-duplicated
    - Widen the id check to reject any id that starts with `loupe` in any letter case, with the "reserved for the library" message
    - Update `appObject` in `tests/rng.js` so it never produces an id that starts with `loupe` (today it maps `loupe` to `loupe-app`, which the widened rule rejects), and keep `tests/contract.test.js` passing
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8_

  - [x] 1.3 Extend `lib/core/protocol.js` for Feature channels, the Phone_Colour and retained removal
    - Re-export `featureChannel` and `PHONE_CHANNEL` from `lib/core/features/channels.js`; no wire change for `to`, `all` and `up`
    - The Screen_Page sends each Phone its Phone_Colour in a `to` message on `PHONE_CHANNEL` with body `{ color }` (the `screen` message is sent by the Relay only)
    - Add the host message type `unretain { channel, retain }` that asks the Relay to drop one Retained_Message by Channel and key; `parse` and `build` accept it, and it carries no body and no Feature-specific field
    - _Requirements: 6.1, 6.7, 6.9, 7.7_

  - [x] 1.4 Make the Marker layout in `lib/core/markers/frame.js` follow the Marker_Size
    - Add the pure `markerLayout(W, H, block, size)` of design Adjustment 4; `buildMarkerFrame(W, H, block, sizeScenePx?)` calls it with the size defaulting to `markerSize(W, H)`, so without a size the result is the frame of that window (markerSize: 6.8% of the shorter side, 36 px at least, 22% at most)
    - Rule: marker centres on the strip's centre line (strip = `size + 2·size/6`, plus `0.75·size` with `faint`), `fit(span) = floor(span / (4·size/3)) + 1` with span = edge − strip, corners included and evenly spaced; at most 12 gaps (24 Markers), shared between the two edge directions in proportion to their spans, so the total never grows as the size grows
    - Number the Markers clockwise from the top-left corner with ids taken from the start of the Screen_Page's Marker_Block of 24 ids; throw when not even the four corner Markers fit
    - The layout is a pure function of the scene size and the Marker_Size; there is no fixed step set and no special 16-Marker frame
    - _Requirements: 3.3, 3.4, 4.14, 14.3, 14.8, 14.9, 14.11_

  - [x] 1.5 Add the Feature exports and `loadFeatureLogic` to `lib/index.js`
    - Export `FEATURE_REGISTRY`, `featureChannel` and `loadFeatureLogic(name)`, which rejects with an error for an unknown name and otherwise returns `import(\`./core/features/${name}/index.js\`)`
    - Add no static import of `lib/features/` or `lib/vendor/three/`; importing `lib/index.js` loads no Feature code
    - _Requirements: 2.3, 2.4, 2.7, 22.1_

  - [x] 1.6 Write property test for contract normalisation
    - **Property 1: Contract normalises valid feature lists and expands requires**
    - **Validates: Requirements 1.1, 1.2, 1.5**
    - File: `tests/feature-contract.test.js`; generate Feature lists from `FEATURE_REGISTRY` through `lib/index.js`

  - [x] 1.7 Write property test for contract rejection
    - **Property 2: Contract rejects every faulty feature list and reserved id in one error**
    - **Validates: Requirements 1.3, 1.4, 1.6, 2.7**
    - File: `tests/feature-contract.test.js`; include `loadFeatureLogic` rejecting unknown names

  - [x] 1.8 Write unit tests for the registry, channels and palette
    - Every A1 Feature_Name is listed with `requires` and `pages`; `showcase` requires `layer3d`; `picture-tracking` requires no Feature
    - `featureChannel('draw') === 'loupe:draw'` and differs from `loupe`, from `loupe:phone` and from every valid App id
    - The palette has at least 8 distinct colours
    - File: `tests/feature-registry.test.js`
    - _Requirements: 1.7, 1.8, 6.1, 7.7, 15.21, 22.1_

  - [x] 1.9 Write property test for the variable Marker layout
    - **Property 19: The Marker layout fits the scene at every scale and loses Markers as it grows**
    - **Validates: Requirements 14.3, 14.8, 14.9, 14.11**
    - File: `tests/marker-layout.test.js`; for generated scene sizes and Marker_Scales from 1 to 2.6 (Marker_Size = `markerSize(W, H, { scale })`), `buildMarkerFrame` through `lib/index.js` keeps a Marker at each of the four corners, at most 24 Markers with distinct ids from the block, every quiet zone inside the scene, no two quiet zones overlapping, and a Marker count that never grows as the Marker_Scale grows

  - [x] 1.10 Write unit tests for the variable Marker layout
    - Without a size, `buildMarkerFrame` returns the default frame of the window; on 1920×1080 the Marker_Scales 1, 1.2, 1.44, 1.728, 2.074 and 2.6 give 24, 24, 24, 24, 24 and 18 Markers (24, 24, 24, 24, 22 and 14 with faint colours) with the four corners kept; a size where the corners do not fit throws
    - File: `tests/marker-layout.test.js`
    - _Requirements: 3.3, 14.3, 14.8, 14.11_

  - [x] 1.11 Create the shared part helpers `lib/core/features/parts.js`
    - Pure, as in design §13 and Adjustment 2: `splitParts(text, { version, prefix, maxChars, meta, channel })` returning `[{ key, body }]` with fixed keys `prefix + i` and bodies `{ v, i, n, ...meta, data }`, as many parts as needed, each built message checked with `byteLength(build(...))` against the Message_Limit
    - `joinParts(parts)` and `createPartCollector()` that yield a payload only when all `n` parts of one version `v` are present, never mixing versions
    - `staleKeys(prevMax, n, prefix)` returning the keys `prefix + i` for `n ≤ i < prevMax`
    - `sceneHash(gray, w, h)` (64-bit FNV-1a of the gray copy quantised to 32 levels) and `sceneChanged(a, b)`
    - Shared by `sharp` and `picture-tracking`, which re-export it from their Feature_Logic_Modules; imports only from `lib/core/`
    - _Requirements: 13.4, 13.11, 13.12, 13.13, 15.11, 15.17, 15.18, 15.19, 15.20, 15.21_

- [x] 2. Add retained removal to the Relay and the Feature channel guards to the Room_Client
  - [x] 2.1 Add the retained-removal rule to `server.mjs`
    - On `unretain { channel, retain }` from the Host, delete the Retained_Message held under that Channel and key, so it is replayed to no Phone that joins or rejoins afterwards; a message from a Phone or for an unknown key changes nothing
    - The rule is generic: no Feature_Name or Feature-specific code in `server.mjs`
    - _Requirements: 6.7, 6.9_

  - [x] 2.2 Add `client.feature(name)` and `removeRetained(key)` to `lib/network/room-client.js`
    - Screen handle: `sendToPhone(id, body)`, `sendToAll(body)`, `sendRetained(key, body)`, `removeRetained(key)`; lens handle: `sendToHost(body)` through the same outbox and order as App `up` messages; both: `on(fn)` returning an unsubscribe function
    - The App's host client also gets `removeRetained(key)`; a removal made while not connected drops any pending retained send under that key and is sent once the screen is accepted again
    - Route inbound `to`, `all` and `up` by channel: the App channel to the App listener only, a Feature_Channel to that Feature's listeners only, `loupe:phone` to the library (the Phone_Colour and the retained `marker-frame` message of design Adjustment 13), anything else dropped
    - Size guard: build first and throw an error naming the Feature and the byte size, sending nothing, when the message exceeds the Message_Limit
    - Rate cap: at most 30 sends per second per Feature (sliding window), over-rate sends dropped with one warning; sends and removals marked `{ parts: true }` (the parts of one Sharp_Copy or one Scene_Fingerprint and the removals that follow them) are exempt
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8, 6.9_

  - [x] 2.3 Write property test for Feature channel isolation and the size guard
    - **Property 4: Feature channels are isolated and size-guarded**
    - **Validates: Requirements 6.2, 6.3, 6.6**
    - File: `tests/feature-channels.test.js`; through the real Server (`tests/helpers.js`), with App messages, `loupe:phone` messages and messages on several Feature_Channels

  - [x] 2.4 Write example tests for queueing, retained Feature messages and the rate cap
    - Feature messages to the Host queue in the same order as App messages while the Lens_Page is Reconnecting and in Host_Gone, then flush
    - Retained Feature messages reach a late or rejoining Phone and never collide with App keys
    - `server.mjs` contains no Feature_Name
    - File: `tests/feature-channels.test.js`
    - _Requirements: 6.4, 6.5, 6.7, 22.4, 22.9_

  - [x] 2.5 Write tests for retained removal through the real Server
    - **Property 5: The relay replays exactly the retained keys the Host has not removed**
    - **Validates: Requirements 6.9, 22.4**
    - File: `tests/relay-retained.test.js`; for generated sequences of retained sends and removals, plus examples: a Host removes a retained App message and a retained Feature message by key; a Phone that joins afterwards and a Phone that rejoins afterwards receive neither, other retained keys are still replayed, a removal sent by a Phone is ignored, and a removal made while the screen is reconnecting takes effect once it is back
    - _Requirements: 6.9, 22.4, 22.9_

  - [x] 2.6 Write property test for the Feature rate cap
    - **Property 6: The Feature rate cap drops only over-rate, non-part sends**
    - **Validates: Requirements 6.8**
    - File: `tests/feature-rate.test.js`; for generated timed send streams on one page, at most 30 sends without `{ parts: true }` go out in any one-second window and every `{ parts: true }` send goes out

- [x] 3. Build the shared browser building blocks
  - [x] 3.1 Create the Metrics_Store `lib/ui/metrics.js`
    - `createMetricsStore()` returning `{ set(name, value, unit), entries(), clear() }`; `entries()` in insertion order, `set` updates in place
    - _Requirements: 7.1_

  - [x] 3.2 Create the slot manager `lib/ui/slots.js`
    - Lens `toolSlot({ label, icon, on, onPress })` and `buttonSlot({ label, size, onPress, onRelease })`, each returning a remove function; default placement: tools in a column at the right edge, buttons in a row at the bottom edge; every control at least 48×48 CSS px and non-overlapping; a press calls its handler once and stops propagation so no App touch handler sees it
    - `setLayout(layoutFn)` for one Feature to replace the placement, and the default placement while none is set
    - Screen `buttonSlot({ label, onPress })` outside the scene area, at least 32×32 CSS px
    - `permissionButton({ label, request })` with the state machine `off → asking → on | unavailable`, calling `request` only inside the button's click handler and showing a message naming the missing permission or capability
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 7.2, 7.3, 7.4_

  - [x] 3.3 Create the Feature_Loader `lib/ui/feature-loader.js`
    - `startFeatures({ page, app, makeContext, importFeature })`: import with dynamic `import()` only the Features of the normalized list whose `pages` include `page`, in list order, and call `start(context, options)` on each
    - `importFeature` defaults to computing `lib/features/<name>/index.js` from the module URL; pages pass a replacement from their start options (test seam)
    - Each Feature_Context gets `features`, the Feature_Apis of the Features started before it, so a Feature reaches the Features it requires
    - On import failure, option rejection or a throwing `start`: record `{ name, ok: false, error }`, show the message naming the Feature in the page, keep starting the others, and put a stub Feature_Api with `state: 'unavailable'`
    - `stopAll()` stops started Features in reverse order and removes the shown messages
    - `api` holds one Feature_Api per started Feature and nothing else
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.6, 2.8_

- [x] 4. Add the Feature hooks to the Screen_Page
  - [x] 4.1 Let `lib/screen/marker-frame.js` draw with the Feature settings
    - Draw the Markers of any layout from `buildMarkerFrame` (any count from 4 to 24) at their own size, in two given colours instead of black and white, or not at all when hidden
    - _Requirements: 3.3, 3.4, 14.3_

  - [x] 4.2 Build the screen Feature_Context in `lib/screen/screen-page.js`
    - Call the Feature_Loader after validating the App and before `app.screen.setup`; accept an `importFeature` start option
    - Draw stages `onDrawUnderScene`, `onDrawOverScene` (scene coordinates, under the Marker_Frame) and `onDrawPage` (CSS px, above the Marker_Frame), all inside the existing App guard
    - `markerFrame` settings (`getSize`/`getScale`/`setScale`, `getColors`/`setColors`, `isFaint`/`setFaint`, `isShown`/`setShown`) applied from the next animation frame; `setScale` first sends the retained library message `marker-frame` `{ size, seq, win, faint? }` on `loupe:phone` (design Adjustments 12 and 13), then rebuilds the layout with `buildWindowFrame(win, block, size)` and draws it
    - `renderScene({ width, height, withFrame })` returning an offscreen canvas of the App's scene
    - `onPhoneJoin` and `onPhoneLeave`; `room` from `client.feature(name)` including `removeRetained(key)`; `metrics`; `buttonSlot`; `guard`; `features`
    - Give each Phone a Phone_Colour on join from the palette, keep it across resume, send it to that Phone on `loupe:phone` on join and on resume, and give it to every Feature_Context
    - Place the join panel from the current Marker_Size and layout, so it never covers a Marker after a size change
    - Write the baseline screen metrics: drawn frames per second, number of Phones, Marker_Size and Room messages per second
    - Give the App `api.features`; expose `metrics`, `features` and the Feature `results` on the page handle; stop Features in `stop()`
    - _Requirements: 2.1, 2.2, 2.5, 2.6, 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5.6, 6.4, 6.9, 7.1, 7.7, 7.9, 20.4_

- [x] 5. Add the Feature hooks and the input claim to the Lens_Page
  - [x] 5.1 Add the input claim layer to `lib/lens/gesture-input.js`
    - Before the Gesture_Recognizer sees a pointer, try the active claims in Feature load order; a claim `{ predicate, onDown, onMove, onUp }` that takes a pointer gets its events with CSS and Scene_Coordinates points, and the reducer never sees them
    - One claim per pointer; releasing a claim returns new pointers to the reducer
    - _Requirements: 4.8, 4.9_

  - [x] 5.2 Build the lens Feature_Context in `lib/lens/lens-page.js`
    - Call the Feature_Loader before `app.lens.setup`; accept `importFeature` and `sensors` (Sensor_Source replacement) start options
    - `onFrame` (Detection_Picture, size, time, Markers, Homography or null), `onHomography` (detection and CSS Homography with source `markers`, `picture` or `held`), `onTracking`
    - `addTrackingSource(fn)` consulted when the Markers give no Homography; widened Tracking_Lost holds only when no source gives one
    - Draw stages `onDrawUnderLayer` (scene coordinates, over the camera picture) and `onDrawOverLayer` (CSS px); `addElement(el)` above the camera canvas and below the Tool_Column
    - View hook `view.set({ zoom, center, frozen })` and `view.clear()`: compose the zoom-about-centre transform with the live or frozen Homography with `multiply3`, apply it alike to the shown picture, the App layer mesh and the touch mapping, keep the Detector on the full frame, keep calling `app.lens.draw` while frozen
    - `inputClaim`, `deliverGesture(kind, event)` with `source` set to the Feature_Name, `toScene` and `toCss` through the Homography in use including the view
    - `cameraTrack()` (the track when the lens opened the camera, else null), `sensors` (Sensor_Source), `markerLayout` hook (`set(layouts)` with one or more layouts from `buildMarkerFrame` used to pair detected corners, and `onFrame(fn)` for later `marker-frame` messages), `detectorOptions` hook applied from the next frame
    - Apply the first `marker-frame` message from `loupe:phone` (including the one replayed after a join) as the single layout, so tracking is right from the first frame (design §14, Adjustment 13)
    - `toolSlot`, `buttonSlot` (also offered to the App's lens code), slot `setLayout`, `permissionButton`, `room.sendToHost` and `room.on`, `metrics`, `guard`, `phoneColor()`, `features`, all Feature hooks inside the App guard
    - Write the baseline lens metrics: drawn frames per second, detection time per frame, Markers found, reprojection error, median Marker side, tracking source and link state
    - Give the App `api.features`; expose `metrics`, `features` and `results` on the handle; stop Features in `stop()`
    - _Requirements: 2.1, 2.2, 2.5, 2.6, 2.8, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 5.1, 5.2, 5.3, 5.4, 5.5, 5.7, 6.4, 7.1, 7.7, 7.9, 12.3, 12.7, 20.3_

- [x] 6. Add the Feature hooks to the Simulator
  - [x] 6.1 Extend `lib/sim/simulator-page.js` and `lib/sim/simulated-camera.js`
    - Frame filter hook that changes every Simulated_Camera frame before the Lens_Page analyses it, and a control slot for Simulator controls
    - Run a Feature_Loader on page `simulator` for `realistic-camera`, started by a Realistic_Camera control and by the `realistic` URL parameter
    - Know the True_Pose of every frame, compute the Tracking_Error (RMS over the four scene corners in Detection_Picture pixels) of the lens Homography for that frame, show it, and write it to the lens Metrics_Store
    - Give the lens Feature_Contexts the True_Pose, and show the pose rotation and position errors when a Feature writes them to the lens Metrics_Store
    - Pass the lens a Sensor_Source whose rotation, motion and orientation readings follow the view controls
    - Expose `truePose()` and `trackingError()` on the Simulator handle
    - _Requirements: 7.8, 21.1, 21.4, 21.5, 21.6, 21.7, 21.8_

- [x] 7. Prepare the shared test files once
  - [x] 7.1 Add the test doubles to `tests/fake-dom.js`
    - Device orientation and motion events with `requestPermission` (granted, denied, missing), a fake `getUserMedia({ audio })` with an `AudioContext`/`AnalyserNode` double fed from given sample blocks, a camera media track with `getCapabilities` and `applyConstraints({ advanced: [{ torch }] })` (with and without torch), `localStorage`, `canvas.toBlob` for JPEG at a given quality, and download links
    - `createFakeSensorSource()` for the lens `sensors` start option
    - Every double is silent and removable, so no timer or subscription stays after a test
    - _Requirements: 7.11, 22.8, 22.9_

  - [x] 7.2 Create the probe Feature and the Feature Test_App
    - `tests/features/probe-feature.js`: a test Feature that records its Feature_Context, can be told to throw in `start`, in a draw stage or in a hook, and adds an element, a listener, a timer and a room subscription so cleanup can be checked
    - `tests/apps/features-app.js`: a minimal Test_App with a `features` list, valid against the App_Contract, importing only from `lib/index.js`
    - _Requirements: 7.11, 22.3, 22.6_

  - [x] 7.3 Update `tests/structure.test.js` for Features
    - Grow the API list by `FEATURE_REGISTRY`, `featureChannel` and `loadFeatureLogic`; add `features` to the allowed role folders of `lib/`
    - Accept a licence per vendor sub-folder (`lib/vendor/three/*.LICENSE`), keep the no-dependencies and pure-core checks (now covering `lib/core/features/`), and reject the three.js copyright header outside `lib/vendor/`
    - Check that `lib/index.js` and the page modules have no static import of `lib/features/` or `lib/vendor/three/`, that only `lib/features/layer3d/` and `lib/features/showcase/` import `lib/vendor/three/`, and that every folder of `lib/features/` and `lib/core/features/` is a Feature_Name
    - _Requirements: 2.3, 7.10, 7.11, 22.2, 22.7_

  - [x] 7.4 Build the per-Feature browser check loader
    - Move the shared helpers of `tests/browser-tests.js` (`check`, `assert`, `until`, `touch`, starting the Simulator with an App) into `tests/browser/kit.js`
    - In `tests/browser-tests.js`, for every name of `FEATURE_REGISTRY`, import `/tests/browser/<name>.js` when the file exists and run its default export with the kit, so Feature tasks add browser checks without editing a shared file
    - Add the check that an App without a `features` list runs as before and requests no file under `/lib/features/` (resource timing entries)
    - _Requirements: 7.11, 22.10, 22.11_

- [x] 8. Test the extension points through public interfaces
  - [x] 8.1 Write property test for the Feature_Loader
    - **Property 3: The loader imports exactly the page's features, in order, and cleans up fully**
    - **Validates: Requirements 2.1, 2.2, 2.4, 2.6, 2.8, 22.2**
    - File: `tests/feature-loader.test.js`; start the Screen_Page and Lens_Page with generated `features` lists and a spying `importFeature` that returns probe Features; also check that importing `lib/index.js` and every Test_App imports no Feature_Module and no Three_Module file

  - [x] 8.2 Write tests for the Screen_Page hooks
    - Draw stage order and coordinates, Marker_Frame size (layout rebuilt with the new Marker count), colours and shown setting from the next frame, `renderScene` with and without frame, join and leave, `room.removeRetained`, screen button slot size, Phone_Colour assigned, kept across resume and sent, baseline metrics, a throwing Feature (start and draw) logged with the page still drawing and a message naming the Feature, and full cleanup on `stop()`
    - File: `tests/screen-hooks.test.js`; Test_App `tests/apps/features-app.js` with the probe Feature
    - _Requirements: 2.5, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5.6, 6.9, 7.1, 7.7, 7.9, 20.4, 22.3, 22.9_

  - [x] 8.3 Write tests for the Lens_Page hooks
    - `onFrame`, `onHomography` with each source, `onTracking`, a tracking source supplying a Homography with Markers absent (Tracking_Lost not held), draw stages, `addElement` order, view hook alignment of picture, layer and touches, input claim withholding touches from the App, `deliverGesture` with its source, `cameraTrack()` null with a frame source, Sensor_Source replacement, Marker layout hook with a non-default Marker_Size and Detector options hook, tool and button slots (size, no overlap, one handler call, no App touch), `setLayout` and default placement, baseline metrics, Phone_Colour received, guard and cleanup
    - File: `tests/lens-hooks.test.js`; Test_App `tests/apps/features-app.js` with the probe Feature
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 5.1, 5.2, 5.3, 5.4, 5.5, 5.7, 7.1, 7.7, 7.9, 20.3, 22.3, 22.9_

  - [x] 8.4 Write tests for the Simulator hooks
    - Frame filter applied before analysis, control slot, `realistic` URL parameter starting `realistic-camera` through an `importFeature` probe, True_Pose per frame, Tracking_Error shown, written to the lens metrics and exposed on the handle, Sensor_Source following the view controls
    - File: `tests/simulator-hooks.test.js`
    - _Requirements: 7.8, 21.1, 21.4, 21.5, 21.7, 21.8, 22.3_

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

### First wave

- [x] 10. Build freeze and zoom (`zoom`)
  - [x] 10.1 Implement `lib/core/features/zoom/index.js`
    - `clampZoom(n)` to 1..6 and `pinchZoom(startZoom, startDistance, distance)`
    - _Requirements: 12.6_

  - [x] 10.2 Write unit tests for the zoom logic
    - Clamping at 1 and 6, pinch out and in, through `loadFeatureLogic('zoom')`
    - File: `tests/features/zoom-logic.test.js`
    - _Requirements: 12.6, 22.5_

  - [x] 10.3 Implement `lib/features/zoom/index.js` and its Test_App
    - Freeze and zoom tools through `ctx.toolSlot`; freeze captures the shown frame and its Homography through `ctx.view`, refuses with the "freezing needs the screen in view" message while Tracking_Lost holds, and returns to live when turned off
    - Zoom slider 1..6 and a two-finger pinch held by an input claim; Feature_Api `{ frozen, setFrozen, zoom, setZoom }`
    - Test_App `tests/apps/zoom-app.js`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.9_

  - [x] 10.4 Write property test for zoom alignment
    - **Property 14: Zoom keeps the layer and touches aligned with the magnified picture**
    - **Validates: Requirements 12.8, 12.10**
    - File: `tests/features/zoom-view.test.js`; drive `setZoom` with generated Homographies, Zoom_Factors and centres through the lens page handle and compare layer placement and touch mapping with the magnified picture

  - [x] 10.5 Write page tests for `zoom`
    - Tool presses, frozen view keeps drawing and mapping touches with the screen out of view, freeze refused while lost, pinch claim, Detector still fed the full frame, layer resolution at least one layer pixel per device pixel within the 2048 limit, cleanup
    - File: `tests/features/zoom-page.test.js`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.9, 22.6_

  - [x] 10.6 Add the `zoom` browser check
    - File: `tests/browser/zoom.js`; with the Simulated_Camera, the App layer stays glued at a Zoom_Factor of 6
    - _Requirements: 22.10_

  - [x] 10.7 Real-phone check for `zoom` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: frozen view kept the layer glued, zoom 6 kept it glued and a tap landed on the right cell.
    - The user freezes, turns the phone away, taps the frozen layer, and zooms to 6 to confirm the layer stays glued
    - _Requirements: 12.3, 12.8_

- [x] 11. Build thumb-reach controls (`thumb`)
  - [x] 11.1 Implement `lib/core/features/thumb/layout.js` and `index.js`
    - `thumbLayout({ viewW, viewH, holdingSide, buttonCount, toolCount })` returning the Big_Button, the Arc_Buttons and the Tool_Column along the Holding_Side edge above the arc
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.9_

  - [x] 11.2 Write property test for the thumb layout
    - **Property 13: Thumb layout keeps buttons reachable, large enough and non-overlapping**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.9**
    - File: `tests/features/thumb-layout.test.js`

  - [x] 11.3 Implement `lib/features/thumb/index.js` and its Test_App
    - Install the layout through the slot layout hook; Holding_Side defaults to right and is stored in `localStorage`; a switch control mirrors everything; re-layout within one animation frame on view size or button count change; the App gets the Big_Button and Arc_Buttons through the Button_Slot with press and release handlers
    - Test_App `tests/apps/thumb-app.js`
    - _Requirements: 11.4, 11.5, 11.6, 11.7, 11.8_

  - [x] 11.4 Write page tests for `thumb`
    - Only enabled Features' tools appear, switching sides mirrors and is remembered after a restart, re-layout after a resize and after adding a button, press and release reach the App, cleanup
    - File: `tests/features/thumb-page.test.js`
    - _Requirements: 11.4, 11.5, 11.6, 11.7, 11.8, 22.6_

  - [x] 11.5 Real-phone check for `thumb` (run by the user, not automated)
    - The user holds the phone in one hand, reaches every button with the thumb, and switches the Holding_Side
    - _Requirements: 11.1, 11.6_

- [x] 12. Build the drawing board (`draw`)
  - [x] 12.1 Implement `lib/core/features/draw/strokes.js` and `index.js`
    - Touch-to-Stroke-point mapping through a given CSS Homography, a stroke buffer that flushes at least every 50 ms and rounds to 0.1 scene units, and drops points while Tracking_Lost holds with the Frozen_View off
    - _Requirements: 9.2, 9.3, 9.5, 9.9_

  - [x] 12.2 Write property test for touch mapping
    - **Property 9: Drawing maps touches under the finger**
    - **Validates: Requirements 9.2, 9.3**
    - File: `tests/features/draw-mapping.test.js`; include zoomed and frozen Homographies

  - [x] 12.3 Write property test for stroke buffering
    - **Property 10: Stroke buffering flushes on cadence and rounds coordinates**
    - **Validates: Requirements 9.5, 9.9**
    - File: `tests/features/draw-strokes.test.js`

  - [x] 12.4 Implement `lib/features/draw/index.js` and its Test_App
    - Lens: draw tool, one-finger input claim while drawing and a Homography is in use, live Stroke under the finger in the over-layer stage, sends on `loupe:draw`
    - Screen: draw Strokes on the Board over the App's scene in the Phone_Colour and the given width; Feature_Api `{ listStrokes, clear, onStroke }` on the screen and `{ isDrawing, setDrawing, myColor }` on the lens
    - Test_App `tests/apps/draw-app.js`
    - _Requirements: 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9_

  - [x] 12.5 Write page tests for `draw`
    - Draw tool toggles, the live Stroke shows before confirmation, Strokes arrive on the screen in each Phone's colour, `listStrokes`, `clear` and `onStroke` with the Phone id, no points while lost, cleanup; screen and lens joined through the real Server
    - File: `tests/features/draw-page.test.js`
    - _Requirements: 9.1, 9.4, 9.6, 9.7, 9.8, 9.9, 22.6_

  - [x] 12.6 Add the `draw` browser check
    - File: `tests/browser/draw.js`; with the Simulated_Camera, a drawn Stroke lands under the finger
    - _Requirements: 22.10_

  - [x] 12.7 Real-phone check for `draw` (run by the user, not automated)
    - Two players draw on the screen through their phones and confirm the line appears under the finger in each phone's colour
    - _Requirements: 9.3, 9.7_

- [x] 13. Build the numbers panel (`numbers`)
  - [x] 13.1 Implement `lib/core/features/numbers/index.js`
    - `formatMetric({ name, value, unit })` for panel rows
    - _Requirements: 20.2_

  - [x] 13.2 Implement `lib/features/numbers/index.js` and its Test_App
    - A `#` tool on the lens and a `#` screen button, each opening and closing that page's Numbers_Panel; every Metrics_Store number with its unit, updated at least twice per second; starts closed
    - Test_App `tests/apps/numbers-app.js`
    - _Requirements: 20.1, 20.2, 20.5_

  - [x] 13.3 Write page tests for `numbers`
    - Panel starts closed, opens and closes on both pages, shows the baseline metrics with units, updates at least twice per second, `formatMetric` through `loadFeatureLogic('numbers')`, cleanup
    - File: `tests/features/numbers-page.test.js`
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 22.5, 22.6_

  - [x] 13.4 Real-phone check for `numbers` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: the panel opened on the phone and on the screen and the D key toggled it.
    - The user opens the panel on the phone and on the screen and sees the numbers change while moving the phone
    - _Requirements: 20.2_

- [x] 14. Build the microphone blow (`mic`)
  - [x] 14.1 Implement `lib/core/features/mic/blow.js` and `index.js`
    - `detectBlow(block, sampleRate, state)` returning `{ event, strength, state }`: broadband energy mostly below 2 kHz above the threshold for 150 ms starts a Blow, strength 0..1, end after 150 ms below
    - _Requirements: 16.3, 16.4, 16.5, 16.6, 16.9_

  - [x] 14.2 Write property test for blow detection
    - **Property 25: Blow detection distinguishes breath from tone and silence**
    - **Validates: Requirements 16.3, 16.5, 16.6, 16.9**
    - File: `tests/features/mic-blow.test.js`

  - [x] 14.3 Write unit tests for blow timing
    - A Blow starts after 150 ms, reports strength at least 10 times per second, and ends after 150 ms below the threshold
    - File: `tests/features/mic-timing.test.js`
    - _Requirements: 16.3, 16.4, 16.5, 22.5_

  - [x] 14.4 Implement `lib/features/mic/index.js` and its Test_App
    - Permission_Button requesting the microphone inside the press, Level_Meter updated at least 20 times per second, Blow start, strength and end events, `off()`, state `off`/`asking`/`on`/`unavailable`; audio never recorded, played or sent
    - Test_App `tests/apps/mic-app.js`
    - _Requirements: 16.1, 16.2, 16.7, 16.8, 7.2, 7.3, 7.4, 7.6_

  - [x] 14.5 Write page tests for `mic`
    - With the fake microphone: permission only on press, Level_Meter rate, events reach the App, denied and missing microphone give `unavailable` with a message, no Room message carries audio, `off()` and cleanup stop the media track
    - File: `tests/features/mic-page.test.js`
    - _Requirements: 16.1, 16.2, 16.7, 16.8, 7.3, 7.6, 22.6, 22.8_

  - [x] 14.6 Real-phone check for `mic` (run by the user, not automated)
    - The user blows into the phone, then speaks and plays a tone, and confirms only the breath counts as a Blow
    - _Requirements: 16.3, 16.6_

- [x] 15. Build tilt (`tilt`)
  - [x] 15.1 Implement `lib/core/features/tilt/index.js`
    - `tiltFromGravity(g, orientation, reference)` returning roll and pitch in degrees from -90 to 90 for portrait and landscape
    - _Requirements: 17.2, 17.3, 17.4, 17.5, 17.13_

  - [x] 15.2 Write property test for the tilt reading
    - **Property 26: Tilt reading recovers known roll and pitch**
    - **Validates: Requirements 17.5, 17.13**
    - File: `tests/features/tilt-reading.test.js`

  - [x] 15.3 Implement `lib/features/tilt/index.js` and its Test_App
    - Permission_Button starting the motion sensors, Tilt_Reading at least 30 times per second, calibrate control, first reading as reference until calibrated, current screen orientation, state reporting
    - Test_App `tests/apps/tilt-app.js`
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 7.2, 7.3, 7.4_

  - [x] 15.4 Write page tests for `tilt`
    - With the fake Sensor_Source: readings rate, calibrate, orientation change, denied and missing sensors, cleanup
    - File: `tests/features/tilt-page.test.js`
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 7.3, 22.6, 22.8_

  - [x] 15.5 Real-phone check for `tilt` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: turning the phone like a steering wheel after calibrating gave the right roll and pitch in portrait and landscape.
    - The user turns the phone like a steering wheel in portrait and landscape and confirms the readings after calibrating
    - _Requirements: 17.2, 17.4_

- [x] 16. Build the flashlight (`flashlight`)
  - [x] 16.1 Implement `lib/core/features/flashlight/index.js`
    - `torchSupported(capabilities)`
    - _Requirements: 17.7_

  - [x] 16.2 Implement `lib/features/flashlight/index.js` and its Test_App
    - Permission_Button toggling the Torch of `ctx.cameraTrack()` with `applyConstraints`; not-available message without torch support or with a given frame source
    - Test_App `tests/apps/flashlight-app.js`
    - _Requirements: 17.6, 17.7, 7.2, 7.3, 7.4_

  - [x] 16.3 Write page tests for `flashlight`
    - With the fake camera track: on and off on successive presses, message and `unavailable` without torch and with a frame source, `torchSupported` through `loadFeatureLogic('flashlight')`, cleanup
    - File: `tests/features/flashlight-page.test.js`
    - _Requirements: 17.6, 17.7, 22.5, 22.6, 22.8_

  - [x] 16.4 Real-phone check for `flashlight` (run by the user, not automated)
    - The user turns the Torch on and off, and checks the message on a phone without a Torch
    - _Requirements: 17.6, 17.7_

- [x] 17. Build the shared clock (`clock`)
  - [x] 17.1 Implement `lib/core/features/clock/offset.js` and `index.js`
    - `estimateOffset(pairs)` from the shortest round trip among the last 8 pairs, `offset = ((t1 − t0) + (t2 − t3)) / 2`
    - _Requirements: 17.9, 17.10, 17.11, 17.13_

  - [x] 17.2 Write property test for the clock offset
    - **Property 27: Clock offset estimate stays within its delay-dependent bound**
    - **Validates: Requirements 17.10, 17.11, 17.13**
    - File: `tests/features/clock-offset.test.js`

  - [x] 17.3 Implement `lib/features/clock/index.js` and its Test_App
    - The screen replies to timed requests on `loupe:clock`; the lens polls at least every 10 seconds; `now()` on both pages with the Screen_Page as reference; `scheduleAt(roomTime, cb)`
    - Test_App `tests/apps/clock-app.js`
    - _Requirements: 17.8, 17.9, 17.12_

  - [x] 17.4 Write page tests for `clock`
    - Through the real Server: poll cadence, `now()` close to the screen's clock, `scheduleAt` fires at the Room_Clock time, cleanup leaves no timer
    - File: `tests/features/clock-page.test.js`
    - _Requirements: 17.8, 17.9, 17.12, 22.6, 22.9_

  - [x] 17.5 Real-phone check for `clock` (run by the user, not automated)
    - The user schedules a flash on two phones and the screen and confirms they happen together
    - _Requirements: 17.12_

- [x] 18. Build the realistic simulator camera (`realistic-camera`)
  - [x] 18.1 Implement `lib/core/features/realistic-camera/effects.js` and `index.js`
    - Gaussian blur, Gaussian noise from a library-side seeded generator, and vignette on gray frames, exported so other Features' tests (`faint-markers`) apply the same effects through `loadFeatureLogic('realistic-camera')`
    - _Requirements: 21.2, 21.3, 21.10_

  - [x] 18.2 Write property test for the camera effects
    - **Property 31: Realistic_Camera effects are deterministic and shaped correctly**
    - **Validates: Requirements 21.3, 21.4, 21.9, 21.10**
    - File: `tests/features/realistic-camera-effects.test.js`; include the Tracking_Error bound of 1.5 pixels RMS at blur 1.0, noise 6 and 30% vignette

  - [x] 18.3 Implement `lib/features/realistic-camera/index.js`
    - Simulator entry: add the effects through the frame filter hook with a control each in the Simulator's control slot
    - _Requirements: 21.1, 21.2_

  - [x] 18.4 Write Simulator tests for `realistic-camera`
    - The `realistic` URL parameter and the control turn the effects on, the controls change them, the same seed gives the same frame, the Tracking_Error on the handle stays within 1.5 pixels RMS, cleanup
    - File: `tests/features/realistic-camera-sim.test.js`
    - _Requirements: 21.1, 21.2, 21.3, 21.5, 21.8, 21.9, 22.6_

- [x] 19. Build adaptive marker size (`marker-size`)
  - [x] 19.1 Implement `lib/core/features/marker-size/decide.js` and `index.js`
    - `decideMarkerScale(state, event) -> { state, scale, changed }` of design §14, with events `report`, `leave`, `frameShown` and `tick`: start at 1; multiply by 1.2 up to 2.6 when any connected Phone reports `sinceMarkersMs ≥ 2500` while the Marker_Frame is shown, or a median Marker side below 18 pixels; otherwise divide by 1.12 down to 1 when every connected Phone tracks and its latest report since the last change has a median above 30 pixels; at most one change every 1.5 seconds; reports older than 5 seconds are ignored; the size is `markerSize(W, H, { scale })` of the window (design Adjustment 4)
    - Re-export `markerLayout` from `lib/core/markers/frame.js`
    - `pickLayout(detected, layouts)`: solve against the old and the new layout and keep the solve with the lower reprojection error; the change ends after 3 frames in a row favour the new layout, or after 2 seconds
    - _Requirements: 14.2, 14.4, 14.5, 14.7, 14.9, 14.10_

  - [x] 19.2 Write property test for the Marker_Scale controller
    - **Property 18: Marker_Scale controller grows, shrinks and waits correctly**
    - **Validates: Requirements 14.2, 14.4, 14.5, 14.9, 14.10**
    - File: `tests/features/marker-size-decide.test.js`; for generated report, join, leave, visibility and tick streams, the scale equals a reference model of the rules after every event: within 1 to 2.6, starts at 1, grows only by ×1.2 (capped at 2.6), shrinks only by ÷1.12 (floored at 1), held while the Marker_Frame is hidden, never two changes within 1.5 seconds

  - [x] 19.3 Write property test for layout pairing during a change
    - **Property 20: The two-layout solve keeps tracking exact through a Marker_Size change**
    - **Validates: Requirements 14.7, 4.14**
    - File: `tests/features/marker-size-pick.test.js`; for generated Simulated_Camera views and grow or shrink steps, `pickLayout` through `loadFeatureLogic('marker-size')` keeps the Tracking_Error within 1.0 pixel RMS whether the frame shows the old or the new Marker_Frame, and the change ends after 3 frames in a row favour the new layout

  - [x] 19.4 Implement `lib/features/marker-size/index.js` and its Test_App
    - Lens: a Marker_Report `{ tracking, medianPx, sinceMarkersMs }` once per second on `loupe:marker-size`; on later `marker-frame` messages from `ctx.markerLayout.onFrame`, both layouts through `ctx.markerLayout.set([old, new])`, paired per frame with `pickLayout`, then `set([new])`
    - Screen: feed the controller each report, a `tick` once per second and the Marker_Frame visibility, and on a change call `ctx.markerFrame.setScale(scale)` (the page sends the retained `marker-frame` message before drawing)
    - Test_App `tests/apps/marker-size-app.js`
    - _Requirements: 14.1, 14.6, 14.7_

  - [x] 19.5 Write page tests for `marker-size`
    - Report cadence, a Phone without Markers for 2.5 seconds grows the Marker_Scale by 1.2 and the Marker count does not grow, the retained size sent before the new Markers are drawn, and Tracking_Error within 1.0 pixel RMS on every Simulated_Camera frame of a change, cleanup
    - File: `tests/features/marker-size-page.test.js`
    - _Requirements: 14.1, 14.4, 14.6, 14.7, 14.11, 22.6_

  - [x] 19.6 Real-phone check for `marker-size` (run by the user, not automated)
    - The user walks away from the screen until the Markers grow, then comes close until they shrink, and confirms tracking holds through each change
    - _Requirements: 14.4, 14.5, 14.7_

- [x] 20. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

### Second wave

- [x] 21. Vendor three.js
  - [x] 21.1 Vendor three.js `r187` into `lib/vendor/three/`
    - Download from tag `r187` of `mrdoob/three.js`, unmodified: `build/three.module.js` → `lib/vendor/three/three.module.js`, `build/three.core.js` → `lib/vendor/three/three.core.js`, `LICENSE` → `lib/vendor/three/three.LICENSE` (MIT)
    - Check that `three.module.js` imports only `./three.core.js` and that `three.core.js` imports nothing; if the files at that tag differ from the design (other names, other imports, missing files, or a licence other than MIT), stop and ask the user before going on
    - Compute the SHA-256 of each file at vendoring time and write `lib/vendor/three/three.sha256` in the format of `lib/vendor/qrcode.sha256`, naming the repository, the tag and each file
    - _Requirements: 8.2_

  - [x] 21.2 Write the three.js vendoring test
    - The recorded SHA-256 values match `three.module.js`, `three.core.js` and `three.LICENSE`, the licence is MIT, and `package.json` lists no dependencies
    - File: `tests/features/three-vendor.test.js`
    - _Requirements: 8.2, 22.7_

- [x] 22. Build the 3D layer and the Gyro_Bridge (`layer3d`)
  - [x] 22.1 Implement `lib/core/features/layer3d/pose.js`, `gyro.js` and `index.js`
    - `poseFromHomography(H, f, scene)` (plane-homography decomposition), `projectionFromPose(pose, f, viewport)`
    - `defaultFocalLength(pictureW, pictureH, fovDeg = 68)`: `f = (longer side / 2) / tan(fovDeg / 2)` in Detection_Picture pixels, used when neither the camera nor the `layer3d` options give a Focal_Length or a field of view
    - `createGyroBridge()`: bridged rotation from the last tracked pose and the orientation since then, position held, 5-second hide, 200 ms blend back to the tracked pose
    - _Requirements: 8.3, 8.4, 8.5, 8.8, 8.9, 8.10, 8.11, 8.13, 8.14_

  - [x] 22.2 Write property test for the Phone_Pose
    - **Property 7: Phone_Pose recovers the simulator's true pose and projection**
    - **Validates: Requirements 8.3, 8.4, 8.5, 8.13**
    - File: `tests/features/layer3d-pose.test.js`; views from `viewHomography` with its known Focal_Length

  - [x] 22.3 Write property test for the Gyro_Bridge
    - **Property 8: Gyro_Bridge keeps orientation within bound while tracking is lost**
    - **Validates: Requirements 8.8, 8.9**
    - File: `tests/features/layer3d-gyro.test.js`; include the 2-second stream at 30° per second

  - [x] 22.4 Write unit tests for the default Focal_Length
    - A 540×960 and a 960×540 picture both give `f = 480 / tan(34°)`; a `fovDeg` option or a given Focal_Length replaces the 68° default, through `loadFeatureLogic('layer3d')`
    - File: `tests/features/layer3d-focal.test.js`
    - _Requirements: 8.14, 22.5_

  - [x] 22.5 Implement `lib/features/layer3d/index.js` and its Test_App
    - Import `../../vendor/three/three.module.js` with dynamic `import()` and offer it as `api.THREE`; own a WebGL canvas through `ctx.addElement`; stencil window so z < 0 shows only inside the screen outline and z > 0 shows across the view
    - Focal_Length from the camera, else from the `fovDeg` or `focalLength` option, else from the 68° default across the longer side
    - Gyro_Bridge from `ctx.sensors` while lost, "point at the screen" hint after 5 seconds, 200 ms blend on return, motion-sensor message and hidden objects without rotation readings
    - With a True_Pose from the Simulator, write the rotation and position errors to the lens Metrics_Store
    - Feature_Api `{ THREE, scene, add, remove, pose, state }`
    - Test_App `tests/apps/layer3d-app.js`
    - _Requirements: 8.1, 8.3, 8.5, 8.6, 8.7, 8.8, 8.10, 8.11, 8.12, 8.14, 21.6, 7.3_

  - [x] 22.6 Write page tests for `layer3d`
    - `THREE` offered only when enabled, pose updates from Homographies, the 68° default used when no Focal_Length is given, bridge with the fake Sensor_Source, hint after 5 seconds, blend within 200 ms, missing sensor message, a clear message and a running App where the fake DOM has no WebGL, pose errors in the metrics under the Simulator, cleanup
    - File: `tests/features/layer3d-page.test.js`
    - _Requirements: 8.1, 8.8, 8.10, 8.11, 8.12, 8.14, 21.6, 7.3, 22.6, 22.8_

  - [x] 22.7 Add the `layer3d` browser check
    - File: `tests/browser/layer3d.js`; with the Simulated_Camera, a 3D point at z = 0 lands on the 2D layer
    - _Requirements: 22.10_

  - [x] 22.8 Real-phone check for `layer3d` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: objects inside and in front of the screen showed, the gyroscope bridge held while turned away and the return blended back.
    - The user looks at objects inside and in front of the screen, turns the phone away and back, and confirms the bridge and the return
    - _Requirements: 8.6, 8.7, 8.8, 8.11_

- [x] 23. Build the wand, wand gestures and Touchpad (`wand`)
  - [x] 23.1 Implement `lib/core/features/wand/index.js`
    - Flick, Wand_Twist and Shake classifiers over timed samples, Wand_Twist from Homography roll when motion is missing, Touchpad movement with the A11 gain clamped to the scene, the Trail of the last 500 ms
    - _Requirements: 10.2, 10.4, 10.5, 10.6, 10.11, 10.13, 10.14_

  - [x] 23.2 Write property test for the wand gesture classifiers
    - **Property 11: Wand gesture classifiers fire above threshold and stay silent below**
    - **Validates: Requirements 10.4, 10.5, 10.6, 10.14**
    - File: `tests/features/wand-gestures.test.js`

  - [x] 23.3 Write property test for the Touchpad movement
    - **Property 12: Touchpad moves the pointer by the fixed gain, clamped to the scene**
    - **Validates: Requirements 10.11, 10.14**
    - File: `tests/features/wand-touchpad.test.js`

  - [x] 23.4 Implement `lib/features/wand/index.js` and its Test_App
    - Lens: wand and pad tools, Aim_Point at up to 30 messages per second on `loupe:wand`, own Phone_Colour shown, Touchpad on after 1.2 seconds without a pointer or 3 seconds on the gyroscope alone (task 32.7) and latched until the pad tool turns it off, Touchpad input claim, pad tap delivered with source `wand`, shake `unavailable` with a message without motion
    - Screen: each Wand_Pointer in its Phone_Colour with a 500 ms Trail; gestures delivered with the Phone id and pointer position on both pages
    - Test_App `tests/apps/wand-app.js`
    - _Requirements: 10.1, 10.2, 10.3, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13_

  - [x] 23.5 Write page tests for `wand`
    - Send rate, pointers and Trails per colour on the screen, gesture delivery on both pages, Touchpad latch, pad tap source, missing motion, cleanup; through the real Server
    - File: `tests/features/wand-page.test.js`
    - _Requirements: 10.1, 10.2, 10.3, 10.7, 10.8, 10.9, 10.10, 10.12, 10.13, 22.6_

  - [x] 23.6 Add the `wand` browser check
    - File: `tests/browser/wand.js`; with the Simulated_Camera, the Touchpad turns on after the camera loses the screen and stays on until turned off
    - _Requirements: 22.10_

  - [x] 23.7 Real-phone check for `wand` (run by the user, not automated)
    - Two players point, flick, twist and shake, then turn away to use the Touchpad
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.8_

- [x] 24. Build the sharp copy (`sharp`)
  - [x] 24.1 Implement `lib/core/features/sharp/index.js`
    - `SHARP_LONG_SIDE = 1600`, `SHARP_QUALITY = 0.82`, `SHARP_PART_CHARS = 60000`, `SHARP_KEY_PREFIX = 'sc:'`, and `sharpSize(W, H)` scaling the scene to 1600 px on its longer side
    - Re-export `splitParts`, `joinParts`, `createPartCollector`, `staleKeys`, `sceneHash` and `sceneChanged` from `lib/core/features/parts.js` (task 1.11); no part cap and no lower-quality fallback
    - _Requirements: 13.2, 13.3, 13.4, 13.11, 13.12, 13.13_

  - [x] 24.2 Write property tests for the versioned parts
    - **Property 15: Versioned parts round-trip within the limit and never mix versions**
    - **Validates: Requirements 13.4, 13.9, 13.11, 13.12, 15.17, 15.19**
    - **Property 16: After each complete send the relay holds only the current parts**
    - **Validates: Requirements 13.13, 15.20**
    - File: `tests/features/sharp-parts.test.js`; through `loadFeatureLogic('sharp')`, for generated payloads of any size (including payloads that need many parts) and any delivery order with drops and duplicates, and for generated part-count sequences applied to a retained-key model with `staleKeys`

  - [x] 24.3 Write property test for the scene-change check
    - **Property 17: Scene-change check sends only on change**
    - **Validates: Requirements 13.2, 13.11, 15.18**
    - File: `tests/features/sharp-change.test.js`

  - [x] 24.4 Implement `lib/features/sharp/index.js` and its Test_App
    - Screen: at most once per second, hash a 64×36 gray render of the scene; on a change, encode `ctx.renderScene({ withFrame: false })` at 1600 px on the longer side with quality 0.82, send every part under the fixed keys `sc:<i>` with `room.sendRetained(key, body, { parts: true })`, then remove `staleKeys(prevMax, n, 'sc:')` with `room.removeRetained(key, { parts: true })`, keeping `prevMax` in `sessionStorage` under the room id; encodes never overlap; `sendNow()`
    - Lens: collect parts with `createPartCollector`, decode a complete version with `createImageBitmap`, keep the last complete copy, draw it in perspective in the under-layer stage while a Homography is in use, and a tool to turn the drawing on and off
    - Test_App `tests/apps/sharp-app.js`
    - _Requirements: 13.1, 13.2, 13.3, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.12, 13.13_

  - [x] 24.5 Write page tests for `sharp`
    - Through the real Server: copies only on change and at most once per second, encoded at 1600 px and quality 0.82 (fake `toBlob` records both), every message within the Message_Limit with a payload that needs more than 8 parts, only the scene's own picture, `sendNow`, a joining and a rejoining Phone draw the latest copy and receive no part of an earlier copy, incomplete or out-of-version parts keep the last copy, the tool, cleanup
    - File: `tests/features/sharp-page.test.js`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.12, 13.13, 22.6_

  - [x] 24.6 Add the `sharp` browser check
    - File: `tests/browser/sharp.js`; with the Simulated_Camera, the Sharp_Copy is drawn over the screen area
    - _Requirements: 22.10_

  - [x] 24.7 Real-phone check for `sharp` (run by the user, not automated)
    - The user reads small text on the screen from across the room with the copy on and off
    - _Requirements: 13.7, 13.10_

- [x] 25. Build tracking by picture (`picture-tracking`)
  - [x] 25.1 Implement the Keypoint logic in `lib/core/features/picture-tracking/fast.js`, `brief.js` and `match.js`
    - `fast.js`: frame and scene pyramids, FAST-9 (threshold 20) with 3×3 non-maximum suppression, grid spreading and parabola sub-pixel refinement (design §15)
    - `brief.js`: intensity-centroid orientation and 256-bit steered BRIEF on a 31×31 patch, with a seeded constant sampling pattern and 30 precomputed 12° rotations
    - `match.js`: Hamming matching through a 16-bit popcount table with the 0.8 ratio test and at most 64 bits, RANSAC with 4-point solves, normalised DLT refinement and 2 Gauss–Newton steps
    - _Requirements: 15.11_

  - [x] 25.2 Implement tracking, the Scene_Fingerprint and the frame decision in `fingerprint.js`, `report.js` and `index.js`
    - `computeFingerprint(gray, width, height, scene)`: a 5-level pyramid of the 1280 px scene picture and at most 1100 Keypoints with positions in Scene_Coordinates; `packFingerprint`/`unpackFingerprint` with 37 bytes per Keypoint (design Adjustment 11)
    - `trackPicture(gray, width, height, fingerprint, previousH | null)`: the tracking path with a previous Homography and the First_Search without one (design §15); returns `{ H, inliers, medianError }`, or unavailable with fewer than 40 Keypoints or fewer than 20 inliers
    - `decideFrameShown(state, event)` of design §15: hide after every connected Phone has had `ok` reports for 3 seconds, show on a report with `sinceOkMs ≥ 2500` or a Phone silent for 2.5 seconds, show with no Phone connected
    - Re-export the part helpers and the scene hash from `lib/core/features/parts.js` (task 1.11); import nothing from `lib/core/features/sharp/`
    - _Requirements: 15.1, 15.2, 15.4, 15.5, 15.6, 15.7, 15.11, 15.15, 15.16, 15.17, 15.19, 15.20, 15.21_

  - [x] 25.3 Write property test for Picture_Tracking
    - **Property 23: Picture_Tracking recovers the perspective from textured frames**
    - **Validates: Requirements 15.2, 15.3, 15.5, 15.11, 15.16**
    - File: `tests/features/picture-tracking-track.test.js`; for generated Simulated_Camera views of a textured Test_App scene without Markers, both the First_Search and the tracking path keep the Tracking_Error within 2.0 pixels RMS and the median inlier Reprojection_Error within 1.2 pixels, and a scene with too little texture gives unavailable

  - [x] 25.4 Write tests for the Scene_Fingerprint
    - **Property 22: Scene_Fingerprint packing round-trips**
    - **Validates: Requirements 15.1, 15.11, 15.17**
    - File: `tests/features/picture-tracking-fingerprint.test.js`; through `loadFeatureLogic('picture-tracking')`, for generated Keypoint lists; plus examples: a textured Test_App scene gives between 1000 and 1100 Keypoints, and the last complete Scene_Fingerprint stays in use until every part of a newer one has arrived
    - _Requirements: 15.1, 15.14, 15.17, 15.19, 22.5_

  - [x] 25.5 Write the Picture_Tracking timing test
    - On 540×960 Detection_Pictures in Node, with 5 warm-up runs and the median of at least 30 runs (design Adjustment 14): median time per frame within 17 ms with the previous Homography available, and median First_Search time within 85 ms; silent on success
    - File: `tests/features/picture-tracking-timing.test.js`
    - _Requirements: 15.4, 15.15_

  - [x] 25.6 Implement `lib/features/picture-tracking/index.js` and its Test_App
    - Screen: at most once per second, check `sceneHash` of a small gray render; on a change, compute the Scene_Fingerprint from `ctx.renderScene({ withFrame: false })` at 1280 px, send its parts under the fixed keys `fp:<i>` with `room.sendRetained(key, body, { parts: true })` on `loupe:picture-tracking`, then remove `staleKeys(prevMax, n, 'fp:')` with `room.removeRetained`
    - Screen: feed `decideFrameShown` the reports, joins, leaves and a one-second tick, and set `ctx.markerFrame.setShown` from its result within the animation frame of the report
    - Lens: collect the fingerprint parts with the part collector, run Picture_Tracking through `ctx.addTrackingSource` with source `picture` when the Markers give none, a tracking-mode check every 5th frame while Markers are in use, `unavailable` and Markers kept with too little texture, and `{ ok, sinceOkMs }` reports once per second to the Host
    - Test_App `tests/apps/picture-tracking-app.js` with a textured scene and without `sharp`
    - _Requirements: 15.1, 15.2, 15.5, 15.6, 15.7, 15.17, 15.18, 15.19, 15.20, 15.21_

  - [x] 25.7 Write page tests for `picture-tracking`
    - Through the real Server without `sharp` enabled: the Scene_Fingerprint is sent on change at most once per second, a joining Phone receives only the current version's parts, tracking continues with source `picture` after the Markers hide, hide after 3 seconds of success, show within one frame after a 2.5-second no-success report, too-little-texture handling, cleanup
    - File: `tests/features/picture-tracking-page.test.js`
    - _Requirements: 15.1, 15.2, 15.5, 15.6, 15.7, 15.18, 15.20, 15.21, 22.6_

  - [x] 25.8 Real-phone check for `picture-tracking` (run by the user, not automated)
    - The user watches the Markers fade out while tracking holds, covers part of the screen to bring them back, and checks the timing numbers on the phone with the Numbers_Panel
    - _Requirements: 15.4, 15.6, 15.7_

  - [x] 25.9 Write property test for the Marker_Frame decision
    - **Property 24: The Marker_Frame is hidden only while every Phone tracks by picture**
    - **Validates: Requirements 15.6, 15.7**
    - File: `tests/features/picture-tracking-report.test.js`; for generated report, join, leave and tick streams, `decideFrameShown` through `loadFeatureLogic('picture-tracking')`

- [x] 26. Build faint markers (`faint-markers`)
  - [x] 26.1 Implement `lib/core/features/faint-markers/index.js`
    - Rec. 601 luminance Faint_Contrast check that throws an error naming both colours and the measured Faint_Contrast below 32 gray levels
    - Colours from the App's background (Faint_Contrast 36, `#10141c` and `#343840` for the default background) when the App gives none (design Adjustment 12)
    - The Detector options for Faint_Markers: the defaults `{ minContrast: 15, minEdgeContrast: 8, offset: 7 }` set explicitly, never lower than 15 and 8
    - Scene pixels of a Faint_Markers frame in the two colours, for the detection tests
    - _Requirements: 15.9, 15.10, 15.11, 15.13_

  - [x] 26.2 Write property test for the faint-markers luminance check
    - **Property 21: Faint-markers luminance check rejects low-contrast pairs**
    - **Validates: Requirements 15.9, 15.11**
    - File: `tests/features/faint-markers-check.test.js`; for generated colour pairs, the check accepts a pair if and only if its Faint_Contrast is at least 32, and the error names both colours and the measured Faint_Contrast

  - [x] 26.3 Write the plain-frame Faint_Markers detection test
    - Simulated_Camera frames of Faint_Markers with a Faint_Contrast of 32 and the Detector options of `faint-markers`: Markers found and Tracking_Error within 1.0 pixel RMS
    - File: `tests/features/faint-markers-detect.test.js`
    - _Requirements: 15.10_

  - [x] 26.4 Write the Realistic_Camera Faint_Markers detection test
    - Simulated_Camera frames of Faint_Markers with a Faint_Contrast of 32 and of 36, passed through the blur (sigma 1.0), noise (sigma 6) and 30% vignette of `loadFeatureLogic('realistic-camera')`, with the `faint-markers` Detector options: Markers found and Tracking_Error within 1.5 pixels RMS
    - File: `tests/features/faint-markers-realistic.test.js`
    - _Requirements: 15.12, 22.5_

  - [x] 26.5 Implement `lib/features/faint-markers/index.js` and its Test_App
    - Screen: check the options (or use the 36-level defaults) and set the two colours through `ctx.markerFrame.setColors`
    - Lens: check the same options and set the Faint_Markers Detector options through `ctx.detectorOptions`
    - Test_App `tests/apps/faint-markers-app.js`
    - _Requirements: 15.8, 15.9, 15.10, 15.13_

  - [x] 26.6 Write page tests for `faint-markers`
    - Markers drawn in the given colours, the 36-level default colours without options, options rejected below 32 gray levels with both colours and the Faint_Contrast named, the lens Detector options set and never below 15 and 8, cleanup
    - File: `tests/features/faint-markers-page.test.js`
    - _Requirements: 15.8, 15.9, 15.10, 15.13, 22.6_

  - [x] 26.7 Write the realistic Simulator test for `faint-markers`
    - The Simulator started with the `realistic` URL parameter and the `faint-markers` Test_App at a Faint_Contrast of 32 and of 36: the lens finds the Markers and `trackingError()` on the Simulator handle stays within 1.5 pixels RMS
    - File: `tests/features/faint-markers-sim.test.js`
    - _Requirements: 15.12, 21.8, 22.6_

  - [x] 26.8 Real-phone check for `faint-markers` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: faint markers were found at normal distance with the colours taken from the App background.
    - The user checks that faint Markers in the App's colours are found on a real phone at the default and at the minimum Faint_Contrast
    - _Requirements: 15.8, 15.12_

- [x] 27. Build the 3D showcase (`showcase`)
  - [x] 27.1 Implement `lib/core/features/showcase/index.js`
    - Hold arbitration granting the first asker, Held_Object transform at pick-up distance, pinch scale clamped to 0.25..4, twist and drag turns, Dropped_Object pose, holder-leaves rule
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.6, 18.9, 18.11_

  - [x] 27.2 Write property test for showcase arbitration and transforms
    - **Property 28: Showcase hold arbitration grants the first asker and transforms stay bounded**
    - **Validates: Requirements 18.2, 18.4, 18.9, 18.11**
    - File: `tests/features/showcase-hold.test.js`

  - [x] 27.3 Implement `lib/features/showcase/index.js` and its Test_App
    - Uses `ctx.features.layer3d`; `add(id, object3d, restingPosition)` with z ≤ 0, tap to ask the Host, input claim for pinch, twist and drag while held, drop and return buttons through the Button_Slot, retained state on `loupe:showcase`, holder leaving drops the object, screen App told which objects are held or dropped
    - Test_App `tests/apps/showcase-app.js`
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10_

  - [x] 27.4 Write page tests for `showcase`
    - Through the real Server with two Phones: first asker holds, pinch and twist, drop seen at the same place by both Phones and by a late Phone, return, holder leaving, screen App notified, cleanup
    - File: `tests/features/showcase-page.test.js`
    - _Requirements: 18.1, 18.2, 18.6, 18.7, 18.8, 18.9, 18.10, 22.6_

  - [x] 27.5 Real-phone check for `showcase` (run by the user, not automated)
    - The user pulls an object out of the screen, scales and turns it, drops it in the room, and a second phone sees it in the same place
    - _Requirements: 18.3, 18.6, 18.7_

- [x] 28. Build class mode (`class-mode`)
  - [x] 28.1 Implement `lib/core/features/class-mode/index.js`
    - Answer bookkeeping: latest Answer per Phone for an open Question, discard for a closed or unknown Question
    - _Requirements: 19.5, 19.6_

  - [x] 28.2 Write property test for answer bookkeeping
    - **Property 29: Class-mode keeps the latest answer and discards invalid ones**
    - **Validates: Requirements 19.5, 19.6**
    - File: `tests/features/class-mode-answers.test.js`

  - [x] 28.3 Implement `lib/features/class-mode/index.js` and its Test_App
    - Screen: `openQuestion(id, prompt, { live })` sent retained, `closeQuestion(id)` telling the Phones, `readAnswers(id)`, Answer dots in Phone_Colours on close or live
    - Lens: crosshair at the view centre and an answer button through the Button_Slot while a Question is open and a Homography is in use, Aim_Point sent as the Answer, nothing sent and the hint shown while lost
    - Test_App `tests/apps/class-mode-app.js`
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.7, 19.8, 19.9, 19.10_

  - [x] 28.4 Write page tests for `class-mode`
    - Through the real Server: Question reaches a late Phone, answer button and crosshair, latest Answer kept, closed Question discards, dots on close and live, close hides the controls, press while lost, cleanup
    - File: `tests/features/class-mode-page.test.js`
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 22.6_

  - [x] 28.5 Real-phone check for `class-mode` (run by the user, not automated)
    - Several players aim at an answer on the screen and the teacher closes the Question to see the dots
    - _Requirements: 19.4, 19.7_

- [x] 29. Build the guided measurement run (`measure`)
  - [x] 29.1 Implement `lib/core/features/measure/summary.js` and `index.js`
    - Measurement_Summary from timed samples: median and 95th-percentile detection time, frames per second, still-phone jitter, tracked share while moving, largest and smallest tracked median Marker side, steepest tracked angle (from the `layer3d` pose logic in Core), camera resolution and view size; serialised to at most 4 KB of numbers and short labels
    - _Requirements: 20.7, 20.8, 20.11_

  - [x] 29.2 Write property test for the Measurement_Summary
    - **Property 30: Measurement_Summary statistics are correct and fit the budget**
    - **Validates: Requirements 20.7, 20.8, 20.11**
    - File: `tests/features/measure-summary.test.js`

  - [x] 29.3 Implement `lib/features/measure/index.js` and its Test_App
    - Lens: the five guided steps with instruction, progress bar and skip, samples from `ctx.onFrame` and `ctx.metrics`, one summary message on `loupe:measure`
    - Screen: show the summary with the Phone id, store it in `localStorage`, offer a JSON download of every stored summary
    - Test_App `tests/apps/measure-app.js`
    - _Requirements: 20.6, 20.8, 20.9, 20.10_

  - [x] 29.4 Write page tests for `measure`
    - Through the real Server with Simulated_Camera frames: steps advance and skip, one summary of at most 4 KB with numbers only, shown, stored and downloadable on the screen, no frame data sent, cleanup
    - File: `tests/features/measure-page.test.js`
    - _Requirements: 20.6, 20.8, 20.9, 20.10, 22.6_

  - [x] 29.5 Real-phone measurement run (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: the five steps ran and the summary was downloaded from the screen.
    - The user runs the guided Measurement_Run on a real phone and downloads the summary from the Screen_Page
    - _Requirements: 20.6, 20.9_

### Third wave

- [x] 30. Build the language picker (`language`)
  - [x] 30.1 Implement `lib/core/features/language/index.js` and add `language` to the Feature_Registry
    - `parseLanguageOptions` (list of 1 to 24 distinct `[code, label]` pairs, default EN, ES, PT, FR, and the `picker` flag), `startLanguage({ stored, browser, codes })`, `languageMessage`, `parseLanguageMessage`, `isAskMessage` and `createReaderBook()` with `set`, `remove`, `phoneLanguage` and `count`
    - `language` in `lib/core/features/registry.js` with `requires: []` and the pages `screen` and `lens`
    - _Requirements: 1.7, 23.2, 23.6, 23.8, 23.9, 23.11_

  - [x] 30.2 Write tests for the language logic
    - Default and given options, every faulty option refused with an error that names it, the stored choice before the browser language before the first code, message checks, the Reader_Book counts (most phones first, ties in list order, a phone that leaves)
    - File: `tests/features/language-logic.test.js`
    - _Requirements: 23.2, 23.6, 23.9, 23.11, 22.5_

  - [x] 30.3 Implement `lib/features/language/index.js`, the picker styles and its Test_App
    - Lens: the Language_Picker at the top of the view (one radio button per language, at least 48×48 CSS pixels, touches stopped), the choice kept in local storage under `loupe:language`, `{ lang }` sent on start, on every change, when the lens turns to another screen and on `{ ask: true }`, Feature_Api `{ language, languages, setLanguage, onChange }`, `picker: false`
    - Screen: `{ ask: true }` to every Phone that joins and to every Phone present at start, the Reader_Book, Feature_Api `{ languages, phoneLanguage, onChange }`
    - `.loupe-language` styles in `lib/ui/loupe.css`
    - Test_App `tests/apps/language-app.js` (a greeting per language on the phone, the languages being read on the screen in large text) and its link in `tests/manual.html`
    - _Requirements: 23.1, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.10, 27.8, 22.13_

  - [x] 30.4 Write page tests for `language`
    - Through the real Server with a screen and phones: a Phone starts in the first language, picks another with the picker and the screen counts it, the stored choice wins over the browser language which wins over the first of the list, the choice carries to the next App and survives blocked storage, two Phones in one language count twice and a Phone that leaves stops counting, the `languages` and `picker` options, a faulty option refused by name, cleanup
    - File: `tests/features/language-page.test.js`
    - _Requirements: 23.1, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.10, 22.6_

  - [x] 30.5 Real-phone check for `language` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: the greeting changed with the language, the screen listed the language and it was kept after a reload.
    - Two phones pick different languages; each phone shows its own greeting, the screen lists both languages being read, and the choice stays after a reload
    - _Requirements: 23.1, 23.3, 23.6_

- [x] 31. Build the crosshair and arrow buttons (`aim`)
  - [x] 31.1 Implement `lib/core/features/aim/index.js` and add `aim` to the Feature_Registry
    - `parseAimOptions(options, scene)` (`mode`, `modes`, `speed`, `crosshair`), `AIM_MODES`, `nextMode`, `padSide(holdingSide)`, `arrowStep({ point, held, dt, heldMs, speed, scene })` with the speed-up and the 0.1 s frame limit, `clampToScene`, `samePoint`
    - `aim` in `lib/core/features/registry.js` with `requires: []` and the page `lens`
    - _Requirements: 1.7, 24.7, 24.11, 24.13_

  - [x] 31.2 Write tests for the aim logic
    - Default and given options, a wrong option refused by name, the tool cycling through the modes, one unit step per arrow, a held arrow at the speed and faster after a long hold, two arrows along the diagonal, a stalled frame, the clamp to the scene, `samePoint`
    - File: `tests/features/aim-logic.test.js`
    - _Requirements: 24.4, 24.7, 24.11, 24.13, 22.5_

  - [x] 31.3 Implement `lib/features/aim/index.js`, the Arrow_Pad styles and its Test_App
    - Lens: the Crosshair (`drawCrosshair`) at the Aim_Point, the two Aim_Modes and the tool that switches them, the Arrow_Pad (`.loupe-aim-pad` in `lib/ui/loupe.css`) opposite the shooting hand with held arrows filled in the Phone_Colour, a short vibration on a press, `onAim`, Feature_Api `{ aimPoint, mode, setMode, onAim, shown }`, no Room messages; the screen part does nothing
    - Test_App `tests/apps/aim-app.js` (a grid of numbered cells, a Shoot button through the Button_Slot, shots marked on the screen; it lists `thumb` before `aim`) and its link in `tests/manual.html`
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.8, 24.9, 24.10, 24.12, 27.8, 22.13_

  - [x] 31.4 Write page tests for `aim`
    - Crosshair at the view centre and the Aim_Point in `phone` mode, a null Aim_Point and no Crosshair while the screen is not seen, Shoot sending the Aim_Point and the screen marking the shot, the tool switching to `arrows` from where the phone aimed and held arrows steering the Crosshair, the Arrow_Pad side with `thumb` and for a right hand without it and its fill in the Phone_Colour, two fingers on two arrows along the diagonal, one mode hiding the tool, `crosshair: false`, a wrong option refused by name, cleanup
    - File: `tests/features/aim-page.test.js`
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 24.9, 24.10, 24.12, 22.6_

  - [x] 31.5 Real-phone check for `aim` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: aim and shoot worked, then the arrow pad sat opposite the Shoot button.
    - The player aims at a numbered cell with the phone and shoots, then switches to Arrows and steers the Crosshair with the arrow buttons while the phone stays still; the Arrow_Pad sits under the other thumb than the Shoot button
    - _Requirements: 24.2, 24.3, 24.5, 24.7_

- [x] 32. Update the library and the Features built before the third wave
  - [x] 32.1 Take the marker frame colours from the App
    - `screen.paper` (default `#ece6d8`) and `screen.background` (default `#10141c`) checked by the Contract_Validator and returned as `look`; the page paints the window in Paper, the inside of the strip in the App's background, then the scene and the Markers; `look` in both Feature_Contexts; `faint-markers` takes its colours from the background with `colorsFromBackground` (`#10141c` and `#343840` for the default) and falls back to those two for a colour it cannot read
    - Tests: `tests/contract.test.js`, `tests/screen-hooks.test.js`, `tests/features/faint-markers-check.test.js`, `faint-markers-page.test.js`, `faint-markers-detect.test.js`, `faint-markers-realistic.test.js`, `faint-markers-sim.test.js`
    - _Requirements: 1.9, 3.8, 3.9, 3.10, 15.8, 15.13_

  - [x] 32.2 Change the `marker-size` rule and add its keys
    - Shrink when every connected Phone tracks and its latest report since the last change has a median above 30 pixels, one step (÷1.12) at most every 1.5 seconds, reports older than 5 seconds ignored; the `+`/`=` and `-`/`−` keys on the Screen_Page step the Marker_Scale by hand (`stepMarkerScale`) and count as a change
    - Tests: `tests/features/marker-size-decide.test.js`, `tests/features/marker-size-keys.test.js`, `tests/features/screen-keys.js` (key helper)
    - _Requirements: 14.2, 14.5, 14.10, 14.12, 14.13_

  - [x] 32.3 Let one Room hold several screens
    - Protocol (`MAX_SCREENS`, `host.add`, `host.number`, `screen.screens`, `screen` tags), the Relay (screens per Room with their own number, retained messages, grace period and pending messages, `room-full`), the Room_Client (`addScreen`, `screens`, `setTargetScreen`), the Screen_Page (`room` option, `Q` key, `screenNumber`, `joinShown`) and the Lens_Page (per-screen Marker_Frame and colour, `screenInView`, `turnTo`, `onScreenChange`, `lens.onScreenChange`)
    - Tests: `tests/several-screens.test.js`, `tests/several-screens-pages.test.js`
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.9, 25.10, 25.11, 1.10_

  - [x] 32.4 Add the App `api` members
    - Lens `api`: `tracking`, `toScene`, `toCss`, `viewCenter`, `pose`, `myColor`, `screenNumber`, `screens`; screen `api`: `phoneColor`, `screenNumber`; the same functions in the Feature_Contexts
    - Tests: `tests/app-api-lens.test.js`, `tests/app-api-screen.test.js`
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.8_

  - [x] 32.5 Give the controls a shared look
    - `lib/ui/loupe.css` with the custom properties, `CONTROL_LOOK` and `applyControlLook`, Short_Label, `color`, `swatch` and `icon` in the slot specs, the 12 ms press vibration, `lens.look`, the `thumb` options `look` and `holdingSide` and its tool with a Short_Label, and the lens page fitted to the visible area (`visibleSize`, `fitVisible`, `insets`, `watchView`)
    - Tests: `tests/slots-look.test.js`, `tests/lens-viewport.test.js`, `tests/contract.test.js`
    - _Requirements: 11.10, 11.11, 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 1.10_

  - [x] 32.6 Extend `draw`
    - Erase tool, expiry after 3 minutes (`expireMs`), the `C` key, Size tool (`sizes`), Color tool (`colors`) with a Tool_Swatch, the colour sent with each Stroke, `erase(phoneId)` on the screen and `erase`, `width`, `setWidth`, `color`, `setColor` on the lens
    - Tests: `tests/features/draw-board.test.js`, `tests/features/draw-page.test.js`
    - _Requirements: 9.8, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15_

  - [x] 32.7 Extend `wand`
    - The Pointer_Bridge (`lib/core/features/wand/bridge.js`, `cssCamera`), pointer source and wrist roll in the message, the slide between sources, the Edge_Arrow, the Wrist_Line and the dashed marks for the gyroscope, and the Touchpad timing of 1.2 seconds without a pointer or 3 seconds on the gyroscope alone
    - Tests: `tests/features/wand-bridge.test.js`, `tests/features/wand-page.test.js`
    - _Requirements: 10.1, 10.8, 10.14, 10.15, 10.16, 10.17, 10.18, 10.19_

  - [x] 32.8 Give `showcase` finger control
    - Pull-out by tap or drag with the flight of about 333 ms to 600 scene units along the touched ray, the Held_Object fixed in the camera frame, drag with the glide after the finger, turn, pinch and twist, the options `drag`, `turn`, `pinch` and `tilt`, and the 500 ms return flight
    - Tests: `tests/features/showcase-fly.test.js`, `tests/features/showcase-touch.test.js`, `tests/features/showcase-page.test.js`
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.8, 18.11, 18.12_

  - [x] 32.9 Add the `D` key to `numbers`
    - On the Screen_Page `D` opens and closes the Numbers_Panel, unless a text field has the key or Ctrl, Alt or Meta is held
    - Test: `tests/features/numbers-page.test.js`
    - _Requirements: 20.12_

  - [x] 32.10 Add the Simulator tools
    - More phones in the same Room (up to three) with a selector and camera outlines, pose presets, gesture buttons, hand shake, Landscape (the phone on its side), a hand in front of the screen, Blow (hold) with its seeded breath noise, the mouse gestures, and the frame filters on every phone
    - Tests: `tests/simulator-tools.test.js`, `tests/simulator-frame.test.js`
    - _Requirements: 21.11, 21.12, 21.13, 21.14, 21.15, 21.16, 21.17_

  - [x] 32.11 Make the Test_Apps usable by hand
    - Large status text and the buttons a check needs in the `clock`, `class-mode`, `mic`, `marker-size`, `picture-tracking`, `thumb`, `showcase`, `language` and `aim` Test_Apps (pure text functions such as `describeMic`), `tests/manual.html` with one link per Test_App and the `public` parameter passed on
    - Tests: `tests/manual.test.js`, `tests/app-texts.test.js`
    - _Requirements: 22.13, 22.14, 22.15_

  - [x] 32.12 Fix the timing races in the tests
    - Frame time driven by hand, generous waits for events, and no test that relies on a count of the timers of the whole process
    - _Requirements: 22.16_

- [x] 33. Re-check changed behaviour on real phones
  - [x] 33.1 Real-phone check for `marker-size` (run by the user, not automated)
    - The user walks away from the screen until the Markers grow, comes close until they shrink (at a median above 30 pixels), and presses `+` and `-` on the screen; tracking holds through each change
    - _Requirements: 14.5, 14.12_

  - [x] 33.2 Real-phone check for `faint-markers` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: faint markers were found at normal distance with the colours taken from the App background.
    - The user checks that the Markers in the colours taken from the App's background (the default `#10141c` and `#343840`) are found on a real phone
    - _Requirements: 15.8, 15.13_

  - [x] 33.3 Real-phone check for `showcase` (run by the user, not automated)
    - The user pulls an object out with a tap and with a drag, moves it with the finger, turns, pinches and twists it, drops it, returns another one and sees it fly back into the screen
    - _Requirements: 18.3, 18.5, 18.8_

  - [x] 33.4 Real-phone check for `wand` (run by the user, not automated)
    - The user points at the screen, turns the phone away until the gyroscope carries the pointer, aims beyond the scene edge to see the Edge_Arrow, turns the wrist to see the Wrist_Line, and sees the Touchpad turn on after 3 seconds
    - _Requirements: 10.8, 10.16, 10.18, 10.19_

  - [x] 33.5 Real-phone check for `draw` (run by the user, not automated)
    - The user draws in several sizes and colours, erases the phone's Strokes, and the `C` key on the screen clears the board
    - _Requirements: 9.10, 9.11, 9.13, 9.14_

  - [x] 33.6 Real-phone check for `numbers` (run by the user, not automated)
    - Passed 2026-12-03 on a Samsung Galaxy S26 FE on Android Chrome: the panel opened on the phone and on the screen and the D key toggled it.
    - The user opens and closes the Numbers_Panel on the screen with the `D` key while a phone tracks
    - _Requirements: 20.12_

  - [x] 33.7 Real-phone check for `thumb` and the control look (run by the user, not automated)
    - The user checks the tools with their Short_Labels, the colour swatch, the pressed buttons and the controls clear of the browser toolbar, with an App that sets `lens.look`
    - _Requirements: 11.10, 27.2, 27.3, 27.4, 27.5, 27.7_

- [x] 34. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Every test task is required; no task is marked optional.
- Real-phone checks are run by the user by hand on Android Chrome; agents do not run or tick them. Every timing target is measured in Node on the development laptop (D11); the user checks the numbers on real phones.
- Tasks 1 to 8 are the only ones that edit shared files, including `server.mjs` (task 2.1, the generic retained-removal rule) and `lib/core/markers/frame.js` (task 1.4, the variable Marker layout). After task 9, a Feature task creates or edits only its own folders, vendored files, Test_App, Node test files and browser check file. If a Feature seems to need a shared change, stop and ask the user instead of editing the shared file.
- The Feature_Context gives each Feature the Feature_Apis of the Features started before it (`ctx.features`); `showcase` reaches `layer3d` this way. `picture-tracking` requires no Feature: it sends its own Scene_Fingerprint and takes the scene change check from the shared `lib/core/features/parts.js` (task 1.11, design Adjustment 11), so it loads no `sharp` module.
- The Sharp_Copy and the Scene_Fingerprint use fixed part keys (`sc:<i>`, `fp:<i>`) with the version inside each part body and no part cap; after every part of a new version is sent, the screen removes the surplus keys from `staleKeys` with `removeRetained`, so the Relay holds only the current parts (design Adjustment 2).
- The Screen_Page library sends the Marker_Size to the Phones as the retained `marker-frame` message on `loupe:phone` (design Adjustment 13); the `marker-size` Feature only calls `ctx.markerFrame.setScale`.
- The `faint-markers` tests use the Realistic_Camera effects built in task 18 (first wave), through `loadFeatureLogic('realistic-camera')` and the Simulator's `realistic` URL parameter.
- The Phone_Colour palette lives in `lib/core/features/palette.js`, a pure file next to the registry. The Screen_Page sends each Phone its colour in a `to` message on the library channel `loupe:phone`; the `screen` message stays as the Relay sends it.
- three.js is pinned to `r187`. If the files at that tag differ from the design, task 21.1 stops and asks the user.
- On this machine PowerShell blocks `npm.ps1`: run `npm.cmd test` and `npm.cmd start`. Shell output is often lost, so write test output to a file under `.tmp/` (for example `node --test --test-reporter=spec --test-reporter-destination=.tmp/all.txt "tests/**/*.test.js"`) and read the file.
- Abel Mendez is the sole author of every commit; commit messages carry no `Co-authored-by:` trailers and no AI or tool attribution.
- All code, names, comments, docs and commits are in English.
- Tasks 30 to 33 record what was built after the second wave. The code tasks are done (`[x]`); the open items are real-phone checks, which the user runs and ticks. The new and changed Features each have one real-phone check: `language` (30.5), `aim` (31.5), and `marker-size`, `faint-markers`, `showcase`, `wand`, `draw`, `numbers` and `thumb` with the control look (33.1 to 33.7). The Simulator tools and the library changes of task 32 have no real-phone check.
- After task 9, tasks 32.3 (several screens, which changes `server.mjs`, `lib/core/protocol.js` and the Room_Client), 32.4 and 32.5 edit shared library files again; they contain no Feature-specific code.
- Marker frame (design Adjustments 4, 12 and 13): the frame is a strip around the whole window, sized from the window (`markerSize` 6.8% of the shorter side, 10% with the projector option, at most 22%), painted in `screen.paper` (default `#ece6d8`) with the scene inside in `screen.background` (default `#10141c`); `faint-markers` takes its colours from that background. `marker-size` also listens to `+` and `-` on the screen. The other screen keys are `Q` (join QR code), `C` (`draw`) and `D` (`numbers`).
- Test timing (Req 22.16): the tests that follow time drive the frame time by hand, wait for events with generous limits and do not rely on a count of the timers of the whole process. `tests/manual.html` lists every Test_App with the `public` parameter passed on, for the real-phone checks.

### Spec coverage

`node tools/spec-coverage.mjs` lists the criteria no task cites. Known on purpose:

- 7.5 (every Feature starts with sound off): a library rule that the Features inherit from `createAudio`, which starts off; no Feature task builds it. The `mic` task keeps audio unrecorded and unplayed.
- 22.12 (tests use public interfaces only): a rule for how every test is written, not work of one task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.4", "1.11", "3.1", "3.2", "5.1", "7.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.5", "1.9", "3.3", "4.1"] },
    { "id": 2, "tasks": ["1.6", "1.8", "1.10", "2.1", "2.2", "7.2"] },
    { "id": 3, "tasks": ["1.7", "2.3", "2.5", "2.6", "4.2", "5.2", "7.3"] },
    { "id": 4, "tasks": ["2.4", "6.1", "7.4"] },
    { "id": 5, "tasks": ["8.1", "8.2", "8.3", "8.4"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10.1", "11.1", "12.1", "13.1", "14.1", "15.1", "16.1", "17.1", "18.1", "19.1"] },
    { "id": 8, "tasks": ["10.2", "10.3", "11.2", "11.3", "12.2", "12.3", "12.4", "13.2", "14.2", "14.3", "14.4", "15.2", "15.3", "16.2", "17.2", "17.3", "18.2", "18.3", "19.2", "19.3", "19.4"] },
    { "id": 9, "tasks": ["10.4", "10.5", "10.6", "11.4", "12.5", "12.6", "13.3", "14.5", "15.4", "16.3", "17.4", "18.4", "19.5"] },
    { "id": 10, "tasks": ["10.7", "11.5", "12.7", "13.4", "14.6", "15.5", "16.4", "17.5", "19.6"] },
    { "id": 11, "tasks": ["20"] },
    { "id": 12, "tasks": ["21.1", "22.1", "23.1", "24.1", "25.1", "26.1", "28.1", "30.1", "31.1"] },
    { "id": 13, "tasks": ["21.2", "22.2", "22.3", "22.4", "23.2", "23.3", "23.4", "24.2", "24.3", "24.4", "25.2", "26.2", "26.3", "26.4", "26.5", "28.2", "28.3", "30.2", "30.3", "31.2", "31.3"] },
    { "id": 14, "tasks": ["22.5", "23.5", "23.6", "24.5", "24.6", "25.3", "25.4", "25.5", "25.6", "25.9", "26.6", "26.7", "28.4", "29.1", "30.4", "31.4"] },
    { "id": 15, "tasks": ["22.6", "22.7", "23.7", "24.7", "25.7", "26.8", "27.1", "28.5", "29.2", "29.3", "30.5", "31.5"] },
    { "id": 16, "tasks": ["22.8", "25.8", "27.2", "27.3", "29.4"] },
    { "id": 17, "tasks": ["27.4", "29.5"] },
    { "id": 18, "tasks": ["27.5"] },
    { "id": 19, "tasks": ["32.1", "32.2", "32.3", "32.4", "32.5", "32.6", "32.7", "32.8", "32.9", "32.10", "32.12"] },
    { "id": 20, "tasks": ["32.11"] },
    { "id": 21, "tasks": ["33.1", "33.2", "33.3", "33.4", "33.5", "33.6", "33.7"] },
    { "id": 22, "tasks": ["34"] }
  ]
}
```
