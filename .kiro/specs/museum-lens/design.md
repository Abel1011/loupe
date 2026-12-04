# Design Document

## Overview

Museum Lens is a Loupe app under `apps/museum-lens/`. The big screen shows a warm museum shelf, each of the three objects drawn as a real, slowly turning 3D render composited into the 2D Scene. A phone pointed at the screen sees a lit 3D Case behind glass, built with the `layer3d` Feature; it can pull one object out with `showcase`, read its Card, pinch and turn it, walk around it, and put it back. `thumb`, `zoom` and `numbers` add the standard template controls on top.

The app's own code:

- `apps/museum-lens/app.js` — the app module (contract shape, Features list, screen/lens `setup`/`draw`, the Action_Button, the Reticle, the Card_Panel, the Hint_Pill, the Taken_Out_Mark, the `dropped`-state reset of Decisions Part B).
- `apps/museum-lens/models.js` — builds the three procedural three.js objects and the lens's Case, from a `THREE` namespace the caller supplies. Shared, unchanged, by both pages.
- `apps/museum-lens/logic.js` — pure Node logic: `cardFor`, `fadeState`, the Holder book, `plateWidth`, `cardWidth`, `knotsFor`/`numberFromKnots`, the Khipu_Table, the hint/message/language-name texts, and the small `actionLabel` helper (see Requirement 7).
- `apps/museum-lens/app.test.js` — contract check and the Requirement 18 properties, run through `logic.js`'s exports (required, not optional, per Requirement 18.16).

Scope: this design, and the tasks that follow it, touch only `apps/museum-lens/` and `.kiro/specs/museum-lens/`, except the one accepted library change below (Part A).

## Architecture

```
apps/museum-lens/
  app.js        screen: Shelf drawing (background, Board, title, language count),
                        three.js renders composited per-object, Brass_Plates (English),
                        Taken_Out_Mark instead of a render while held
                lens:   Case (layer3d), Showcase_Objects, Reticle, Action_Button,
                        Brass_Plates (Phone_Language), Card_Panel, Hint_Pill,
                        fade of the two non-held objects, dropped-state reset
  models.js     buildAmphora(THREE), buildRosetta(THREE), buildKhipu(THREE, cordNumbers),
                buildCase(THREE) — pure given THREE, no module-level three.js import
  logic.js      OBJECT_IDS, LANGUAGE_CODES, OBJECT_COLOURS, CARD_BOOK, KHIPU_TABLE,
                cardFor, fadeState, createHolderBook/takeOut/returnObject/release/
                holderOf/heldIdOf/isOnShelf, knotsFor, numberFromKnots, plateWidth,
                cardWidth, actionLabel, HINTS, PUT_BACK_MESSAGES, LANGUAGE_NAMES
  app.test.js   contract + Requirement 18 properties
```

Features, in registry order (`layer3d` before `showcase` needs it; the contract's `normalizeFeatures` would reorder them even if listed otherwise, Requirement 1.2):

```js
features: ['thumb', 'layer3d', { name: 'showcase', options: { dropButton: false, returnButton: false } }, 'language', 'zoom', 'numbers']
```

`FEATURE_REGISTRY` (`lib/core/features/registry.js`) gives `layer3d: entry([], ['lens'])` and `showcase: entry(['layer3d'], ['screen', 'lens'])`: `layer3d` runs only on the lens, `showcase` runs on both pages (on the screen only for its own hold arbitration — no 3D there). This is why the screen's 3D rendering cannot go through either Feature and needs `loadThree()` instead (Requirement 4.3).

### Why the Holder bookkeeping lives in `logic.js`, separate from `showcase`

`showcase`'s own `createShowcaseBook` (`lib/core/features/showcase/index.js`) already guarantees one holder per object and one object per holder at the room level. Museum_Lens keeps its own small Holder record in `logic.js` because:

- The lens needs only *this phone's own* `Held_Id`, read directly from `showcase.holding()` — no book lookup needed at runtime for `fadeState`.
- `logic.js`'s Holder book exists so Requirement 18.8–18.10's properties are stateable and checked in Node, independent of the room, `showcase`'s internals, or a browser.

The screen keeps its own copy in step by feeding `showcase.onChange` records into `takeOut`/`returnObject`/`release`, so the pure book mirrors what `showcase` actually granted; this copy is what the screen's `draw` reads with `holderOf`/`heldIdOf` to decide whether to draw a render or a Taken_Out_Mark for each Object_Id (Requirement 2.6, 2.7).

## Components and Interfaces

### `models.js`

```js
// buildAmphora(THREE) -> THREE.Group, ~300 units tall, lathe profile, clearcoat
//   material, black-glaze foot/shoulder/neck/lip, tongue pattern, meander band,
//   four black-figure runners, two black tube handles (Requirement 4.5-4.7)
export function buildAmphora(THREE) { ... }

// buildRosetta(THREE) -> THREE.Group, ~240x290x52 slab, bevelled and chipped
//   edges, dark base, three incised text bands from canvas textures
//   (Requirement 4.8-4.9)
export function buildRosetta(THREE) { ... }

// buildKhipu(THREE, cordNumbers) -> THREE.Group, wooden stand, main cord,
//   14 pendant cords coloured from the Andean palette, a subsidiary cord on
//   every fourth, knots built from knotsFor(cordNumbers[i]) (hundreds highest,
//   then tens, then one long knot for the units, a figure-eight knot in place
//   of the long knot when the units digit is 1) (Requirement 4.10-4.12)
export function buildKhipu(THREE, cordNumbers) { ... }

// buildCase(THREE) -> THREE.Group in Scene_Space (x right, y down, z toward the
//   player): back wall plane at z -650, side walls at x 0 and 1600, top plane at
//   y 0 (#0b1a1e), board box 1600x28x610 with its top at y 660 from z -40 to -650,
//   base box from y 688 to 900 at z -50, six PointLight #ffd9a8 1.1 at
//   x 380/760/1140, y 200/520, z -170, no fall-off (Requirement 6.2-6.5)
export function buildCase(THREE) { ... }
```

The three object builders return groups with y up, centred on the origin, as the sizes above describe. Scene_Space has y down, so the lens wraps each model in a group mirrored in y (`scale.y = -1`) before giving it to `showcase.add`; a turn by π about x would also face the front of the Rosetta Stone away from the player, and three.js renders a mirrored object with its faces the right way. On the lens each object rests at (x, y, −330) of its Object_Place (Requirement 6.6).

Every canvas texture used by `buildRosetta`'s incised bands and the models' own surface detail is built in code with `document.createElement('canvas')` (no image or model file, Requirement 4.2); `models.js` takes `doc` as a parameter where it needs one, defaulting to `globalThis.document`, so the module itself has no browser-global reference at the top level and no static import of `lib/vendor/three` — it receives `THREE` from its caller (the lens's `layer3d.THREE` or the screen's `await loadThree()`), as Requirement 4.3 requires. This also keeps `models.js` outside the one static-import rule that otherwise would need enforcing by `tests/structure.test.js` (that test only scans `lib/` and `tests/apps/`, not `apps/`; Requirement 4.3 itself is what `app.test.js` checks for `models.js` and `app.js`, by grepping their source for `from '.../vendor/three` and finding none).

### `logic.js`

```js
export const OBJECT_IDS = Object.freeze(['amphora', 'rosetta', 'khipu']);
export const LANGUAGE_CODES = Object.freeze(['en', 'es', 'pt', 'fr']);
export const OBJECT_COLOURS = Object.freeze({ amphora: '#e08a4a', rosetta: '#b9c0c8', khipu: '#e3c27a' }); // Requirement 8.4
export const KHIPU_TABLE = Object.freeze([437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7]); // Requirement 17.13
export const CARD_BOOK = Object.freeze({ amphora: { en: {...}, es: {...}, pt: {...}, fr: {...} }, rosetta: {...}, khipu: {...} });

// cardFor(objectId, language) -> { name, date, text }
// - objectId not in OBJECT_IDS: throws TypeError naming objectId (Req 17.7).
// - language not in LANGUAGE_CODES: the 'en' Card (Req 9.4, 17 implicit via 18.2).
export function cardFor(objectId, language) { ... }

// fadeState(heldId) -> { amphora: boolean, rosetta: boolean, khipu: boolean }
// - heldId in OBJECT_IDS: that key false, the other two true.
// - heldId === null, or neither null nor an Object_Id: every key false (Req 17.8).
export function fadeState(heldId) { ... }

// createHolderBook() / takeOut(book, phoneId, objectId) / returnObject(book, phoneId, objectId)
// / release(book, phoneId) / holderOf(book, objectId) / heldIdOf(book, phoneId) / isOnShelf(book, objectId)
// Same shapes and rules as Requirement 9 (one holder per object, one object per
// holder, ignore a second request from an existing holder, release frees the object).

// knotsFor(number) -> { hundreds, tens, units }  (Req 17.6)
// - number not an integer 0..999: throws TypeError naming it (Req 17.9).
export function knotsFor(number) { ... }
// numberFromKnots({ hundreds, tens, units }) -> number, the inverse of knotsFor.
export function numberFromKnots(knots) { ... }

// plateWidth(textWidth) -> max(240, textWidth + 36)           (Req 3.10, 18.15)
export function plateWidth(textWidth) { ... }
// cardWidth(viewWidth) -> min(420, 0.4 * viewWidth)           (Req 14.11, 18.14)
export function cardWidth(viewWidth) { ... }

// actionLabel({ tracking, aimed, aimedTaken, heldId }) -> 'Point at the screen' | 'Pull out' | 'In use' | 'Aim at an object' | 'Back'
// A small pure helper for Requirement 7.5-7.8 and 7.14's five Action_Button states:
// - tracking is false: 'Point at the screen' (disabled), whatever else is set.
// - heldId is an Object_Id: 'Back' (enabled), regardless of aimed/aimedTaken.
// - else aimed is an Object_Id and not aimedTaken: 'Pull out' (enabled).
// - else aimed is an Object_Id and aimedTaken: 'In use' (disabled).
// - else (aimed is null): 'Aim at an object' (disabled).
export function actionLabel({ aimed, aimedTaken, heldId }) { ... }

// HINTS, PUT_BACK_MESSAGES, LANGUAGE_NAMES: plain objects keyed by Language_Code
// (fallback 'en' applied by the caller the same way as cardFor), Requirement 12.1, 12.3, 12.4, 12.6.
```

`actionLabel` only maps already-known inputs to a label and an enabled flag; it does not decide which Object_Id is "aimed" (that is the approximate on-screen hit test described below, which depends on `layer.project` and cannot run in Node). It is still useful as a pure, tested seam between "what is aimed and held" and "what the button shows."

### `app.js` — screen

- `setup(api)`: no `document`/`window` on the screen App api (unlike a Feature's context, confirmed in `lib/screen/screen-page.js`'s `api` object: only `roomId`, `screenNumber`, `audio`, `phones`, `phoneColor`, `sendToPhone`, `sendToAll`, `sendRetained`, `sendRetained`, plus `features`). The 3D setup therefore happens lazily on the first `draw(g, ...)` call, using `g.canvas.ownerDocument` to reach a `document` (see "3D on the Screen_Page" below). `setup` only subscribes to `api.features.showcase.onChange` to keep `logic.js`'s Holder book in step, and to `api.features.language.onChange` is not needed — `draw` reads `api.features.language.languages()` directly every frame (Requirement 2.3).
- `draw(g, api, time)`:
  1. Paints the background gradient, the faint circle grid, the warm glow, the Board, and the title "LOUPE · MUSEUM" (Requirement 3.2-3.5, 2.2).
  2. Lazily creates the offscreen 3D renderer on the first call (see below); once ready, renders the Shelf's three objects (minus any held one) into one offscreen canvas and `drawImage`s it onto `g` at the Shelf's rectangle; before it is ready, or if it never becomes ready, draws the three Object_Colour silhouettes instead so the Shelf, Board and title stay drawn and the app keeps running either way (Requirement 5.3).
  3. For every Object_Id the Holder book (`heldIdOf`/`holderOf`, kept in step from `showcase.onChange`) reports held, draws the Taken_Out_Mark instead (a dashed circle radius 100 and "Taken out", Phone_Colour of the holder from `api.phoneColor(phoneId)`) and skips that object in the 3D pass.
  4. Draws each Brass_Plate in English, text "name · date" from `cardFor(id, 'en')`, sized with `plateWidth` (Requirement 3.6-3.9, 15.4).
  5. Draws the list of languages being read from `api.features.language.languages()` as the "Being read in: ..." pill with its right edge at x 1580 (Requirement 2.3-2.5).
  6. For each held object whose transform `showcase` reports (`api.features.showcase.objects()`), paints the light spill on the glass (Requirement 2.9).
  7. Draws the steps bar at the bottom (Requirement 2.8).

#### 3D on the Screen_Page

```js
let three = null;       // { renderer, scene, camera, picture, objects: Map<id, { group, angle }> }
let loadFailed = false;

function ensureThree(g) {
  if (three || loadFailed) return;
  const doc = g.canvas.ownerDocument;
  loadThree().then((THREE) => {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(360, 360, false);
    renderer.setClearColor(0, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xfff0dd, 0x2a1810, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-400, 500, 800);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(30, 1, 10, 4000);
    camera.position.set(0, 0, 900);
    const objects = new Map();
    for (const [id, build] of BUILDERS) {
      const group = build(THREE);            // y up and centred, as this camera expects
      group.visible = false;
      scene.add(group);
      objects.set(id, { group, angle: Math.random() * 6 });
    }
    const picture = doc.createElement('canvas');
    picture.width = picture.height = 360;
    three = { renderer, scene, camera, picture, objects };
  }).catch(() => { loadFailed = true; });   // Requirement 5.3 fallback
}
```

`loadThree()` is async and `draw` cannot await inside a frame, so `ensureThree` is fire-and-forget: it runs once and later `draw` calls find `three` set or still `null`.

Each `draw`, once `three` exists, for each Object_Id on the Shelf: add `0.35 * dt` to its `angle` (`dt` in seconds from consecutive `time` values), show only that group with `rotation.y = angle`, call `renderer.render(scene, camera)`, clear `picture` and copy the renderer's canvas into it, then `g.drawImage(picture, x - side / 2, y - side / 2, side, side)` with `side = 2 * 900 * tan(15 degrees)` (about 482) at its Object_Place (Requirement 5.1, 5.2, 5.4). A held object is skipped and gets the Taken_Out_Mark instead. Before `three` is ready, or after `loadFailed`, each place shows a silhouette in its Object_Colour so the Shelf, Board, plates and title stay drawn (Requirement 5.3). Three small models rendered at 360 by 360 pixels is a light load for a laptop GPU.

### `app.js` — lens

- `setup(api)`: reads `api.features.layer3d` and `api.features.showcase`. If `layer3d.webgl === false` (`'off'`/`'unavailable'` per its own `state`/`webgl` getters), shows a message naming the missing 3D support (Requirement 4.4) and returns early — the Hint_Pill, Reticle and Card_Panel all depend on a 3D object to aim at or hold, so with no 3D there is nothing further the lens can usefully draw; this is the one place the requirements leave the "degraded layout" open (see "Decisions"). Otherwise:
  1. Builds `buildCase(api.features.layer3d.THREE)` and adds it with `layer3d.add(caseGroup)` (Requirement 6.1).
  2. Builds the three objects with `models.js`, using `layer3d.THREE`, and adds each with `showcase.add(id, object3d, restingPosition)` (Requirement 7.1-7.2 go through `showcase`'s own tap/drag handling — the app's `onTap`/`onDrag` are not used, per Requirement 7.12's "no `aim` Feature" and the existing `showcase` design already turning a tap or a drag-that-starts-on-an-object into a take-out).
  3. Keeps a `Map` from `id` to `{ object3d, restingPosition }` for the Part B reset and for the Reticle/Action_Button hit test below.
- `draw(g, api, time)`:
  1. `heldId = showcase.holding()`; for each object, eases its fade factor k toward 0.25 when `fadeState(heldId)` marks it faded, else toward 1, by 20 percent of the gap each frame (snapping under 0.01), and sets each of its materials' opacity to that material's own base opacity times k, transparent while k is below 1 (Requirement 13.1-13.3).
  2. For every `id` with `showcase.stateOf(id) === 'dropped'`, resets it to its resting pose (Part B, Decisions).
  3. Runs the aim test (below) to get `{ aimed, aimedTaken }` (both empty while holding, Requirement 8.5), computes `actionLabel({ tracking: api.tracking(), aimed, aimedTaken, heldId })`, and keeps one `buttonSlot` (`size: 'big'`) showing that label (Requirement 7.4-7.8). The real `buttonSlot` (`lib/ui/slots.js`) has no `update` and no `disabled` option, so the app removes the slot and creates a new one only when the label changes, and shows a disabled button ("In use", "Aim at an object") as a slot with a grey `color` whose `onPress` does nothing. The button is enabled exactly when the label is "Pull out" or "Back". Pressing it while enabled calls `showcase.ask(aimed)` (label "Pull out") or `api.features.showcase.giveBack()` (label "Back"), the same function the Return button would call, with `returnButton: false` leaving this button as the only back control — Requirement 7.9-7.10, 10.3. The handler reads the label state at press time, so a press that arrives after the object was already given back (for example by the leaving-holder reset) calls nothing, since `giveBack()` returns `false` when nothing is held.
  4. Eases each object's glow sprite toward 0.55 when it is aimed or held by this phone, else toward 0 (Requirement 8.2-8.3), and draws the Reticle on the view overlay at the view centre, in `OBJECT_COLOURS[aimed]` or rgba(255,255,255,.85) (Requirement 8.1, 8.6).
  5. If `heldId` is set, draws the Card_Panel (`cardFor(heldId, language)`) on the view overlay with the geometry of Requirement 14.5-14.12; else draws none (Requirement 14.1-14.3).
  6. Draws each Brass_Plate glued to the screen over the 3D board, in `api.features.language.language()` (fallback `'en'`), independently per phone (Requirement 15.1-15.3, 10.6).
  7. Shows the Hint_Pill (`HINTS[language]`, fallback `'en'`) while `heldId` is null, hidden otherwise (Requirement 12.1-12.2).
  8. **Tap on another object while holding (open point c, settled).** The app registers `onTap`; a tap that arrives while `heldId` is set and lands on another Museum_Object shows `PUT_BACK_MESSAGES[language]` with the held object's name and " (↩ Back)" for 1.6 seconds (Requirements 7.11, 12.3). Nothing else shows it. The Simulator_Check records whether `showcase` lets the tap reach the app; if it never does, the message is removed (see Decisions in the requirements).

#### Reticle colour and glow, and the aim test

**View overlay.** The lens adds one canvas with `api.addElement`, made with `api.document`, placed over the whole view and sized to it in CSS pixels times the device pixel ratio. Each `draw` clears it and paints, in CSS pixels, the Reticle (Requirement 8.6), the Hint_Pill (Requirement 12.1), the Card_Panel and its line (Requirement 14), and the timed messages (Requirements 7.14, 12.3, 12.4). These items stay fixed in the view while the shelf moves under them.

**Glow.** The app owns the three.js group it gives to `showcase.add`, so it adds a `THREE.Sprite` child to each: a 128 by 128 radial gradient canvas texture (white at the centre to transparent), tinted with the Object_Colour, additive blending, `depthWrite: false`, opacity 0, scaled to 3.2 times the object's radius divided by the object's current scale. The glow wraps the object and turns and moves with it.

`showcase` keeps its own hit test (`pick`, `hitDistance`) private, so the app repeats an approximate version of it to find the Aimed_Object: for each `id` the app added, project its three.js object's current position with `layer3d.project(point)` to CSS px, and compare the distance to the Reticle's own CSS point against a fixed threshold (36 px, the same `MIN_HIT_PX` `showcase` itself uses, re-declared locally since `lib/index.js` does not export it (the Feature file does, but an app imports only from `lib/index.js`) — a literal copy of a private constant, acceptable because it is a presentation threshold, not a correctness-critical one: a wrong Aimed_Object only changes which hint or render highlight shows, never which object `showcase.ask` actually grants, since the app always asks for the id `showcase.ask(id)` the button computed as aimed and `showcase` itself re-validates it). The nearest `id` with `showcase.stateOf(id)` in `{'rest', 'dropped'}` within the threshold is `aimed`; the nearest one in state `'taken'` within the threshold, when no `'rest'`/`'dropped'` one qualifies, sets `aimedTaken = true` instead (Requirement 7.6).

### Keeping `logic.js`'s Holder book in step (screen)

The screen's `showcase.onChange` listener calls `takeOut`/`returnObject`/`release` on `logic.js`'s own Holder book, so `heldIdOf`/`holderOf` are an accurate, testable mirror of what `showcase` granted, used by the screen's `draw` to decide the Taken_Out_Mark (step 3 above). The Holder book's own correctness is what Requirement 18.8-18.10's properties check in Node, independent of the room.

## Data Models

```
Card = { name: string, date: string, text: string }   // text.length <= 280 (Requirement 16.3)
CardBook = { [objectId]: { en: Card, es: Card, pt: Card, fr: Card } }
FadeState = { amphora: boolean, rosetta: boolean, khipu: boolean }
HolderBook = { [objectId]: phoneId | null }   // opaque to callers
KnotGroups = { hundreds: number, tens: number, units: number }   // each 0..9
```

## Error Handling

- `cardFor` throws `TypeError` naming the Object_Id when it is not one of `OBJECT_IDS` (Requirement 17.7); falls back to English for an unknown language, never throwing for that (Requirement 9.4, 18.2).
- `fadeState` never throws: anything other than `null` or an Object_Id is "nothing held" (Requirement 17.8).
- `knotsFor` throws `TypeError` naming the value when it is not an integer 0..999 (Requirement 17.9); `numberFromKnots` is total over any `KnotGroups`-shaped object (it is only ever called with one `knotsFor` produced).
- If `layer3d` is `unavailable` or has no WebGL on the lens, the message shows and the app returns early from `setup` with no 3D content added (Requirement 4.4); `showcase` would itself fail to start without `layer3d` (its `startLens` throws when `ctx.features?.layer3d` is missing), degrading to `api.features.showcase = { state: 'unavailable', error }` automatically.
- If `loadThree()` rejects, or the offscreen `webgl2` context cannot be made, on the screen, `loadFailed` is set once and every later `draw` keeps painting the Shelf, Board, title and Brass_Plates with the Object_Colour silhouette fallback instead of a 3D render (Requirement 5.3).
- Action_Button handlers never let a `showcase.ask`/`giveBack` exception surface: both already return `false` for a refused request rather than throwing.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Cards are complete

For all Object_Ids and all Language_Codes, `cardFor(objectId, language)` returns a Card whose `name`, `date` and `text` are non-empty strings.

**Validates: Requirements 18.1**

### Property 2: Unknown languages fall back to English

For any Object_Id and for any string that is not one of the four Language_Codes, `cardFor(objectId, language)` returns the same Card as `cardFor(objectId, 'en')`.

**Validates: Requirements 18.2**

### Property 3: Card names are distinct within a language

For all Language_Codes, the three Cards of `amphora`, `rosetta` and `khipu` in that language have pairwise different `name` values.

**Validates: Requirements 18.3**

### Property 4: Card text never exceeds the cap

For all Object_Ids and all Language_Codes, the `text` of `cardFor(objectId, language)` is 280 characters or fewer.

**Validates: Requirements 18.4**

### Property 5: An unknown Object_Id is rejected by name

For any value that is not one of the three Object_Ids, calling `cardFor(value, language)` throws a `TypeError` whose message contains that value.

**Validates: Requirements 17.7**

### Property 6: Fade_State marks exactly the other two objects

For all Object_Ids used as `heldId`, `fadeState(heldId)` marks that Object_Id as not faded and both other Object_Ids as faded; for `heldId === null`, and for any value that is neither `null` nor an Object_Id, `fadeState` marks no Object_Id as faded. For every call, the result has exactly one key per Object_Id and no other key.

**Validates: Requirements 18.5, 18.6, 18.7, 17.8**

### Property 7: Holder bookkeeping keeps one holder per object and one object per holder

For all sequences of `takeOut`, `returnObject` and `release` actions drawn from up to three phone ids and the three Object_Ids, after every action the Holder book has at most one phone recorded against each Object_Id, and at most one Object_Id recorded against each phone.

**Validates: Requirements 18.8**

### Property 8: Releasing a phone returns its object to the Shelf

For all sequences of actions and for any phone that is released while holding an Object_Id, the Holder book reports that Object_Id as on the Shelf (`holderOf` returns `null`) immediately after the release, and reports no Object_Id against that phone.

**Validates: Requirements 18.9**

### Property 9: Take-out then return is a round trip

For all Object_Ids and all starting Holder books where the Object_Id is on the Shelf, taking it out and then returning it by the same phone leaves the Holder book equal (by value) to the book before the take-out.

**Validates: Requirements 18.10**

### Property 10: Khipu knot encoding is a round trip, with digits in range

For all integers from 0 to 999, `numberFromKnots(knotsFor(number))` equals `number`, and the `hundreds` and `tens` of `knotsFor(number)` are each 0 to 9 and `units` is 0 to 9.

**Validates: Requirements 17.6, 18.11, 18.12**

### Property 11: `cardWidth` never exceeds its two bounds

For all view widths above 0, `cardWidth(viewWidth)` returns a value that is at most 420 and at most 0.4 times the view width.

**Validates: Requirements 18.14**

### Property 12: `plateWidth` never goes below its two bounds

For all text widths of 0 or more, `plateWidth(textWidth)` returns a value of at least 240 and at least `textWidth + 36`.

**Validates: Requirements 18.15**

**Property reflection.** Property 6 already covers the "neither null nor an Object_Id" branch that Requirement 17.8 also names, so no separate property restates it. Property 7 (the general sequence invariant) already implies the "ignore a second request from an existing holder" rule of Requirement 9.7/4.7 — a holder that already holds an object can gain no second one without breaking the "at most one Object_Id per phone" invariant, so that requirement is validated by Property 7 rather than a separate statement. Property 8 is kept separate from Property 7 because it states a *result* (the object becomes free) that an upper-bound invariant alone does not pin down. Property 9 is kept separate from Property 8 because round-tripping through the same phone's own return is a different action than a release by a different mechanism (disconnection). `actionLabel` (Requirement 7.5-7.8) and the fixed `Khipu_Table`/`CARD_BOOK` values (Requirement 16.2, 17.13) are exercised as unit examples, not properties: each has only five (label) or one (fixed table) concrete cases to check, not a space worth generating random inputs for.

## Testing Strategy

- **Unit tests** (`apps/museum-lens/app.test.js`): `validateApp` on the imported module and its exact Features list (Requirement 20.4); the five `actionLabel` cases; the fixed `KHIPU_TABLE` equals the 14 numbers in order (Requirement 17.13); one `cardFor` example per Object_Id confirming the English Card's `name`/`date` match Requirement 16.2's text; a direct iteration over `CARD_BOOK` asserting every `text.length <= 280` as a second, fixed-data check alongside Property 4's generated one; a check that neither `app.js` nor `models.js` contains the string `lib/vendor/three` or `'../vendor/three` (Requirement 4.3, read with `fs.readFileSync` the same way `tests/structure.test.js` scans files, since `app.test.js` cannot import `tests/structure.test.js`'s helpers).
- **Property tests** (same file, a small seeded `forAll(seed, count, check)` helper written inside the file — `app.test.js` imports only `lib/index.js` and its own files, so it cannot import `tests/rng.js`; at least 100 iterations each): Properties 1–12 above, **all required tasks** per Requirement 18.16, not optional. Properties 7–9 use a generator of random action sequences (`takeOut`/`returnObject`/`release` with phone ids drawn from a small pool and random Object_Ids) and check the invariant after every step.
- `models.js` is exercised only by a smoke check that `buildAmphora`/`buildRosetta`/`buildKhipu`/`buildCase` run without throwing, given the real vendored `THREE` namespace obtained the one way the app itself is allowed to reach it — `await loadThree()` from `lib/index.js` (a dynamic import, not a static one, so this does not reintroduce the static-import rule the design avoids elsewhere). Its visual correctness (silhouette shape, colours, textures, knot style) is not covered by a Node property; Requirement 21's Simulator_Check and Phone_Check are where it is judged, per the requirement's own note that the Simulator's camera picture cannot show the app's drawing.
- Page-level and Simulator/Phone checks (Requirement 21) are out of scope for `logic.js` properties; they are run through `tests/apps.test.js`-style contract checks plus the Simulator_Check and Phone_Check procedures, by a person or an agent with `@loupe-sim`, not by `node:test` properties.

## Decisions

### Part A — the `dropButton` and `returnButton` options and `loadThree()`: the one accepted library change

All three are decided by the user (Requirement 19) and made together, in one `lib/` commit before the app depends on them.

**`dropButton` and `returnButton` on `showcase`.** `startHold` in `lib/features/showcase/index.js` (checked against the real code) builds the button list unconditionally today:

```js
removeButtons = [
  ctx.buttonSlot({ label: DROP_LABEL, onPress: ctx.guard(drop) }),
  ctx.buttonSlot({ label: RETURN_LABEL, onPress: ctx.guard(giveBack) }),
];
```

`checkOptions` in `lib/core/features/showcase/index.js` accepts only `drag`, `turn`, `pinch`, `tilt` (`DEFAULT_OPTIONS = Object.freeze({ drag: true, turn: true, pinch: true, tilt: true })`, line 391). The change:

1. `lib/core/features/showcase/index.js`: `DEFAULT_OPTIONS` becomes `{ drag: true, turn: true, pinch: true, tilt: true, dropButton: true, returnButton: true }`. `checkOptions`'s body needs no change (it derives the known names from `Object.keys(DEFAULT_OPTIONS)` and rejects a non-boolean with `showcase: the option "<name>" must be true or false`), only its doc comment, which should mention both new options.
2. `lib/features/showcase/index.js`: `startHold` builds the list from the options, each button only when its option is true:

   ```js
   removeButtons = [
     ...(opts.dropButton ? [ctx.buttonSlot({ label: DROP_LABEL, onPress: ctx.guard(drop) })] : []),
     ...(opts.returnButton ? [ctx.buttonSlot({ label: RETURN_LABEL, onPress: ctx.guard(giveBack) })] : []),
   ];
   ```

   `endHold` already loops over `removeButtons`, so an empty or one-item list needs no other change. `drop()`, `giveBack()`, the room messages and the screen side stay as they are. The `giveBack` function is part of the returned Feature_Api (`giveBack` at line 574), so the app can call it with no button.
3. `lib/index.js`: `loadThree()` (below).
4. Tests to extend: `tests/features/showcase-touch.test.js`'s option tests (the default object gains `dropButton: true, returnButton: true`; the unknown-option message's "known" list gains `, dropButton, returnButton`; `dropButton: 'no'` and `returnButton: 'no'` each throw `/"dropButton" must be true or false/` and `/"returnButton" must be true or false/`; `checkOptions({ returnButton: false })` returns `returnButton: false` with the other five `true`) and `tests/features/showcase-page.test.js` (added cases: with `dropButton: false`, after a tap `phone.button('Return')` exists and `phone.button('Drop')` is `null`; with `returnButton: false`, `phone.button('Drop')` exists and `phone.button('Return')` is `null`; with both `false`, neither exists, while the Feature api's `giveBack()` still puts the object back to `'rest'` and returns `true`; with both default, both buttons exist as before).

**`loadThree()` on `lib/index.js`.**

```js
export async function loadThree() {
  return import('./vendor/three/three.module.js');
}
```

added next to the other re-exports, and `API` in `tests/structure.test.js` gains `'loadThree'`.

**A second structure test must also change, beyond the public-exports name.** `tests/structure.test.js`'s `'only the 3D Features import lib/vendor/three'` test scans every source file under `lib/` (including `lib/index.js`) for *any* string literal that looks like an import specifier — `(?:from\s*|import\s*\(?\s*)['"`]([^'"`]+)['"`]` — which matches a dynamic `import('../vendor/three/...')` call just as it matches a static one. Adding `loadThree()` to `lib/index.js` would make that test fail, because `lib/index.js` is not in its `allowed` list (`layer3d`, `showcase`). Requirement 19.9 names this change, and this check needs its `allowed` list to include `path.join(ROOT, 'lib', 'index.js')` (as a file, not a directory — the `inside()` helper already compares a file path to a directory path with `===` or a prefix match, so adding the exact file path to the allow-list, checked with `allowed.some((p) => file === p || inside(file, p))`, is enough without widening it to every file in `lib/`). The library commit does not pass `npm.cmd test` without it.

**Why the Drop and Return buttons need a `lib/` change at all.** An app has no DOM access and a Feature must not touch another Feature's elements, so no app-level way exists to omit a button `showcase` creates for itself. The user accepted this one edit outside `apps/museum-lens/` and `.kiro/specs/museum-lens/`.

**Commit discipline.** This commit adds only the files it touches, by exact path — `lib/core/features/showcase/index.js`, `lib/features/showcase/index.js`, `lib/index.js`, `tests/structure.test.js`, `tests/features/showcase-touch.test.js`, `tests/features/showcase-page.test.js` — never `git add -A` or `git add .`, confirmed with `git status` before committing. The app's own commits add only `apps/museum-lens/` and `.kiro/specs/museum-lens/`. Abel Mendez is the sole author of both, with no co-author or AI attribution line.

### Part B — a Holder who leaves: the lens resets a `dropped` object to its resting pose

`showcase`'s own `book.leave(phoneId)` (`lib/core/features/showcase/index.js`) puts a left holder's object into state `'dropped'` at its last reported transform (or `'rest'` if it never reported one). There is no option and no screen-side method to force `'rest'`. With `dropButton: false`, leaving the room is the only way left to reach `'dropped'` (Requirements 9.5, 9.6). The lens's `draw`, every frame, resets any `id` whose `showcase.stateOf(id) === 'dropped'` to its own kept `restingPosition` with identity rotation and scale — overriding what `showcase` placed there, which it still privately calls `'dropped'` but which this app never shows as anything but back on the Shelf. The object stays free to take out, since `showcase` treats `'rest'` and `'dropped'` alike for `ask`/`pick`. The aim test above does the same (`'dropped'` counts like `'rest'`).

### Known limitations (requirements the real APIs cannot fully meet)

**The Aimed_Object computed by the app can disagree, briefly, with the one `showcase.ask` would actually grant.** `showcase`'s own `pick()`/`hitDistance()` (the ground truth used when a tap is received) are private to the Feature; the app's own aim test is a parallel, approximate reimplementation using `layer3d.project` and a copied threshold constant. The two should normally agree (both work from the same projected positions), but the app's button only ever calls `showcase.ask(aimed)` with whatever id the app itself computed as nearest, so a mismatch — if the thresholds ever drift apart — shows as the button occasionally reading "Pull out" for an id that `showcase.ask` then refuses (returns `false`), which the app does not currently surface as a message. This is accepted as a minor, self-correcting UI case (the next frame's aim test will usually re-settle), not a data-integrity problem, since `showcase.ask`'s own refusal is authoritative and the Holder book Properties 7-9 do not depend on which id the button guessed.
