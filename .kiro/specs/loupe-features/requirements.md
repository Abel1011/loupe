# Requirements Document

## Introduction

This spec covers every Loupe capability that the implemented spec `loupe-core` left out: the 3D layer with the gyroscope bridge, the drawing board, the wand with its gestures and touchpad, thumb-reach controls, freeze and zoom, the sharp copy of the screen, adaptive marker size, tracking by picture with faint markers, the microphone (blow), tilt, flashlight and shared clock, the 3D showcase, class mode, the numbers panel with a guided measurement run, and a realistic simulator.

Each capability is a Feature: optional per App, enabled by name in the App's `features` list, and built in its own folders (`lib/features/<name>/` for browser code, `lib/core/features/<name>/` for pure logic that runs in Node). Before any Feature is built, the Screen_Page, the Lens_Page, the Simulator and the Room client get a Feature_Registry and Feature_Hooks (the extension points), so that the Features can then be built in parallel without editing shared files.

The code stays plain JavaScript with ES modules, runs on Node 22 or later and in Chrome on Android, has no build step and no npm dependencies, and is tested with Node's built-in `node:test` runner through `npm test`. The Relay in `server.mjs` stays app-agnostic and needs no Feature-specific code.

Every test described in this document is a required deliverable. None of the tests is optional.

### User decisions

The following points were decided by the user and are binding:

- D1. three.js is vendored as the official ES module build `three.module.js` from a pinned release tag of the three.js repository, stored unmodified in `lib/vendor/three/` next to its MIT licence, with SHA-256 values recorded in the same way as for qrcode-generator. Only Apps that enable a 3D Feature (`layer3d`, `showcase`) load it. The user approved this dependency.
- D2. An App enables Features with an optional `features` list in the App_Contract (for example `['draw', 'wand', 'mic']`), checked by the Contract_Validator. The pages load only the listed Feature folders with dynamic `import()`. Unlisted Features never load. Importing an App still has no side effects.
- D3. The guided Measurement_Run is led by the Lens_Page on a real phone. A small numeric Measurement_Summary travels over the Room so that the Screen_Page shows and saves the summary. Camera frames are never sent.
- D4. The extension points (Feature_Registry and Feature_Hooks in the pages, the Room client and the protocol) are built before any Feature, so that Features share no files afterwards. The hooks cover screen drawing, lens drawing and input, pose and Homography updates, tracking state, lens tool and button slots, and room send and receive.
- D5. App ids that start with `loupe` in any letter case are reserved for the library (approved).
- D6. Marker size: the number of Markers follows their size. The Marker_Frame places as many Markers as fit along each edge, with quiet zones that never overlap, up to 24 in total and fewer as the Markers grow. The Marker_Size is the Marker_Scale times the Base_Marker_Side (10% of the shorter scene side, the size of `loupe-core`). The Marker_Scale grows by a factor of 1.2 per step up to 2.6 when no Phone has found the Markers for 2.5 seconds or Phones report the Markers small, and shrinks by a factor of 1.12 per step down to 1 when every Phone sees the Markers larger than 90 pixels on its Detection_Picture. There are no fixed percentage steps and no special 16-Marker frame. Marker ids stay within the Screen_Page's Marker_Block of 24 ids.
- D7. Sharp copy: 1600 pixels on the longer side, JPEG quality 0.82, so that text is readable. Every part stays under the 64 KB Message_Limit, with as many parts as that needs (no cap on the part count and no lower-quality fallback). Parts of an older Sharp_Copy are never mixed with a newer one, and the Relay keeps no parts of earlier Sharp_Copies.
- D8. Faint markers: the default Faint_Contrast is 36 gray levels between the two App colours and the minimum is 32. Faint_Markers are tested through the Realistic_Camera (blur, noise, vignette), not only on plain frames.
- D9. Picture tracking uses FAST corners with BRIEF descriptors and RANSAC. The Screen_Page sends a Scene_Fingerprint of about 1100 Keypoints of its own scene (positions and descriptors), split into parts within the Message_Limit when needed. Targets on 540x960 Detection_Pictures: 11 to 17 ms per frame while tracking, under 85 ms for the First_Search, and a median reprojection error of about 1 pixel. If a Phone does not find the screen by picture for 2.5 seconds, the Markers come back. The Scene_Fingerprint replaces the Sharp_Copy for Picture_Tracking, so `picture-tracking` no longer requires `sharp`.
- D10. The default camera field of view for the 3D pose is 68 degrees across the camera picture's longer side.
- D11. Every timing target in this document is measured on the development laptop in Node. The user checks the numbers on real phones.

### Assumptions

The following points were not fixed by the user and are recorded as assumptions:

- A1. Feature_Names are: `layer3d`, `draw`, `wand`, `thumb`, `zoom` (freeze and zoom), `sharp`, `marker-size`, `picture-tracking`, `faint-markers`, `mic`, `tilt`, `flashlight`, `clock`, `showcase`, `class-mode`, `numbers` and `measure`. The realistic simulator is the Feature `realistic-camera`, turned on in the Simulator and not listed by Apps.
- A2. Each Feature talks on its own Feature_Channel `loupe:<Feature_Name>`, distinct from the library channels `loupe` and `loupe:phone` (which carries each Phone's Phone_Colour from the Screen_Page) and from every App channel. The Contract_Validator rejects App ids that start with `loupe` in any letter case.
- A3. Every Feature message fits the 64 KB Message_Limit. The Sharp_Copy is a JPEG of the Screen_Page's own scene only, at the fixed resolution and quality of decision D7, split into as many parts as the Message_Limit needs. The Scene_Fingerprint is split into parts in the same way. Because the Relay of `loupe-core` keeps every retained key of a room until the room ends, the extension points add a Feature-agnostic way for the Host to remove a Retained_Message by key (Requirement 6 criterion 9).
- A4. Build order: first the extension points (Requirements 1 to 7). First parallel wave: `zoom`, `thumb`, `draw`, `numbers`, `mic`, `tilt`, `flashlight`, `clock`, `realistic-camera` and `marker-size`. Second wave: `layer3d` with the Gyro_Bridge, `wand` with the Touchpad, `sharp`, `picture-tracking` with `faint-markers`, `showcase`, `class-mode` and `measure`. Within the second wave, `showcase` follows `layer3d`, and `measure` follows `layer3d`. The `faint-markers` tests use the Realistic_Camera, which is built in the first wave.
- A5. A Feature may require other Features: `showcase` requires `layer3d`. `picture-tracking` requires no other Feature. The Contract_Validator adds required Features to the normalized list.
- A6. An entry of the `features` list is either a Feature_Name string or an object `{ name, options }` with a plain-object `options`. Each Feature checks its own options when it loads.
- A7. The library exposes each Feature's pure logic through one public function of `lib/index.js`, `loadFeatureLogic(name)`, which imports `lib/core/features/<name>/index.js` on demand, so that `lib/index.js` loads no Feature code by itself and needs no edit per Feature.
- A8. An App reaches a loaded Feature through `api.features[<Feature_Name>]` in its screen and lens code. Apps get the three.js module from `api.features.layer3d.THREE` and never import from `lib/vendor/`.
- A9. The Screen_Page is the reference for the Room_Clock.
- A10. The Holding_Side defaults to right. The player switches the Holding_Side with a control, and the Lens_Page remembers the choice in the phone's local storage.
- A11. The Touchpad moves the Wand_Pointer by one third of the scene width for a 200 CSS pixel finger movement.
- A12. Unchanged rules: sound is off at start; tests are silent and use public interfaces and small Test_Apps under `tests/`; the microphone, motion sensors and the flashlight need user permission and a user gesture; every Feature degrades with a clear message when a sensor or permission is missing; the user runs the browser checks and the real-phone tests; all text is in English; Abel Mendez is the sole commit author.
- A13. If the pinned three.js release splits its ES module build into `three.module.js` and files that it imports (for example `three.core.js`), those imported files are vendored unmodified next to `three.module.js` and recorded with their own SHA-256 values.
- A14. The Measurement_Run saves the Measurement_Summary on the Screen_Page through a JSON file download and the Screen_Page's local storage; the Server stores nothing.
- A15. "Phones report the Markers small" means that at least one Phone reports a median Marker side below 18 Detection_Picture pixels, the threshold used before.
- A16. The `marker-size` Feature changes the Marker_Scale at most once every 2.5 seconds, so that the 2.5-second grow rule can fire on every step. Before a shrink, every tracking Phone must report Markers larger than 90 pixels for 3 seconds, as before.
- A17. "No Phone has found the Markers for 2.5 seconds" and "a Phone does not find the screen by picture for 2.5 seconds" are read per Phone: the rule fires when any connected Phone has gone 2.5 seconds without a Homography from that source, so that one Phone that cannot track still gets help.
- A18. The Marker_Frame keeps a Marker at each of the four scene corners at every Marker_Scale, so that every layout has at least 4 Markers for the Homography.
- A19. Faint_Markers colours with a Faint_Contrast below 32 gray levels are rejected with an error rather than raised silently, so that the App author sees the problem.
- A20. The Scene_Fingerprint is computed from the Screen_Page's own scene picture through the scene render function of Requirement 3 criterion 5, and depends on that function and on a scene change check, because a Phone can only match the scene that the screen currently shows. The scene change check of the `sharp` Feature_Logic_Module may be reused through `loadFeatureLogic('sharp')` without enabling `sharp`.

## Glossary

Terms from `loupe-core` keep their meaning: **Loupe_Library**, **Core**, **Server**, **Relay**, **Room**, **Host**, **Phone**, **Channel**, **Retained_Message**, **Message_Limit** (64 KB), **Screen_Page**, **Lens_Page**, **App**, **App_Contract**, **Contract_Validator**, **Scene_Coordinates**, **Marker**, **Marker_Frame**, **Marker_Block**, **Detector**, **Homography**, **Homography_Solver**, **Tracking_Lost**, **Reconnecting**, **Host_Gone**, **Detection_Picture**, **Gesture_Recognizer**, **Simulator**, **Simulated_Camera**, **Node_Test_Suite** and **Browser_Test_Page**.

One term is widened for this spec: **Tracking_Lost** holds when no tracking source (Markers, Picture_Tracking through the tracking source hook, or the short hold of the last Homography) gives a Homography for the frame. While Picture_Tracking supplies a Homography with the Marker_Frame hidden, Tracking_Lost does not hold.

- **Phone_Colour**: The colour the Screen_Page gives each Phone of the Room from a palette of at least 8 distinct colours, shared by every Feature that marks a Phone (Strokes, Wand_Pointers, Answer dots).
- **Sensor_Source**: The Lens_Page's supply of rotation, motion and orientation readings and of the microphone stream, which the Simulator and the tests can replace through a page start option, in the same way as the frame source.

- **Room_Client**: The browser module of the Loupe_Library that connects a page to the Relay (`lib/network/room-client.js`).
- **Test_App**: A minimal App under `tests/apps/` used by the template tests, valid against the App_Contract.
- **Feature**: An optional Loupe capability that an App enables by name, built in its own folders.
- **Feature_Name**: The lowercase name of a Feature listed in assumption A1.
- **Feature_Registry**: The Core table of every Feature_Name with its required Features and the pages it runs on.
- **Feature_Module**: The browser entry file `lib/features/<name>/index.js` of a Feature.
- **Feature_Logic_Module**: The pure entry file `lib/core/features/<name>/index.js` of a Feature, runnable in Node without browser globals.
- **Feature_Loader**: The Loupe_Library code that imports the Feature_Modules of an App's enabled Features with dynamic `import()` and starts them.
- **Feature_Context**: The object the Feature_Loader gives a Feature_Module when the Feature starts on a page; it gives access to the Feature_Hooks.
- **Feature_Hook**: An extension point that a page offers to Features: a draw stage, an input claim, a pose or Homography update, a tracking state change, a Tool_Slot or Button_Slot, a Marker_Frame setting, a Metrics_Store entry, or room send and receive on the Feature_Channel.
- **Feature_Channel**: The Room channel `loupe:<Feature_Name>` that carries one Feature's messages.
- **Feature_Api**: The object a Feature offers to the App as `api.features[<Feature_Name>]`.
- **Tool_Slot**: A Feature_Hook through which a Feature adds a tool (freeze, draw, wand, pad, zoom, and others) to the Tool_Column.
- **Tool_Column**: The column of tool buttons on the Lens_Page.
- **Button_Slot**: A Feature_Hook through which a Feature or the App adds an action button (the Big_Button or an Arc_Button).
- **Big_Button**: The main action button of the `thumb` Feature, placed near the holding thumb.
- **Arc_Button**: A small action button of the `thumb` Feature, placed on an arc around the holding thumb.
- **Holding_Side**: The side (left or right) of the hand that holds the phone (see assumption A10).
- **Metrics_Store**: The per-page store of named numbers that Features and the library write and the Numbers_Panel reads.
- **Permission_Button**: A button that a Feature shows to ask for a browser permission inside the player's press.
- **Aim_Point**: The scene point under the centre of the Lens_Page view: the view centre mapped through the inverse of the Homography in use.
- **Three_Module**: The vendored three.js ES module build in `lib/vendor/three/` (decision D1).
- **Scene_Space**: The 3D coordinate system of the 3D layer: x and y as in Scene_Coordinates, z perpendicular to the screen and positive towards the viewer, in scene units.
- **Phone_Pose**: The rotation and position of the phone camera in Scene_Space.
- **Focal_Length**: The camera focal length in Detection_Picture pixels used to turn a Homography into a Phone_Pose.
- **Gyro_Bridge**: The `layer3d` code that keeps the Phone_Pose from the phone's rotation sensors while the camera does not see the screen.
- **Board**: The drawing surface of the `draw` Feature on the Screen_Page.
- **Stroke**: One continuous finger line on the Board, as a list of points in Scene_Coordinates.
- **Wand_Pointer**: The pointer of one Phone drawn on the Screen_Page by the `wand` Feature, at that Phone's Aim_Point or Touchpad position.
- **Trail**: The fading line of recent Wand_Pointer positions.
- **Flick**: A wand gesture: a fast, short swing of the Aim_Point.
- **Wand_Twist**: A wand gesture: a fast turn of the phone about the camera's view axis.
- **Shake**: A wand gesture: a quick back-and-forth movement of the phone.
- **Touchpad**: The laptop-style touch area of the `wand` Feature that moves the Wand_Pointer by relative finger movement.
- **Zoom_Factor**: The digital magnification of the Lens_Page view, from 1 to 6.
- **Frozen_View**: The Lens_Page state of the `zoom` Feature in which the shown camera frame and its Homography stay fixed.
- **Sharp_Copy**: A JPEG picture of the Screen_Page's own scene, sent over the Room, that the Lens_Page draws in perspective over the camera picture.
- **Base_Marker_Side**: The Marker side of `loupe-core`: 10% of the shorter scene side.
- **Marker_Scale**: The factor, from 1 to 2.6, by which the `marker-size` Feature multiplies the Base_Marker_Side.
- **Marker_Size**: The side of one Marker in scene units: the Marker_Scale times the Base_Marker_Side.
- **Marker_Report**: A small numeric message from a Phone about the Markers it sees.
- **Keypoint**: A FAST corner of a gray picture, with its position and its 256-bit BRIEF descriptor.
- **Scene_Fingerprint**: The list of about 1100 Keypoints of the Screen_Page's own scene picture, with positions in Scene_Coordinates, that `picture-tracking` matches camera pictures against.
- **Picture_Tracking**: Computing the Homography without Markers by matching the Keypoints of the Detection_Picture against the Scene_Fingerprint and fitting the Homography to the matches with RANSAC.
- **First_Search**: A Picture_Tracking run on a Detection_Picture for which no Homography of the previous frame is available.
- **Reprojection_Error**: The distance, in Detection_Picture pixels, between a matched Keypoint of the Detection_Picture and its Scene_Fingerprint Keypoint mapped through the Homography.
- **Faint_Markers**: Markers drawn in two App colours with low contrast instead of black and white.
- **Faint_Contrast**: The difference in luminance, in gray levels from 0 to 255, between the two Faint_Markers colours.
- **Blow**: A breath of the player into the phone's microphone, detected by the `mic` Feature.
- **Level_Meter**: The bar on the Lens_Page that shows the microphone level.
- **Tilt_Reading**: The roll (steering-wheel turn) and pitch of the phone in degrees.
- **Torch**: The light next to the phone's rear camera.
- **Room_Clock**: The time shared by the Screen_Page and every Phone of a Room, in milliseconds.
- **Showcase_Object**: A 3D object of the `showcase` Feature that lives inside the screen, is held by one Phone, or is dropped in the room.
- **Held_Object**: A Showcase_Object that follows one Phone.
- **Dropped_Object**: A Showcase_Object left at a fixed Scene_Space position in front of the screen.
- **Question**: A prompt asked by the Screen_Page in `class-mode`.
- **Answer**: The Aim_Point a Phone sends for an open Question.
- **Numbers_Panel**: The panel, opened with a `#` control, that shows the Metrics_Store numbers of a page.
- **Measurement_Run**: The guided sequence of steps the Lens_Page leads on a real phone to measure tracking quality.
- **Measurement_Summary**: The small numeric result of a Measurement_Run.
- **Realistic_Camera**: The Simulator mode that adds blur, noise and vignette to Simulated_Camera frames.
- **True_Pose**: The Simulator's known view of the screen, from which the true Homography follows.
- **Tracking_Error**: The RMS distance, in Detection_Picture pixels, between the four scene corners mapped by the Lens_Page's Homography and by the true Homography.

## Requirements

### Requirement 1: Enabling Features in the App contract

**User Story:** As an app author, I want to list the Features my app uses, so that the pages load only those Features.

#### Acceptance Criteria

1. THE Contract_Validator SHALL accept an App without a `features` list and treat the App as enabling no Feature.
2. WHEN an App has a `features` list of Feature_Name strings and `{ name, options }` objects with known names, THE Contract_Validator SHALL return the normalized App with a `features` list of `{ name, options }` entries.
3. IF the `features` list is not an array, contains an entry that is neither a string nor a `{ name, options }` object with a plain-object `options`, contains an unknown Feature_Name, or contains a Feature_Name twice, THEN THE Contract_Validator SHALL throw one error that names every faulty entry.
4. IF the `features` list contains `realistic-camera`, THEN THE Contract_Validator SHALL throw an error that says that `realistic-camera` is turned on in the Simulator and not by Apps.
5. WHEN a listed Feature requires other Features in the Feature_Registry, THE Contract_Validator SHALL add every required Feature to the normalized `features` list before the Feature that requires the Feature.
6. IF an App id starts with `loupe` in any letter case, THEN THE Contract_Validator SHALL throw an error that says that names starting with `loupe` are reserved for the library.
7. THE Feature_Registry SHALL list every Feature_Name of assumption A1 with its required Features and with the pages (screen, lens, Simulator) the Feature runs on.
8. THE Contract_Validator and the Feature_Registry SHALL run in Node with no browser globals.

### Requirement 2: Loading Features

**User Story:** As an app author, I want unused Features never to load, so that my app stays small and free of side effects.

#### Acceptance Criteria

1. WHEN the Screen_Page or the Lens_Page starts an App, THE Feature_Loader SHALL import, with dynamic `import()`, the Feature_Module of every Feature in the App's normalized `features` list that runs on that page, and no other Feature_Module.
2. THE Feature_Loader SHALL start the Features in the order of the normalized `features` list and before the App's screen setup or lens setup is called.
3. THE Loupe_Library SHALL keep `lib/index.js` and every page module free of static imports of `lib/features/` and `lib/vendor/three/`.
4. WHEN an App module is imported, THE Loupe_Library SHALL load no Feature_Module and no file of the Three_Module.
5. IF a Feature_Module fails to import, rejects its options or fails to start, THEN THE Feature_Loader SHALL record a result with ok false and an error message that names the Feature in the page handle's Feature results, show the message in the page, keep starting the other Features and the App, and remove the message on stop().
6. WHEN stop() is called on a page handle, THE Feature_Loader SHALL stop every started Feature in reverse start order and remove every element, listener, timer, sensor subscription, media track and room subscription the Features added.
7. THE Loupe_Library SHALL provide `loadFeatureLogic(name)` in `lib/index.js`, which resolves to the Feature_Logic_Module of a known Feature_Name and rejects with an error for an unknown name.
8. WHEN an App's lens or screen code runs, THE Loupe_Library SHALL give the code `api.features`, holding the Feature_Api of each started Feature under its Feature_Name and nothing for Features the App did not enable.

### Requirement 3: Feature hooks on the Screen_Page

**User Story:** As a Feature author, I want stable hooks on the screen page, so that my Feature draws and talks without editing the page.

#### Acceptance Criteria

1. THE Screen_Page SHALL give each started Feature a Feature_Context with a draw stage under the App's scene and a draw stage over the App's scene, both in Scene_Coordinates and both under the Marker_Frame.
2. THE Screen_Page SHALL give each Feature_Context a draw stage over the whole page in CSS pixels, above the Marker_Frame, for panels and buttons outside the scene.
3. THE Screen_Page SHALL give each Feature_Context the Marker_Frame settings: Marker_Size, Marker colours, and whether the Marker_Frame is shown.
4. WHEN a Feature changes a Marker_Frame setting, THE Screen_Page SHALL draw the Marker_Frame with the new setting from the next animation frame on.
5. THE Screen_Page SHALL give each Feature_Context a function that renders the App's scene, with or without the Marker_Frame, into a picture of a requested size.
6. THE Screen_Page SHALL tell each Feature_Context when a Phone joins and when a Phone leaves the Room.
7. THE Screen_Page SHALL call every Feature draw stage inside the same guard as App code, so that an error thrown by a Feature is logged and the page keeps drawing.

### Requirement 4: Feature hooks on the Lens_Page

**User Story:** As a Feature author, I want stable hooks on the lens page, so that my Feature reads tracking, draws and takes touches without editing the page.

#### Acceptance Criteria

1. WHEN the Lens_Page has analysed a camera frame, THE Lens_Page SHALL pass every Feature_Context the Detection_Picture, its size, the frame time, the detected Markers, and the resulting Homography or null.
2. WHEN the Homography in use changes, THE Lens_Page SHALL pass every Feature_Context the Homography in Detection_Picture pixels and in CSS pixels, together with its source (`markers`, `picture` or `held`).
3. WHEN the Lens_Page enters or leaves Tracking_Lost, THE Lens_Page SHALL tell every Feature_Context the new tracking state.
4. THE Lens_Page SHALL give each Feature_Context a tracking source hook through which a Feature supplies a Homography for a frame in which the Markers give none.
5. THE Lens_Page SHALL give each Feature_Context a draw stage over the camera picture and under the App's layer in Scene_Coordinates, and a draw stage over the App's layer in CSS pixels.
6. THE Lens_Page SHALL give each Feature_Context a way to add its own element (for example a WebGL canvas) above the camera canvas and below the Tool_Column.
7. THE Lens_Page SHALL give each Feature_Context a view hook through which a Feature sets a Zoom_Factor with a view centre and holds the shown frame, and THE Lens_Page SHALL apply the view hook to the shown picture, the App's layer and the touch mapping alike.
8. THE Lens_Page SHALL give each Feature_Context an input claim through which a Feature takes touches before the Gesture_Recognizer, with each touch point in CSS pixels and in Scene_Coordinates.
9. WHILE a Feature holds an input claim, THE Gesture_Recognizer SHALL deliver none of the claimed touches to the App.
10. THE Lens_Page SHALL give each Feature_Context a function that delivers a tap, drag, pinch or twist event in Scene_Coordinates to the App's lens handlers, marked with the Feature_Name as its source.
11. THE Lens_Page SHALL give each Feature_Context the camera media track when the Lens_Page opened the camera, and null when the frames come from a given frame source.
12. THE Lens_Page SHALL call every Feature hook inside the same guard as App code, so that an error thrown by a Feature is logged and the lens keeps drawing.
13. THE Lens_Page SHALL give each Feature_Context the Sensor_Source, and SHALL take a replacement Sensor_Source from its start options, so that the Simulator and the tests supply rotation, motion, orientation and microphone readings without a phone.
14. THE Lens_Page SHALL give each Feature_Context a Marker layout hook through which a Feature sets the Marker_Size (and so the Marker positions) that the Lens_Page matches detected Markers against, including a Marker layout per detected Marker during a Marker_Size change.
15. THE Lens_Page SHALL give each Feature_Context a Detector options hook through which a Feature changes the Detector options (for example the contrast thresholds for Faint_Markers) from the next frame on.

### Requirement 5: Tool and button slots

**User Story:** As a Feature author, I want to add tools and buttons through slots, so that controls from several Features never overlap.

#### Acceptance Criteria

1. THE Lens_Page SHALL give each Feature_Context a Tool_Slot that adds a tool with a label, an icon text, an on or off state and a press handler, and returns a function that removes the tool.
2. THE Lens_Page SHALL give each Feature_Context and the App's lens code a Button_Slot that adds an action button with a label, a size (big or small) and a press handler, and returns a function that removes the button.
3. WHERE the `thumb` Feature is not enabled, THE Lens_Page SHALL show the tools of the Tool_Slots in a column at the right edge and the buttons of the Button_Slots in a row at the bottom edge.
4. THE Lens_Page SHALL make every tool and button at least 48 by 48 CSS pixels and keep the tools and buttons from overlapping one another.
5. WHEN a tool or button is pressed, THE Lens_Page SHALL call its press handler once and deliver the press to no App touch handler.
6. THE Screen_Page SHALL give each Feature_Context a slot that adds a button outside the scene area, at least 32 by 32 CSS pixels.
7. THE Lens_Page SHALL give each Feature_Context a slot layout hook through which one Feature replaces the placement of the Tool_Column and of the Button_Slot buttons, and SHALL use the default placement of criterion 3 while no Feature has set a layout.

### Requirement 6: Feature channels in the room

**User Story:** As a Feature author, I want my Feature's messages on their own channel, so that they never mix with the app or with another Feature.

#### Acceptance Criteria

1. THE Feature_Context SHALL send Feature messages only on the Feature's own Feature_Channel `loupe:<Feature_Name>`.
2. THE Room_Client SHALL deliver a message on a Feature_Channel only to the Feature registered for that Feature_Channel, and SHALL pass the message to neither the App nor another Feature.
3. THE Room_Client SHALL deliver App messages only on the App's Channel, as before.
4. THE Feature_Context of the Screen_Page SHALL offer sending to one Phone, to all Phones, and to all Phones as a Retained_Message under a key; THE Feature_Context of the Lens_Page SHALL offer sending to the Host.
5. WHILE the Lens_Page is Reconnecting or its Room is in Host_Gone, THE Room_Client SHALL queue Feature messages to the Host in the same queue and order as App messages.
6. IF a Feature message is larger than the Message_Limit, THEN THE Feature_Context SHALL throw an error naming the Feature and the size, and send nothing.
7. THE Relay SHALL carry Feature messages without Feature-specific code, so that `server.mjs` needs no change for any Feature after the extension points of Requirements 1 to 7 are built.
8. THE Loupe_Library SHALL send at most 30 messages per second per Feature from one page, except for the parts of one Sharp_Copy and the parts of one Scene_Fingerprint.
9. WHEN the Host removes a Retained_Message by Channel and key, THE Relay SHALL stop holding that Retained_Message and SHALL replay the Retained_Message to no Phone that joins or rejoins afterwards, with no Feature-specific code.

### Requirement 7: Metrics, permissions and common Feature rules

**User Story:** As a player, I want every Feature to ask before using a sensor and to tell me clearly what is missing, so that I stay in control and the app keeps working.

#### Acceptance Criteria

1. THE Screen_Page and the Lens_Page SHALL each keep a Metrics_Store in which the library and every Feature_Context set named numbers with a unit.
2. WHEN a Feature needs the microphone, a motion sensor or the Torch, THE Feature SHALL show a Permission_Button and request the permission only inside the player's press of the Permission_Button.
3. IF a permission is denied or the browser lacks the sensor or the capability, THEN THE Feature SHALL show a message naming the missing permission or capability, set its Feature_Api state to `unavailable`, and leave the App and the other Features running.
4. THE Feature_Api of every Feature that uses a permission SHALL report its state as `off`, `asking`, `on` or `unavailable`.
5. THE Loupe_Library SHALL start every Feature with sound turned off.
6. THE Loupe_Library SHALL keep camera frames and microphone audio on the phone and SHALL send neither over the Room.
7. THE Screen_Page SHALL give every Phone a Phone_Colour when the Phone joins, keep it while the Phone resumes, send it to that Phone, and give it to every Feature_Context on the Screen_Page and the Lens_Page.
8. THE Simulator SHALL give each Feature_Context a frame filter hook that changes every Simulated_Camera frame before the Lens_Page analyses it, a control slot for Simulator controls, the True_Pose of every frame, and a Sensor_Source that follows the Simulator's view controls.
9. THE Lens_Page SHALL write to its Metrics_Store the numbers of Requirement 20 criterion 3, and THE Screen_Page SHALL write to its Metrics_Store the numbers of Requirement 20 criterion 4, whether or not the `numbers` Feature is enabled.
10. WHEN a Feature is added after the extension points of Requirements 1 to 7 are built, THE Loupe_Library SHALL let the Feature be added by changing only files inside `lib/features/<name>/`, `lib/core/features/<name>/`, the Feature's own vendored files, the Feature's Test_App and the Feature's own test files.
11. WHILE the extension points are built, THE Loupe_Library SHALL prepare the shared test files once (the public API list and role folders checked by `tests/structure.test.js`, the test doubles in `tests/fake-dom.js` for sensors, microphone, Torch and media tracks, and a Browser_Test_Page that loads one browser check file per Feature), so that no Feature task edits a shared test file afterwards.

### Requirement 8: 3D layer and Gyro_Bridge (`layer3d`)

**User Story:** As an app author, I want a 3D layer glued to the screen, so that objects can sit inside the screen or come out of it towards the player.

#### Acceptance Criteria

1. THE `layer3d` Feature SHALL load the Three_Module only when an App enables `layer3d` or `showcase`, and SHALL offer the Three_Module namespace as `api.features.layer3d.THREE`.
2. THE Loupe_Library SHALL store the Three_Module unmodified in `lib/vendor/three/` with the three.js MIT licence file from the same release tag and a SHA-256 file that names the repository, the release tag and the SHA-256 value of every vendored file.
3. WHEN the Lens_Page has a Homography, THE `layer3d` Feature SHALL compute the Phone_Pose from the Homography and the Focal_Length.
4. WHEN the `layer3d` Feature computes the Phone_Pose from a Simulated_Camera Homography with a known Focal_Length, THE `layer3d` Feature SHALL return a rotation within 1 degree and a position within 2% of the camera-to-screen distance of the True_Pose.
5. THE `layer3d` Feature SHALL render the App's 3D objects in Scene_Space with a projection taken from the Phone_Pose and the Focal_Length, so that a point at z = 0 lands within 1 CSS pixel of the same point mapped by the 2D Homography in use.
6. THE `layer3d` Feature SHALL draw objects with z greater than 0 over the camera picture across the whole view, including outside the screen's outline.
7. THE `layer3d` Feature SHALL show objects with z less than 0 only inside the screen's outline, as seen through a window.
8. WHEN tracking is lost and rotation readings are available, THE Gyro_Bridge SHALL keep the Phone_Pose by applying the measured rotation since the last tracked frame to the last tracked Phone_Pose, keeping the last tracked position.
9. WHEN the Gyro_Bridge integrates a rotation-only sequence of 2 seconds at 30 degrees per second, THE Gyro_Bridge SHALL keep the orientation within 2 degrees of the true orientation.
10. WHILE the Gyro_Bridge has kept the Phone_Pose for more than 5 seconds without a tracked frame, THE `layer3d` Feature SHALL hide the 3D objects and show the "point at the screen" hint.
11. WHEN tracking returns after the Gyro_Bridge kept the Phone_Pose, THE `layer3d` Feature SHALL move from the bridged Phone_Pose to the tracked Phone_Pose within 200 ms.
12. IF rotation readings are unavailable or their permission is denied, THEN THE `layer3d` Feature SHALL hide the 3D objects while tracking is lost and show a message that the motion sensor is missing.
13. THE Core SHALL provide the Phone_Pose computation and the Gyro_Bridge integration as pure functions runnable in Node.
14. WHERE neither the camera nor the `layer3d` options give a Focal_Length or a field of view, THE `layer3d` Feature SHALL derive the Focal_Length from a field of view of 68 degrees across the longer side of the camera picture.

### Requirement 9: Drawing board (`draw`)

**User Story:** As a player, I want to draw on the big screen with my finger through my phone, so that the line appears exactly under my finger.

#### Acceptance Criteria

1. THE `draw` Feature SHALL add a draw tool through a Tool_Slot that turns drawing on and off.
2. WHILE drawing is on and a Homography is in use, THE `draw` Feature SHALL hold an input claim for one-finger touches and turn each touch point into a Stroke point in Scene_Coordinates through the inverse of the Homography in use for the shown frame, including the Zoom_Factor and the Frozen_View.
3. WHEN a Stroke point is mapped back through the Homography in use at the moment of the touch, THE `draw` Feature SHALL place the Stroke point within 1 CSS pixel of the touch point.
4. WHILE the player draws, THE `draw` Feature SHALL show the current Stroke on the Lens_Page under the finger at once, before the Screen_Page confirms the Stroke.
5. WHILE the player draws, THE `draw` Feature SHALL send the new Stroke points to the Host at least every 50 ms, rounded to 0.1 scene units.
6. WHEN the Screen_Page receives Stroke points, THE `draw` Feature SHALL draw the Stroke on the Board over the App's scene in the Phone's Phone_Colour and the Stroke width given in scene units.
7. THE `draw` Feature SHALL draw each Phone's Strokes in that Phone's Phone_Colour.
8. THE `draw` Feature SHALL offer the App on the Screen_Page functions to list the Strokes, to clear the Board, and to be told of each finished Stroke with the Phone id.
9. WHILE Tracking_Lost holds and the Frozen_View is off, THE `draw` Feature SHALL add no Stroke points.

### Requirement 10: Wand, wand gestures and Touchpad (`wand`)

**User Story:** As a player, I want a Wii-style pointer with my own colour and gestures, and a touchpad when my camera cannot see the screen, so that I can point and act from anywhere.

#### Acceptance Criteria

1. WHILE the wand is on and a Homography is in use, THE `wand` Feature SHALL send the Phone's Aim_Point to the Host at up to 30 messages per second.
2. WHEN the Screen_Page receives a Wand_Pointer position, THE `wand` Feature SHALL draw the Wand_Pointer of that Phone over the App's scene in the Phone's Phone_Colour, with a Trail of the positions of the last 500 ms.
3. THE `wand` Feature SHALL draw each Phone's Wand_Pointer in that Phone's Phone_Colour, and SHALL show the Phone its own Phone_Colour on the Lens_Page.
4. WHEN the Aim_Point moves faster than 1.5 scene widths per second for less than 250 ms and then slows, THE `wand` Feature SHALL report a Flick with its direction.
5. WHEN the phone turns more than 45 degrees about the camera's view axis within 400 ms, THE `wand` Feature SHALL report a Wand_Twist with its direction.
6. WHEN the phone's acceleration reverses direction at least 3 times within 1 second with a strength above 12 m/s², THE `wand` Feature SHALL report a Shake.
7. THE `wand` Feature SHALL deliver every Flick, Wand_Twist and Shake to the App on the Screen_Page with the Phone id and the Wand_Pointer position, and to the App on the Lens_Page.
8. WHEN Tracking_Lost has held for 1 second while the wand is on, THE `wand` Feature SHALL turn the Touchpad on.
9. WHILE the Touchpad is on, THE `wand` Feature SHALL keep the Touchpad on when tracking returns, until the player turns the Touchpad off with the pad tool.
10. THE `wand` Feature SHALL add a wand tool and a pad tool through Tool_Slots, and the pad tool SHALL turn the Touchpad on and off by hand.
11. WHILE the Touchpad is on, THE `wand` Feature SHALL hold an input claim and move the Wand_Pointer by the relative finger movement with the gain of assumption A11, keeping the Wand_Pointer inside the scene.
12. WHEN the player taps the Touchpad, THE `wand` Feature SHALL deliver a tap at the Wand_Pointer position in Scene_Coordinates to the App's lens tap handler, marked with source `wand`.
13. IF motion readings are unavailable, THEN THE `wand` Feature SHALL detect Wand_Twist from the Homography, report Shake as unavailable in its Feature_Api, and show a message that shaking needs the motion sensor.
14. THE Core SHALL provide Flick, Wand_Twist and Shake detection and the Touchpad movement as pure functions of timed samples, runnable in Node.

### Requirement 11: Thumb-reach controls (`thumb`)

**User Story:** As a player holding my phone with one hand, I want the buttons within reach of my thumb, so that I can act without changing my grip.

#### Acceptance Criteria

1. THE `thumb` Feature SHALL place the Big_Button with its centre in the lowest 25% of the view height and within 30% of the view width from the Holding_Side edge.
2. THE `thumb` Feature SHALL make the Big_Button at least 72 by 72 CSS pixels.
3. THE `thumb` Feature SHALL place the Arc_Buttons on an arc around the Big_Button, each at least 48 by 48 CSS pixels and none overlapping another or the Big_Button.
4. THE `thumb` Feature SHALL place, through the slot layout hook, the Tool_Column along the Holding_Side edge, above the arc, with the tools of every Tool_Slot.
5. THE `thumb` Feature SHALL show in the Tool_Column only the tools of enabled Features (freeze, draw, wand, pad, zoom and others registered).
6. WHEN the player switches the Holding_Side, THE `thumb` Feature SHALL mirror the Big_Button, the Arc_Buttons and the Tool_Column to the other side and store the choice in the phone's local storage.
7. THE `thumb` Feature SHALL offer the App on the Lens_Page the Big_Button and Arc_Buttons through the Button_Slot, with a press and a release handler.
8. WHEN the view size or the number of buttons changes, THE `thumb` Feature SHALL lay out the buttons again within one animation frame.
9. THE Core SHALL provide the button layout as a pure function of view size, Holding_Side and button count, runnable in Node.

### Requirement 12: Freeze and zoom (`zoom`)

**User Story:** As a player, I want to freeze the view and zoom in up to six times, so that I can study details while the layer stays glued.

#### Acceptance Criteria

1. THE `zoom` Feature SHALL add a freeze tool and a zoom tool through Tool_Slots.
2. WHEN the player turns the freeze tool on while a Homography is in use, THE `zoom` Feature SHALL enter the Frozen_View with the shown camera frame and its Homography.
3. WHILE the Frozen_View is on, THE Lens_Page SHALL keep calling the App's lens draw on every animation frame, draw the App's layer glued to the frozen camera frame, and deliver touches mapped through the frozen Homography even when the camera no longer sees the screen.
4. WHEN the player turns the freeze tool off, THE `zoom` Feature SHALL return to the live camera picture and the live Homography.
5. IF the player presses the freeze tool while Tracking_Lost holds, THEN THE `zoom` Feature SHALL stay live and show a message that freezing needs the screen in view.
6. WHILE the zoom tool is open, THE `zoom` Feature SHALL let the player set the Zoom_Factor between 1 and 6 with a slider and with a two-finger pinch held by an input claim.
7. WHILE the Zoom_Factor is above 1, THE Lens_Page SHALL show the magnified part of the camera picture around the view centre and run the Detector on the full camera frame.
8. WHILE the Zoom_Factor is above 1, THE Lens_Page SHALL draw the App's layer so that every scene point lands within 1 CSS pixel of where the same scene point appears in the magnified camera picture.
9. WHILE the Zoom_Factor is above 1, THE Lens_Page SHALL draw the App's layer at a resolution of at least one layer pixel per device pixel where the 2048-pixel layer limit allows.
10. WHILE the Zoom_Factor is above 1, THE Gesture_Recognizer SHALL map touches to Scene_Coordinates through the magnified view, so that a touch lands on the scene point drawn under the finger within 1 CSS pixel.

### Requirement 13: Sharp copy (`sharp`)

**User Story:** As a player far from the screen, I want a sharp copy of the screen drawn over my camera picture, so that I can read text on the screen.

#### Acceptance Criteria

1. WHEN the App's scene changes, THE `sharp` Feature on the Screen_Page SHALL encode a JPEG Sharp_Copy of the App's scene and send the Sharp_Copy to all Phones as Retained_Messages.
2. THE `sharp` Feature SHALL send at most one Sharp_Copy per second, and SHALL send no Sharp_Copy while the scene is unchanged.
3. THE `sharp` Feature SHALL scale every Sharp_Copy to 1600 pixels on its longer side and encode the Sharp_Copy as JPEG with quality 0.82.
4. THE `sharp` Feature SHALL split each Sharp_Copy into as many parts as needed to keep every message of the Sharp_Copy within the Message_Limit, with no fixed maximum part count and with the resolution and quality of criterion 3 for every Sharp_Copy.
5. THE `sharp` Feature SHALL build the Sharp_Copy only from the Screen_Page's own scene picture.
6. THE `sharp` Feature SHALL offer the App on the Screen_Page a function that sends a new Sharp_Copy at once.
7. WHEN the Lens_Page has received a complete Sharp_Copy and a Homography is in use, THE `sharp` Feature SHALL draw the Sharp_Copy in perspective over the screen area of the camera picture and under the App's layer.
8. WHEN a Phone joins or rejoins the Room, THE `sharp` Feature SHALL draw the latest complete Sharp_Copy from the Retained_Messages.
9. IF the parts of a Sharp_Copy arrive incomplete or out of version, THEN THE `sharp` Feature SHALL keep drawing the last complete Sharp_Copy.
10. THE `sharp` Feature SHALL add a tool through a Tool_Slot that turns the drawing of the Sharp_Copy on and off on the Lens_Page.
11. THE Core SHALL provide the splitting and joining of a Sharp_Copy into messages and the scene change check as pure functions runnable in Node.
12. THE `sharp` Feature SHALL join only parts that carry the same Sharp_Copy version into a picture, so that no drawn Sharp_Copy contains parts of two Sharp_Copies.
13. WHEN the Screen_Page has sent every part of a new Sharp_Copy, THE `sharp` Feature SHALL remove from the Relay every Retained_Message that holds a part of an earlier Sharp_Copy, so that a Phone that joins or rejoins receives only the parts of the current Sharp_Copy.

### Requirement 14: Adaptive marker size (`marker-size`)

**User Story:** As a player, I want the markers to grow when phones struggle and shrink when they are large, so that tracking works at every distance while the markers take little room.

#### Acceptance Criteria

1. WHILE `marker-size` is enabled and the Lens_Page is connected, THE `marker-size` Feature SHALL send a Marker_Report to the Host once per second with the tracking state and the median Marker side in Detection_Picture pixels.
2. THE `marker-size` Feature SHALL set the Marker_Size as the Marker_Scale times the Base_Marker_Side, with the Marker_Scale from 1 to 2.6, and SHALL start at a Marker_Scale of 1.
3. THE Screen_Page SHALL draw, for the current Marker_Size, a Marker at each of the four scene corners and as many further Markers along each scene edge as fit under the quiet-zone rule of criterion 8, up to 24 Markers in total, with every Marker id taken from the Screen_Page's Marker_Block of 24 ids.
4. WHILE at least one Phone is connected, WHEN a connected Phone has found no Markers for 2.5 seconds or reports a median Marker side below 18 Detection_Picture pixels, THE `marker-size` Feature SHALL multiply the Marker_Scale by 1.2, up to a Marker_Scale of 2.6.
5. WHEN every tracking Phone has reported a median Marker side above 90 Detection_Picture pixels for 3 seconds and no Phone reports Tracking_Lost, THE `marker-size` Feature SHALL divide the Marker_Scale by 1.12, down to a Marker_Scale of 1.
6. WHEN the `marker-size` Feature changes the Marker_Size, THE Screen_Page SHALL send the new Marker_Size to all Phones as a Retained_Message before drawing the new Marker_Size.
7. WHILE a Marker_Size change is in progress, THE `marker-size` Feature SHALL set, through the Marker layout hook, the Marker layout that fits the detected Markers, so that the Tracking_Error on Simulated_Camera frames stays within 1.0 pixel RMS on every frame of the change.
8. THE `marker-size` Feature SHALL keep, at every Marker_Scale from 1 to 2.6 and for every scene size, every Marker with its quiet zone (one Marker cell, a sixth of the Marker side, around the Marker) inside the scene, with no two quiet zones overlapping, which is the rule `loupe-core` already tests for its frame.
9. THE Core SHALL provide the Marker_Size decision as a pure function of the Marker_Reports and time, and the Marker layout as a pure function of the scene size and the Marker_Size, both runnable in Node.
10. THE `marker-size` Feature SHALL change the Marker_Scale at most once every 2.5 seconds.
11. WHEN the Marker_Scale grows, THE Screen_Page SHALL draw a number of Markers smaller than or equal to the number drawn before the change.

### Requirement 15: Tracking by picture and faint markers (`picture-tracking`, `faint-markers`)

**User Story:** As an app author, I want phones to track the screen by its picture and markers to come back only as a backup, faint and in my colours, so that the markers barely show.

#### Acceptance Criteria

The timing bounds of this requirement are measured on the development laptop in Node. The user checks the numbers on real phones with the Measurement_Run.

1. WHILE `picture-tracking` is enabled, THE `picture-tracking` Feature on the Screen_Page SHALL compute a Scene_Fingerprint of at most 1100 Keypoints from the Screen_Page's own scene picture, rendered through the scene render function of Requirement 3 criterion 5 without the Marker_Frame, and send the Scene_Fingerprint to all Phones as Retained_Messages on the `picture-tracking` Feature_Channel.
2. WHEN the Detector finds no usable Markers in a Detection_Picture and a complete Scene_Fingerprint is available, THE `picture-tracking` Feature SHALL compute the Homography by Picture_Tracking and supply the Homography through the tracking source hook with source `picture`.
3. WHEN Picture_Tracking processes Simulated_Camera frames of a textured Test_App scene without Markers, THE `picture-tracking` Feature SHALL keep the Tracking_Error within 2.0 Detection_Picture pixels RMS.
4. WHEN Picture_Tracking processes a 540x960 Detection_Picture with the Homography of the previous frame available, THE `picture-tracking` Feature SHALL finish within 17 ms median per frame, with a target range of 11 to 17 ms.
5. IF the Scene_Fingerprint holds fewer Keypoints than Picture_Tracking needs to fit a Homography, THEN THE `picture-tracking` Feature SHALL report Picture_Tracking as unavailable and leave the Markers shown.
6. WHILE every connected Phone reports successful Picture_Tracking for 3 seconds, THE Screen_Page SHALL hide the Marker_Frame.
7. WHEN any connected Phone has reported no successful Picture_Tracking for 2.5 seconds, THE Screen_Page SHALL show the Marker_Frame again within one animation frame of receiving the report.
8. WHERE `faint-markers` is enabled, THE Screen_Page SHALL draw the Markers in the App's two given colours instead of black and white.
9. IF the two Faint_Markers colours have a Faint_Contrast below 32 gray levels, THEN THE `faint-markers` Feature SHALL reject the options with an error that names both colours and the measured Faint_Contrast.
10. WHEN the Detector, with the options the `faint-markers` Feature sets through the Detector options hook (which never lower `minContrast` below the Detector default of 15 gray levels or `minEdgeContrast` below its default of 8), processes plain Simulated_Camera frames of Faint_Markers with a Faint_Contrast of 32 gray levels, THE Detector SHALL find the Markers and keep the Tracking_Error within 1.0 pixel RMS.
11. THE Core SHALL provide Picture_Tracking (FAST Keypoints, BRIEF descriptors, matching and RANSAC), the Scene_Fingerprint computation, the splitting and joining of the Scene_Fingerprint into messages, and the luminance check as pure functions runnable in Node.
12. WHEN the Detector and the Homography_Solver, with the `faint-markers` Detector options, process Realistic_Camera frames (blur sigma 1.0 pixel, noise sigma 6 gray levels, vignette darkening the corners by 30%) of Faint_Markers with a Faint_Contrast of 32 gray levels and of 36 gray levels, THE Lens_Page SHALL find the Markers and keep the Tracking_Error within 1.5 pixels RMS.
13. WHERE `faint-markers` is enabled and the App gives no colours, THE `faint-markers` Feature SHALL use two default colours with a Faint_Contrast of 36 gray levels.
14. WHEN the `picture-tracking` Feature computes the Scene_Fingerprint of a textured Test_App scene, THE `picture-tracking` Feature SHALL return at least 1000 Keypoints.
15. WHEN Picture_Tracking runs a First_Search on a 540x960 Detection_Picture, THE `picture-tracking` Feature SHALL finish within 85 ms median.
16. WHEN Picture_Tracking processes Simulated_Camera frames of a textured Test_App scene without Markers, THE `picture-tracking` Feature SHALL keep the median Reprojection_Error of the RANSAC inliers within 1.2 Detection_Picture pixels, with a target of about 1 pixel.
17. THE `picture-tracking` Feature SHALL split the Scene_Fingerprint into as many parts as needed to keep every message within the Message_Limit.
18. WHEN the App's scene changes, THE `picture-tracking` Feature SHALL send a new Scene_Fingerprint at most once per second, and SHALL send no Scene_Fingerprint while the scene is unchanged.
19. THE `picture-tracking` Feature SHALL join only parts that carry the same Scene_Fingerprint version, and SHALL keep matching against the last complete Scene_Fingerprint until every part of a newer Scene_Fingerprint has arrived.
20. WHEN the Screen_Page has sent every part of a new Scene_Fingerprint, THE `picture-tracking` Feature SHALL remove from the Relay every Retained_Message that holds a part of an earlier Scene_Fingerprint.
21. THE `picture-tracking` Feature SHALL work without the `sharp` Feature, using only the Scene_Fingerprint, the scene render function of Requirement 3 criterion 5 and a scene change check.

### Requirement 16: Microphone blow (`mic`)

**User Story:** As a player, I want to blow into my phone to act in the game, so that I can play with my breath.

#### Acceptance Criteria

1. WHEN the player presses the `mic` Permission_Button, THE `mic` Feature SHALL request the microphone.
2. WHILE the microphone is on, THE `mic` Feature SHALL show a Level_Meter on the Lens_Page updated at least 20 times per second.
3. WHEN the microphone signal has broadband energy above the Blow threshold, mostly below 2 kHz, for at least 150 ms, THE `mic` Feature SHALL report a Blow start with a strength from 0 to 1.
4. WHILE a Blow lasts, THE `mic` Feature SHALL report the Blow strength at least 10 times per second.
5. WHEN the Blow energy stays below the threshold for 150 ms, THE `mic` Feature SHALL report the Blow end.
6. WHEN the `mic` Feature processes a pure 440 Hz tone or silence, THE `mic` Feature SHALL report no Blow.
7. THE `mic` Feature SHALL offer the App on the Lens_Page Blow start, strength and end events, and a function that turns the microphone off.
8. THE `mic` Feature SHALL keep microphone audio on the phone, record nothing, and play nothing.
9. THE Core SHALL provide Blow detection as a pure function of audio sample blocks and their sample rate, runnable in Node.

### Requirement 17: Tilt, flashlight and shared clock (`tilt`, `flashlight`, `clock`)

**User Story:** As an app author, I want phone tilt like a steering wheel, the phone's flashlight, and one clock for every device, so that I can build driving games, light effects and synchronized moments.

#### Acceptance Criteria

1. WHEN the player presses the `tilt` Permission_Button, THE `tilt` Feature SHALL start reading the phone's motion sensors.
2. WHILE the `tilt` Feature reads the motion sensors, THE `tilt` Feature SHALL report the Tilt_Reading at least 30 times per second, with roll as the steering-wheel turn about the axis perpendicular to the phone display and pitch as the forward or backward lean, each in degrees from -90 to 90.
3. THE `tilt` Feature SHALL compute the Tilt_Reading relative to the phone's orientation at the player's last press of a calibrate control, or relative to the first reading when the player has not calibrated.
4. THE `tilt` Feature SHALL compute the Tilt_Reading for the current screen orientation (portrait or landscape) of the phone.
5. WHEN the `tilt` Feature processes gravity readings for a known roll and pitch, THE `tilt` Feature SHALL return a Tilt_Reading within 1 degree of the known values.
6. WHEN the player presses the `flashlight` Permission_Button, THE `flashlight` Feature SHALL turn the Torch of the rear camera track on, and the next press SHALL turn the Torch off.
7. IF the camera track does not support the Torch or the frames come from a given frame source, THEN THE `flashlight` Feature SHALL show a message that the flashlight is not available on this phone.
8. THE `clock` Feature SHALL offer `now()` on the Screen_Page and the Lens_Page, returning the Room_Clock in milliseconds with the Screen_Page's clock as reference.
9. WHILE a Phone is connected, THE `clock` Feature SHALL estimate the Phone's offset to the Room_Clock from timed request and reply pairs with the Host, at least once every 10 seconds, using the pair with the shortest round trip among the last 8.
10. WHEN the `clock` Feature estimates the offset from request and reply pairs with symmetric delays, THE `clock` Feature SHALL return an offset within 5 ms of the true offset.
11. WHEN the `clock` Feature estimates the offset from request and reply pairs with asymmetric delays, THE `clock` Feature SHALL return an offset within half the shortest round-trip time of the true offset.
12. THE `clock` Feature SHALL offer the App a function that schedules a callback at a given Room_Clock time.
13. THE Core SHALL provide the Tilt_Reading computation and the clock offset estimate as pure functions runnable in Node.

### Requirement 18: 3D showcase (`showcase`)

**User Story:** As a player, I want to pull objects out of the screen, scale and turn them, and drop them in the room, so that the screen's objects become things around me.

#### Acceptance Criteria

1. THE `showcase` Feature SHALL offer the App functions to add a Showcase_Object with an id, a three.js object and a resting position in Scene_Space at z less than or equal to 0.
2. WHEN the player taps a Showcase_Object that no Phone holds, THE `showcase` Feature SHALL ask the Host to hold the Showcase_Object, and the Host SHALL grant the request to the first Phone that asks.
3. WHILE a Showcase_Object is a Held_Object, THE `showcase` Feature SHALL keep the Held_Object in front of the holding Phone's camera at the distance where the player picked the Showcase_Object up, moving the Held_Object out of the screen and with the Phone.
4. WHILE a Showcase_Object is a Held_Object, THE `showcase` Feature SHALL hold an input claim and scale the Held_Object with a two-finger pinch between 0.25 and 4 times its original size.
5. WHILE a Showcase_Object is a Held_Object, THE `showcase` Feature SHALL turn the Held_Object about the view axis with a two-finger twist and about its vertical axis with a one-finger drag.
6. WHEN the player presses the drop button, THE `showcase` Feature SHALL leave the Held_Object as a Dropped_Object at its current Scene_Space position, rotation and scale.
7. WHEN a Showcase_Object becomes a Held_Object or a Dropped_Object, THE `showcase` Feature SHALL send the new state to all Phones as a Retained_Message, so that every Phone shows the Dropped_Object at the same Scene_Space place.
8. WHEN the player presses the return button for a Held_Object, THE `showcase` Feature SHALL put the Showcase_Object back at its resting position inside the screen.
9. WHEN the holding Phone leaves the Room, THE `showcase` Feature SHALL turn the Phone's Held_Object into a Dropped_Object at its last reported position.
10. THE `showcase` Feature SHALL tell the App on the Screen_Page which Showcase_Objects are held or dropped, so that the App can mark them in its scene.
11. THE Core SHALL provide the Held_Object and Dropped_Object transforms and the hold arbitration as pure functions runnable in Node.

### Requirement 19: Class mode (`class-mode`)

**User Story:** As a teacher, I want the screen to ask a question, each phone to aim and answer, and the screen to show where each phone aimed, so that the whole class answers at once.

#### Acceptance Criteria

1. THE `class-mode` Feature SHALL offer the App on the Screen_Page functions to open a Question with an id and a prompt, to close the Question, and to read the Answers.
2. WHEN the Screen_Page opens a Question, THE `class-mode` Feature SHALL send the Question to all Phones as a Retained_Message.
3. WHILE a Question is open and a Homography is in use, THE `class-mode` Feature SHALL show a crosshair at the view centre and an answer button through the Button_Slot on the Lens_Page.
4. WHEN the player presses the answer button, THE `class-mode` Feature SHALL send the Phone's Aim_Point in Scene_Coordinates as the Answer for the open Question.
5. WHEN a Phone sends a second Answer to an open Question, THE `class-mode` Feature SHALL keep only the latest Answer of that Phone.
6. IF an Answer arrives for a closed or unknown Question, THEN THE `class-mode` Feature SHALL discard the Answer.
7. WHEN the Screen_Page closes a Question, THE `class-mode` Feature SHALL show every Answer as a dot in the answering Phone's Phone_Colour at the Answer's scene point.
8. WHERE the App opens a Question with the live option, THE `class-mode` Feature SHALL show each Answer dot as soon as the Answer arrives.
9. WHEN the Screen_Page closes a Question, THE `class-mode` Feature SHALL tell the Phones that the Question is closed and hide the crosshair and the answer button.
10. IF the press of the answer button happens while Tracking_Lost holds, THEN THE `class-mode` Feature SHALL send no Answer and show the "point at the screen" hint.

### Requirement 20: Numbers panel and guided measurement run (`numbers`, `measure`)

**User Story:** As an app author, I want a numbers panel on both pages and a guided measurement run on a real phone, so that I can see how well tracking works on real devices.

#### Acceptance Criteria

1. THE `numbers` Feature SHALL add a `#` tool on the Lens_Page through a Tool_Slot and a `#` button on the Screen_Page through the screen button slot, each opening and closing the Numbers_Panel of its page.
2. WHILE the Numbers_Panel is open, THE `numbers` Feature SHALL show every Metrics_Store number with its unit, updated at least twice per second.
3. THE Lens_Page SHALL write to its Metrics_Store at least the drawn frames per second, the detection time per frame, the number of Markers found, the reprojection error, the median Marker side, the tracking source and the link state.
4. THE Screen_Page SHALL write to its Metrics_Store at least the drawn frames per second, the number of Phones, the Marker_Size and the Room messages per second.
5. THE `numbers` Feature SHALL start with the Numbers_Panel closed.
6. WHEN the player starts the Measurement_Run, THE `measure` Feature SHALL guide the player through these steps on the Lens_Page, each with an instruction, a progress bar and a skip control: hold still for 5 seconds, move slowly sideways for 5 seconds, come closer until tracking is lost, step back until tracking is lost, and turn sideways to the steepest angle that still tracks.
7. WHEN the Measurement_Run finishes, THE `measure` Feature SHALL compute a Measurement_Summary with the median and 95th percentile detection time, the drawn frames per second, the still-phone jitter in Detection_Picture pixels RMS, the share of tracked frames while moving, the largest and smallest tracked median Marker side, the steepest tracked angle in degrees, the camera resolution and the view size.
8. WHEN the Measurement_Summary is complete, THE `measure` Feature SHALL send the Measurement_Summary to the Host as one message of at most 4 KB with numbers and short labels only.
9. WHEN the Screen_Page receives a Measurement_Summary, THE `measure` Feature SHALL show the Measurement_Summary with the Phone id, store the Measurement_Summary in the Screen_Page's local storage, and offer a JSON file download of every stored Measurement_Summary.
10. THE `measure` Feature SHALL keep camera frames on the phone and send only the Measurement_Summary.
11. THE Core SHALL provide the Measurement_Summary computation from timed samples as a pure function runnable in Node.

### Requirement 21: Realistic simulator (`realistic-camera`)

**User Story:** As an app author, I want the simulator to look like a real camera and to tell me the true tracking error, so that I can trust what I test without a phone.

#### Acceptance Criteria

1. THE Simulator SHALL offer a Realistic_Camera control, and a `realistic` URL parameter that turns the Realistic_Camera on at load.
2. WHILE the Realistic_Camera is on, THE `realistic-camera` Feature SHALL add, through the Simulator's frame filter hook, Gaussian blur, Gaussian noise and vignette to every frame, each with its own control in the Simulator's control slot.
3. THE Realistic_Camera SHALL draw its noise from a seeded pseudo-random generator, so that the same seed, view and scene give the same frame.
4. THE Simulator SHALL know the True_Pose of every frame and SHALL compute the Tracking_Error of the Lens_Page's Homography for that frame.
5. WHILE the Simulator runs, THE Simulator SHALL show the current Tracking_Error and write the Tracking_Error to the Lens_Page's Metrics_Store.
6. WHERE `layer3d` is enabled, THE Simulator SHALL also report the rotation error in degrees and the position error as a share of the camera-to-screen distance between the Phone_Pose and the True_Pose.
7. THE Simulator SHALL provide simulated rotation and motion readings that follow its view controls, so that `layer3d`, `wand` and `tilt` can be tried without a phone.
8. THE Simulator handle SHALL expose the True_Pose and the Tracking_Error for tests.
9. WHEN the Detector and the Homography_Solver process Realistic_Camera frames with blur sigma 1.0 pixel, noise sigma 6 gray levels and vignette darkening the corners by 30%, THE Lens_Page SHALL keep the Tracking_Error within 1.5 pixels RMS.
10. THE Core SHALL provide blur, noise and vignette as pure functions on gray frames, runnable in Node.

### Requirement 22: Feature tests

**User Story:** As an app author, I want example tests for every Feature that run with one command, so that I can test my own app's Features the same way.

Every criterion of this requirement is mandatory; no test described here is optional.

#### Acceptance Criteria

1. THE Node_Test_Suite SHALL test the Contract_Validator's `features` checks, the Feature_Registry and the reserved `loupe` prefix through `lib/index.js`.
2. THE Node_Test_Suite SHALL check that starting a page with an App loads exactly the Feature_Modules of the App's normalized `features` list, and that importing `lib/index.js` or a Test_App loads no Feature_Module and no Three_Module file.
3. THE Node_Test_Suite SHALL check every Feature_Hook of Requirements 3 to 7 with a Test_App and a test Feature under `tests/`, including the guard against a throwing Feature and the cleanup on stop().
4. THE Node_Test_Suite SHALL check through the real Server that Feature messages travel on their Feature_Channels, reach only their Feature, and are queued while the Lens_Page is Reconnecting, and that a Retained_Message removed by the Host is replayed to no Phone that joins afterwards.
5. THE Node_Test_Suite SHALL test the pure logic of every Feature through `loadFeatureLogic(name)` against the measurable bounds of Requirements 8 to 21.
6. THE Node_Test_Suite SHALL test the page behaviour of every Feature with its own small Test_App under `tests/apps/`, driven like a person through touches, tool presses and Room messages.
7. THE Node_Test_Suite SHALL check that the recorded SHA-256 values of the Three_Module files and the three.js licence file match the files, and that `package.json` still lists no dependencies.
8. THE Node_Test_Suite SHALL replace the microphone, motion sensors, the Torch and the camera media track with test doubles, and SHALL run with no sound and print nothing beyond the test report.
9. WHEN the Node_Test_Suite finishes, THE Node_Test_Suite SHALL leave no Server, socket, timer or sensor subscription running.
10. THE Browser_Test_Page SHALL check, with the Simulated_Camera and with each check in its Feature's own browser check file, that a drawn Stroke lands under the finger, that the layer stays glued at a Zoom_Factor of 6, that the Sharp_Copy is drawn over the screen area, that a 3D point at z = 0 lands on the 2D layer, and that the Touchpad turns on after the camera loses the screen and stays on until turned off.
11. THE Browser_Test_Page SHALL check that an App without a `features` list runs as before and loads no Feature_Module.
12. THE Node_Test_Suite SHALL use only public interfaces: the `lib/index.js` API, `loadFeatureLogic`, page handles, Room messages and what a person does on the page.
