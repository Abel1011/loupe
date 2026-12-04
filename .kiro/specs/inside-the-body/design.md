# Design Document

## Overview

Inside the Body is one App in `apps/inside-the-body/`. The screen draws the mannequin, the legend and the languages read; each phone draws the X-ray layers in Scene_Coordinates on the layer the Lens_Page glues to the screen. The App's pure parts (layer from distance, mirroring, hit test, text lookup, the screen's record) live in `logic.js` and are tested in Node with generated inputs. The shapes are pure data in `anatomy.js`, computed once at import with no side effects. The texts are a table in `texts.js`.

## Architecture

```
apps/inside-the-body/
  app.js        the App: contract, screen drawing and record, lens drawing, rail, aim and tap
  anatomy.js    shapes and parts: skin, 54 parts in five layers, mirrored pairs, shortened arms
  texts.js      UI labels and hints per language, the screen's English labels, 54 part texts x 4 languages
  logic.js      pure functions: depth from distance, mirroring, flattening and hit test, text lookup, view messages
  app.test.js   property tests, handler tests with a stub api, a real-page test
  README.md     what it is, how to open it, which Features it uses
```

`app.js` imports `anatomy.js`, `logic.js` and `texts.js`; `anatomy.js` imports `logic.js`. None import the library: the App needs no library helper. The tests import `lib/index.js` and the template's test helpers.

## Components and interfaces

### Shapes (`anatomy.js`)

A Shape is `{ d, w?, deco?, marrow?, axis? }`. `d` is a list of commands `['M',x,y]`, `['L',x,y]`, `['C',x1,y1,x2,y2,x,y]`, `['E',cx,cy,rx,ry,rot]`, `['R',x,y,w,h,r]`, `['Z']`. Helpers `spindle` (a muscle belly), `longBone` (shaft and two knobs), `box` and thick lines build them. At import each Paired_Part gets its mirrored Shapes (`mirrorShape`), every Shape gets its arm points shortened (`armY`: points below y = 250 and out at the side move 20 % towards the shoulder), and is measured (`c` centre, `radius`, fibre `axis`). The heart of the vessels Layer and the brain of the nerves Layer share the organs' Shapes. `LAYERS` lists the five Layers with colour and Parts in drawing order.

### Pure logic (`logic.js`)

- `depthFromDistance(distance)`: `clamp((2.4 - distance / 860) / 0.35, 0, 4)`, null for a non-finite distance. `layerIndex(depth)` rounds to the Shown_Layer. `targetDepth(mode, distance)` is the chosen Layer's index, or the distance's Depth on Auto. `approachDepth(depth, target, dt)` moves by `1 - exp(-dt / 220 ms)` of the gap; a null target keeps the Depth.
- `mirrorX(x) = 1600 - x`, `mirrorCommand`, `mirrorShape` (also mirrors `deco`, `marrow` and `axis`).
- `flatten(d)` samples curves (10 steps) and ellipses (24 points) into polylines. `shapeContains(shape, x, y, tol)`: a thick line contains points within `w / 2 + 4 + tol` of its centre line (the width of a stroke of `w + 8`); a filled Shape contains points inside it (even-odd) or within `tol` of its edge. Flattened Shapes are cached per Shape object. `hitPart(parts, x, y, tol)` returns the last Part right under the point, else the last Part within `tol` (an exact hit wins, so the ribs' tolerance band does not hide the sternum). `partBounds(part)` gives the Part's box for the Card and the screen's dot.
- `textFor(table, code, key)` and `partText(parts, id, code)` fall back to English.
- `viewMessage`, `parseView(body, partIds)` (null unless a known Layer and a known Part or null) and `layerCounts(viewers)`.

### Screen (`app.js`)

State per screen api in a `WeakMap`: `viewers`, a Map from phone id to `{ layer, part }`. `onMessage` stores a parsed View_Message, `onLeave` deletes it. `draw` paints the background with a radial gradient and a faint grid, the mannequin (skin with a shadow and side light, clipped shading, faint muscle outlines, a rim), the panel (title, intro, legend with counts), a dot in `api.phoneColor(id)` on each opened Part, and `describeReaders(languages())`.

### Lens (`app.js`)

State per lens api in a `WeakMap`: `mode` (`auto` or a Layer), `depth`, the open Part, the last sent View_Message, the Rail's remove functions and its signature, and the aimed Part (for tests through `lensView(api)`).

- `setup` builds the Rail and refreshes it on `language.onChange`. Where the lens `api` has `addElement` (the phone and the Simulator) the Rail is a column of pills added over the view, on the edge away from the holding thumb (the chosen mode ringed, the Layer shown on Auto filled); with a bare `api` it is six Button_Slot buttons. The column goes away with the lens.
- `draw(g, api, time)` (only while tracking): steps the Depth from `api.pose().distance`, closes a Card the Shown_Layer no longer holds, refreshes the Rail when its signature (language, mode, Shown_Layer on Auto) changes, sends a View_Message when it changes, then draws the film, the skin, the two Layers around the Depth with their alpha, the highlights, the name label, the Card or the hint. Text sizes are multiplied by the scene units per CSS px at the view's centre (from `viewCenter`, `toCss` and `toScene`).
- `onTap(e, api)` hit-tests `e.x, e.y` against the Shown_Layer and toggles the Card.
- Every gradient is made through a helper that falls back to a plain colour when the context returns none (the fake canvas of the tests and the Simulator tool).

## Data models

| Value | Shape |
| --- | --- |
| View_Message | `{ type: 'view', layer: 'muscles' \| 'vessels' \| 'organs' \| 'nerves' \| 'bones', part: string \| null }` |
| Screen record | `Map<phoneId, { layer, part }>` |
| Part | `{ id, shapes: Shape[], paired?, color?, kind?, beats?, breathes?, ringed?, face? }` |
| Part texts | `PARTS[id] = { en: [name, fact], es: [...], pt: [...], fr: [...] }` |
| UI texts | `UI[code] = { auto, muscles, vessels, organs, nerves, bones, hintMove, hintTap }` |

## Correctness Properties

### Property 1: The layer follows the distance

*For any* distance, the Depth lies between 0 and 4, a closer phone never heads for a shallower Layer, the phone shows the muscles at 2.4 Body_Heights or more and the bones at 1 Body_Height or less, a chosen Layer ignores the distance, and each crossfade step moves towards its target without overshooting. A lens driven by its handlers shows the muscles from afar, the bones up close, and a Layer picked on the Rail at any distance.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 4.2, 4.3**

### Property 2: Mirrored pairs are symmetric

*For any* Shape, mirroring it twice gives it back; *for any* point and Paired_Part, the point is on the Part exactly when its mirror image is.

**Validates: Requirements 2.2**

### Property 3: The hit test names the front-most part

*For any* point, tolerance and Layer, `hitPart` returns the last Part right under the point, else the last Part within the tolerance, else null; every one of the 54 Parts can be hit in its own Layer. A tap on a Part opens its Card and sends a View_Message, a second tap closes it, another Layer closes it, and the crosshair on a Part names it.

**Validates: Requirements 5.2, 5.3, 6.1, 6.2, 6.3, 6.5**

### Property 4: Every text exists in four languages, with English as the fallback

*For any* Part id, Rail label or hint and *for any* language code, the lookup gives that language's text when the code is one of the four, and the English text otherwise; the table holds exactly the 54 Part ids with a name and a fact in each language. The Rail relabels when the Phone_Language changes.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 5: The screen keeps one valid record per phone

*For any* sequence of messages and leaves from several phones, the screen's record equals the last valid View_Message of each phone still in the room, every record names a known Layer and a known Part or none, and the legend's counts add up to the number of phones recorded.

**Validates: Requirements 1.3, 1.5, 1.6, 8.4**

### Property 6: On real pages the rail works in the phone's language

*For any* phone that joins the real Screen_Page, its Lens_Page starts `thumb`, `aim`, `language`, `zoom` and `numbers`, shows the six Rail buttons labelled in the Phone_Language, relabels them when the language changes, and a press on a Layer button reaches the screen's record as a View_Message, and the Rail goes away when the lens stops.

**Validates: Requirements 4.1, 4.2, 7.3**

### Property 7: The module follows the App contract

*For any* import of the module, `validateApp` passes with the documented id, scene, background and Features; every View_Message is small JSON; and the screen and the lens draw on a canvas that makes no gradients without throwing.

**Validates: Requirements 8.1, 8.2, 8.4, 8.5**

## Error handling

| Case | Behaviour |
| --- | --- |
| `language` unavailable | Texts in English; the screen lists no languages |
| `aim` unavailable | The Aim_Point is `api.viewCenter()` |
| No Phone_Pose | The Depth stays where it is |
| Not tracking | The library does not call `lens.draw`; taps are not delivered |
| A context without gradients or `roundRect` | Plain colours and plain rectangles |
| A malformed or unknown View_Message | Ignored by the screen |
| A tap outside every Part | Closes the Card |

## Testing strategy

`apps/inside-the-body/app.test.js` runs with `node --test` and is silent.

| Test | Property |
| --- | --- |
| the module follows the App contract and the template rules | 7 |
| the layer follows the distance, muscles far and bones close (forAll, seed 101) | 1 |
| the lens shows muscles from afar and bones up close, and the rail overrides it | 1 |
| mirroring is its own inverse and paired parts are symmetric (forAll, seeds 202, 203) | 2 |
| the hit test gives the front-most part under the point (forAll, seed 303) | 3 |
| a tap opens the part's card and a second tap closes it | 3 |
| every part and label has all four languages, with English as the fallback (forAll, seed 404) | 4 |
| the rail and the card follow the phone's language | 4 |
| the screen keeps one valid record per phone and forgets phones that leave (forAll, seed 505) | 5 |
| on real pages the rail has six buttons in the phone's language and a press reaches the screen | 6 |

The pixels (layers, animations, card layout, glyphs) are not checked in Node because the fake canvas cannot paint; the Simulator check (loupe-sim) covers tracking, distance and touch, and the user checks the look on a real phone (Requirement 9.4).
