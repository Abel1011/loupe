# Requirements Document

## Introduction

Inside the Body is a Loupe App for a class, in `apps/inside-the-body/`. The big screen shows an anatomy mannequin for everybody: the body's outline, labels in English, a legend of the layers and the languages being read. Each phone pointed at the screen sees inside the body, glued to the screen, five layers deep: muscles, blood vessels, organs, nerves and bones. The layer follows how close the phone is, or the player picks one on a rail of buttons on the edge of the phone's view. The player aims the crosshair at a part to see its name and taps it to read its card. Every phone text is in English, Spanish, Portuguese or French.

The App lists the Features `thumb`, `aim` (phone mode only), `language`, `zoom` and `numbers`. Its modules import only one another, and it is tested with `node:test`. Sound stays off.

Assumptions:

- A1. The scene is 1600 by 900 scene units, the body's midline is x 800 and the body is about 860 scene units tall (one Body_Height).
- A2. The phone's distance is `api.pose().distance`, in scene units, measured in Body_Heights.
- A3. The screen is shared by the class, so its labels are in English; each phone reads in its own language.
- A4. Real phones (camera, touch, glyphs, frame rate) are checked by hand in the Phone_Check (Requirement 9, task 7.2).

## Glossary

- **Inside_The_Body**: The Loupe App in `apps/inside-the-body/app.js`, with its own files `anatomy.js`, `logic.js` and `texts.js`.
- **App**: The JavaScript module that gives a Loupe experience its content (the screen scene and the per-phone layer) and follows the app contract, as in `loupe-core`.
- **Screen_Page**: The browser page on the big screen that draws the App's scene and hosts the room, as in `loupe-core`.
- **Lens_Page**: The browser page on a phone that tracks the screen, draws the App's layer glued to it and maps touches to Scene_Coordinates, as in `loupe-core`.
- **Simulator**: The browser page that shows the Screen_Page and simulated phones side by side, as in `loupe-core`.
- **Feature**: The optional Loupe capability that an App enables by name, as in `loupe-features`.
- **Feature_Api**: The object a Feature offers to the App as `api.features[<name>]`, as in `loupe-features`.
- **Scene_Coordinates**: The fixed logical coordinates of the App's scene, here 1600 by 900 units.
- **Phone_Pose**: The rotation and position of the phone camera in scene space, whose `distance` is in scene units.
- **Aim_Point**: The scene point under the centre of the Lens_Page view, as the `aim` Feature reports it.
- **Button_Slot**: The hook through which the App adds an action button with `api.buttonSlot`.
- **Holding_Side**: The side (left or right) of the hand that holds the phone, as the `thumb` Feature reports it; right by default.
- **Phone_Language**: The language a phone reads in, chosen on the Lens_Page through the `language` Feature.
- **Tracking_Error**: The distance in camera pixels between the screen's corners as the Lens_Page maps them and their true place, as the Simulator reports it.
- **Body_Height**: The unit of the phone's distance for choosing a Layer: 860 scene units, about the height of the drawn body.
- **Layer**: The set of Parts at one depth of the body: `muscles`, `vessels`, `organs`, `nerves` or `bones`, from the skin inwards (index 0 to 4).
- **Part**: The named piece of a Layer with one or more Shapes, a name and a one-line fact. There are 54.
- **Shape**: The small path program in Scene_Coordinates (move, line, cubic curve, ellipse, rounded rectangle, close), filled or drawn as a thick line of width `w`.
- **Paired_Part**: The Part drawn on one side of the body and mirrored across the midline to the other.
- **Depth**: The number from 0 (muscles) to 4 (bones) that the Lens_Page moves smoothly towards its target.
- **Shown_Layer**: The Layer the Lens_Page shows, aims at and taps on: the chosen Layer, or on Auto the Layer nearest the Depth.
- **Rail**: The column of six phone buttons Auto, Muscles, Blood, Organs, Nerves and Bones.
- **Card**: The panel beside an opened Part that shows its name and its fact.
- **View_Message**: The message `{ type: 'view', layer, part }` that a phone sends to the screen.
- **Screen_Record**: The Screen_Page's map from each phone in the room to the Layer and Part of its last valid View_Message.
- **Simulator_Check**: The run of Inside_The_Body in the Simulator through the loupe-sim MCP server tools.
- **Phone_Check**: The manual run of Inside_The_Body on a real Android phone in Chrome over the Screen_Page.

## Requirements

### Requirement 1: App contract and template rules

**User Story:** As an App author, I want the App to follow the template's rules, so that it runs on the Screen_Page, the Lens_Page and the Simulator like any other App.

#### Acceptance Criteria

1. THE Inside_The_Body module SHALL pass `validateApp` with the id `inside-the-body` and a scene of 1600 by 900 units.
2. THE Inside_The_Body module SHALL set `screen.background` to the scene's colour #07131a.
3. THE Inside_The_Body module SHALL list the Features `thumb`, `aim` with the options `{ mode: 'phone', modes: ['phone'] }`, `language`, `zoom` and `numbers`, in that order.
4. WHERE the `zoom` Feature is listed, THE Lens_Page SHALL offer the Freeze and Zoom tools, so that a player can lower the arm and look closer at a Part.
5. WHERE the `numbers` Feature is listed, THE Lens_Page SHALL offer the tracking numbers panel.
6. THE Inside_The_Body modules `app.js`, `anatomy.js`, `logic.js` and `texts.js` SHALL import only one another.
7. THE `app.test.js` file SHALL import only `lib/index.js`, the App's own files and the template's test helpers `tests/rng.js`, `tests/helpers.js` and `tests/fake-dom.js`.
8. WHEN a page imports the Inside_The_Body module, THE module SHALL start no work: no `window`, `document`, timers, sockets or sound at top level.
9. THE Inside_The_Body SHALL keep sound off.
10. THE Inside_The_Body SHALL keep the Screen_Record on the Screen_Page.
11. THE Lens_Page SHALL send the screen only View_Messages, each under 200 bytes of JSON and so well under the 64 KB message limit.
12. IF a Feature is unavailable, THEN THE Inside_The_Body SHALL keep drawing.
13. IF the canvas context makes no gradients or has no `roundRect`, THEN THE Inside_The_Body SHALL keep drawing with plain colours and plain rectangles.
14. THE Inside_The_Body code, names, comments and docs SHALL be in English.
15. THE Inside_The_Body SHALL be split into `app.js`, `anatomy.js`, `texts.js`, `logic.js`, `app.test.js` and a short `README.md`.

### Requirement 2: The mannequin on the screen

**User Story:** As a teacher, I want one anatomy mannequin on the big screen for the whole class, so that every phone has the same body to look into.

#### Acceptance Criteria

1. THE Screen_Page SHALL draw the body's outline (its skin) at the centre of the 1600 by 900 scene, with the muscles' outlines faintly showing through.
2. THE Screen_Page SHALL paint the background as a dark radial gradient, from #173843 at the centre to #050d12 at the edges, under a faint grid.
3. IF the canvas context makes no gradients, THEN THE Screen_Page SHALL paint the background in the scene's colour #07131a.
4. THE Screen_Page SHALL show, in English, the App's title, how to use it and the five Layers as a legend with their colours, from "far" (muscles) to "very close" (bones).
5. WHEN phones send View_Messages, THE Screen_Page SHALL show next to each Layer of the legend how many phones show that Layer.
6. WHEN a phone has opened a Part, THE Screen_Page SHALL mark that Part on the mannequin with a dot in the phone's colour.
7. WHILE phones read, THE Screen_Page SHALL list the languages being read from the `language` Feature's screen api, each named in its own language and followed by " ×n" when n phones (2 or more) read it.
8. IF no phone reads, THEN THE Screen_Page SHALL show a line asking to scan the QR code.
9. WHEN a phone leaves, THE Screen_Page SHALL remove that phone from the Screen_Record.

### Requirement 3: Five layers on the phone

**User Story:** As a student, I want to see inside the body through my phone, so that I can find what lies under the skin.

#### Acceptance Criteria

1. WHILE the Lens_Page tracks the screen, THE Lens_Page SHALL draw over the scene a dark X-ray film, the skin as a glowing outline and the Shown_Layer glued to the screen.
2. THE Inside_The_Body SHALL hold 12 muscles, 9 blood vessels, 15 organs, 5 nerves and 13 bones, each with its drawn Shapes.
3. THE Inside_The_Body SHALL draw each Paired_Part on one side of the body and mirror it across the midline to the other side.
4. THE Inside_The_Body SHALL shorten the arms so that the fingertips reach mid-thigh.
5. WHILE the muscles Layer is shown, THE Lens_Page SHALL draw each muscle with its fibres and white tendons.
6. WHILE the vessels Layer is shown, THE Lens_Page SHALL draw arteries in red and veins in blue, with the blood flowing away from the heart in the arteries and back in the veins, pulsing with the heartbeat, and the heart beating.
7. WHILE the organs Layer is shown, THE Lens_Page SHALL draw the organs in their colours, with the heart beating and the lungs breathing.
8. WHILE the nerves Layer is shown, THE Lens_Page SHALL draw the brain and the nerves glowing, with impulses travelling along them.
9. WHILE the bones Layer is shown, THE Lens_Page SHALL draw the bones with their marrow lines and the skull with its face.

### Requirement 4: The layer follows the distance

**User Story:** As a student, I want to go deeper by moving my phone closer, so that looking inside feels like a magic lens.

#### Acceptance Criteria

1. WHILE the Rail is on Auto, THE Lens_Page SHALL head for a Depth of (2.4 - d) / 0.35, clamped to 0 to 4, where d is the phone's distance in Body_Heights.
2. WHILE the Rail is on Auto and the phone is 2.4 Body_Heights or more from the screen, THE Lens_Page SHALL show the muscles.
3. WHILE the Rail is on Auto and the phone is 1 Body_Height or less from the screen, THE Lens_Page SHALL show the bones.
4. WHEN the phone moves closer, THE Lens_Page SHALL head for a Layer as deep as before or deeper.
5. WHILE the Depth moves, THE Lens_Page SHALL crossfade the two Layers around the Depth.
6. WHILE the Depth moves, THE Lens_Page SHALL move the Depth towards its target smoothly, without overshooting it.
7. WHILE no Phone_Pose is known, THE Lens_Page SHALL keep the Depth where it is.

### Requirement 5: The rail of layer buttons

**User Story:** As a student, I want to pick a layer by hand, so that I can stay on one layer at any distance.

#### Acceptance Criteria

1. THE Lens_Page SHALL show the Rail as a column of buttons on the edge away from the Holding_Side, each with its Layer's colour dot and its label.
2. WHILE Inside_The_Body runs in the Simulator, THE Lens_Page SHALL show the Rail as the same column.
3. IF the lens `api` has no `addElement` (a bare api in Node), THEN THE Lens_Page SHALL show the Rail as six Button_Slot buttons.
4. WHEN a Layer button is pressed, THE Lens_Page SHALL make that Layer the Shown_Layer at once, for aiming and tapping.
5. WHEN a Layer button is pressed, THE Lens_Page SHALL crossfade to that Layer.
6. WHILE a Layer button is chosen, THE Lens_Page SHALL keep that Layer at any distance.
7. WHEN Auto is pressed, THE Lens_Page SHALL let the distance choose the Layer again.
8. THE Rail SHALL mark the chosen button with a ring.
9. WHILE the Rail is on Auto, THE Rail SHALL mark the button of the Shown_Layer as filled.
10. WHEN a Rail button is pressed, THE Lens_Page SHALL close any open Card.
11. WHEN the Lens_Page stops, THE Lens_Page SHALL remove the Rail.

### Requirement 6: Aim to name a part

**User Story:** As a student, I want to see a part's name by pointing at it, so that I learn the body without touching the screen.

#### Acceptance Criteria

1. THE Lens_Page SHALL show a crosshair at the view's centre through the `aim` Feature in phone mode only.
2. THE Lens_Page SHALL use the Aim_Point of the `aim` Feature as the point it names.
3. IF the `aim` Feature is unavailable, THEN THE Lens_Page SHALL use `api.viewCenter()` as the Aim_Point.
4. WHEN the Aim_Point is on a Part of the Shown_Layer (within 4 scene units), THE Lens_Page SHALL highlight that Part.
5. WHEN the Aim_Point is on a Part of the Shown_Layer (within 4 scene units), THE Lens_Page SHALL show the Part's name above the crosshair in the Phone_Language.
6. WHEN several Parts of the Shown_Layer lie under a point, THE Inside_The_Body SHALL pick the one drawn last (in front).
7. WHEN one Part lies right under a point and another only reaches it within the tolerance, THE Inside_The_Body SHALL pick the Part right under the point, so that a thin line drawn over a Part (a rib over the sternum) leaves it reachable.
8. THE Lens_Page SHALL draw its texts at a size that stays about the same in phone pixels at any distance.

### Requirement 7: Tap to read a card

**User Story:** As a student, I want to tap a part and read about it, so that I learn what it does.

#### Acceptance Criteria

1. WHEN a tap lands on a Part of the Shown_Layer (within 6 scene units, in Scene_Coordinates from `lens.onTap`), THE Lens_Page SHALL open that Part's Card beside it, with its name and its one-line fact in the Phone_Language, in the Layer's colour.
2. WHEN the open Part is tapped again, THE Lens_Page SHALL close the Card.
3. WHEN a tap lands on no Part, THE Lens_Page SHALL close the Card.
4. WHEN the Shown_Layer changes and no longer holds the open Part, THE Lens_Page SHALL close the Card.
5. WHILE no Card is open, THE Lens_Page SHALL show a two-line hint under the crosshair: move closer to go deeper, tap a part to read about it.
6. WHEN the Shown_Layer or the open Part changes, THE Lens_Page SHALL send one View_Message to the screen.
7. WHILE the Shown_Layer and the open Part stay the same, THE Lens_Page SHALL hold back further View_Messages.

### Requirement 8: Four languages

**User Story:** As a student in a mixed class, I want every phone text in my language, so that I understand the body in the language I read best.

#### Acceptance Criteria

1. THE Inside_The_Body SHALL use the `language` Feature with its default languages: English, Spanish, Portuguese and French.
2. THE Inside_The_Body SHALL keep every phone text in a table: the Rail's labels, the two hint lines, and the name and fact of all 54 Parts in the four languages.
3. WHEN the Phone_Language changes, THE Lens_Page SHALL relabel the Rail in the new language.
4. WHEN the Phone_Language changes, THE Lens_Page SHALL draw the name, the Card and the hint in the new language.
5. IF a text is missing in the Phone_Language or the `language` Feature is unavailable, THEN THE Inside_The_Body SHALL use the English text.

### Requirement 9: Checks

**User Story:** As the user, I want the App checked by tests, the Simulator and a real phone, so that I can show it in class with confidence.

#### Acceptance Criteria

1. THE `apps/inside-the-body/app.test.js` file SHALL hold `node:test` tests that name each design Property as `Feature: inside-the-body, Property N`.
2. THE `app.test.js` file SHALL check the properties over generated inputs with `forAll` from `tests/rng.js`.
3. THE `app.test.js` file SHALL run silently.
4. THE Inside_The_Body SHALL pass `node .kiro/hooks/scripts/check-app.mjs apps/inside-the-body/app.js`.
5. WHEN the Simulator_Check opens Inside_The_Body, THE Lens_Page SHALL track the screen with a Tracking_Error within 1.5 px.
6. WHEN the Simulator_Check moves a phone from far to near, THE Lens_Page SHALL show a deeper Layer.
7. WHEN the Simulator_Check taps a Part, THE Screen_Page SHALL receive a View_Message that names that Part.
8. THE Phone_Check SHALL run Inside_The_Body on a Samsung Galaxy S26 FE in Android Chrome over the Screen_Page.
9. WHEN the Phone_Check runs, THE Phone_Check SHALL record in `check-results.md` the result for the five Layers with their animations, the Rail, aiming, the Card and the four languages.

## Decisions

- **Rail as a column of pills.** The Rail is a column of six pills that the lens adds over the view with the lens api's `addElement` (and `api.document`), on the edge away from the Holding_Side, and the Simulator shows the same column. Button_Slot buttons are used only for a bare api with no `addElement`, as in the Node handler tests (Requirements 5.1 to 5.3).
- **An exact hit wins over the tolerance band.** The hit test first looks for the last Part right under the point and only then for the last Part within the tolerance, so the ribs' tolerance band does not hide the sternum (Requirements 6.6 and 6.7).
- **English screen, per-phone texts.** The screen is shared by the class, so its labels stay in English, and it names each language being read in that language (Requirements 2.4 and 2.7).
