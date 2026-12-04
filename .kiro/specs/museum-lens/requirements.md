# Requirements Document

## Introduction

Museum Lens is a Loupe app in `apps/museum-lens/`. The big screen shows a museum shelf with three procedural objects, each drawn as a real 3D render that turns slowly in its place: a Greek amphora, the Rosetta Stone and an Inca khipu. A phone pointed at the screen sees the shelf as a 3D case behind glass, can take one object out, read its card in the phone's language, resize and turn it, and return it.

The app lists the Features `thumb`, `layer3d`, `showcase` (with `dropButton: false` and `returnButton: false`), `language`, `zoom` and `numbers`. The app owns the card texts, the plate texts and the hint texts. One module, `apps/museum-lens/models.js`, builds the three procedural models (canvas textures included) and is used by both pages. The pure logic (cards, language fallback, fade state, holder bookkeeping, khipu knot encoding, layout numbers) is in `apps/museum-lens/logic.js` and runs in Node. Showcase handles taking out, moving and returning objects. The app adds no Drop control, no `aim` Feature and no new Feature folders.

Scope limits: the Museum_Lens work touches only `.kiro/specs/museum-lens/` and `apps/museum-lens/`, except for one library change accepted by the user (see "Decisions"): the `showcase` options `dropButton` and `returnButton` (booleans, default `true`, each omits its button) and a new export `loadThree()` in `lib/index.js`, both in one separate commit, with the update of `tests/structure.test.js`. Sound starts off. Camera frames never leave the phone.

## Glossary

- **Museum_Lens**: The Loupe app in `apps/museum-lens/app.js`.
- **Screen_Page**: The big-screen page running the Museum_Lens screen part.
- **Lens_Page**: The phone page running the Museum_Lens lens part.
- **Scene**: The 2D scene of 1600 by 900 units that the Screen_Page draws and the Lens_Page maps touches to.
- **Shelf**: The picture on the Scene that holds the three Museum_Objects, with its Board.
- **Board**: The wooden shelf board on the Scene whose top is at y 660.
- **Case**: The 3D shelf behind the glass on the Lens_Page, drawn through `layer3d`.
- **Museum_Object**: One of three procedural objects: `amphora` (Greek amphora), `rosetta` (Rosetta Stone), `khipu` (Inca khipu).
- **Object_Id**: The string id of a Museum_Object: `amphora`, `rosetta` or `khipu`.
- **Object_Colour**: The colour of a Museum_Object: `amphora` #e08a4a, `rosetta` #b9c0c8, `khipu` #e3c27a.
- **Object_Place**: The place of a Museum_Object on the Scene: `amphora` centre (380, 505) radius 155, `rosetta` centre (760, 518) radius 150, `khipu` centre (1140, 510) radius 160.
- **Models_Module**: `apps/museum-lens/models.js`, the module that builds the three procedural models.
- **Card**: The record of a Museum_Object in one language, with `name`, `date` and `text`, all non-empty strings.
- **Language_Code**: One of `en`, `es`, `pt`, `fr`.
- **Phone_Language**: The Language_Code a phone reads in, chosen through the `language` Feature.
- **Card_Book**: The table of Cards in `logic.js`, keyed by Object_Id and Language_Code.
- **Brass_Plate**: The plate under each Museum_Object, with the text "name · date", drawn in brass style on the Screen_Page (English) and on the Lens_Page (Phone_Language).
- **Holder**: The phone that has a Museum_Object in its hand.
- **Held_Id**: The Object_Id a given phone holds, or `null` when that phone holds nothing.
- **Fade_State**: A map from each Object_Id to a boolean, `true` meaning faded.
- **Taken_Out_Mark**: The dashed circle of radius 100 units and the words "Taken out" that the Screen_Page draws in the place of a Museum_Object while a Holder has it.
- **Phone_Colour**: The colour of a phone as `phoneColor(phoneId)` reports it.
- **Aimed_Object**: The Museum_Object under the Reticle, or none.
- **Action_Button**: The big button on the Lens_Page that acts on the Aimed_Object or on the held Museum_Object. Its label is "Pull out", "In use", "Aim at an object" or "Back".
- **Reticle**: The crosshair drawn at the centre of the phone's view on the Lens_Page.
- **Hint_Pill**: The small rounded text near the top of the Lens_Page view.
- **Card_Panel**: The panel on the Lens_Page that shows the Card of the held Museum_Object.
- **Khipu_Table**: The fixed table of the 14 numbers of the khipu in `logic.js`: 437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7, in that order.
- **Knot_Group**: The knots of one cord for one decimal place: hundreds, tens or units.
- **Simulator_Check**: A run of Museum_Lens in the Simulator using the `@loupe-sim` tools.
- **Phone_Check**: A manual run of Museum_Lens on a real Android phone in Chrome.

## Requirements

### Requirement 1: App contract and Features

**User Story:** As an app author, I want Museum_Lens to be a valid Loupe app that lists the Features it needs, so that it loads like any other app on the template.

#### Acceptance Criteria

1. THE Museum_Lens SHALL export one module in `apps/museum-lens/app.js` that passes the app contract validation, with `id` set to `museum-lens`.
2. THE Museum_Lens SHALL list exactly the Features `thumb`, `layer3d`, `showcase`, `language`, `zoom` and `numbers` in its `features` list, with `showcase` given as `{ name: 'showcase', options: { dropButton: false, returnButton: false } }`.
3. THE Museum_Lens SHALL import only from `lib/index.js` and from its own files under `apps/museum-lens/`.
4. WHEN a page imports Museum_Lens, THE Museum_Lens SHALL start no work until the library calls the app.
5. THE Museum_Lens SHALL keep audio off at start on both pages.
6. THE Museum_Lens SHALL send no camera frame over the network.
7. WHILE the `thumb` Feature is listed, THE Lens_Page SHALL place the buttons of the Museum_Lens within thumb reach through `thumb`.
8. WHILE the `zoom` Feature is listed, THE Lens_Page SHALL offer the Freeze control with zoom in and zoom out through `zoom`.
9. WHILE the `numbers` Feature is listed, THE Lens_Page and THE Screen_Page SHALL offer the numbers panel through `numbers`.

### Requirement 2: Shelf on the Screen_Page

**User Story:** As a visitor, I want the big screen to show a shelf with the three objects in English and the languages being read, so that everyone in the room sees the same picture and knows what to aim at.

#### Acceptance Criteria

1. WHEN the Screen_Page starts, THE Screen_Page SHALL draw the Shelf with the Museum_Objects `amphora`, `rosetta` and `khipu` at their Object_Places.
2. THE Screen_Page SHALL draw the title "LOUPE · MUSEUM" centred at x 800 with its baseline at y 34, in Inter bold 15, colour #e8c88a.
3. THE Screen_Page SHALL list the languages being read by the phones in the room, using the reader count of the `language` Feature, as one pill with the text "Being read in: " followed by the language names joined by " · ", each name followed by " ×n" when n phones read it and n is 2 or more (for example "Being read in: English · Español ×2"). The pill's right edge is at x 1580 and its top at y 16; it is 33 units tall with fully rounded ends, background rgba(8,20,24,.78), text #ffe6c2 in Inter 600 17 with 14 units of padding on each side. With no reader the pill is not drawn.
4. WHEN a phone changes its Phone_Language, THE Screen_Page SHALL update the list of languages being read.
5. WHEN a phone joins or leaves the room, THE Screen_Page SHALL update the list of languages being read.
6. WHILE a Museum_Object is in a Holder's hand, THE Screen_Page SHALL draw the Taken_Out_Mark in the place of that Museum_Object and SHALL draw no render of that Museum_Object. The mark is a circle of radius 100 around the Object_Place centre, dashed 8 on 8 off, 2 units wide, in the Phone_Colour of the Holder, and the words "Taken out" centred with their baseline 6 below the centre, in Inter 600 17, colour #ffe6c2.
7. WHILE no Museum_Object is in a Holder's hand, THE Screen_Page SHALL draw all three renders.
8. THE Screen_Page SHALL always draw a steps bar at the bottom: a rounded rectangle from (230, 846), 1140 by 50 units, radius 17, fill rgba(0,0,0,.6); the first line "Tap an object on your phone: it comes out with its card · pinch: size · two fingers: spin · ↩ Back puts it back" centred at x 800 with baseline y 866 in Inter 600 16, colour #dfefff; the second line "Every phone reads the museum in its own language: EN · ES · PT · FR" centred at x 800 with baseline y 886 in Inter 500 14, colour #9fc4e0.
9. WHILE a Museum_Object is in a Holder's hand and the screen knows its place in the room, THE Screen_Page SHALL paint a light spill on the glass at the object's x and y: a radial gradient from the Object_Colour with alpha (40 + 110·k)/255 at the centre to transparent at radius 120 + 200·(1 − k), where k = clamp(1 − d / 2600, 0, 1) and d is the object's distance in front of the screen in scene units.

### Requirement 3: Painted Scene, Board and Brass_Plates

**User Story:** As a visitor, I want a warm museum look with a readable plate under each object, so that the screen looks like a real shelf.

#### Acceptance Criteria

1. THE Scene SHALL be 1600 units wide and 900 units tall, with the look `paper` set to #ece6d8 and `background` set to #0c1d22.
2. THE Screen_Page SHALL paint the background as a vertical gradient from #1f4650 at the top to #0b1c21 at the bottom.
3. THE Screen_Page SHALL paint faint circles on the background: radius 12, centred at (x + 24, y + 24) for x and y in steps of 48 from 0, stroked 2 units wide in rgba(190,230,235,.06).
4. THE Screen_Page SHALL paint a warm glow from y 330 to the Board top at y 660: a vertical gradient from rgba(255,200,140,0) at the top to rgba(255,200,140,.12) at the Board, across the full width.
5. THE Screen_Page SHALL paint the Board with its top at y 660: a band 10 units tall in #7a4c2c, then a band 26 units tall in #5a3520, then a shadow 8 units tall in rgba(0,0,0,.35), each across the full width.
6. THE Screen_Page SHALL draw one Brass_Plate under each Museum_Object, in English, with the text "name · date" built from the English Card.
7. THE Brass_Plate SHALL use the font Georgia bold 15, the plate colour #c9a25a and the text colour #2a1a08.
8. THE Brass_Plate SHALL have a width equal to the larger of 240 units and the text width plus 36 units.
9. THE Brass_Plate SHALL be centred on the x of its Museum_Object, on the line 26 units below the top of the Board (y 686): a rectangle with corner radius 4 from 15 units above that line to 11 units below it, with the text centred and its baseline 4 units below the line.
10. THE `logic.js` module SHALL export a function `plateWidth(textWidth)` that returns the larger of 240 and `textWidth + 36`.

### Requirement 4: Procedural models shared by both pages

**User Story:** As a visitor, I want each object to look like what it is, so that I recognise it without reading.

#### Acceptance Criteria

1. THE Models_Module SHALL build the amphora, the Rosetta Stone and the khipu from three.js geometry, materials and canvas textures created in code, and SHALL be used by both the Screen_Page and the Lens_Page.
2. THE Museum_Lens SHALL load no model file, texture file or image file for the Museum_Objects.
3. THE Museum_Lens SHALL obtain three.js on the Lens_Page only through the `layer3d` and `showcase` Features and on the Screen_Page only through `loadThree()` from `lib/index.js`, with no static import of `lib/vendor/three` in `apps/museum-lens/`.
4. IF the `layer3d` Feature reports `unavailable` on a phone, THEN THE Lens_Page SHALL show a message that names the missing 3D support and keep the app running.
5. THE Models_Module SHALL build the amphora as a lathe of a smooth spline profile about 300 units tall, in glossy clay #c66a36 with a clearcoat.
6. THE amphora SHALL have black glaze #16100c on the foot (with rays), the shoulder, the neck and the lip.
7. THE amphora SHALL have a tongue pattern and a meander band on the shoulder, four black-figure runners with thin incised lines on the belly, and two black tube handles.
8. THE Models_Module SHALL build the Rosetta Stone as a dark granodiorite slab about 240 units wide, 290 units tall and 52 units deep, with bevelled edges, broken top corners and a chipped lower right corner, standing on a low black base.
9. THE Rosetta Stone SHALL carry three bands of text in light grey incised ink: hieroglyphs with a cartouche at the top, Demotic strokes in the middle and Greek capitals at the bottom.
10. THE Models_Module SHALL build the khipu with a wooden stand made of a bar 400 units long on two posts with feet and knobs, and a main cord of two twisted cotton strands.
11. THE khipu SHALL have 14 pendant cords in Andean colours, with frayed tassel ends, and a short subsidiary cord on every fourth cord.
12. THE knots of each pendant cord SHALL encode the matching number of the Khipu_Table in base 10, with the hundreds as simple knots highest on the cord, then the tens as simple knots, then the units as one long knot, and a figure-eight knot for the number 1.

### Requirement 5: Renders on the Screen_Page

**User Story:** As a visitor, I want the objects on the big screen to be real 3D renders that turn slowly, so that the shelf feels alive.

#### Acceptance Criteria

1. THE Screen_Page SHALL draw each Museum_Object on the shelf as a 3D render of the same model that the Lens_Page uses, drawn into the 2D Scene as a square of side 2 · 900 · tan(15°) (about 482 units) centred on its Object_Place.
2. WHILE a Museum_Object is on the Shelf, THE Screen_Page SHALL turn the render of that Museum_Object about its vertical axis at 0.35 radians per second, with a tolerance of 0.05 radians per second, each object starting from its own random angle.
3. IF `loadThree()` fails on the Screen_Page, THEN THE Screen_Page SHALL keep the Shelf, the Brass_Plates and the title drawn and keep the app running.
4. THE Screen_Page SHALL render each object alone (the other two hidden) with one renderer of 360 by 360 pixels with a transparent background and ACES filmic tone mapping, a perspective camera of 30 degrees at distance 900 looking at the object, a hemisphere light #fff0dd over #2a1810 at intensity 1.5 and a white directional light at intensity 2.2 from (−400, 500, 800).

### Requirement 6: Case on the Lens_Page

**User Story:** As a player, I want the shelf to look like a lit case behind glass, so that the objects have depth when I move the phone.

#### Acceptance Criteria

1. THE Lens_Page SHALL draw the Case through `layer3d`.
2. THE Case SHALL have a back wall, a plane of 1600 by 900 units centred at (800, 450, −650), and two side walls, planes 650 deep and 900 tall at x 0 and x 1600, all double sided with a 512 by 512 canvas texture: #1d3f48 with circles of radius 9 every 32 pixels stroked 2 pixels wide in rgba(190,230,235,.07), roughness 0.95. Coordinates are Scene_Space (x right, y down, z toward the player, the screen at z 0).
3. THE Case SHALL have a top plane of 1600 by 650 units at y 0, from z 0 to z −650, in #0b1a1e with roughness 1, double sided.
4. THE Case SHALL have a wooden board, a box 1600 wide, 28 tall and 610 deep, with its top at y 660 and running from z −40 to z −650, and a wooden base, a box 1600 wide and 20 deep from y 688 to y 900, centred at z −50. The wood is a 512 by 128 canvas texture of #6b4226 with 70 dark grain curves (rgba(30,15,5,0.08 to 0.23), 1 to 3 pixels wide), repeated 3 times across and once down, roughness 0.7.
5. THE Case SHALL have six warm point lights in #ffd9a8 at intensity 1.1 with no fall-off, at x 380, 760 and 1140, y 200 and 520, z −170.
6. THE Case SHALL rest each Museum_Object on the wooden board at (x, y, −330) of its Object_Place, standing upright in Scene_Space (the models are built with y up, so the app turns them for y down).
7. WHILE a Museum_Object is out of the Case and in front of the screen glass, THE Case SHALL draw a soft dark shadow on the board line under it: a disc of radius 0.8 times the object's radius, black, opacity 0.55 fading to 0 as the object rises more than 150 units above the board, with a radial gradient texture.
8. THE Case SHALL light the room, so an object held in front of the screen stays lit: a hemisphere light #dfe8ff over #302820 at intensity 1.4, a white directional light at intensity 2.4 from (−700, −1400, 1600) and a directional light #88aaff at intensity 0.9 from (1800, 400, 400), in Scene_Space.

### Requirement 7: Taking out an object and the Action_Button

**User Story:** As a player, I want to tap an object, drag it, or aim and press the big button, so that I can take it off the shelf in whichever way suits the moment.

#### Acceptance Criteria

1. WHEN a player taps a Museum_Object in the phone's picture, THE Museum_Lens SHALL take that Museum_Object out through `showcase`.
2. WHEN a player drags a Museum_Object on the shelf, THE Museum_Lens SHALL take that Museum_Object out through `showcase`.
3. THE Lens_Page SHALL draw the Reticle at the centre of the phone's view.
4. THE Lens_Page SHALL show the Action_Button in a fixed position.
5. WHILE the Aimed_Object is on the Shelf and the phone holds nothing, THE Action_Button SHALL read "Pull out" and be enabled.
6. WHILE the Aimed_Object is in another phone's hand and the phone holds nothing, THE Action_Button SHALL read "In use" and be disabled.
7. WHILE there is no Aimed_Object and the phone holds nothing, THE Action_Button SHALL read "Aim at an object" and be disabled.
8. WHILE the phone holds a Museum_Object, THE Action_Button SHALL read "Back" with the icon ↩ and be enabled.
9. WHEN a player presses the Action_Button while it reads "Pull out", THE Museum_Lens SHALL take the Aimed_Object out through `showcase`.
10. WHEN a player presses the Action_Button while it reads "Back", THE Museum_Lens SHALL return the held Museum_Object to the Shelf by calling `giveBack()` of the `showcase` api, the same function the Return button of `showcase` calls.
11. WHILE a phone holds a Museum_Object and the player taps another Museum_Object, THE Lens_Page SHALL leave the Shelf unchanged and show the put-back message of Requirement 12. The message follows a tap only, never the Reticle passing over an object.
12. THE Museum_Lens SHALL use no `aim` Feature.
13. THE Lens_Page SHALL keep the Action_Button texts in English.
14. WHILE the phone is not tracking the screen, THE Action_Button SHALL read "Point at the screen" and be disabled, and while the phone also holds a Museum_Object THE Lens_Page SHALL show the message "Point at the screen to see your object again".

### Requirement 8: Reticle colour and glow

**User Story:** As a player, I want to see which object I am aiming at, so that I press the button with confidence.

#### Acceptance Criteria

1. WHILE the Reticle has an Aimed_Object, THE Lens_Page SHALL draw the Reticle in the Object_Colour of the Aimed_Object.
2. WHILE a Museum_Object is the Aimed_Object or is held by this phone, THE Lens_Page SHALL show its glow: a three.js sprite that the app adds as a child of that object's own three.js group, with a radial gradient canvas texture (white at the centre to transparent at the edge) tinted with the Object_Colour, additive blending, no depth write, sized 3.2 times the object's radius (divided by the object's scale, so the glow keeps its size when the object is enlarged), its opacity easing toward 0.55 by 20 percent of the gap each frame.
3. WHILE a Museum_Object is neither aimed nor held by this phone, its glow opacity SHALL ease toward 0 the same way. WHILE the Reticle has no Aimed_Object, THE Lens_Page SHALL draw the Reticle in rgba(255,255,255,.85).
4. THE `logic.js` module SHALL export the Object_Colour of each Object_Id.
5. WHILE a phone holds a Museum_Object, THE Lens_Page SHALL treat no Museum_Object as the Aimed_Object.
6. THE Reticle SHALL be drawn at the centre of the view in CSS pixels: a circle of radius 16, four ticks from 22 to 34 pixels out on each axis and a filled dot of radius 2.5, first stroked 4 pixels wide in rgba(0,0,0,.55) and then 2 pixels wide in the Reticle colour.

### Requirement 9: One holder per object

**User Story:** As a player, I want each object to be either on the shelf or in one hand, so that two players never hold the same object.

#### Acceptance Criteria

1. THE Museum_Lens SHALL keep each Museum_Object in exactly one of two places: on the Shelf, or in the hand of one Holder.
2. WHEN a phone takes out a Museum_Object that another phone does not hold, THE Museum_Lens SHALL leave the other two Museum_Objects available to the other phones.
3. IF two phones request the same Museum_Object, THEN THE Museum_Lens SHALL give it to the phone whose request the Screen_Page handles first and refuse the other request.
4. WHEN a Holder returns the Museum_Object, THE Museum_Lens SHALL put it back on the Shelf in its original place.
5. WHEN a Holder leaves the room, THE Museum_Lens SHALL return the Museum_Object that Holder held to the Shelf.
6. WHEN a Holder leaves the room, THE Museum_Lens SHALL leave no dropped copy of that Museum_Object in the room.
7. WHILE a phone holds a Museum_Object, THE Museum_Lens SHALL ignore requests from that phone to take out a second Museum_Object.

### Requirement 10: No Drop and no Return control from showcase

**User Story:** As a player, I want one way to give the object back, so that the shelf is always complete when nobody holds anything.

#### Acceptance Criteria

1. THE Lens_Page SHALL show no Drop control and no Return control from `showcase`.
2. THE Museum_Lens SHALL offer no action that leaves a Museum_Object in the room outside the Shelf.
3. WHILE a phone holds a Museum_Object, THE Action_Button SHALL be the only control on the Lens_Page that returns that Museum_Object to the Shelf.

### Requirement 11: Handling the held object

**User Story:** As a player, I want to resize and turn the object and walk around it, so that I can look at it from every side.

#### Acceptance Criteria

1. WHEN a player pinches two fingers on the held Museum_Object, THE Museum_Lens SHALL resize the held Museum_Object through `showcase`.
2. WHEN a player turns two fingers on the held Museum_Object, THE Museum_Lens SHALL turn the held Museum_Object through `showcase`.
3. WHEN the phone's pose changes, THE Lens_Page SHALL redraw the held Museum_Object from the new pose so that the player sees other sides while walking around it.
4. THE Museum_Lens SHALL leave moving, resizing and turning to `showcase` and add no handling of its own for those gestures.

### Requirement 12: Hints and messages on the Lens_Page

**User Story:** As a player, I want short hints in my language, so that I know what to do and why something did not work.

#### Acceptance Criteria

1. WHILE a phone holds nothing, THE Lens_Page SHALL show the Hint_Pill centred across the view with its top 108 CSS pixels from the top: 38 pixels tall with fully rounded ends, as wide as the text plus 32, fill rgba(0,0,0,.6), text in Inter bold 18, colour #ffe6c2, baseline 25 pixels below the pill's top, with the text of the Phone_Language: en "Tap an object to take it out", es "Toca un objeto para sacarlo", pt "Toque num objeto para tirá-lo", fr "Touchez un objet pour le sortir".
2. WHILE a phone holds a Museum_Object, THE Lens_Page SHALL hide the Hint_Pill.
3. WHEN a phone that holds a Museum_Object taps another Museum_Object, THE Lens_Page SHALL show a message with the Card `name` of the held Museum_Object in the Phone_Language: en "Put the <name> back first", es "Devuelve primero: <name>", pt "Devolva primeiro: <name>", fr "Remettez d'abord : <name>", each followed by " (↩ Back)", for 1.6 seconds.
4. WHEN the Phone_Language changes, THE Lens_Page SHALL show the language name of the new Phone_Language for 1 second, with the names English, Español, Português and Français, because the `language` Feature only highlights the chosen button and shows no name.
5. IF the Phone_Language is not one of the four Language_Codes, THEN THE Lens_Page SHALL show the hints and messages in English.
6. THE `logic.js` module SHALL export the hint texts, the put-back message texts and the language names for the four Language_Codes.

### Requirement 13: Fade of the other objects

**User Story:** As a player, I want the objects I did not take to fade on my phone, so that I can focus on the one in my hand without changing what other players see.

#### Acceptance Criteria

1. WHILE a phone holds a Museum_Object, THE Lens_Page of that phone SHALL draw the two other Museum_Objects at 25 percent strength: every material of each faded object gets the opacity of its own base opacity times k, transparent while k is below 1, with k easing toward 0.25 (or back toward 1) by 20 percent of the gap each frame and snapping when the gap is under 0.01.
2. WHILE a phone holds a Museum_Object, THE Lens_Page of that phone SHALL draw the held Museum_Object at full strength.
3. WHILE a phone holds nothing, THE Lens_Page of that phone SHALL draw all three Museum_Objects at full strength.
4. WHILE another phone holds a Museum_Object, THE Lens_Page of a phone that holds nothing SHALL draw all three Museum_Objects at full strength.
5. WHEN a phone returns its Museum_Object, THE Lens_Page of that phone SHALL draw all three Museum_Objects at full strength.
6. THE Museum_Lens SHALL compute the Fade_State of a phone with a pure function in `apps/museum-lens/logic.js` that takes the Held_Id of that phone and returns the Fade_State.

### Requirement 14: Card_Panel

**User Story:** As a player, I want the card to sit beside the object I hold, so that I can read it without hiding the object.

#### Acceptance Criteria

1. WHILE a phone holds a Museum_Object, THE Lens_Page SHALL show the Card_Panel with the Card of that Museum_Object in the Phone_Language.
2. WHILE a phone holds nothing, THE Lens_Page SHALL show no Card_Panel.
3. WHEN a phone returns its Museum_Object, THE Lens_Page SHALL hide the Card_Panel.
4. WHEN the Phone_Language changes while a phone holds a Museum_Object, THE Lens_Page SHALL show the Card in the new Phone_Language.
5. WHILE the view is wider than it is tall, THE Card_Panel SHALL be as wide as the smaller of 420 px and 40 percent of the view width (w), with its left edge at the view width minus w minus 18 and its top at the larger of 70 and half the view height minus half the panel height.
6. WHILE the view is not wider than it is tall, THE Card_Panel SHALL be as wide as the view width minus 140, with its left edge at 12 and its bottom 22 px above the bottom of the view.
7. THE Card_Panel SHALL have the panel colour rgba(14,8,6,.86), a corner radius of 14 px and a border 2 px wide in the Object_Colour of the held Museum_Object.
8. THE Lens_Page SHALL draw a line 2 px wide at opacity 0.7 in the Object_Colour from the centre of the view to the Card_Panel: to the middle of its left edge when the view is wider than tall, else to the point 40 px left of the view centre on its top edge.
9. THE Card_Panel SHALL show, 14 px from its left edge, the `name` in Georgia bold 25 in #ffe6c2 with its baseline 36 px below the top, the `date` in Inter 600 16 in #d9b98a at 60 px, and the `text` in Inter 400 17 in #f2e9dc wrapped by words to the panel width minus 28, its lines 23 px apart from 90 px.
10. IF the Phone_Language is not one of the four Language_Codes, THEN THE Museum_Lens SHALL show the English Card.
11. THE `logic.js` module SHALL export a function `cardWidth(viewWidth)` that returns the smaller of 420 and 0.4 times `viewWidth`.
12. THE Card_Panel SHALL be 94 + 23·n px tall, where n is the number of wrapped text lines.

### Requirement 15: Brass_Plates on the Lens_Page

**User Story:** As a player, I want the brass plates glued to the screen in my language, so that I can read what I aim at before I take it.

#### Acceptance Criteria

1. THE Lens_Page SHALL draw each Brass_Plate glued to the screen at the same place and with the same style as on the Screen_Page, over the 3D board, with the text "name · date" built from the Card in the Phone_Language.
2. WHEN the Phone_Language changes, THE Lens_Page SHALL redraw the Brass_Plates in the new Phone_Language on that phone only.
3. IF the Phone_Language is not one of the four Language_Codes, THEN THE Lens_Page SHALL draw the Brass_Plates in English.
4. WHEN one phone changes its Phone_Language, THE Screen_Page SHALL keep its Brass_Plates in English.
5. WHEN one phone changes its Phone_Language, THE Lens_Page of every other phone SHALL keep its own Brass_Plate language.

### Requirement 16: Card texts

**User Story:** As a player who reads Spanish, Portuguese or French, I want the card of the object in my language, so that I understand what I am holding.

#### Acceptance Criteria

1. THE Card_Book SHALL hold one Card for each Object_Id in each of the four Language_Codes.
2. THE Card_Book SHALL hold exactly these Cards (name | date | text):
   - amphora, en: Greek amphora | ≈ 530 BC · Athens | Black-figure pottery: the figures were painted with a clay slip that turns black in the kiln, over the orange clay.
   - amphora, es: Ánfora griega | ≈ 530 a. C. · Atenas | Cerámica de figuras negras: las figuras se pintaban con un engobe de arcilla que se vuelve negro en el horno, sobre la arcilla anaranjada.
   - amphora, pt: Ânfora grega | ≈ 530 a.C. · Atenas | Cerâmica de figuras negras: as figuras eram pintadas com um engobe de argila que fica preto no forno, sobre a argila alaranjada.
   - amphora, fr: Amphore grecque | ≈ 530 av. J.-C. · Athènes | Céramique à figures noires : les figures étaient peintes avec un engobe d'argile qui noircit à la cuisson, sur l'argile orangée.
   - rosetta, en: Rosetta Stone | 196 BC · Egypt | One decree in three scripts: hieroglyphs, Demotic and Greek. The Greek could be read, so Champollion deciphered the hieroglyphs in 1822.
   - rosetta, es: Piedra de Rosetta | 196 a. C. · Egipto | Un mismo decreto en tres escrituras: jeroglífica, demótica y griega. El griego se podía leer, y así Champollion descifró los jeroglíficos en 1822.
   - rosetta, pt: Pedra de Roseta | 196 a.C. · Egito | Um mesmo decreto em três escritas: hieroglífica, demótica e grega. O grego podia ser lido, e assim Champollion decifrou os hieróglifos em 1822.
   - rosetta, fr: Pierre de Rosette | 196 av. J.-C. · Égypte | Un même décret en trois écritures : hiéroglyphes, démotique et grec. Le grec se lisait, ce qui permit à Champollion de déchiffrer les hiéroglyphes en 1822.
   - khipu, en: Inca khipu | ≈ 1400–1532 · Andes | Knotted cords that kept numbers in base 10: the knots nearest the top cord are hundreds, then tens, and the long knots at the end are units. This one reads 437, 201, 52, 316…
   - khipu, es: Quipu inca | ≈ 1400–1532 · Andes | Cuerdas anudadas que guardaban números en base 10: los nudos más cercanos a la cuerda principal son centenas, luego decenas, y los nudos largos del final son unidades. Este dice 437, 201, 52, 316…
   - khipu, pt: Quipo inca | ≈ 1400–1532 · Andes | Cordas com nós que guardavam números em base 10: os nós mais próximos da corda principal são centenas, depois dezenas, e os nós longos do final são unidades. Este diz 437, 201, 52, 316…
   - khipu, fr: Quipu inca | ≈ 1400–1532 · Andes | Des cordelettes nouées qui notaient des nombres en base 10 : les nœuds proches de la corde principale sont les centaines, puis les dizaines, et les nœuds longs du bout sont les unités. Celui-ci indique 437, 201, 52, 316…
3. THE text of each Card SHALL be 280 characters or fewer, so that the Card fits on a phone view. The longest text is the French khipu text at 220 characters, so every text meets the cap.
4. THE Museum_Lens SHALL read the Phone_Language from the `language` Feature and keep no language state of its own beyond the value that Feature reports.

### Requirement 17: Pure logic module

**User Story:** As an app author who tests the app, I want the rules in one pure module, so that I can test them in Node with no browser.

#### Acceptance Criteria

1. THE `logic.js` module SHALL run in Node with no browser globals and import nothing outside `apps/museum-lens/`.
2. THE `logic.js` module SHALL export the list of Object_Ids, the list of Language_Codes, the Card_Book and the Khipu_Table.
3. THE `logic.js` module SHALL export a function `cardFor(objectId, language)` that returns the Card of the Museum_Object in the language.
4. THE `logic.js` module SHALL export a function `fadeState(heldId)` that returns the Fade_State for every Object_Id.
5. THE `logic.js` module SHALL export the holder bookkeeping: take out, return and release by phone, with the rules of Requirement 9.
6. THE `logic.js` module SHALL export a function `knotsFor(number)` that returns the Knot_Groups of a number as the count of hundreds knots, the count of tens knots and the units knot, and a function `numberFromKnots(knots)` that returns the number those Knot_Groups stand for.
7. IF `cardFor` receives an Object_Id that is not in the list of Object_Ids, THEN THE `logic.js` module SHALL throw a `TypeError` that names the faulty Object_Id.
8. IF `fadeState` receives a value that is neither `null` nor an Object_Id, THEN THE `logic.js` module SHALL return a Fade_State with no Museum_Object faded.
9. IF `knotsFor` receives a value that is not an integer from 0 to 999, THEN THE `logic.js` module SHALL throw a `TypeError` that names the faulty value.

### Requirement 18: Correctness properties of the pure logic

**User Story:** As an app author, I want the main rules stated as properties, so that tests check them for every object and language.

#### Acceptance Criteria

1. FOR ALL Object_Ids and all Language_Codes, `cardFor` SHALL return a Card whose `name`, `date` and `text` are non-empty strings.
2. FOR ALL Object_Ids and every language string that is not a Language_Code, `cardFor` SHALL return the same Card as `cardFor` returns for `en`.
3. FOR ALL Object_Ids, `cardFor` SHALL return a Card whose `name` differs from the `name` of each other Object_Id in the same language.
4. FOR ALL Object_Ids and all Language_Codes, the `text` of the Card SHALL be 280 characters or fewer.
5. FOR ALL Object_Ids as Held_Id, `fadeState` SHALL mark exactly the two other Object_Ids as faded and the Held_Id as not faded.
6. WHEN the Held_Id is `null`, `fadeState` SHALL mark no Object_Id as faded.
7. FOR ALL Held_Ids and `null`, `fadeState` SHALL return a key for each Object_Id and no other key.
8. FOR ALL sequences of take out, return and release actions by up to three phones, the holder bookkeeping SHALL keep each Object_Id held by at most one phone and each phone holding at most one Object_Id.
9. FOR ALL sequences of actions, WHEN a phone is released, the holder bookkeeping SHALL report the Object_Id that phone held as on the Shelf.
10. FOR ALL Object_Ids, taking out and then returning the Object_Id SHALL leave the holder bookkeeping equal to its state before the take out.
11. FOR ALL numbers in the Khipu_Table, `numberFromKnots(knotsFor(number))` SHALL equal the number, and the knots of each cord SHALL have at most 9 hundreds knots, at most 9 tens knots and a units knot of 0 to 9.
12. FOR ALL integers from 0 to 999, `numberFromKnots(knotsFor(number))` SHALL equal the number.
13. THE Khipu_Table SHALL hold exactly the 14 numbers 437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7 in that order.
14. FOR ALL view widths above 0, `cardWidth` SHALL return a value that is at most 420 and at most 0.4 times the view width.
15. FOR ALL text widths of 0 or more, `plateWidth` SHALL return a value of at least 240 and at least the text width plus 36.
16. THE property tests of this requirement SHALL be required tasks, not optional.

### Requirement 19: Library change for showcase and three.js on the screen

**User Story:** As an app author, I want the template to let an app hide the Drop and Return buttons and use three.js on the screen page, so that Museum_Lens works without editing library internals.

#### Acceptance Criteria

1. THE `showcase` Feature SHALL accept the option `dropButton`, a boolean with default `true`.
2. WHERE `dropButton` is `false`, THE `showcase` Feature SHALL omit the Drop button.
3. IF `dropButton` is not a boolean, THEN THE `showcase` Feature SHALL throw a `TypeError` that names the Feature and the option.
4. THE `showcase` Feature SHALL accept the option `returnButton`, a boolean with default `true`.
5. WHERE `returnButton` is `false`, THE `showcase` Feature SHALL omit the Return button.
6. IF `returnButton` is not a boolean, THEN THE `showcase` Feature SHALL throw a `TypeError` that names the Feature and the option.
7. THE `lib/index.js` module SHALL export a function `loadThree()` that returns the vendored three.js module through a dynamic `import()`.
8. THE `lib/index.js` module SHALL import no three.js module statically.
9. THE `tests/structure.test.js` file SHALL be updated so that its check of the public exports includes `loadThree`, its check that the library entry does not import three.js statically still passes, and its list of files allowed to name `lib/vendor/three` includes `lib/index.js` for the dynamic import.
10. THE `dropButton` option, the `returnButton` option and `loadThree()` SHALL be made in the same `lib/` commit, with tests for all three.
11. THE `lib/` commit SHALL add only the files it touches, named one by one, and SHALL NOT be made with `git add -A` or `git add .`.

### Requirement 20: Tests

**User Story:** As an app author, I want tests that also serve as a model, so that I can test my own apps in the same way.

#### Acceptance Criteria

1. THE Museum_Lens SHALL include `apps/museum-lens/app.test.js`, run by `npm test` with the Node `node:test` runner.
2. THE `app.test.js` file SHALL import only from `lib/index.js` and from files under `apps/museum-lens/`.
3. THE `app.test.js` file SHALL check the properties of Requirement 18 through the exports of `logic.js`.
4. THE `app.test.js` file SHALL check that Museum_Lens passes the app contract and lists the Features `thumb`, `layer3d`, `showcase` with `dropButton: false` and `returnButton: false`, `language`, `zoom` and `numbers`.
5. THE `app.test.js` file SHALL run with no sound and with no output beyond the test report.
6. THE `app.test.js` file SHALL test no private internals.

### Requirement 21: Simulator check and real-phone check

**User Story:** As an app author, I want a check in the Simulator and a check on a real phone, so that I know the app works before a visitor uses it.

#### Acceptance Criteria

1. WHEN the Simulator_Check runs with `@loupe-sim` and two simulated phones in different Phone_Languages, THE Museum_Lens SHALL show the Brass_Plates in English on the Screen_Page and in each phone's own language on that phone.
2. WHEN the Simulator_Check takes out the amphora on the first simulated phone, THE Museum_Lens SHALL fade the other two Museum_Objects on that phone, keep all three at full strength on the second simulated phone and show the Taken_Out_Mark in the first phone's colour on the Screen_Page.
3. WHEN the Simulator_Check returns the Museum_Object, THE Museum_Lens SHALL draw all three Museum_Objects at full strength on the first simulated phone and remove the Taken_Out_Mark.
4. WHEN the Simulator_Check removes the first simulated phone while it holds a Museum_Object, THE Museum_Lens SHALL show that Museum_Object on the Shelf of the second simulated phone.
5. THE Phone_Check SHALL run Museum_Lens on an Android phone in Chrome with `npm.cmd start` serving the app from a laptop and nothing installed on the phone.
6. WHEN the Phone_Check takes out each of the three Museum_Objects by tap and by Action_Button, THE Museum_Lens SHALL show the matching Card in the Phone_Language.
7. WHEN the Phone_Check pinches, turns and walks around the held Museum_Object, THE Museum_Lens SHALL resize it, turn it and show its other sides.
8. IF the Phone_Check shows that `layer3d` is unavailable on the phone, THEN THE Phone_Check SHALL record the result as a failed check with the reported message.
9. NOTE: the Simulator camera picture holds only the marker frame and cannot show the app's drawing, so the Simulator_Check reads the app state and the Feature api, and the drawing (colours, glow, render) is judged in the Phone_Check.

## Decisions

- **Drop button (decided by the user).** `showcase` gets a new boolean option `dropButton`, default `true`, following its existing boolean options (`drag`, `turn`, `pinch`, `tilt`). Museum_Lens passes `dropButton: false`, which is how Requirement 10.1 is met.
- **Return button (decided by the user).** `showcase` also gets a boolean option `returnButton`, default `true`, in the same `lib/` commit. Museum_Lens passes `returnButton: false`, so the Action_Button reading "Back" is the only back control (Requirements 10.1 and 10.3). Its press calls `giveBack()` of the `showcase` api.
- **`loadThree()` (decided by the user).** The screen page has no `layer3d`, so `lib/index.js` gets `loadThree()`, which returns the vendored three.js module. The structure rule says `lib/index.js` must not import three.js statically, so `loadThree()` uses a dynamic `import()`. `tests/structure.test.js` checks the public exports and is updated in the same commit (Requirement 19).
- **One lib commit.** `dropButton`, `returnButton` and `loadThree()` go in one separate `lib/` commit, made before the app depends on them. That commit adds only the files it touches, by name (never `git add -A`), so unrelated work in progress (ghost-duel) is not included. Commits of the Museum_Lens work add only `apps/museum-lens/` and `.kiro/specs/museum-lens/`. The design lists the exact files.
- **Language name for one second.** `lib/features/language/index.js` only highlights the chosen button (`showChoice`) and shows no language name, so the app shows the name itself (Requirement 12.4).
- **Taken out replaces fade and full strength on the screen.** Requirements 2.6 and 2.7 (screen) replace the earlier rule that the screen draws all objects at full strength while one is held, and the earlier criterion 8.5.
- **Put-back wording (accepted).** The es, pt and fr texts of Requirement 12.3 are accepted; the form "verb first: name" avoids grammatical gender of the object names.
- **Leaving Holder (Requirements 9.5 and 9.6).** `showcase` turns the object of a Holder who leaves into a dropped object at its last reported place. The app resets any object that `showcase` reports as `dropped` to its resting pose on every lens, as a safety net. The design describes it.
- **Action_Button replaces Pull_Out_Button.** The former separate Pull_Out_Button and Back_Button are one button whose label changes (Requirement 7). The former short hints for "no object aimed" and "object taken" are now the labels "Aim at an object" and "In use".
- **Disabled Action_Button (open point a, settled).** `buttonSlot` has no `update` and no `disabled` option. A disabled Action_Button ("In use", "Aim at an object") is a slot with a grey `color` whose press does nothing. The app replaces the slot only when the label changes. Requirements 7.6 and 7.7 read "disabled" in this sense.
- **Tap while holding (open point c, settled).** While a phone holds an object, `showcase` may claim every touch, so the app may never receive the tap of Requirements 7.11 and 12.3. The app registers `onTap` and shows the put-back message only for a tap; the Reticle passing over another object shows nothing, and while holding there is no Aimed_Object (Requirement 8.5). The Simulator_Check records whether the tap arrives. If it never arrives, the message is dropped from the code and from Requirements 7.11 and 12.3, and the tap stays without effect.
- **View overlay.** The Reticle, the Hint_Pill, the Card_Panel and the messages are drawn in CSS pixels of the view on one canvas that the lens adds with `api.addElement` and makes with `api.document` (the lens App api in `lib/lens/lens-page.js`), sized to the view and redrawn each frame. That api change is template work committed apart from this spec, before the app code.
- **Size and spin.** `showcase` resizes with a pinch (0.25 to 4 times) and turns with a two-finger twist or a one-finger drag away from the object, so the app adds no Size or Spin buttons.
- **Follow-up outside this work (open point b).** `.kiro/steering/structure.md` says `lib/index.js` "does not import Feature code statically". After `loadThree()` it should say that `lib/index.js` names `lib/vendor/three` only through the dynamic `import()` in `loadThree()`. The steering file is not edited here. `tests/power.test.js` may then ask to regenerate `power/` with `tools/build-power.mjs`.
