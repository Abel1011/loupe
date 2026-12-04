# Design Document

## Overview

Inside the Body is one Loupe App under `apps/inside-the-body/`. The screen draws the mannequin, the legend and the languages being read; each phone draws the X-ray layers in Scene_Coordinates on the layer the Lens_Page glues to the screen. The App lists the Features `thumb`, `aim` (phone mode only), `language`, `zoom` and `numbers` (Requirement 1.3).

The App's own code:

- `apps/inside-the-body/app.js`: the App module (contract shape, Features list, the screen's drawing and Screen_Record, the lens's drawing, the Rail, aim and tap), plus the test seams `lensView`, `screenViewers` and `describeReaders`.
- `apps/inside-the-body/anatomy.js`: the Shapes and Parts as pure data, computed once at import with no side effects.
- `apps/inside-the-body/logic.js`: pure Node logic (Depth from distance, mirroring, flattening and the hit test, text lookup, View_Messages and the Screen_Record's counts), tested in Node with generated inputs.
- `apps/inside-the-body/texts.js`: the texts as tables per language.
- `apps/inside-the-body/app.test.js`: the property tests, the handler tests with a stub api and the real-page test.
- `apps/inside-the-body/README.md`: what the App is, how to open it and which Features it uses.

## Architecture

```
apps/inside-the-body/
  app.js        screen: background, mannequin, panel with legend and counts, dots on opened Parts,
                        languages being read; Screen_Record per screen api
                lens:   X-ray film, glowing skin, crossfade of two Layers, Rail, aim label,
                        Card, hint, View_Messages; lens state per lens api
  anatomy.js    SKIN, 54 Parts in five LAYERS, mirrored Paired_Parts, shortened arms,
                ALL_PARTS, PART_IDS, partById, MUSCLE_SHAPES, ARTERY, VEIN, NERVE
  logic.js      LAYER_IDS, MODES, depthFromDistance, layerIndex, targetDepth, approachDepth,
                mirrorX, mirrorCommand, mirrorShape, flatten, shapeContains, hitPart,
                partBounds, textFor, partText, viewMessage, parseView, layerCounts
  texts.js      LANGUAGES, LANGUAGE_NAMES, UI, SCREEN, PARTS
  app.test.js   property tests, handler tests, real-page test
  README.md     what it is, how to open it, which Features it uses
```

`app.js` imports `anatomy.js`, `logic.js` and `texts.js`; `anatomy.js` imports `logic.js`. None imports the library, because the App needs no library helper (Requirement 1.6). The tests import `lib/index.js`, the App's files and the template's test helpers `tests/rng.js`, `tests/helpers.js` and `tests/fake-dom.js` (Requirement 1.7).

Features, in the order the App lists them (Requirement 1.3):

```js
features: ['thumb', { name: 'aim', options: { mode: 'phone', modes: ['phone'] } }, 'language', 'zoom', 'numbers']
```

`thumb` comes before `aim`, so `aim` can read the Holding_Side; the Rail reads it from `thumb` too and sits on the other edge. `aim` in phone mode only keeps the crosshair at the view's centre. `zoom` gives every phone the Freeze and Zoom tools, and `numbers` the tracking numbers panel (Requirements 1.4 and 1.5).

## Components and Interfaces

### Shapes and Parts (`anatomy.js`)

A Shape is `{ d, w?, deco?, marrow?, axis? }`. `d` is a list of commands `['M',x,y]`, `['L',x,y]`, `['C',x1,y1,x2,y2,x,y]`, `['E',cx,cy,rx,ry,rot]`, `['R',x,y,w,h,r]`, `['Z']`. Helpers `spindle` (a muscle belly), `longBone` (a shaft and two knobs), `box` and thick lines build them.

At import, `finish` gives each Paired_Part its mirrored Shapes (`mirrorShape`), shortens the arm points of every Shape (`shortenArms`) and measures it (`c` centre, `radius`, fibre `axis`) (Requirements 3.2 to 3.4). `armY(x, y)` moves a point 20 percent of the way up towards y 250 when it lies below y 250 and either more than 100 units from the midline, or more than 88 units from it above y 340. So the points 88 to 100 units from the midline above y 340 (the upper arm) also move, while the trunk at that width below y 340 stays put. An ellipse that moves keeps 90 percent of its vertical radius and a rounded rectangle 80 percent of its height. The skin is shortened the same way.

The heart of the vessels Layer (`heartPump`) and the brain of the nerves Layer (`brainSignals`) share the organs' Shapes. `LAYERS` lists the five Layers with their colour and their Parts in drawing order (back to front), and `ALL_PARTS`, `PART_IDS` and `partById` index them.

### Pure logic (`logic.js`)

```js
// depthFromDistance(distance) -> clamp((2.4 - |distance| / 860) / 0.35, 0, 4), or null for a
//   non-finite distance (Requirements 4.1 to 4.3).
// layerIndex(depth) -> the nearest whole Layer, the Shown_Layer on Auto.
// targetDepth(mode, distance) -> the chosen Layer's index, or on Auto the distance's Depth
//   (null when no Phone_Pose is known) (Requirements 4.7, 5.6).
// approachDepth(depth, target, dtMs) -> depth + (target - depth) * (1 - exp(-dtMs / 220)),
//   dtMs clamped to 0..1000; a null target keeps the Depth (Requirements 4.6, 4.7).
// mirrorX(x) = 1600 - x; mirrorCommand(c); mirrorShape(s) also mirrors deco, marrow and axis
//   (Requirement 3.3).
// flatten(d) -> polylines; curves sampled in 10 steps, ellipses as 24 points.
// shapeContains(shape, x, y, tol): a thick line contains points within w / 2 + 4 + tol of its
//   centre line (the width of a stroke of w + 8); a filled Shape contains points inside it
//   (even-odd) or within tol of its edge. Flattened Shapes are cached per Shape object.
// hitPart(parts, x, y, tol) -> the last Part right under the point, else the last Part within
//   tol, else null (Requirements 6.6, 6.7).
// partBounds(part) -> { x0, y0, x1, y1 } for the Card and the screen's dot.
// textFor(table, code, key) and partText(parts, id, code) -> the text, English when the code
//   lacks it (Requirement 8.5).
// viewMessage(layer, part) -> { type: 'view', layer, part };
// parseView(body, partIds) -> { layer, part } for a known Layer and a known Part or null,
//   else null; layerCounts(viewers) -> { muscles: n, ... } (Requirements 2.5, 2.9).
```

### Texts (`texts.js`)

`LANGUAGES` is the `language` Feature's default list (EN, ES, PT, FR). `UI[code]` holds the Rail's labels and the two hint lines; `PARTS[id][code]` holds each Part's `[name, fact]`; `SCREEN` holds the screen's English labels; `LANGUAGE_NAMES` names each language in that language (Requirements 8.1 and 8.2).

### `app.js`: screen

- State per screen api in a `WeakMap`: `viewers`, the Screen_Record, a Map from phone id to `{ layer, part }` (Requirement 1.10).
- `onMessage(body, { from })` stores `parseView(body, PART_IDS)` when it is valid; `onLeave(phoneId)` deletes the phone's entry (Requirements 2.5 and 2.9).
- `draw(g, api)`:
  1. Paints the background as a radial gradient from #173843 at (800, 470) to #050d12 at radius 950, or the scene's colour #07131a when the context makes no gradient, then a faint grid every 40 units in rgba(124,255,178,.045) and a soft shadow under the feet (Requirements 2.2 and 2.3).
  2. Draws the mannequin: the skin with a drop shadow and a side light, the clipped shading, the faint muscle outlines and a rim (Requirement 2.1).
  3. Draws the panel: the title, the two intro lines, the five Layers with their colour dots, "far" and "very close", and "● n" next to each Layer that n phones show, from `layerCounts(viewers)` (Requirements 2.4 and 2.5).
  4. Draws a dot of radius 7 in `api.phoneColor(id)` at the centre of the bounds of each opened Part (Requirement 2.6).
  5. Draws "Being read in:" and `describeReaders(languages())`: each language name followed by " ×n" for 2 or more phones, joined by " · ", or "No phone yet: scan the QR code." when no phone reads or `language` is unavailable (Requirements 2.7 and 2.8).

### `app.js`: lens

State per lens api in a `WeakMap`: `mode` (`auto` or a Layer), `depth`, the time of the last frame, the open Part (`selected`), the last sent View_Message, the Rail (its Button_Slot remove functions, its column and buttons, and its signature) and the aimed Part (read by tests through `lensView(api)`).

- `setup` builds the Rail and refreshes it on `language.onChange`. Where the lens `api` has `addElement` and `document` (the phone and the Simulator), the Rail is a column of pills added over the view with its own style, on the edge away from the Holding_Side: the chosen mode ringed, and on Auto the Shown_Layer filled. With a bare `api` it is six Button_Slot buttons with the icons ◉ (chosen), ● (shown on Auto) and ○. The column goes away with the lens (Requirements 5.1 to 5.3, 5.8, 5.9 and 5.11).
- A press on a Rail button sets the mode, closes the Card, sends a View_Message and refreshes the Rail after the press handler returns (Requirements 5.4, 5.7 and 5.10).
- `draw(g, api, time)` runs only while the phone tracks the screen (the library calls it then). It steps the Depth from `api.pose().distance`, closes a Card the Shown_Layer no longer holds, refreshes the Rail when its signature (language, mode, Shown_Layer on Auto, Holding_Side) changes, and sends a View_Message when the Shown_Layer or the open Part changed (Requirements 4.1 to 4.7, 7.4, 7.6 and 7.7). It then draws the film, the skin, the two Layers around the Depth with their alpha, the highlights, the aimed Part's name, and the Card or the hint (Requirements 3.1, 3.5 to 3.9, 4.5, 6.4, 6.5, 7.1 and 7.5).
- The Aim_Point is `api.features.aim.aimPoint()`, or `api.viewCenter()` when `aim` is unavailable; the aimed Part is `hitPart` of the Shown_Layer with a tolerance of 4 scene units (Requirements 6.1 to 6.5).
- Text sizes are multiplied by the scene units per CSS pixel at the view's centre (from `viewCenter`, `toCss` and `toScene`, clamped to 0.2 to 20), so the name label (17 px), the Card (300 px wide) and the hint keep their size in phone pixels at any distance (Requirement 6.8).
- The Card sits to the right of the Part, or to its left near the scene's right edge, kept inside the scene, with a bar and a border in the Layer's colour (Requirement 7.1).
- `onTap(e, api)` hit-tests `e.x, e.y` against the Shown_Layer with a tolerance of 6 scene units and toggles the Card: a new Part opens, the open Part or no Part closes (Requirements 7.1 to 7.3).
- Every gradient is made through a helper that falls back to a plain colour when the context returns none, and every rounded rectangle falls back to `rect` (Requirement 1.13).

## Data Models

```
LayerId = 'muscles' | 'vessels' | 'organs' | 'nerves' | 'bones'
Mode = 'auto' | LayerId

Command = ['M', x, y] | ['L', x, y] | ['C', x1, y1, x2, y2, x, y]
        | ['E', cx, cy, rx, ry, rot] | ['R', x, y, w, h, r] | ['Z']
Shape = { d: Command[], w?: number, deco?: Command[][], marrow?: [x0, y0, x1, y1],
          axis?: number, c: { x, y }, radius: number }      // c and radius added at import
Part = { id: string, shapes: Shape[], paired?, color?, kind?, beats?, breathes?, ringed?, face? }
Layer = { id: LayerId, color: string, parts: Part[] }      // parts in drawing order

View_Message = { type: 'view', layer: LayerId, part: string | null }
Screen_Record = Map<phoneId, { layer: LayerId, part: string | null }>

Lens state = { mode: Mode, depth: number (0..4), last: number | null, selected: string | null,
               sent: string | null, rail: (() => void)[], railSignature, railBox, railButtons,
               aimed: string | null }

PARTS[id] = { en: [name, fact], es: [name, fact], pt: [name, fact], fr: [name, fact] }
UI[code] = { auto, muscles, vessels, organs, nerves, bones, hintMove, hintTap }
SCREEN = { title, intro: [line, line], layers: { [LayerId]: label }, far, near, tap, readIn, nobody }
```

## Error Handling

- If the `language` Feature is unavailable, the phone texts are in English and the screen shows the line for an empty room (Requirements 2.8 and 8.5).
- If the `aim` Feature is unavailable, the Aim_Point is `api.viewCenter()` (Requirement 6.3).
- If no Phone_Pose is known, `targetDepth` returns null and the Depth stays where it is (Requirement 4.7).
- While the phone does not track the screen, the library calls no `lens.draw` and delivers no tap.
- If the context makes no gradients or has no `roundRect`, the App draws plain colours and plain rectangles (Requirements 1.13 and 2.3).
- A malformed View_Message, or one with an unknown Layer or Part, is ignored by the screen (Requirement 2.5).
- A tap outside every Part closes the Card, and a tap with a non-finite point is ignored (Requirement 7.3).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: The layer follows the distance

For any distance, the Depth lies between 0 and 4, a closer phone heads for a Layer as deep or deeper, the phone shows the muscles at 2.4 Body_Heights or more and the bones at 1 Body_Height or less, a chosen Layer ignores the distance, and each crossfade step moves towards its target without overshooting. A lens driven by its handlers shows the muscles from afar, the bones up close, and a Layer picked on the Rail at once and at any distance.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.4, 5.5, 5.6, 5.7**

### Property 2: Mirroring is its own inverse and paired parts are symmetric

For any Shape, mirroring it twice gives it back; for any point and Paired_Part, the point is on the Part exactly when its mirror image is.

**Validates: Requirements 3.3**

### Property 3: The hit test gives the front-most part under the point

For any point, tolerance and Layer, `hitPart` returns the last Part right under the point, else the last Part within the tolerance, else null, and every one of the 54 Parts can be hit in its own Layer. A tap on a Part opens its Card and sends a View_Message, a second tap closes it, another Layer closes it, and the crosshair on a Part names it.

**Validates: Requirements 6.4, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.6, 7.7**

### Property 4: Every part and label has all four languages, with English as the fallback

For any Part id, Rail label or hint and for any language code, the lookup gives that language's text when the code is one of the four and the English text otherwise, and the table holds exactly the 54 Part ids with a name and a fact in each language. The Rail relabels when the Phone_Language changes.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**

### Property 5: The screen keeps one valid record per phone and forgets phones that leave

For any sequence of messages and leaves from several phones, the Screen_Record equals the last valid View_Message of each phone still in the room, every entry names a known Layer and a known Part or none, the legend's counts add up to the number of phones recorded, and the languages being read are described with their counts or with the line for an empty room.

**Validates: Requirements 1.10, 2.5, 2.7, 2.8, 2.9**

### Property 6: On real pages the rail has six buttons in the phone's language and a press reaches the screen

For any phone that joins the real Screen_Page, its Lens_Page starts `thumb`, `aim`, `language`, `zoom` and `numbers`, shows the six Rail buttons labelled in the Phone_Language, relabels them when the language changes, a press on a Layer button reaches the Screen_Record as a View_Message, and the Rail goes away when the lens stops.

**Validates: Requirements 5.1, 5.4, 5.11, 8.3**

### Property 7: The module follows the App contract and the template rules

For any import of the module, `validateApp` passes with the documented id, scene, background and Features; every View_Message is small JSON; and the screen and the lens draw, with Features missing, on a canvas that makes no gradients, without throwing.

**Validates: Requirements 1.1, 1.2, 1.3, 1.8, 1.11, 1.12, 1.13**

## Testing Strategy

`apps/inside-the-body/app.test.js` runs with `node --test`, prints nothing beyond the report and plays no sound (Requirement 9.3).

- **Unit tests** (same file): the contract test (Property 7) checks `validateApp`, the id, the scene, the background, the exact Features and the `aim` options, the size of every View_Message, and draws the screen and the lens on a fake canvas that paints nothing. The handler tests drive `app.lens.setup`, `app.lens.draw` and `app.lens.onTap` with a stub lens api (a pose at a given distance, a view centre, Button_Slot buttons) on that canvas: the lens shows muscles from afar and bones up close and the Rail overrides it (Property 1), a tap opens and closes a Card and the crosshair on the sternum names it (Property 3), and the Rail and the Card follow the phone's language (Property 4). The real-page test (Property 6) starts a Screen_Page and a Lens_Page in fake windows through the template's test server (`tests/helpers.js`, `tests/fake-dom.js`) and checks the six Rail buttons, their Spanish labels after `setLanguage('es')`, a press on Bones recorded by the screen, and the Rail gone after `lens.stop()`.
- **Property tests** (same file, `forAll` from `tests/rng.js` with fixed seeds): Property 1 (seed 101, 300 iterations), Property 2 (seeds 202 and 203, 200 and 400 iterations), Property 3 (seed 303, 600 iterations), Property 4 (seed 404, 300 iterations) and Property 5 (seed 505, 300 iterations), so every property over generated inputs runs at least 200 iterations. Each test is tagged with the feature name and the property number. Tag format: **Feature: inside-the-body, Property N: title**.
- The pixels (the Layers, the animations, the Card layout, the glyphs) are not checked in Node, because the fake canvas paints nothing. The Simulator_Check covers tracking, distance and touch, and the Phone_Check covers the look on a real phone (Requirements 9.5 to 9.9).

## Decisions

- **Rail as a column of pills.** The Rail is added with the lens api's `addElement` as a column of pills, on the edge away from the Holding_Side, and the Simulator shows the same column. Button_Slot buttons are used only for a bare api, as in the Node handler tests (Requirements 5.1 to 5.3).
- **An exact hit wins over the tolerance band.** `hitPart` checks every Part with no tolerance first and only then with the tolerance, so a thin line drawn over a Part (a rib over the sternum) does not hide it (Requirement 6.7).
- **Shared Shapes.** The heart of the vessels Layer and the brain of the nerves Layer use the organs' Shapes, so the three Layers line up exactly.
- **The French fact of the arm nerves** uses a plain description of the funny bone instead of a slang name.
