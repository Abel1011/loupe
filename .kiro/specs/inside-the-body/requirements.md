# Requirements Document

## Introduction

Inside the Body is a Loupe App for a class. The big screen shows an anatomy mannequin for everybody: the body's outline, labels in English, a legend of the layers and the languages being read. Each phone pointed at the screen sees inside the body, glued to the screen, five layers deep: muscles, blood vessels, organs, nerves and bones. The layer follows how close the phone is, or the player picks one on a rail of buttons on the edge of the phone's view. The player aims the crosshair at a part to see its name and taps it to read its card. Every phone text is in English, Spanish, Portuguese or French.

It lives in `apps/inside-the-body/`, imports nothing from the library but what an App may, and is tested with `node:test`.

### Assumptions

- A1. The scene is 1600 x 900 scene units, the body's midline is x = 800 and the body is about 860 scene units tall (one Body_Height).
- A2. The phone's distance is `api.pose().distance`, in scene units, measured in Body_Heights.
- A3. The screen is shared by the class, so its labels are in English; each phone reads in its own language.
- A4. Real phones (camera, touch, glyphs, frame rate) are checked by the user by hand (Requirement 9, task 7).

## Glossary

Terms from `loupe-core` and `loupe-features` keep their meaning: **App**, **Screen_Page**, **Lens_Page**, **Feature**, **Feature_Api**, **Scene_Coordinates**, **Homography**, **Phone_Pose**, **Aim_Point**, **Button_Slot**, **Phone_Language**, **Simulator**.

- **Body_Height**: 860 scene units, the unit of the phone's distance for choosing a layer.
- **Layer**: one of `muscles`, `vessels`, `organs`, `nerves`, `bones`, from the skin inwards (index 0 to 4).
- **Part**: a named piece of a Layer with one or more Shapes, a name and a one-line fact. There are 54.
- **Shape**: a small path program in Scene_Coordinates (move, line, cubic curve, ellipse, rounded rectangle, close), filled or drawn as a thick line of width `w`.
- **Paired_Part**: a Part drawn on one side of the body and mirrored across the midline to the other.
- **Depth**: a number from 0 (muscles) to 4 (bones); the Shown_Layer is the nearest whole Layer.
- **Rail**: the six phone buttons Auto, Muscles, Blood, Organs, Nerves, Bones.
- **Card**: the opened Part's name and fact, drawn beside the Part.
- **View_Message**: `{ type: 'view', layer, part }`, sent by a phone to the screen.

## Requirements

### Requirement 1: The mannequin on the screen

**User Story:** As a teacher, I want one anatomy mannequin on the big screen for the whole class, so that every phone has the same body to look into.

#### Acceptance Criteria

1. THE Screen_Page SHALL draw the body's outline (its skin) at the centre of the 1600 x 900 scene, with the muscles' outlines faintly showing through, on a background of the scene's own colour.
2. THE Screen_Page SHALL show the App's title, how to use it and the five Layers as a legend with their colours, from "far" (muscles) to "very close" (bones), in English.
3. WHEN phones send View_Messages, THE Screen_Page SHALL show next to each Layer of the legend how many phones show that Layer.
4. WHEN a phone has opened a Part, THE Screen_Page SHALL mark that Part on the mannequin with a dot in the phone's colour.
5. THE Screen_Page SHALL list the languages being read now, from the `language` Feature's screen api, each named in its own language with the number of phones when more than one, or a line asking to scan the QR code when no phone reads.
6. WHEN a phone leaves, THE Screen_Page SHALL forget its View_Message.

### Requirement 2: Five layers on the phone

**User Story:** As a student, I want to see inside the body through my phone, so that I can find what lies under the skin.

#### Acceptance Criteria

1. WHILE the Lens_Page tracks the screen, THE Lens_Page SHALL draw over the scene a dark X-ray film, the skin as a glowing outline and the Shown_Layer glued to the screen.
2. THE App SHALL hold 12 muscles, 9 blood vessels, 15 organs, 5 nerves and 13 bones, with their drawn shapes, Paired_Parts mirrored across the midline and the arms shortened so the fingertips reach mid-thigh.
3. WHILE the muscles Layer is shown, THE Lens_Page SHALL draw each muscle with its fibres and white tendons.
4. WHILE the vessels Layer is shown, THE Lens_Page SHALL draw arteries in red and veins in blue with the blood flowing away from the heart in the arteries and back in the veins, pulsing with the heartbeat, and the heart beating.
5. WHILE the organs Layer is shown, THE Lens_Page SHALL draw the organs in their colours, with the heart beating and the lungs breathing.
6. WHILE the nerves Layer is shown, THE Lens_Page SHALL draw the brain and the nerves glowing, with impulses travelling along them.
7. WHILE the bones Layer is shown, THE Lens_Page SHALL draw the bones with their marrow lines and the skull with its face.

### Requirement 3: The layer follows the distance

**User Story:** As a student, I want to go deeper by moving my phone closer, so that looking inside feels like a magic lens.

#### Acceptance Criteria

1. WHILE the Rail is on Auto, THE Lens_Page SHALL head for a Depth of (2.4 - d) / 0.35, clamped to 0 to 4, where d is the phone's distance in Body_Heights: muscles at 2.4 Body_Heights or more, bones at 1 Body_Height or less.
2. WHEN the phone is closer than before, THE Lens_Page SHALL never head for a shallower Layer.
3. WHILE the Depth moves, THE Lens_Page SHALL crossfade the two Layers around it, moving the Depth towards its target smoothly and without overshooting.
4. WHILE no Phone_Pose is known, THE Lens_Page SHALL keep the Depth where it is.

### Requirement 4: The rail of layer buttons

**User Story:** As a student, I want to pick a layer by hand, so that I can stay on one layer at any distance.

#### Acceptance Criteria

1. THE Lens_Page SHALL show the Rail as a column of buttons on the edge away from the holding thumb (the `thumb` Feature's Holding_Side), each with its Layer's colour dot and its label; the Simulator SHALL show the same column, and where the lens `api` has no `addElement` (a bare api in Node) it SHALL fall back to Button_Slot buttons.
2. WHEN a Layer button is pressed, THE Lens_Page SHALL show that Layer at once (for aiming and tapping), crossfade to it, and keep it at any distance.
3. WHEN Auto is pressed, THE Lens_Page SHALL let the distance choose the Layer again.
4. THE Rail SHALL mark the chosen button, and on Auto the Layer shown now.
5. WHEN a button is pressed, THE Lens_Page SHALL close any open Card.

### Requirement 5: Aim to name a part

**User Story:** As a student, I want to see a part's name by pointing at it, so that I learn the body without touching the screen.

#### Acceptance Criteria

1. THE Lens_Page SHALL show a crosshair at the view's centre with the `aim` Feature in phone mode only, and use its Aim_Point, or `api.viewCenter()` when `aim` is unavailable.
2. WHEN the Aim_Point is on a Part of the Shown_Layer (within 4 scene units), THE Lens_Page SHALL highlight that Part and show its name above the crosshair in the Phone_Language.
3. WHEN several Parts of the Shown_Layer lie under a point, THE App SHALL pick the one drawn last (in front); a Part right under the point SHALL win over a Part that only reaches it within the tolerance, so a thin line drawn over a Part (a rib over the sternum) does not hide it.
4. THE Lens_Page SHALL draw its texts at a size that stays about the same in phone pixels at any distance.

### Requirement 6: Tap to read a card

**User Story:** As a student, I want to tap a part and read about it, so that I learn what it does.

#### Acceptance Criteria

1. WHEN a tap lands on a Part of the Shown_Layer (within 6 scene units, in Scene_Coordinates from `lens.onTap`), THE Lens_Page SHALL open that Part's Card beside it: its name and its one-line fact in the Phone_Language, in the Layer's colour.
2. WHEN the open Part is tapped again, or a tap lands on no Part, THE Lens_Page SHALL close the Card.
3. WHEN the Shown_Layer changes and no longer holds the open Part, THE Lens_Page SHALL close the Card.
4. WHILE no Card is open, THE Lens_Page SHALL show a two-line hint under the crosshair: move closer to go deeper, tap a part to read about it.
5. WHEN the Shown_Layer or the open Part changes, THE Lens_Page SHALL send one View_Message to the screen, and none while they stay the same.

### Requirement 7: Four languages

**User Story:** As a student in a mixed class, I want every phone text in my language, so that I understand the body in the language I read best.

#### Acceptance Criteria

1. THE App SHALL use the `language` Feature with its default languages: English, Spanish, Portuguese and French.
2. THE App SHALL keep every phone text in a table: the Rail's labels, the two hint lines, and the name and fact of all 54 Parts in the four languages.
3. WHEN the Phone_Language changes, THE Lens_Page SHALL relabel the Rail and draw the name, the Card and the hint in the new language.
4. WHEN a text is missing in the Phone_Language, THE App SHALL use the English one.

### Requirement 8: App contract and template rules

**User Story:** As an App author, I want the App to follow the template's rules, so that it runs on the Screen_Page, the Lens_Page and the Simulator like any other App.

#### Acceptance Criteria

1. THE App module SHALL pass `validateApp`, with the id `inside-the-body`, a 1600 x 900 scene, `screen.background` set to the scene's colour and the Features `thumb`, `aim` (phone mode only), `language`, `zoom` (Freeze and Zoom, so a player can lower the arm and look closer at a part) and `numbers` (the tracking numbers panel).
2. THE App SHALL import only `lib/index.js` (in its tests) and its own files, and SHALL do nothing on import: no `window`, `document`, timers, sockets or sound at top level.
3. THE App SHALL keep sound off.
4. THE App SHALL keep the screen's state on the Screen_Page and send only small View_Messages (well under 64 KB).
5. THE App SHALL keep drawing when a Feature is unavailable or the canvas cannot make gradients.
6. THE App's code, names, comments and docs SHALL be in English, split into `app.js`, `anatomy.js`, `texts.js`, `logic.js`, `app.test.js` and a short `README.md`.

### Requirement 9: Checks

**User Story:** As the user, I want the App checked by tests, the Simulator and a real phone, so that I can show it in class with confidence.

#### Acceptance Criteria

1. THE App SHALL have `node:test` tests in `apps/inside-the-body/app.test.js` that name each design Property as `Feature: inside-the-body, Property N`, use `tests/rng.js` `forAll` for the properties over generated inputs, and run silently.
2. THE App SHALL pass `node .kiro/hooks/scripts/check-app.mjs apps/inside-the-body/app.js`.
3. WHEN the App is opened with the loupe-sim MCP server, THE lens SHALL track within 1.5 px, show a different Layer near and far, and a tap on a Part SHALL reach the screen as a View_Message.
4. THE user SHALL check the App on a real Android phone over the screen page: the five Layers with their animations, the Rail, aiming, the Card and the four languages.
