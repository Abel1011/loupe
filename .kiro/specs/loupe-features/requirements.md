# Requirements Document

## Introduction

This spec covers every Loupe capability that the implemented spec `loupe-core` left out: the 3D layer with the gyroscope bridge, the drawing board, the wand with its gestures and touchpad, thumb-reach controls, freeze and zoom, the sharp copy of the screen, adaptive marker size, tracking by picture with faint markers, the microphone (blow), tilt, flashlight and shared clock, the 3D showcase, class mode, the numbers panel with a guided measurement run, a realistic simulator, a language picker and a crosshair with arrow buttons for aiming.

The same spec also records the library changes made while the Features were built (Requirements 25 to 27): several screens in one room, the extra members of the App's lens and screen `api`, and the shared look of the phone's controls. The marker frame colours that follow the App's `screen.paper` and `screen.background` are in Requirements 1, 3, 14 and 15.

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
- D6. Marker size: the number of Markers follows their size. The Marker_Frame is a strip along the four edges of the whole Screen_Page window, not on the scene, and places as many Markers as fit along each edge, with quiet zones that never overlap, up to 24 in total and fewer as the Markers grow. The Marker_Size is the Marker_Scale times the Base_Marker_Side (6.8% of the window's shorter side, 10% with the projector option), at most 22% of the window's shorter side. The Marker_Scale grows by a factor of 1.2 per step up to 2.6 when no Phone has found the Markers for 2.5 seconds or Phones report the Markers small, and shrinks by a factor of 1.12 per step down to 1 when every Phone sees the Markers larger than 30 pixels on its Detection_Picture. There are no fixed percentage steps and no special 16-Marker frame. Marker ids stay within the Screen_Page's Marker_Block of 24 ids.
- D7. Sharp copy: 1600 pixels on the longer side, JPEG quality 0.82, so that text is readable. Every part stays under the 64 KB Message_Limit, with as many parts as that needs (no cap on the part count and no lower-quality fallback). Parts of an older Sharp_Copy are never mixed with a newer one, and the Relay keeps no parts of earlier Sharp_Copies.
- D8. Faint markers: the default Faint_Contrast is 36 gray levels between the two colours and the minimum is 32. When the App gives no colours, they come from the App's `screen.background`: a dark background is the dark colour and the light one is 36 levels above it, so the default background `#10141c` gives `#10141c` and `#343840`. Faint_Markers are tested through the Realistic_Camera (blur, noise, vignette), not only on plain frames.
- D9. Picture tracking uses FAST corners with BRIEF descriptors and RANSAC. The Screen_Page sends a Scene_Fingerprint of about 1100 Keypoints of its own scene (positions and descriptors), split into parts within the Message_Limit when needed. Targets on 540x960 Detection_Pictures: 11 to 17 ms per frame while tracking, under 85 ms for the First_Search, and a median reprojection error of about 1 pixel. If a Phone does not find the screen by picture for 2.5 seconds, the Markers come back. The Scene_Fingerprint replaces the Sharp_Copy for Picture_Tracking, so `picture-tracking` no longer requires `sharp`.
- D10. The default camera field of view for the 3D pose is 68 degrees across the camera picture's longer side.
- D11. Every timing target in this document is measured on the development laptop in Node. The user checks the numbers on real phones.

### Assumptions

The following points were not fixed by the user and are recorded as assumptions:

- A1. Feature_Names are: `layer3d`, `draw`, `wand`, `thumb`, `zoom` (freeze and zoom), `sharp`, `marker-size`, `picture-tracking`, `faint-markers`, `mic`, `tilt`, `flashlight`, `clock`, `showcase`, `class-mode`, `numbers`, `measure`, `language` and `aim`. The realistic simulator is the Feature `realistic-camera`, turned on in the Simulator and not listed by Apps.
- A2. Each Feature talks on its own Feature_Channel `loupe:<Feature_Name>`, distinct from the library channels `loupe` and `loupe:phone` (which carries each Phone's Phone_Colour from the Screen_Page) and from every App channel. The Contract_Validator rejects App ids that start with `loupe` in any letter case.
- A3. Every Feature message fits the 64 KB Message_Limit. The Sharp_Copy is a JPEG of the Screen_Page's own scene only, at the fixed resolution and quality of decision D7, split into as many parts as the Message_Limit needs. The Scene_Fingerprint is split into parts in the same way. Because the Relay of `loupe-core` keeps every retained key of a room until the room ends, the extension points add a Feature-agnostic way for the Host to remove a Retained_Message by key (Requirement 6 criterion 9).
- A4. Build order: first the extension points (Requirements 1 to 7). First parallel wave: `zoom`, `thumb`, `draw`, `numbers`, `mic`, `tilt`, `flashlight`, `clock`, `realistic-camera` and `marker-size`. Second wave: `layer3d` with the Gyro_Bridge, `wand` with the Touchpad, `sharp`, `picture-tracking` with `faint-markers`, `showcase`, `class-mode` and `measure`. Within the second wave, `showcase` follows `layer3d`, and `measure` follows `layer3d`. Third wave, added after the second: `language` and `aim`, which need no other Feature (`aim` reads the Holding_Side of `thumb` when the App lists `thumb` before it). The `faint-markers` tests use the Realistic_Camera, which is built in the first wave.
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
- A16. The `marker-size` Feature changes the Marker_Scale at most once every 1.5 seconds; the 2.5-second grow rule counts its time from the last change. A shrink needs every connected Phone to track and its latest report since the last change to show Markers larger than 30 pixels, so the Markers settle just big enough for the farthest Phone (30 / 1.12 stays above the 18-pixel grow threshold, so they never bounce).
- A17. "No Phone has found the Markers for 2.5 seconds" and "a Phone does not find the screen by picture for 2.5 seconds" are read per Phone: the rule fires when any connected Phone has gone 2.5 seconds without a Homography from that source, so that one Phone that cannot track still gets help.
- A18. The Marker_Frame keeps a Marker at each of the four corners of the Screen_Page window at every Marker_Scale, so that every layout has at least 4 Markers for the Homography.
- A19. Faint_Markers colours with a Faint_Contrast below 32 gray levels are rejected with an error rather than raised silently, so that the App author sees the problem.
- A20. The Scene_Fingerprint is computed from the Screen_Page's own scene picture through the scene render function of Requirement 3 criterion 5, and depends on that function and on a scene change check, because a Phone can only match the scene that the screen currently shows. The scene change check of the `sharp` Feature_Logic_Module may be reused through `loadFeatureLogic('sharp')` without enabling `sharp`.
- A21. A Room holds at most 3 screens (`MAX_SCREENS`). The first screen of a Room is its primary screen: a message that carries no `screen` tag comes from it, and a Phone's message without a target goes to it. Each screen has its own Screen_Number and its own Marker_Block, taken from the Screen_Number.
- A22. The Phone_Language is kept in the phone's local storage under the key `loupe:language`, so it carries across Apps and reloads. The `language` Feature only chooses and announces the Phone_Language; the App keeps its own texts.
- A23. The Arrow_Pad of `aim` sits in the bottom corner opposite the Holding_Side that `thumb` reports when the App lists `thumb` before `aim`; without `thumb` the shooting hand is the right one, so the Arrow_Pad sits at the bottom left.
- A24. The keyboard keys of the Screen_Page (Q for the join QR code, C for `draw`, D for `numbers`, plus and minus for `marker-size`) are ignored while a text field has the key, while Ctrl, Alt or Meta is held, and, for Q and D, on key repeat.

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
- **Base_Marker_Side**: The Marker side at a Marker_Scale of 1: 6.8% of the shorter side of the Screen_Page window (10% with the projector option), rounded to a multiple of 6 device pixels.
- **Marker_Scale**: The factor, from 1 to 2.6, by which the `marker-size` Feature multiplies the Base_Marker_Side.
- **Marker_Size**: The side of one Marker: the Marker_Scale times the Base_Marker_Side, at most 22% of the window's shorter side. It is sent to the Phones in scene units.
- **Marker_Strip**: The strip along the four edges of the Screen_Page window that holds the Marker_Frame. It is as deep as one Marker and its two quiet zones (and 0.75 Marker sides more with Faint_Markers). The scene is fitted inside it.
- **Paper**: The colour of the Marker_Strip and of the Markers' light colour: the App's `screen.paper` (default `#ece6d8`).
- **App_Background**: The colour of the room between the Marker_Strip and the scene: the App's `screen.background` (default `#10141c`).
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
- **Screen_Number**: The number the Relay gives a screen of a Room. Each screen has its own Marker_Block, taken from its Screen_Number.
- **Screen_In_View**: The screen of a Room whose Markers the Lens_Page sees most of, or the one it saw last.
- **Join_Panel**: The panel of the Screen_Page with the join QR code.
- **Control_Look**: The colours, fonts, corner radius and shadow of the Tool_Column, the Button_Slot buttons and the Permission_Buttons, set by CSS custom properties (`--loupe-accent`, `--loupe-accent-fg`, `--loupe-button-bg`, `--loupe-button-fg`, `--loupe-button-border`, `--loupe-font`, `--loupe-label-font`, `--loupe-radius`, `--loupe-shadow`).
- **Short_Label**: The word under a tool's icon (the tool's `short`, else the first word of its label, at most 7 characters).
- **Tool_Swatch**: A colour a tool shows as a round dot in place of its icon.
- **Edge_Arrow**: The arrow the `wand` Feature draws at the scene's edge for a Wand_Pointer that lies outside the scene.
- **Wrist_Line**: The short line on a Wand_Pointer that turns with the roll of the player's wrist.
- **Pointer_Bridge**: The `wand` code that keeps the Wand_Pointer moving with the phone's rotation readings while the camera does not see the screen (`lib/core/features/wand/bridge.js`).
- **Phone_Language**: The language a Phone reads in, chosen on the Lens_Page by the `language` Feature.
- **Language_Picker**: The row of language buttons at the top of the Lens_Page.
- **Reader_Book**: The Screen_Page's record of the Phone_Language of every Phone in the Room.
- **Aim_Mode**: How the `aim` Feature's crosshair moves: `phone` (it stays at the view centre) or `arrows` (the player steers it with the Arrow_Pad).
- **Arrow_Pad**: The cross of four arrow buttons of the `aim` Feature.
- **Crosshair**: The ring, ticks and dot the `aim` Feature draws at the Aim_Point.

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
9. WHERE an App gives `screen.paper` or `screen.background`, THE Contract_Validator SHALL check that each is a non-empty string and SHALL return the pair as the normalized App's `look`, using `#ece6d8` for a missing `paper` and `#10141c` for a missing `background`; IF either is not a non-empty string, THEN THE Contract_Validator SHALL throw an error that names it.
10. WHERE an App gives `lens.onScreenChange`, THE Contract_Validator SHALL check that it is a function, and WHERE an App gives `lens.look`, THE Contract_Validator SHALL check that it is a plain object; the keys and values of `lens.look` are checked when the Lens_Page applies them (Requirement 27 criterion 4).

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
8. WHILE the Marker_Frame is shown, THE Screen_Page SHALL paint the whole window in Paper, paint the area inside the Marker_Strip in the App_Background, draw the App's scene fitted inside that area with its aspect ratio kept, and draw the Markers in their dark colour (black unless a Feature sets another) on the Marker_Strip, which lies outside the scene; WHILE the Marker_Frame is hidden, THE Screen_Page SHALL paint the whole window in the App_Background.
9. THE Screen_Page SHALL take the Marker_Size from its window: `round(shorter side × 0.068 × Marker_Scale / 6) × 6` device pixels (0.10 in place of 0.068 with the `projector` start option or URL parameter), kept between 36 pixels and the largest multiple of 6 that is at most 22% of the shorter side, and SHALL make the Marker_Strip as deep as one Marker plus its two quiet zones, plus 0.75 Marker sides while Faint_Markers are on.
10. THE Screen_Page SHALL give each Feature_Context the App's `look` (`{ paper, background }`), so that a Feature can derive colours from the App_Background.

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
8. THE `draw` Feature SHALL offer the App on the Screen_Page functions to list the Strokes, to clear the Board, to erase the Strokes of one Phone, and to be told of each finished Stroke with the Phone id, and SHALL offer the App on the Lens_Page functions to read and set the Stroke width and colour and to erase the Phone's own Strokes.
9. WHILE Tracking_Lost holds and the Frozen_View is off, THE `draw` Feature SHALL add no Stroke points.
10. WHEN the player presses the erase tool next to the draw tool, THE `draw` Feature SHALL end the open Stroke, ask the Host to erase every Stroke of that Phone, and THE Screen_Page SHALL remove those Strokes from the Board and tell every Phone which Phone's Strokes went.
11. WHEN the player presses the `C` key on the Screen_Page, THE `draw` Feature SHALL remove every Stroke from the Board and tell every Phone that the Board is cleared.
12. WHEN a Stroke has had no new point for 3 minutes (the `expireMs` option, in milliseconds; 0 keeps Strokes until erased), THE `draw` Feature SHALL remove the Stroke from the Board, counting the time on the Screen_Page's drawn frames so that a hidden page ages no Stroke.
13. WHEN the player presses the size tool, THE `draw` Feature SHALL step the Phone's Stroke width through thin, medium and thick (0.5, 1 and 2 times the medium width, the `sizes` option; an empty list hides the tool), show the step as the tool's Short_Label, and use the new width from the next Stroke on; the medium width is one 240th of the scene width, at least 2 scene units, unless the `width` option gives another.
14. WHEN the player presses the colour tool, THE `draw` Feature SHALL step the Phone's Stroke colour through the Phone_Colour and the `colors` palette (black, red, blue, green, yellow and white by default; an empty list hides the tool), send the chosen colour with each Stroke message, and show the colour as the tool's Tool_Swatch; THE Screen_Page SHALL draw a Stroke in the colour the Phone chose, and in the Phone_Colour when the Phone chose none.
15. THE `draw` Feature SHALL reject an option that is not a Stroke width within 0.5 to 500 scene units, a list of positive size steps, a list of `#rrggbb` colours, or an expiry of 0 or more, with an error that names the option.

### Requirement 10: Wand, wand gestures and Touchpad (`wand`)

**User Story:** As a player, I want a Wii-style pointer with my own colour and gestures, and a touchpad when my camera cannot see the screen, so that I can point and act from anywhere.

#### Acceptance Criteria

1. WHILE the wand is on and the Phone has a Wand_Pointer (from the camera's Homography, from the Pointer_Bridge or from the Touchpad), THE `wand` Feature SHALL send the Wand_Pointer to the Host at up to 30 messages per second, with where it comes from (`camera`, `gyro` or `pad`) and the roll of the wrist in whole degrees, and SHALL send a message without a pointer when the Phone has none.
2. WHEN the Screen_Page receives a Wand_Pointer position, THE `wand` Feature SHALL draw the Wand_Pointer of that Phone over the App's scene in the Phone's Phone_Colour, with a Trail of the positions of the last 500 ms.
3. THE `wand` Feature SHALL draw each Phone's Wand_Pointer in that Phone's Phone_Colour, and SHALL show the Phone its own Phone_Colour on the Lens_Page.
4. WHEN the Aim_Point moves faster than 1.5 scene widths per second for less than 250 ms and then slows, THE `wand` Feature SHALL report a Flick with its direction.
5. WHEN the phone turns more than 45 degrees about the camera's view axis within 400 ms, THE `wand` Feature SHALL report a Wand_Twist with its direction.
6. WHEN the phone's acceleration reverses direction at least 3 times within 1 second with a strength above 12 m/s², THE `wand` Feature SHALL report a Shake.
7. THE `wand` Feature SHALL deliver every Flick, Wand_Twist and Shake to the App on the Screen_Page with the Phone id and the Wand_Pointer position, and to the App on the Lens_Page.
8. WHILE the wand is on, WHEN the camera last gave the Wand_Pointer 1.2 seconds ago and the Phone has no Wand_Pointer since, or 3 seconds ago and only the Pointer_Bridge has carried the Wand_Pointer since, THE `wand` Feature SHALL turn the Touchpad on.
9. WHILE the Touchpad is on, THE `wand` Feature SHALL keep the Touchpad on when tracking returns, until the player turns the Touchpad off with the pad tool.
10. THE `wand` Feature SHALL add a wand tool and a pad tool through Tool_Slots, and the pad tool SHALL turn the Touchpad on and off by hand.
11. WHILE the Touchpad is on, THE `wand` Feature SHALL hold an input claim and move the Wand_Pointer by the relative finger movement with the gain of assumption A11, keeping the Wand_Pointer inside the scene.
12. WHEN the player taps the Touchpad, THE `wand` Feature SHALL deliver a tap at the Wand_Pointer position in Scene_Coordinates to the App's lens tap handler, marked with source `wand`.
13. IF motion readings are unavailable, THEN THE `wand` Feature SHALL detect Wand_Twist from the Homography, report Shake as unavailable in its Feature_Api, and show a message that shaking needs the motion sensor.
14. THE Core SHALL provide Flick, Wand_Twist and Shake detection, the Touchpad movement, the Edge_Arrow geometry and the Pointer_Bridge as pure functions of timed samples, runnable in Node.
15. WHILE the camera sees the screen, THE `wand` Feature SHALL calibrate the Pointer_Bridge with each Homography, the camera's focal length and principal point in CSS pixels, and the phone's orientation at that moment.
16. WHEN the camera does not see the screen and fresh rotation readings (not older than 500 ms) are available, THE Pointer_Bridge SHALL keep the Wand_Pointer at the scene point where the view centre's ray meets the screen's plane, taking the phone to turn about its camera (the last calibrated Homography turned by the rotation since the calibration), for up to 60 seconds after the camera last saw the screen; the Pointer_Bridge SHALL give no Wand_Pointer without a calibration, without fresh readings, after those 60 seconds, or when the phone points away from the screen's plane.
17. WHEN the Wand_Pointer's source switches between the camera and the Pointer_Bridge, THE `wand` Feature SHALL slide the Wand_Pointer to the new position over 0.3 seconds instead of jumping.
18. WHEN a Wand_Pointer lies outside the scene, THE Screen_Page SHALL draw an Edge_Arrow in that Phone's Phone_Colour at the scene's edge pointing to where the phone aims, and the Feature_Api's pointer list on the Screen_Page SHALL mark that pointer as outside.
19. THE `wand` Feature SHALL draw on the Screen_Page a Wrist_Line on each Wand_Pointer that is upright at a roll of 0 and turns with the roll the Phone reports, and a dashed ring while the Pointer_Bridge carries the Wand_Pointer, and SHALL draw on the Lens_Page a crosshair at the view centre, dashed while the Pointer_Bridge carries the Wand_Pointer.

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
10. THE `thumb` Feature SHALL take the options `holdingSide` (`left` or `right`, used when the phone has none stored) and `look` (Requirement 27 criterion 5), and SHALL show its side switch as a tool with an icon and the Holding_Side as its Short_Label.
11. THE `thumb` Feature SHALL report the Holding_Side to the Features started after it (`holdingSide()` in its Feature_Api), so that the `aim` Feature can place the Arrow_Pad opposite the shooting hand.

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
3. THE Screen_Page SHALL draw, for the current Marker_Size, a Marker at each of the four corners of its window and as many further Markers along each window edge, centred in the Marker_Strip and evenly spaced, as fit under the quiet-zone rule of criterion 8, up to 24 Markers in total, with every Marker id taken from the Screen_Page's Marker_Block of 24 ids and numbered clockwise from the top-left Marker.
4. WHILE at least one Phone is connected, WHEN a connected Phone has found no Markers for 2.5 seconds or reports a median Marker side below 18 Detection_Picture pixels, THE `marker-size` Feature SHALL multiply the Marker_Scale by 1.2, up to a Marker_Scale of 2.6.
5. WHEN every connected Phone tracks the screen and its latest report since the last change has a median Marker side above 30 Detection_Picture pixels, THE `marker-size` Feature SHALL divide the Marker_Scale by 1.12, down to a Marker_Scale of 1.
6. WHEN the `marker-size` Feature changes the Marker_Size, THE Screen_Page SHALL send the new Marker_Size to all Phones as a Retained_Message before drawing the new Marker_Size.
7. WHILE a Marker_Size change is in progress, THE `marker-size` Feature SHALL set, through the Marker layout hook, the Marker layout that fits the detected Markers, so that the Tracking_Error on Simulated_Camera frames stays within 1.0 pixel RMS on every frame of the change.
8. THE `marker-size` Feature SHALL keep, at every Marker_Scale from 1 to 2.6 and for every window size, every Marker with its quiet zone (one Marker cell, a sixth of the Marker side, around the Marker) inside the Marker_Strip, so that the quiet zones touch neither the scene nor lie outside the window, with no two quiet zones overlapping.
9. THE Core SHALL provide the Marker_Size decision as a pure function of the Marker_Reports and time, and the Marker layout as a pure function of the window size and the Marker_Size, both runnable in Node.
10. THE `marker-size` Feature SHALL change the Marker_Scale at most once every 1.5 seconds.
11. WHEN the Marker_Scale grows, THE Screen_Page SHALL draw a number of Markers smaller than or equal to the number drawn before the change.
12. WHEN the player presses the `+` or `=` key on the Screen_Page, THE `marker-size` Feature SHALL multiply the Marker_Scale by 1.2 up to 2.6, and WHEN the player presses the `-` or `−` key, THE `marker-size` Feature SHALL divide it by 1.12 down to 1; a step by hand SHALL count as a change, so that the automatic rule waits 1.5 seconds before it follows the Phones again and forgets the large Marker sides the Phones reported for the old size.
13. THE `marker-size` Feature SHALL ignore a Phone's report that is older than 5 seconds when it decides to grow or to shrink the Marker_Scale.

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
8. WHERE `faint-markers` is enabled, THE Screen_Page SHALL draw the Markers in the Feature's two colours (the App's given colours, or those of criterion 13) instead of black and white, with the dark colour as the Markers' ink and the light colour as the colour of the Marker_Strip, and SHALL make the Marker_Strip 0.75 Marker sides deeper than usual.
9. IF the two Faint_Markers colours have a Faint_Contrast below 32 gray levels, THEN THE `faint-markers` Feature SHALL reject the options with an error that names both colours and the measured Faint_Contrast.
10. WHEN the Detector, with the options the `faint-markers` Feature sets through the Detector options hook (which never lower `minContrast` below the Detector default of 15 gray levels or `minEdgeContrast` below its default of 8), processes plain Simulated_Camera frames of Faint_Markers with a Faint_Contrast of 32 gray levels, THE Detector SHALL find the Markers and keep the Tracking_Error within 1.0 pixel RMS.
11. THE Core SHALL provide Picture_Tracking (FAST Keypoints, BRIEF descriptors, matching and RANSAC), the Scene_Fingerprint computation, the splitting and joining of the Scene_Fingerprint into messages, and the luminance check as pure functions runnable in Node.
12. WHEN the Detector and the Homography_Solver, with the `faint-markers` Detector options, process Realistic_Camera frames (blur sigma 1.0 pixel, noise sigma 6 gray levels, vignette darkening the corners by 30%) of Faint_Markers with a Faint_Contrast of 32 gray levels and of 36 gray levels, THE Lens_Page SHALL find the Markers and keep the Tracking_Error within 1.5 pixels RMS.
13. WHERE `faint-markers` is enabled and the App gives no colours, THE `faint-markers` Feature SHALL take two colours with a Faint_Contrast of 36 gray levels from the App_Background: a background with a luma below 150 is the dark colour and the light colour is 36 levels above it on every channel, and a lighter background is the light colour and the dark colour is 36 levels below it; the default App_Background `#10141c` gives `#10141c` and `#343840`, which are also the colours used when the App_Background is a CSS colour that the Feature cannot read, such as a colour name.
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
2. WHEN the player taps a Showcase_Object that no Phone holds, or starts a one-finger drag on it, THE `showcase` Feature SHALL ask the Host to hold the Showcase_Object, and the Host SHALL grant the request to the first Phone that asks; a Phone SHALL hold at most one Showcase_Object.
3. WHEN the Host grants a hold, THE `showcase` Feature SHALL fly the Held_Object out of the screen in about 333 milliseconds to a point 600 scene units in front of the holding Phone's camera along the ray the player touched, and WHILE the Showcase_Object is a Held_Object, THE `showcase` Feature SHALL keep the Held_Object fixed in the holding Phone's camera frame, so that it moves and, unless the `tilt` option is false, turns with the Phone.
4. WHILE a Showcase_Object is a Held_Object, THE `showcase` Feature SHALL hold an input claim and scale the Held_Object with a two-finger pinch between 0.25 and 4 times its original size.
5. WHILE a Showcase_Object is a Held_Object, THE `showcase` Feature SHALL turn the Held_Object about the view axis with a two-finger twist, turn it about the view's vertical axis with a one-finger drag that starts away from the Held_Object (0.01 radians per CSS pixel), and move it with a one-finger drag that starts on the Held_Object, easing it after the finger (the distance left to cover shrinks by the factor e^(−14·t) after t seconds) so that it never jumps with a single touch event.
6. WHEN the player presses the drop button, THE `showcase` Feature SHALL leave the Held_Object as a Dropped_Object at its current Scene_Space position, rotation and scale.
7. WHEN a Showcase_Object becomes a Held_Object or a Dropped_Object, THE `showcase` Feature SHALL send the new state to all Phones as a Retained_Message, so that every Phone shows the Dropped_Object at the same Scene_Space place.
8. WHEN the player presses the return button for a Held_Object, THE `showcase` Feature SHALL fly the Showcase_Object back, in 500 milliseconds from where the Phone showed it, and put it at its resting position inside the screen; WHEN the player taps the Showcase_Object during that flight, THE `showcase` Feature SHALL pick it up from where it is.
9. WHEN the holding Phone leaves the Room, THE `showcase` Feature SHALL turn the Phone's Held_Object into a Dropped_Object at its last reported position.
10. THE `showcase` Feature SHALL tell the App on the Screen_Page which Showcase_Objects are held or dropped, so that the App can mark them in its scene.
11. THE Core SHALL provide the Held_Object and Dropped_Object transforms, the pick-out and flight transforms, the drag, pinch, twist and turn of a hold, the easing after the finger and the hold arbitration as pure functions runnable in Node.
12. THE `showcase` Feature SHALL take the options `drag`, `turn`, `pinch` and `tilt`, each true by default: with `drag` false a drag no longer pulls an object out or moves it (a tap still pulls it out), with `turn` false a one-finger drag away from the Held_Object no longer turns it, with `pinch` false two fingers no longer scale or twist it, and with `tilt` false the Held_Object keeps its orientation in the room while it follows the Phone; THE `showcase` Feature SHALL reject any other option or a value that is not a boolean with an error that names it.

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
12. WHEN the player presses the `D` key on the Screen_Page, THE `numbers` Feature SHALL open the Numbers_Panel if it is closed and close it if it is open, as the `#` button does.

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
11. THE Simulator SHALL offer a control that adds another simulated phone running the real Lens_Page in the same Room, up to three phones, each with its own Simulated_Camera and Sensor_Source, a selector that picks the phone the controls and the mouse drive, and a camera outline on the screen view in a colour per phone; the Simulator handle SHALL list the phones with the same calls as the first phone, and the frame filters (the Realistic_Camera) SHALL run on the frames of every phone, also of a phone added later.
12. THE Simulator SHALL offer pose presets for the selected phone: in front of the screen, close to a corner, at a steep angle and far away, and SHALL map the mouse on a phone to a touch (one finger), a pinch (Shift and drag), a twist (Alt and drag), a camera move (right drag) and a camera distance change (wheel).
13. THE Simulator SHALL offer gesture buttons (flick up, flick right, twist and shake) that move the selected phone fast for a moment so that its simulated motion sensors and its Lens_Page see the gesture as on a real phone.
14. THE Simulator SHALL offer a button that, while held, makes the selected phone's microphone hear breath noise of a fixed strength so that the `mic` Feature detects a Blow, with the same breath noise for the same seed, and SHALL pass on the browser's own microphone when the button is not held and the browser allows it, and silence when it does not.
15. THE Simulator SHALL offer a hand-shake control that makes the selected phone's view tremble a little and, when turned off, puts the view back, and a control that puts a hand in front of the screen in the selected phone's camera picture, with a slider for its position.
16. WHEN the Simulator stops, THE Simulator SHALL remove every simulated phone, every control and every listener, and close every microphone the simulated sensors opened.
17. THE Simulator SHALL offer a Landscape control that turns the selected phone on its side: the phone view becomes wide and its Simulated_Camera gives wide pictures (960 by 540 pixels instead of 540 by 960), and turning it off puts the phone upright again.

### Requirement 22: Feature tests

**User Story:** As an app author, I want example tests for every Feature that run with one command, so that I can test my own app's Features the same way.

Every criterion of this requirement is mandatory; no test described here is optional.

#### Acceptance Criteria

1. THE Node_Test_Suite SHALL test the Contract_Validator's `features` checks, the Feature_Registry and the reserved `loupe` prefix through `lib/index.js`.
2. THE Node_Test_Suite SHALL check that starting a page with an App loads exactly the Feature_Modules of the App's normalized `features` list, and that importing `lib/index.js` or a Test_App loads no Feature_Module and no Three_Module file.
3. THE Node_Test_Suite SHALL check every Feature_Hook of Requirements 3 to 7 with a Test_App and a test Feature under `tests/`, including the guard against a throwing Feature and the cleanup on stop().
4. THE Node_Test_Suite SHALL check through the real Server that Feature messages travel on their Feature_Channels, reach only their Feature, and are queued while the Lens_Page is Reconnecting, and that a Retained_Message removed by the Host is replayed to no Phone that joins afterwards.
5. THE Node_Test_Suite SHALL test the pure logic of every Feature through `loadFeatureLogic(name)` against the measurable bounds of Requirements 8 to 24.
6. THE Node_Test_Suite SHALL test the page behaviour of every Feature with its own small Test_App under `tests/apps/`, driven like a person through touches, tool presses and Room messages.
7. THE Node_Test_Suite SHALL check that the recorded SHA-256 values of the Three_Module files and the three.js licence file match the files, and that `package.json` still lists no dependencies.
8. THE Node_Test_Suite SHALL replace the microphone, motion sensors, the Torch and the camera media track with test doubles, and SHALL run with no sound and print nothing beyond the test report.
9. WHEN the Node_Test_Suite finishes, THE Node_Test_Suite SHALL leave no Server, socket, timer or sensor subscription running.
10. THE Browser_Test_Page SHALL check, with the Simulated_Camera and with each check in its Feature's own browser check file, that a drawn Stroke lands under the finger, that the layer stays glued at a Zoom_Factor of 6, that the Sharp_Copy is drawn over the screen area, that a 3D point at z = 0 lands on the 2D layer, and that the Touchpad turns on after the camera loses the screen and stays on until turned off.
11. THE Browser_Test_Page SHALL check that an App without a `features` list runs as before and loads no Feature_Module.
12. THE Node_Test_Suite SHALL use only public interfaces: the `lib/index.js` API, `loadFeatureLogic`, page handles, Room messages and what a person does on the page.
13. THE Test_Apps of `clock`, `class-mode`, `mic`, `marker-size`, `picture-tracking`, `thumb`, `showcase`, `language` and `aim` SHALL be usable by hand: each SHALL show large status text on the Screen_Page and on the Lens_Page about what its Feature is doing, and SHALL offer the buttons a check needs, so that a person can check the Feature on a real phone without a test.
14. THE page `tests/manual.html` SHALL link the Screen_Page of every Test_App with one link per Test_App, SHALL name every Feature that has a Test_App with a one-line instruction, and SHALL pass its `public` URL parameter on to each link so that the join QR code points at the tunnel; THE Node_Test_Suite SHALL check that every link leads to an App file that exists and passes the App_Contract, that no App is listed twice, and that the Server serves the page.
15. THE Node_Test_Suite SHALL check the texts the Test_Apps show through pure functions of the Feature's state, so that the wording the player reads is tested without a page.
16. THE Node_Test_Suite SHALL not depend on timing races: a test that checks behaviour over time SHALL drive the frame time by hand, SHALL wait for an event with a generous limit instead of a fixed short pause, and SHALL NOT count the timers of the whole process.

### Requirement 23: Language picker (`language`)

**User Story:** As a player, I want to pick the language I read in on my own phone, so that the App can show me its texts in my language while the people next to me read theirs.

#### Acceptance Criteria

1. THE `language` Feature SHALL add on the Lens_Page, at the top of the view, a Language_Picker with one button for each `[code, label]` pair of the `languages` option (EN, ES, PT and FR by default), each button at least 48 by 48 CSS pixels, with the Phone_Language marked, and SHALL deliver no touch on a button to the App's touch handlers.
2. WHEN the Lens_Page starts, THE `language` Feature SHALL choose the Phone_Language: the code kept in the phone's local storage when it is in the list, else the first browser language that is in the list, matched exactly or by its main part (`es-PE` picks `es`), else the first code of the list.
3. WHEN the player presses a language button or the App calls `setLanguage(code)`, THE `language` Feature SHALL change the Phone_Language, keep it in local storage under `loupe:language`, mark the new language in the Language_Picker, send it to the Host and call the App's change listeners; a change to the language already chosen SHALL do nothing, and a code that is not in the list SHALL throw an error.
4. THE `language` Feature on the Lens_Page SHALL send the Phone_Language to the Host on `loupe:language` as `{ lang: code }` when the Lens_Page starts, on every change, when the Lens_Page turns to another screen of the Room, and when the Host asks.
5. WHEN a Phone joins the Room, and for every Phone already in the Room when the Screen_Page starts the Feature, THE `language` Feature on the Screen_Page SHALL ask that Phone for its Phone_Language with `{ ask: true }`, so that a Screen_Page that came back hears every Phone.
6. THE `language` Feature on the Screen_Page SHALL keep a Reader_Book of the Phone_Language of every Phone, SHALL ignore a message whose code is not in the list, SHALL stop counting a Phone that leaves, and SHALL offer the App `languages()` (the languages being read now with the number of Phones that read each, most Phones first and ties in the order of the list), `phoneLanguage(phoneId)` (the code, or null for a Phone not known) and `onChange(fn)` (called whenever a count changes).
7. THE `language` Feature on the Lens_Page SHALL offer the App `language()`, `languages()`, `setLanguage(code)` and `onChange(fn)`, so that the App reads the Phone_Language in its lens setup and keeps its own texts.
8. WHERE the `picker` option is false, THE `language` Feature SHALL draw no Language_Picker, so that the App offers its own and calls `setLanguage`.
9. THE `language` Feature SHALL reject an option other than `languages` and `picker`, a `languages` list that is not 1 to 24 distinct `[code, label]` pairs with a language code such as `en` or `pt-BR` and a label of 1 to 12 characters, and a `picker` that is not a boolean, with an error that names the option.
10. WHEN local storage is blocked, THE `language` Feature SHALL keep the Phone_Language until the page closes and keep running.
11. THE Core SHALL provide the options check, the start language choice, the message checks and the Reader_Book as pure functions runnable in Node.

### Requirement 24: Crosshair and arrow buttons (`aim`)

**User Story:** As a player, I want a crosshair I can aim with the phone or steer with arrow buttons while the phone stays still, so that I can shoot or point at a precise place on the screen.

#### Acceptance Criteria

1. THE `aim` Feature on the Lens_Page SHALL draw a Crosshair (a ring, four ticks and a dot, with a dark outline under the colour of `--loupe-accent`, `#7cffb2` when the page sets none) at the Aim_Point and SHALL offer the App `aimPoint()`, the scene point under the Crosshair or null while the screen is not seen; THE `aim` Feature on the Screen_Page SHALL do nothing.
2. WHILE the Aim_Mode is `phone`, THE `aim` Feature SHALL keep the Crosshair at the view centre and give as Aim_Point the scene point under the view centre, which may lie outside the scene.
3. WHILE the Aim_Mode is `arrows`, THE `aim` Feature SHALL show the Arrow_Pad and keep the Crosshair at a point in Scene_Coordinates that the Arrow_Pad moves, so that the Crosshair stays on the same scene point when the phone moves a little.
4. WHEN the player presses the aim tool in the Tool_Column, THE `aim` Feature SHALL switch to the next Aim_Mode of the `modes` option, and WHEN it switches from `phone` to `arrows`, THE `aim` Feature SHALL start the Crosshair where the phone was aiming; WHERE `modes` holds one Aim_Mode, THE `aim` Feature SHALL add no tool.
5. THE `aim` Feature SHALL place the Arrow_Pad, a cross of four arrow buttons (up, down, left, right) of at least 48 by 48 CSS pixels (40 on a narrow or short view), in the bottom corner opposite the shooting hand of assumption A23, and SHALL hide it in the `phone` Aim_Mode.
6. WHILE any finger is on an arrow button, THE `aim` Feature SHALL count the arrow as held (also with several fingers on one button, with the finger kept by pointer capture), fill it with the Phone_Colour, and, when the phone can vibrate, vibrate for 8 milliseconds when the press starts; THE `aim` Feature SHALL deliver no touch on the Arrow_Pad to the App's touch handlers and open no context menu on a long press.
7. WHILE an arrow is held, THE `aim` Feature SHALL move the Crosshair on every frame at the `speed` option (0.22 of the scene width per second by default), speeding up from `speed` to 2.6 times `speed` over 600 milliseconds of holding, SHALL move along the diagonal at the same speed when two directions are held, SHALL count at most 0.1 seconds for one frame, and SHALL keep the Crosshair inside the scene.
8. WHILE the view centre has no scene point (no Homography is in use), THE `aim` Feature SHALL give a null Aim_Point and draw no Crosshair in either Aim_Mode.
9. THE `aim` Feature SHALL offer the App on the Lens_Page `mode()`, `setMode(mode)` (any Aim_Mode, also one the tool does not offer, and an error for a value that is no Aim_Mode), `onAim(fn)` (called with the Aim_Point or null and `{ mode }` when the Aim_Point changes, at most once per frame) and `shown()` (true when the last frame drew the Crosshair).
10. WHERE the `crosshair` option is false, THE `aim` Feature SHALL draw no Crosshair, so that the App draws its own at the Aim_Point.
11. THE `aim` Feature SHALL send no Room message and SHALL reject an option other than `mode`, `modes`, `speed` and `crosshair`, a `modes` list that is not a non-empty list of `phone` and `arrows` without repeats, a `mode` that is not one of `modes`, a `speed` that is not a positive number, and a `crosshair` that is not a boolean, with an error that names the option.
12. WHEN the `aim` Feature stops, THE `aim` Feature SHALL remove the Arrow_Pad, the tool and every listener.
13. THE Core SHALL provide the options check, the Aim_Modes, the arrow step and the clamp to the scene as pure functions runnable in Node.

### Requirement 25: Several screens in one Room

**User Story:** As an app author, I want up to three screens (for example a laptop, a TV and a projector) to show one Room, so that phones can look at whichever screen is in front of them.

#### Acceptance Criteria

1. WHEN a Screen_Page starts with a `room` start option or URL parameter that names a Room, THE Screen_Page SHALL join that Room as another screen, or create it when it does not exist, with its own Screen_Number and its own Marker_Block, and SHALL show a join QR code that leads to the same Room; a Screen_Page started without a Room SHALL create a new Room.
2. THE Relay SHALL hold at most 3 screens in a Room, each with its own Screen_Number (the lowest free number), its own Retained_Messages, its own grace period and the messages kept for it while it is gone.
3. IF a Screen_Page asks to join a Room that already has 3 screens, THEN THE Relay SHALL answer `room-full` and THE Screen_Page SHALL stop and show a message that names the Room and says that it has 3 screens; IF a plain host request names a Room whose first screen is connected, THEN THE Relay SHALL answer `host-conflict` as before.
4. WHEN a screen returns within its grace period, THE Relay SHALL give it its own Screen_Number back when the Screen_Page names it, replay its own Retained_Messages and deliver the messages kept for it; WHEN the grace period of a screen ends, THE Relay SHALL free its Screen_Number, tell the Phones which screens are left, and close the Room only with its last screen.
5. WHILE a Room has more than one screen, THE Relay SHALL tag each message from a screen to the Phones with `screen` (its Screen_Number), SHALL list every Screen_Number in the `screen` message (`screens`, the Room's first screen first), SHALL let a Phone's `up` message name the screen it is for (the Room's first screen when it names none), and SHALL keep a Phone's message for a screen that is gone, at most 200 per screen; a Room with one screen SHALL carry none of these fields.
6. WHEN a new screen joins a Room, THE Relay SHALL tell it about every Phone already in the Room, and tell the Phones about the new screen.
7. THE Lens_Page SHALL look for the Markers of every screen of the Room, SHALL follow the Screen_In_View (the screen of which it sees most Markers, the current one on a tie or when it sees none), and SHALL keep a Marker_Frame and a Phone_Colour for each screen.
8. WHEN the Lens_Page turns to another screen, THE Lens_Page SHALL start its smoothing filter and tracking hold afresh, drop the Marker layouts that a Feature set for the old screen, give the Features the new screen's Marker_Frame, tell the Features through `onScreenChange({ screen, previous })` (also once on joining, with `previous` null), call the App's `lens.onScreenChange({ screen, previous }, api)`, and send the messages of the App and of every Feature to the new screen.
9. WHILE a Room has several screens, THE Lens_Page SHALL give the App's `onMessage` handler the `screen` that sent each message in the message info; WHILE a Room has one screen, the message info SHALL carry no `screen`.
10. WHEN the player presses the `Q` key on the Screen_Page, THE Screen_Page SHALL show the Join_Panel if it is hidden and hide it if it is shown, and the page handle SHALL tell whether it is shown (`joinShown`).
11. THE Room_Client SHALL tell the page every Screen_Number of the Room (`screens`), offer `setTargetScreen(number)` for a Phone, and report the status `room-full`.

### Requirement 26: Members of the App's lens and screen `api`

**User Story:** As an app author, I want the page's own `api` to tell me where the screen is in the view, where the phone is and which colour it has, so that I can build my App without a Feature for those things.

#### Acceptance Criteria

1. THE Lens_Page SHALL give the App's lens `api` the function `tracking()`, true while a Homography is in use, so that the picture shown is glued to the screen in view.
2. THE Lens_Page SHALL give the App's lens `api` the functions `toScene(point)`, the scene point under a point of the view in CSS pixels, and `toCss(point)`, where a scene point appears in the view in CSS pixels, both through the Homography in use including the Zoom_Factor and the Frozen_View, and both null while no Homography is in use.
3. THE Lens_Page SHALL give the App's lens `api` the function `viewCenter()`, the scene point under the middle of the view, and SHALL return null while no Homography is in use or when the view centre's ray does not meet the screen's plane in front of the camera.
4. THE Lens_Page SHALL give the App's lens `api` the function `pose()`, which returns the Phone_Pose of the Homography in use as `{ distance, position, angle, R, f }` and null while no Homography is in use: `distance` is the camera's distance from the screen's plane in scene units, `position` the camera centre in Scene_Space, `angle` the angle in degrees between the view axis and the screen's normal, `R` the rotation quaternion and `f` the Focal_Length in Detection_Picture pixels, taken from the Simulated_Camera when it knows it and else from the default of Requirement 8 criterion 14; THE Lens_Page SHALL compute the pose once for each Homography with the same pure code as `layer3d`.
5. THE Lens_Page SHALL give the App's lens `api` the function `myColor()`, the Phone_Colour that the screen in view gave this Phone, and null until a screen gave one, and the functions `screenNumber()` (the Screen_Number of the screen in view, or null before the Room answered) and `screens()` (every Screen_Number of the Room, its first screen first).
6. THE Screen_Page SHALL give the App's screen `api` the function `phoneColor(phoneId)`, the Phone_Colour that this screen sent that Phone, and null for a Phone it does not know or that has left, and the function `screenNumber()`, this screen's Screen_Number, null until the Relay gave it.
7. THE Lens_Page and the Screen_Page SHALL give each Feature_Context the same functions, so that a Feature reads them as the App does.
8. WHILE a Room has several screens, `myColor()` and `phoneColor(phoneId)` SHALL follow the screen in view and the screen that sent the colour, so that each screen gives its own colour.

### Requirement 27: Look of the phone's controls

**User Story:** As an app author, I want the phone's tools and buttons to look like my App, so that the controls fit its style without code of my own.

#### Acceptance Criteria

1. THE Loupe_Library SHALL style the Tool_Column, the Button_Slot buttons, the screen buttons and the Permission_Buttons in `lib/ui/loupe.css`, reading the Control_Look custom properties with a default for each, so that a page or an App restyles them without editing `lib/ui/slots.js`.
2. THE Tool_Slot SHALL show a tool's icon as the text of the tool with the Short_Label under it, keep the full label as the tool's accessible name and title, show a tool without an icon as its label with no Short_Label, and show the on state through a style class that fills the tool with the accent colour, not through an inline colour.
3. WHERE a tool has a `color`, THE Tool_Slot SHALL use that colour as the tool's own accent, and WHERE a tool has a `swatch` (a CSS colour), THE Tool_Slot SHALL show that colour as a round dot with a white ring in place of the icon, and `update` SHALL change both.
4. THE Button_Slot SHALL show a button's label with its `icon` above it, SHALL fill a pressed button with the accent colour, SHALL give the Big_Button an accent ring, and, when the phone can vibrate, SHALL vibrate for 12 milliseconds on a press; a press on a phone that cannot vibrate SHALL work as before.
5. WHERE an App gives `lens.look`, an object with the keys `accent`, `accentText`, `background`, `text`, `border`, `font`, `labelFont`, `radius` and `shadow` (CSS strings), THE Lens_Page SHALL set the matching custom properties on the container of its controls when it starts; WHERE the `thumb` Feature gets a `look` option with the same keys, THE `thumb` Feature SHALL set them on the page root and take them away when it stops.
6. IF a look has a key that is not in the list or a value that is not a non-empty CSS string, THEN the code that applies it SHALL throw a TypeError that names the key, and `applyControlLook` SHALL return a function that puts the previous values back.
7. THE Lens_Page SHALL follow the visible area of the window (the visual viewport when the browser has one, else the window size), use the dynamic viewport height in CSS, keep the controls clear of the safe-area insets, and lay the controls out again when the visible area changes, so that the controls are not cut off by the browser's toolbar.
8. THE Language_Picker and the Arrow_Pad SHALL use the same Control_Look as the tools and buttons.
