# Requirements Document

## Introduction

Loupe is a template for apps where a phone becomes a magic lens over a big screen (laptop, TV, projector). The big screen shows one shared scene for everybody. Each phone pointed at the big screen sees its own layer, glued to the screen in perspective, and can act on that layer by touch.

This spec covers the five basic features of the template: the Screen_Page, the Lens_Page, the Relay (room server), the Simulator and the App_Contract. It also covers `npm start`, `npm test`, the template tests with their small test apps under `tests/`, and the "touch what you see" controls (tap, drag, pinch, twist).

Out of scope: aim with the phone (crosshair), thumb buttons, the laptop-style touchpad, and every capability listed under "capabilities to add later" in BRIEF.md (tracking by picture, sharp copy of the screen, wand, drawing board, microphone, motion sensors, 3D layer, UI components).

The code is plain JavaScript with ES modules, runs on Node 22 or later and in Chrome, and has no build step and no package dependencies. The one third-party file is a vendored copy of the ES module build of qrcode-generator (MIT), `lib/vendor/qrcode.mjs`, approved explicitly by the user; it is checked into the repository, imported directly by the Loupe_Library, and is not an npm dependency.

Developer scripts that generate checked-in files live in `tools/`, outside the Loupe_Library (approved by the user and listed in the steering structure).

Every test described in this document is a required deliverable. None of the tests is optional.

### Assumptions

The following points were not fixed by the user and are recorded as assumptions:

- A1. The Server listens on port 3000 by default; the `PORT` environment variable overrides the port.
- A2. The Screen_Page generates a random Room id and passes the Room id to phones in the join URL as `?room=<id>`.
- A3. The Screen_Page receives the Tunnel_URL as the URL parameter `?public=<https-url>`.
- A4. The App is selected by a URL parameter (for example `?app=<module-path>`) that points to an App module.
- A5. The App module default-exports one object with `id` (string, used as the Channel), `screen` (setup and draw of the shared scene, plus a handler for phone messages), `lens` (setup and draw of the per-phone layer, plus touch handlers in Scene_Coordinates), and optional metadata.
- A6. Scene_Coordinates use a fixed logical size declared by the App, with a default of 1920x1080.
- A7. The Relay gives each Host a Screen_Number when the Host joins: the lowest non-negative integer not held by any Live_Host on that Server. The Screen_Number selects the Host's Marker_Block as block index `Screen_Number mod Block_Count`. The Relay sends the Screen_Number to the Host and to every Phone of the Room as library-level room metadata, never as App data. This replaces the earlier random choice of the Marker_Block. Distinct Marker_Blocks are guaranteed for up to Block_Count Live_Hosts at once.
- A8. When Tracking_Lost holds, the Lens_Page shows a "point at the screen" hint, draws no layer and sends no touch events.
- A9. Gestures are reported to the App as events in Scene_Coordinates.
- A10. The Simulated_Camera renders the screen scene with Markers through a chosen perspective, can partly occlude the view, and feeds the real Detector; Node tests use the same simulated frames.
- A11. Room messages are JSON text with a size limit of 64 KB; larger messages are rejected. A phone leaving the Room is announced to the Host.
- A12. The join QR code is produced by the QR_Module: the ES module build `qrcode.mjs` of qrcode-generator (MIT), taken unmodified from upstream `js/dist/qrcode.mjs` at the newest release tag that ships it, stored as `lib/vendor/qrcode.mjs` with the licence file `lib/vendor/qrcode.LICENSE` from the same tag. The Loupe_Library imports it directly with `import`. The Screen_Page uses error correction level M and lets the QR_Module pick the QR version (type number 0).
- A13. `npm start` runs `node server.mjs`; `npm test` runs `node --test` over `tests/`.
- A14. The Grace_Period is 30 seconds.
- A15. The Reconnect_Backoff waits 500 ms before the first reconnect attempt, doubles the wait after each failed attempt, caps the wait at 8 seconds, and keeps trying until the page is closed.
- A16. When a Phone joins, the Relay gives it a phone id and a Resume_Token. When the Phone connection closes, the Relay reserves the phone id for a Phone_Grace_Period of 30 seconds (the same length as the Grace_Period). A Phone that rejoins within its Phone_Grace_Period with a valid Resume_Token gets the same phone id back, and the Host is told nothing. The Host gets a leave announcement only when the Phone_Grace_Period expires. A Phone that rejoins after its Phone_Grace_Period, or with an unknown token, gets a new phone id and the Host gets a normal join announcement. Apps therefore keep their per-phone state across a short drop.
- A19. Block_Count is at least 5 (at least 120 codes, 24 Markers per Marker_Frame); the user accepted five screens per Server. The checked-in dictionary has 197 codes (seed 26), so Block_Count is 8: up to eight Live_Hosts per Server get distinct Marker_Blocks, and a ninth shares a Marker_Block with an earlier one. This is accepted behaviour.
- A17. The Marker_Dictionary is generated once by a greedy search over all 65,536 4x4 bit codes, visited in an order shuffled by a pseudo-random generator with a fixed seed. The resulting table is checked into the Loupe_Library as a fixed list; the Loupe_Library never regenerates the table at run time.
- A18. A client detects a dropped link through the WebSocket close or error event.

## Glossary

- **Loupe_Library**: The reusable library under `lib/`, imported by Apps only through `lib/index.js`.
- **Core**: The part of the Loupe_Library under `lib/core/` that holds pure logic (math, detection, contract, protocol) and runs in Node without browser globals.
- **Server**: The Node program `server.mjs` that serves static files over plain HTTP and hosts the Relay.
- **Relay**: The app-agnostic WebSocket room relay inside the Server, implemented by hand on `node:http` following RFC 6455.
- **Room**: A named group of WebSocket connections on the Relay made of one Host and zero or more Phones.
- **Room_Id**: The random identifier of a Room generated by the Screen_Page.
- **Host**: The Screen_Page connection in a Room; the Host owns the App state.
- **Phone**: A Lens_Page connection in a Room.
- **Live_Host**: A Host that is connected, or whose connection has closed and whose Grace_Period has not yet expired.
- **Screen_Number**: The non-negative integer the Relay gives a Host when the Host joins, unique among Live_Hosts on the Server; library-level room metadata that selects the Host's Marker_Block.
- **Grace_Period**: The time after a Host connection closes during which the Relay keeps the Room, its Retained_Messages and the Host's Screen_Number for the Host to rejoin (see assumption A14).
- **Resume_Token**: A random secret the Relay gives a Phone with its phone id, valid only for that Room and phone id, that lets the Phone reclaim its phone id within its Phone_Grace_Period.
- **Phone_Grace_Period**: The time after a Phone connection closes during which the Relay keeps the Phone's phone id reserved for the Phone to resume (30 seconds, see assumption A16).
- **Host_Gone**: The Room state between the closing of the Host connection and either the Host rejoining or the end of the Grace_Period.
- **Reconnect_Backoff**: The schedule of waits between automatic reconnect attempts of a Screen_Page or Lens_Page (see assumption A15).
- **Reconnecting**: The state of a Screen_Page or Lens_Page whose own WebSocket link to the Relay has dropped and that is trying to reconnect.
- **Channel**: The name under which an App's messages travel in a Room; equal to the App's `id`.
- **Retained_Message**: A Room message marked as retained under a key; the Relay keeps the last Retained_Message per key and Room.
- **Message_Limit**: The maximum size of a Room message, 64 KB of JSON text.
- **Screen_Page**: The browser page shown on the big screen that draws the App's scene, the Markers and the join QR code, and acts as Host.
- **Lens_Page**: The browser page opened on a phone that reads the camera, runs the Detector, draws the App's layer glued to the screen and maps touches to Scene_Coordinates.
- **App**: One JavaScript module that provides the content of a Loupe experience (screen scene and per-phone layer) and follows the App_Contract.
- **App_Contract**: The fixed shape an App module must have (see assumption A5).
- **Contract_Validator**: The Core function that checks an App module against the App_Contract.
- **Test_App**: A minimal App under `tests/` used by the template tests, valid against the App_Contract.
- **Scene_Coordinates**: The fixed logical coordinate system of the App's scene, independent of display pixels (default 1920x1080).
- **Marker**: An ArUco-style coded square drawn by the Screen_Page: a black border around a 4x4 grid of bits.
- **Marker_Dictionary**: The fixed table of at least 120 Marker codes, generated once by a seeded greedy search and checked into the Loupe_Library (see assumption A17).
- **Marker_Distance_Rule**: The rule that any two codes of the Marker_Dictionary differ in at least 4 bits in every one of the four rotations, and that every code differs in at least 4 bits from each of its own other three rotations.
- **Marker_Id**: The unique number of a Marker code in the Marker_Dictionary.
- **Marker_Block**: The contiguous range of Marker_Ids used by one Screen_Page, as many ids as a Marker_Frame has Markers.
- **Block_Count**: The number of whole Marker_Blocks the Marker_Dictionary holds: the dictionary size divided by the number of Markers in a Marker_Frame, rounded down.
- **Marker_Frame**: The set of Markers drawn along the whole border of the Screen_Page scene.
- **Detector**: The Core code that finds Markers in a camera picture and reads their Marker_Ids and corner positions.
- **Homography**: The 3x3 projective transform that maps Scene_Coordinates to camera picture coordinates.
- **Homography_Solver**: The Core code that computes the Homography from matched Marker corners.
- **Tracking_Lost**: The Lens_Page state in which fewer Markers of the joined Screen_Page's Marker_Block are detected than the Homography_Solver needs.
- **Detection_Picture**: The reduced copy of a camera frame, about 540x960 pixels, that the Detector analyses.
- **Gesture_Recognizer**: The Loupe_Library code on the Lens_Page that turns touches into tap, drag, pinch and twist events in Scene_Coordinates.
- **QR_Module**: The vendored ES module build of qrcode-generator (MIT), `lib/vendor/qrcode.mjs` with its licence file next to it, imported directly by the Loupe_Library, that turns a text into a QR code.
- **Join_URL**: The URL encoded in the join QR code that opens the Lens_Page for a given Room.
- **Tunnel_URL**: The public HTTPS URL of a user-run tunnel (for example `cloudflared tunnel --url http://localhost:<port>`) that forwards to the Server.
- **Simulator**: The browser page that shows the Screen_Page and a Simulated_Camera phone side by side.
- **Simulated_Camera**: The code that renders the Screen_Page scene with Markers through a chosen perspective, with optional occlusion, and produces frames for the Detector.
- **Browser_Test_Page**: The page `tests/browser.html` that opens the real Screen_Page and Lens_Page with the Simulated_Camera, drives them like a person and reports pass or fail.
- **Node_Test_Suite**: The tests under `tests/` run by Node's built-in `node:test` runner through `npm test`.

## Requirements

### Requirement 1: Running the template

**User Story:** As an app author, I want to start everything with one command on my laptop, so that I can develop without accounts, keys or installs on the phone.

#### Acceptance Criteria

1. WHEN the author runs `npm start`, THE Server SHALL start listening for HTTP and WebSocket connections on port 3000.
2. WHERE the `PORT` environment variable is set, THE Server SHALL listen on the port given by the `PORT` environment variable.
3. WHEN the Server starts listening, THE Server SHALL print the local URL of the Screen_Page and the Simulator.
4. THE Loupe_Library SHALL run using only Node 22 built-in modules, browser APIs, its own source files and the QR_Module, with an empty dependency list in `package.json`.
5. THE Loupe_Library SHALL run from the source files as written, with no build step.

### Requirement 2: Static files

**User Story:** As a player, I want the pages to load from the laptop, so that nothing has to be installed on my phone.

#### Acceptance Criteria

1. WHEN the Server receives an HTTP GET request for a path of an existing file inside the project folder, THE Server SHALL respond with status 200, the file content and a Content-Type matching the file extension.
2. IF the Server receives an HTTP GET request for a path that does not match an existing file, THEN THE Server SHALL respond with status 404.
3. IF the Server receives a request whose resolved path lies outside the project folder, THEN THE Server SHALL respond with status 403 and serve no file content.
4. THE Server SHALL serve `.js` and `.mjs` files with the Content-Type `text/javascript`.

### Requirement 3: WebSocket protocol

**User Story:** As an app author, I want a WebSocket relay with no dependencies, so that the template stays free and installs nothing.

#### Acceptance Criteria

1. WHEN the Server receives an HTTP upgrade request with a valid `Sec-WebSocket-Key` header, THE Relay SHALL complete the RFC 6455 opening handshake with status 101 and the computed `Sec-WebSocket-Accept` value.
2. IF the Server receives an upgrade request without a valid `Sec-WebSocket-Key` header, THEN THE Relay SHALL respond with status 400 and close the connection.
3. WHEN the Relay receives a masked text frame from a client, THE Relay SHALL unmask the payload and decode the payload as UTF-8 text.
4. WHEN the Relay receives a fragmented message, THE Relay SHALL reassemble the fragments into one message before processing.
5. WHEN the Relay receives a ping frame, THE Relay SHALL answer with a pong frame carrying the same payload.
6. WHEN the Relay receives a close frame, THE Relay SHALL answer with a close frame and close the connection.
7. IF the Relay receives an unmasked frame from a client, THEN THE Relay SHALL close the connection with close code 1002.
8. THE Relay SHALL send text frames to clients unmasked, using the 7-bit, 16-bit or 64-bit payload length encoding that fits the payload size.
9. THE Relay SHALL send every connection a ping frame every 25 seconds, and SHALL close a connection that sent nothing since the previous ping.
10. IF a client resets its connection, including after a refused upgrade, THEN THE Server SHALL close that socket and keep running.

### Requirement 4: Rooms and roles

**User Story:** As a player, I want my phone to join the same room as the big screen, so that my actions reach the shared scene.

#### Acceptance Criteria

1. WHEN a Screen_Page connection asks to host a Room with a Room_Id, THE Relay SHALL register the connection as the Host of that Room.
2. IF a connection asks to host a Room that already has a connected Host, THEN THE Relay SHALL reject the request with an error message naming the Room_Id.
3. WHEN a Lens_Page connection asks to join a Room with a Room_Id and no valid Resume_Token, THE Relay SHALL register the connection as a Phone of that Room and send the Phone a unique phone id and a new Resume_Token.
4. WHEN a Phone joins a Room that has a Host with a new phone id, THE Relay SHALL send the Host a join announcement with the phone id.
5. WHEN a Phone sends a message to its Room, THE Relay SHALL deliver the message to the Host of that Room with the sender's phone id.
6. WHEN the Host sends a message addressed to one phone id, THE Relay SHALL deliver the message only to the Phone with that phone id.
7. WHEN the Host sends a message addressed to all Phones, THE Relay SHALL deliver the message to every Phone of the Room.
8. WHEN a Phone connection closes, THE Relay SHALL stop delivering messages to that Phone, reserve its phone id for the Phone_Grace_Period, and send the Host no announcement.
9. WHEN the Host connection closes, THE Relay SHALL put the Room in Host_Gone, start the Grace_Period and send every Phone of the Room a host-left announcement.
10. THE Relay SHALL keep messages of one Room separate from every other Room.
11. THE Relay SHALL forward message payloads without reading or changing App data, so that the Relay works for any App.
12. WHEN the Phone_Grace_Period of a phone id expires without the Phone resuming, THE Relay SHALL remove the Phone from the Room, invalidate its Resume_Token and send the Host a leave announcement with the phone id.
13. WHILE a phone id is reserved in its Phone_Grace_Period, THE Relay SHALL discard Host messages addressed to that phone id.

### Requirement 5: Channels

**User Story:** As an app author, I want my app's messages on their own channel, so that they never mix with another app's messages.

#### Acceptance Criteria

1. THE Loupe_Library SHALL tag every App message with the App's Channel.
2. WHEN the Loupe_Library receives a Room message whose Channel differs from the running App's Channel, THE Loupe_Library SHALL discard the message without passing the message to the App.

### Requirement 6: Retained messages

**User Story:** As a player who joins late, I want to see the current state at once, so that I do not wait for the next update.

#### Acceptance Criteria

1. WHEN the Host sends a message marked as Retained_Message under a key, THE Relay SHALL store that message as the last Retained_Message for that key in that Room.
2. WHEN the Host sends a new Retained_Message under a key that already has a stored Retained_Message, THE Relay SHALL replace the stored message with the new message.
3. WHEN a Phone joins or rejoins a Room, THE Relay SHALL send the Phone every stored Retained_Message of that Room before any other Room message.
4. WHILE a Room is in Host_Gone, THE Relay SHALL keep every stored Retained_Message of that Room.
5. WHEN the Grace_Period of a Room expires without the Host rejoining, THE Relay SHALL delete every stored Retained_Message of that Room.
6. WHEN the Host rejoins a Room within the Grace_Period, THE Relay SHALL send the Host every stored Retained_Message of that Room before any other Room message.

### Requirement 7: Message validation and limits

**User Story:** As a template maintainer, I want the relay to accept only small, well-formed messages, so that one bad client cannot disturb a room.

#### Acceptance Criteria

1. THE Relay SHALL accept Room messages encoded as JSON text.
2. IF the Relay receives a message larger than the Message_Limit, THEN THE Relay SHALL reject the message and send the sender an error message stating the Message_Limit.
3. IF the Relay receives a message that is not valid JSON or lacks a required protocol field, THEN THE Relay SHALL discard the message and send the sender an error message naming the problem.
4. IF a connection sends an App message before hosting or joining a Room, THEN THE Relay SHALL discard the message and send the sender an error message.
5. THE Core SHALL provide functions that build and parse every Room protocol message, used by the Relay, the Screen_Page and the Lens_Page.

### Requirement 8: Screen page scene

**User Story:** As an app author, I want the screen page to draw my shared scene, so that everybody in the room sees the same picture.

#### Acceptance Criteria

1. WHEN the Screen_Page opens with a valid App, THE Screen_Page SHALL call the App's screen setup once and then call the App's screen draw once per animation frame.
2. THE Screen_Page SHALL scale the App's Scene_Coordinates to fit the display while keeping the scene's aspect ratio.
3. WHEN the Screen_Page receives a message from a Phone on the App's Channel, THE Screen_Page SHALL pass the message and the phone id to the App's screen message handler.
4. WHEN a Phone joins or leaves the Room, THE Screen_Page SHALL notify the App's screen code with the phone id.
5. THE Screen_Page SHALL give the App's screen code functions to send a message to one Phone, to all Phones, and to all Phones as a Retained_Message under a key.

### Requirement 9: Marker frame

**User Story:** As a player, I want my phone to find the screen even when part of the screen is hidden, so that the lens keeps working while people move in front of it.

#### Acceptance Criteria

1. THE Screen_Page SHALL draw a Marker_Frame of Markers along all four sides of the scene area.
2. THE Screen_Page SHALL draw every Marker as a black border around a 4x4 bit grid on a white quiet zone.
3. THE Screen_Page SHALL give every Marker in the Marker_Frame a different Marker_Id taken from the Screen_Page's Marker_Block.
4. THE Core SHALL provide the position of every Marker corner of the Marker_Frame in Scene_Coordinates.
5. WHEN the Screen_Page receives its Screen_Number from the Relay, THE Screen_Page SHALL draw the Marker_Frame with the Marker_Block at block index `Screen_Number mod Block_Count`.
6. THE Screen_Page SHALL keep the Marker_Frame drawn above the App's scene so that the App cannot cover the Markers.

### Requirement 10: Marker dictionary

**User Story:** As a template maintainer, I want marker codes that are hard to confuse, so that a misread marker does not produce a wrong homography.

#### Acceptance Criteria

1. THE Core SHALL define the Marker_Dictionary as a fixed table of 4x4 bit codes checked into the Loupe_Library.
2. THE Marker_Dictionary SHALL contain at least 120 codes.
3. THE Marker_Dictionary SHALL contain only codes in which any two codes, compared in each of the four rotations, differ in at least 4 bits.
4. THE Marker_Dictionary SHALL contain only codes that differ in at least 4 bits from each of their own other three rotations.
5. THE repository SHALL include, as `tools/generate-dictionary.mjs` outside the Loupe_Library, the generator script that produced the Marker_Dictionary by a greedy search with a fixed seed.
6. WHEN the generator script runs with the fixed seed, THE generator script SHALL produce a table identical to the checked-in Marker_Dictionary.
7. THE Marker_Dictionary SHALL hold at least five whole Marker_Blocks of a full Marker_Frame (Block_Count of at least 5).
8. WHEN the Detector reads a 4x4 bit grid that matches a dictionary code in one rotation, THE Detector SHALL report that code's Marker_Id and the rotation.
9. IF the Detector reads a 4x4 bit grid that matches no dictionary code in any rotation, THEN THE Detector SHALL discard the candidate.

### Requirement 11: Join QR code and tunnel URL

**User Story:** As a player, I want to scan a QR code to join, so that my phone opens the lens page over HTTPS without typing anything.

#### Acceptance Criteria

1. THE Screen_Page SHALL show a QR code that encodes the Join_URL.
2. THE Screen_Page SHALL include the Room_Id and the App selection in the Join_URL.
3. WHERE the Screen_Page URL has a `public` parameter with an HTTPS URL, THE Screen_Page SHALL build the Join_URL on that Tunnel_URL.
4. WHERE the Screen_Page URL has no `public` parameter, THE Screen_Page SHALL build the Join_URL on the Screen_Page's own origin.
5. IF the `public` parameter is present and is not a valid HTTPS URL, THEN THE Screen_Page SHALL show an error message naming the parameter value and build the Join_URL on the Screen_Page's own origin.
6. THE Server SHALL serve the Screen_Page and the Lens_Page over plain HTTP.
7. THE Screen_Page SHALL show the Join_URL as text next to the QR code.

### Requirement 12: QR module

**User Story:** As a template maintainer, I want a small, proven QR generator vendored into the repository, so that the join code works without an npm dependency or a hand-written encoder.

#### Acceptance Criteria

1. THE Loupe_Library SHALL contain the QR_Module as the unmodified ES module build of qrcode-generator, `lib/vendor/qrcode.mjs`, and SHALL import it with an `import` statement (no `<script>` tag, no global, no `node:vm` loading).
2. THE Loupe_Library SHALL keep the MIT licence file of qrcode-generator in `lib/vendor/` next to the QR_Module.
3. THE `package.json` file SHALL list no dependencies and no devDependencies.
4. WHEN the Screen_Page builds the join QR code, THE Screen_Page SHALL pass the Join_URL to the QR_Module as the text to encode.
5. WHEN the QR_Module returns the QR code for the Join_URL, THE Screen_Page SHALL render the QR code on the Screen_Page.
6. IF the QR_Module throws an error for the Join_URL, THEN THE Screen_Page SHALL show the Join_URL as text with an error message stating that the QR code could not be built.

### Requirement 13: Camera and detection on the lens page

**User Story:** As a player, I want my phone camera to find the screen by itself, so that I only have to point my phone.

#### Acceptance Criteria

1. WHEN the Lens_Page opens in a secure context, THE Lens_Page SHALL request the rear camera.
2. IF the Lens_Page opens outside a secure context, THEN THE Lens_Page SHALL show a message explaining that the page needs HTTPS or localhost.
3. IF the camera permission is denied or no camera is available, THEN THE Lens_Page SHALL show a message naming the failure.
4. WHEN the Lens_Page receives a camera frame, THE Lens_Page SHALL keep that frame at full resolution for display and pass the Detector a Detection_Picture of about 540x960 pixels reduced from that same frame.
5. WHEN the Detector analyses a Detection_Picture, THE Detector SHALL return every found Marker with its Marker_Id and its four corner positions in camera picture coordinates.
6. THE Lens_Page SHALL use only Markers whose Marker_Ids belong to the Marker_Block of the joined Screen_Page.
7. THE Detector SHALL read a Marker whose median quiet-zone gray level exceeds the median border gray level by at least 15, using a local threshold window of about min(width, height) / 10 with an offset of about 7.
8. WHEN a Marker is too large for the local threshold window because the phone is close to the screen, THE Detector SHALL still find it, by a coarse pass on a picture reduced 4 times, and SHALL refine its corners on the full Detection_Picture. THE Detector SHALL run the coarse pass only when the fine pass found no Marker or only Markers whose side is at least 15% of the picture's shorter side, and SHALL reuse its working arrays between frames of the same size.
9. THE Lens_Page SHALL analyse each camera frame once, using requestVideoFrameCallback where the browser provides it.

### Requirement 14: Homography

**User Story:** As a player, I want my layer to line up with the screen in perspective, so that it looks glued to the screen.

#### Acceptance Criteria

1. WHEN the Homography_Solver receives at least four point pairs from Scene_Coordinates to camera picture coordinates, THE Homography_Solver SHALL return the Homography that best fits the pairs in the least-squares sense.
2. WHEN the Lens_Page detects at least one Marker of the joined Marker_Block, THE Lens_Page SHALL compute the Homography from the detected Marker corners and their known Scene_Coordinates.
3. IF the point pairs are degenerate (for example all on one line), THEN THE Homography_Solver SHALL report that no Homography was found.
4. THE Core SHALL provide functions to map a point through a Homography and through the inverse of a Homography.
5. WHEN the Homography_Solver receives exact point pairs generated from a known Homography, THE Homography_Solver SHALL return a Homography that maps every input point to within 0.5 pixels of its pair.
6. WHEN the Detector and the Homography_Solver process a Simulated_Camera frame rendered through a known Homography, with or without partial occlusion, THE Homography_Solver SHALL return a Homography that maps the scene corners of the Marker_Frame to within 1.0 pixel RMS of their rendered positions in the Detection_Picture.
7. WHEN the Lens_Page computes the Homography from detected Markers, THE Lens_Page SHALL drop the Marker with the worst fit while its reprojection error is over max(2.5 px, 6% of its side length), at most 3 times and keeping at least one Marker, and SHALL then refine the Homography with a Gauss-Newton step on the reprojection error.

### Requirement 15: Layer drawing

**User Story:** As an app author, I want to draw my per-phone layer in scene coordinates, so that the library takes care of perspective.

#### Acceptance Criteria

1. WHEN the Lens_Page opens with a valid App, THE Lens_Page SHALL call the App's lens setup once.
2. WHILE a Homography is available, THE Lens_Page SHALL draw the camera frame and then call the App's lens draw with a drawing context transformed so that Scene_Coordinates land on the screen in the camera picture.
3. THE Lens_Page SHALL draw the App's layer over the same camera frame that the Detector analysed to compute the Homography in use.
4. WHEN the Lens_Page receives a message from the Host on the App's Channel, THE Lens_Page SHALL pass the message to the App's lens message handler.
5. THE Lens_Page SHALL give the App's lens code a function to send a message to the Host.
6. THE Lens_Page SHALL draw the full-resolution camera frame and map the Homography from Detection_Picture coordinates to that frame by the ratio of their sizes.
7. WHILE tracking holds, THE Lens_Page SHALL smooth the Homography with a One-Euro filter on the screen positions seen by 4 fixed points of the camera image (at 25% and 75% of its width and height), so that detection jitter on a still phone is reduced and the lag on a steadily moving phone stays within 2 Detection_Picture pixels, also when the screen's corners are outside the picture.
8. WHILE the last Homography is held through a short loss, THE Lens_Page SHALL keep the filter, and SHALL restart it at the next detected position once the last good fit is older than 250 ms.
9. THE Lens_Page SHALL draw the layer with an adaptive mesh that splits a cell in four while its perspective error is over 0.4 CSS pixels, up to 3 times, skips cells whose image is outside the view, and draws no triangle with a point behind the camera.
10. THE Lens_Page SHALL draw the App's layer for the scene region in view, at a resolution of at least one layer pixel per device pixel where the 2048-pixel limit allows, so that the layer stays sharp up close.
11. THE Lens_Page SHALL draw each mesh triangle from only the part of the layer canvas it covers.

### Requirement 16: Lens performance

**User Story:** As a player, I want the layer to follow the screen smoothly, so that the lens feels like a real loupe.

#### Acceptance Criteria

1. WHILE the camera delivers at least 30 frames per second on a mid-range Android phone with Chrome, THE Lens_Page SHALL update the drawn picture at least 30 times per second.
2. WHILE detection takes longer than one camera frame, THE Lens_Page SHALL keep showing the last analysed camera frame together with the layer drawn for that same frame.

### Requirement 17: Lost tracking

**User Story:** As a player, I want to know when my phone has lost the screen, so that I can point it back.

#### Acceptance Criteria

1. WHILE Tracking_Lost holds, THE Lens_Page SHALL show the live camera picture with a "point at the screen" hint.
2. WHILE Tracking_Lost holds, THE Lens_Page SHALL skip the App's lens draw.
3. WHILE Tracking_Lost holds, THE Gesture_Recognizer SHALL deliver no touch events to the App.
4. WHEN the Lens_Page leaves Tracking_Lost, THE Lens_Page SHALL hide the hint and resume calling the App's lens draw.
5. WHEN a frame finds no Markers less than 600 ms after the last frame that did, THE Lens_Page SHALL keep using the last Homography and keep the current gesture alive, and SHALL enter Tracking_Lost only after 600 ms without Markers.

### Requirement 18: Touch what you see

**User Story:** As a player, I want to touch things where I see them on my phone, so that acting on the screen feels direct.

#### Acceptance Criteria

1. WHEN a touch point lands on the Lens_Page while a Homography is available, THE Gesture_Recognizer SHALL map the touch point to Scene_Coordinates through the inverse Homography.
2. WHEN one finger touches and lifts within 300 ms and moves less than 10 CSS pixels, THE Gesture_Recognizer SHALL deliver a tap event with the position in Scene_Coordinates.
3. WHEN one finger moves 10 CSS pixels or more while touching, THE Gesture_Recognizer SHALL deliver drag start, drag move and drag end events with positions in Scene_Coordinates.
4. WHEN two fingers touch and the distance between the two fingers changes, THE Gesture_Recognizer SHALL deliver pinch events with the scale factor relative to the start and the centre point in Scene_Coordinates.
5. WHEN two fingers touch and the angle of the line between the two fingers changes, THE Gesture_Recognizer SHALL deliver twist events with the rotation in radians relative to the start and the centre point in Scene_Coordinates.
6. IF a touch point maps outside the scene area, THEN THE Gesture_Recognizer SHALL deliver the event with the out-of-scene Scene_Coordinates and a flag stating that the point is outside the scene.
7. THE Core SHALL provide the gesture logic as a function of touch point sequences and a Homography, runnable in Node.

### Requirement 19: Telling screens apart

**User Story:** As a player in a room with two big screens, I want my phone to follow only the screen I joined, so that my layer never jumps to the other screen.

#### Acceptance Criteria

1. WHEN the Lens_Page has derived the Marker_Block of the joined Screen_Page, THE Lens_Page SHALL track only Markers inside that Marker_Block.
2. WHILE the Lens_Page has not yet received the Screen_Number of its Room, THE Lens_Page SHALL stay in Tracking_Lost.
3. WHEN two Screen_Pages start in the same Server, THE Relay SHALL give the two Screen_Pages separate Rooms and different Screen_Numbers.
4. WHILE the number of Live_Hosts on the Server is at most Block_Count, THE Relay SHALL give every Live_Host a Screen_Number that selects a Marker_Block different from the Marker_Block of every other Live_Host.
5. WHEN the Lens_Page receives the Screen_Number of its Room from the Relay, THE Lens_Page SHALL derive the Marker_Block at block index `Screen_Number mod Block_Count`.
6. WHILE more than Block_Count Live_Hosts are on the Server, THE Relay SHALL keep assigning Screen_Numbers by Requirement 27.1, so that a Live_Host beyond Block_Count shares a Marker_Block with an earlier one (accepted behaviour, assumption A19).

### Requirement 20: App contract

**User Story:** As an app author, I want a fixed, checked shape for my app, so that mistakes show up at once with a clear message.

#### Acceptance Criteria

1. THE Loupe_Library SHALL define the App_Contract as one default-exported object with `id`, `screen` and `lens` properties and optional metadata.
2. THE Contract_Validator SHALL require `id` to be a non-empty string usable as a Channel name and different from the reserved library Channel `loupe`.
3. THE Contract_Validator SHALL require `screen` to provide setup and draw functions and allow an optional phone message handler and optional join and leave handlers.
4. THE Contract_Validator SHALL require `lens` to provide setup and draw functions and allow optional touch handlers (tap, drag, pinch, twist) and an optional host message handler.
5. THE Contract_Validator SHALL accept an optional scene size of positive width and height, defaulting to 1920x1080.
6. IF an App module fails the App_Contract, THEN THE Contract_Validator SHALL throw an error listing every failed property by name and the expected type.
7. IF an App module fails the App_Contract, THEN THE Screen_Page and THE Lens_Page SHALL show the Contract_Validator's error message and start no App code.
8. THE Contract_Validator SHALL run in Node with no browser globals.

### Requirement 21: Loading an app

**User Story:** As an app author, I want to pick my app with a URL parameter, so that one template runs many apps.

#### Acceptance Criteria

1. WHEN the Screen_Page or the Lens_Page opens with an App URL parameter, THE page SHALL import the App module at that path and validate the App module with the Contract_Validator.
2. IF the App URL parameter is missing or the App module fails to load, THEN THE page SHALL show an error message naming the App path.
3. THE Loupe_Library SHALL call App code only through the App_Contract functions, so that importing an App module starts no work in the browser.
4. THE Loupe_Library SHALL export everything an App uses from `lib/index.js`.

### Requirement 22: Simulator

**User Story:** As an app author, I want to try my app without a phone, so that I can develop and test on the laptop alone.

#### Acceptance Criteria

1. THE Simulator SHALL show the Screen_Page and a simulated phone side by side in one browser window.
2. THE Simulated_Camera SHALL render the Screen_Page scene, including the Marker_Frame, through a perspective chosen by the author (position, distance, tilt and rotation).
3. THE Simulator SHALL let the author change the perspective with the mouse while the Simulator runs.
4. WHERE occlusion is turned on, THE Simulated_Camera SHALL cover a part of the rendered view chosen by the author.
5. THE Simulator SHALL run the real Lens_Page code with the Simulated_Camera frames in place of a camera.
6. THE Simulator SHALL turn mouse input on the simulated phone into touch input for the Gesture_Recognizer, with a modifier key for two-finger pinch and twist.
7. THE Simulated_Camera SHALL provide a frame generator that runs in Node and produces frames from a scene picture, a Homography and an optional occlusion area.

### Requirement 23: Privacy and sound

**User Story:** As a player, I want my camera picture to stay on my phone and the app to stay quiet until I choose, so that I can play without worry.

#### Acceptance Criteria

1. THE Lens_Page SHALL keep camera frames on the phone and send only App messages and protocol messages to the Relay.
2. THE Relay SHALL carry only messages within the Message_Limit.
3. THE Loupe_Library SHALL start every page with sound turned off.

### Requirement 24: Node tests

**User Story:** As an app author, I want example tests that run with one command, so that I can test my own app the same way.

Every criterion of this requirement is mandatory; no test described here is optional.

#### Acceptance Criteria

1. WHEN the author runs `npm test`, THE Node_Test_Suite SHALL run every test under `tests/` with the `node:test` runner and exit with code 0 when all tests pass.
2. THE Node_Test_Suite SHALL test the Core through the public API of `lib/index.js`: Marker_Dictionary, Detector, Homography_Solver, Contract_Validator, gesture logic and protocol functions.
3. THE Node_Test_Suite SHALL test the Relay by starting the real Server on a free port and exchanging Room messages over WebSocket connections.
4. THE Node_Test_Suite SHALL test the Detector and the Homography_Solver on frames from the Simulated_Camera, including frames with partial occlusion, against the 1.0 pixel RMS bound of Requirement 14.6.
5. THE Node_Test_Suite SHALL use only Test_Apps under `tests/` that pass the Contract_Validator.
6. THE Node_Test_Suite SHALL run with no sound and print nothing beyond the test report.
7. THE Node_Test_Suite SHALL use only public interfaces: the `lib/index.js` API, Room messages and HTTP responses.
8. WHEN the Node_Test_Suite finishes, THE Node_Test_Suite SHALL leave no Server, socket or timer running.
9. THE Node_Test_Suite SHALL check the Marker_Distance_Rule over every pair of codes and every code's own rotations in the whole checked-in Marker_Dictionary, and SHALL check that the Marker_Dictionary holds at least 120 codes.
10. THE Node_Test_Suite SHALL check that the generator script with the fixed seed reproduces the checked-in Marker_Dictionary.
11. THE Node_Test_Suite SHALL check that the Join_URL passed to the QR_Module contains the Room_Id, the App selection and the expected origin (Tunnel_URL or own origin), and that a QR code is rendered for the Join_URL.
12. THE Node_Test_Suite SHALL check that `package.json` lists no dependencies and that the QR_Module and its licence file exist in `lib/vendor/`.
13. THE Node_Test_Suite SHALL check that the Relay gives Live_Hosts unique Screen_Numbers, reuses a Screen_Number only after the Host has left and the Grace_Period has expired, and sends the Screen_Number to the Phones of the Room.
14. THE Node_Test_Suite SHALL check automatic reconnect: a Host that rejoins within the Grace_Period keeps its Screen_Number and receives the Retained_Messages, a Phone that rejoins receives the Retained_Messages, Phones receive the host-left and host-back announcements, and the Reconnect_Backoff waits follow assumption A15.
15. THE Node_Test_Suite SHALL let tests shorten the Grace_Period, the Phone_Grace_Period and the Reconnect_Backoff waits through a Server and client option, so that the reconnect tests finish within 10 seconds.
16. THE Node_Test_Suite SHALL check phone resume: a Phone that rejoins within its Phone_Grace_Period with its Resume_Token gets the same phone id and the Host receives neither a leave nor a join announcement; the Host receives a leave announcement when the Phone_Grace_Period expires; a Phone that rejoins after expiry or with an unknown Resume_Token gets a new phone id and the Host receives a join announcement.
17. THE Node_Test_Suite SHALL check that the QR_Module is imported as an ES module from `lib/vendor/qrcode.mjs` and that the recorded SHA-256 values of `lib/vendor/qrcode.mjs` and `lib/vendor/qrcode.LICENSE` match the files.
18. THE Node_Test_Suite SHALL check the tracking filter (jitter reduction on a still signal, lag within 2 pixels on a steady motion, restart after a gap) and the mapping of the Homography from the Detection_Picture to the full frame.
19. THE Node_Test_Suite SHALL check low-contrast and close-up detection, outlier rejection and refinement, the 600 ms hold with gestures, the adaptive mesh and layer region, smoothing on fixed image points, one analysis per camera frame, the server ping, and the phone message queue.

### Requirement 25: Browser test page

**User Story:** As an app author, I want to see the real pages tested like a person would use them, so that I trust the template end to end.

Every criterion of this requirement is mandatory; no check described here is optional.

#### Acceptance Criteria

1. WHEN the author opens `tests/browser.html` in Chrome from the running Server, THE Browser_Test_Page SHALL open the real Screen_Page and Lens_Page with a Test_App and the Simulated_Camera.
2. THE Browser_Test_Page SHALL drive the Lens_Page through synthetic touch input for tap, drag and pinch, and check the effect on the Test_App's screen state.
3. THE Browser_Test_Page SHALL check that a Phone joining late receives the Retained_Messages of the Room.
4. THE Browser_Test_Page SHALL check that the Lens_Page enters Tracking_Lost when the Simulated_Camera points away from the screen.
5. WHEN all checks finish, THE Browser_Test_Page SHALL show each check as pass or fail with a total count.
6. WHERE the Browser_Test_Page URL has the `auto` parameter, THE Browser_Test_Page SHALL run all checks at load without user input and with no sound.
7. THE Browser_Test_Page SHALL use no package dependencies or browser extensions.
8. THE Browser_Test_Page SHALL check that the Screen_Page renders a join QR code built from the Join_URL.
9. THE Browser_Test_Page SHALL check that, after the Screen_Page link is dropped, the Lens_Page shows the host-gone message, and that after the Screen_Page reconnects the Lens_Page hides the message and tracks the same Marker_Block again.
10. THE Browser_Test_Page SHALL check that, after the Lens_Page link is dropped and restored within the Phone_Grace_Period, the Lens_Page has the same phone id and the Test_App's per-phone state on the screen is kept.

### Requirement 26: Library structure

**User Story:** As an app author, I want one place to import from and a clear folder layout, so that I know where things are and my app stays content only.

#### Acceptance Criteria

1. THE Loupe_Library SHALL expose its public API only through `lib/index.js`.
2. THE Core SHALL contain only code that runs in Node without browser globals.
3. THE Loupe_Library SHALL place browser code in role folders under `lib/` (screen, lens, network, UI).
4. THE Loupe_Library SHALL handle camera, Homography, Room and input, so that an App contains only its screen scene and per-phone layer.
5. THE Loupe_Library SHALL place third-party code only in `lib/vendor/`, each vendored file with its licence file next to it.

### Requirement 27: Screen numbers

**User Story:** As a player in a room with several big screens, I want each screen to get its own marker block from the server, so that two screens never share markers by chance.

#### Acceptance Criteria

1. WHEN the Relay registers a new Host, THE Relay SHALL give the Host the lowest non-negative Screen_Number not held by any Live_Host on the Server.
2. WHEN the Relay registers a Host, THE Relay SHALL send the Host its Screen_Number.
3. WHEN a Phone joins or rejoins a Room, THE Relay SHALL send the Phone the Screen_Number of the Room's Host.
4. WHILE a Host is a Live_Host, THE Relay SHALL keep the Host's Screen_Number reserved for that Host.
5. WHEN the Grace_Period of a Host expires without the Host rejoining, THE Relay SHALL release the Host's Screen_Number for reuse.
6. THE Relay SHALL carry the Screen_Number in library protocol messages only, separate from App messages, and SHALL read no App data to assign the Screen_Number.

### Requirement 28: Automatic reconnect

**User Story:** As a player, I want the screen and my phone to recover by themselves when the network drops for a moment, so that the game continues without anybody rescanning or reloading.

#### Acceptance Criteria

1. WHEN the WebSocket link of the Screen_Page to the Relay drops, THE Screen_Page SHALL enter Reconnecting and retry the connection following the Reconnect_Backoff.
2. WHEN the WebSocket link of the Lens_Page to the Relay drops, THE Lens_Page SHALL enter Reconnecting and retry the connection following the Reconnect_Backoff.
3. WHEN a reconnect attempt of the Screen_Page succeeds, THE Screen_Page SHALL ask to host the same Room_Id as before the drop.
4. WHEN a reconnect attempt of the Lens_Page succeeds, THE Lens_Page SHALL ask to join the same Room_Id as a Phone, presenting its Resume_Token.
5. WHILE a Room is in Host_Gone, WHEN a connection asks to host that Room, THE Relay SHALL register the connection as the Host of that Room with the Screen_Number the Room's Host held before the drop.
6. WHEN the Host rejoins a Room within the Grace_Period, THE Relay SHALL end Host_Gone and send every Phone of the Room a host-back announcement.
7. WHEN the Grace_Period of a Room expires without the Host rejoining, THE Relay SHALL send every Phone of the Room a room-closed announcement and remove the Room.
8. WHILE the Lens_Page is in Reconnecting, THE Lens_Page SHALL show a "reconnecting" message and deliver no touch events to the App.
9. WHILE the Room of the Lens_Page is in Host_Gone, THE Lens_Page SHALL show a "screen disconnected, waiting" message and deliver no touch events to the App.
10. WHEN the Lens_Page receives a host-back announcement, THE Lens_Page SHALL hide the "screen disconnected, waiting" message and resume delivering touch events to the App.
11. WHEN the Lens_Page receives a room-closed announcement, THE Lens_Page SHALL stop reconnect attempts and show a message asking the player to scan the join QR code again.
12. WHILE the Screen_Page is in Reconnecting, THE Screen_Page SHALL keep drawing the App's scene and the Marker_Frame and show a "reconnecting" message.
13. WHEN a reconnect attempt succeeds, THE Screen_Page or Lens_Page SHALL reset the Reconnect_Backoff wait to its first value.
14. WHEN a reconnect of the Screen_Page or the Lens_Page completes, THE Loupe_Library SHALL pass every Retained_Message received on the App's Channel to the App's message handler.
15. IF the Relay rejects a reconnecting Screen_Page because another connection already hosts the Room, THEN THE Screen_Page SHALL stop reconnect attempts and show an error message naming the Room_Id.
16. WHEN a Phone asks to join a Room with a Resume_Token that is valid for that Room and whose phone id is in its Phone_Grace_Period, THE Relay SHALL give the Phone the same phone id, end the Phone_Grace_Period, keep the Resume_Token valid and send the Host no announcement.
17. IF a Phone asks to join with a Resume_Token that is unknown, expired or issued for another Room, THEN THE Relay SHALL treat the request as a new join by Requirement 4.3.
18. THE Relay SHALL create Resume_Tokens from a cryptographically secure random source and SHALL never write Resume_Tokens to its log.
19. THE Lens_Page SHALL keep its Resume_Token only in memory for the life of the page.
20. WHEN a Phone resumes within its Phone_Grace_Period, THE Lens_Page SHALL keep the App's lens state and SHALL NOT call the App's lens setup again.
21. WHILE the Lens_Page is Reconnecting or its Room is in Host_Gone, THE Loupe_Library SHALL queue messages the App sends to the Host (up to 200, oldest dropped first) and SHALL send them in order once the Host can receive them.
22. WHEN a Phone joins or resumes while its Room is in Host_Gone, THE Relay SHALL say so in the welcome message, so that the Phone keeps its queued messages until the host-back announcement.
23. THE Lens_Page SHALL decide on every touch event whether touches are allowed, so that a touch right after tracking resumes or the Host comes back is delivered.

### Requirement 29: Use from any framework

**User Story:** As an app author using React, Vue, Svelte, Next or plain pages, I want to mount the screen, the lens and the simulator in my own components and remove them again, so that Loupe fits into my site.

#### Acceptance Criteria

1. THE Loupe_Library SHALL provide startScreen, startLens and startSimulator that render into a given element and resolve to a handle with a stop() function.
2. WHEN stop() is called, THE Loupe_Library SHALL remove every element, listener, data attribute and style change it added, stop its animation loop, stop the camera it opened, and close its room link; a second stop() SHALL do nothing.
3. THE startScreen and startLens functions SHALL accept the App as an imported module or app object, as well as a module path.
4. THE startScreen and startLens functions SHALL accept the address of a Relay on another server, so that the relay can run apart from a serverless host.
5. THE startScreen function SHALL accept the public address and the path of the lens page used in the Join_URL.
6. WHEN a start function cannot start (invalid App, missing room, camera denied), THE Loupe_Library SHALL resolve to a handle with ok false and an error message, show the message in the element, and remove it on stop().
7. THE Screen_Page, the Lens_Page and the Simulator pages SHALL be built on the same functions.
8. THE Node_Test_Suite SHALL check mounting and stopping of the screen, the lens (with a frame source and with its own camera) and the simulator, the failure handles, the relay option and the join link options.
