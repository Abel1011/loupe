# Loupe

Loupe is a template for apps where a phone becomes a magic lens over a big screen: a laptop, a TV or a projector. The big screen shows one picture for everybody. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it by touching what it sees.

**Try it:** [loupe.botsperu.com](https://loupe.botsperu.com) (the big screen and the Simulator of each app, no install).

![How Loupe works: the big screen draws the scene inside a strip of coded markers with a QR code to join; each phone finds the markers and draws its own layer glued to the screen; touches land in scene coordinates](home/how-it-works.webp)

The library does the hard parts:

- finding the screen in the phone's camera, using coded markers drawn in a light strip along the edges of the whole window;
- computing the homography (the perspective transform) every frame, and smoothing it;
- the shared room that joins the screen and the phones, with automatic reconnect;
- touch: tap, drag, pinch and twist, reported in scene coordinates;
- 20 optional [Features](#features) an app turns on by name: drawing, a wand, a 3D layer, a shared clock and more.

An app only brings its content: what the screen draws and what each phone's layer shows.

Loupe runs on a laptop with Node and needs no accounts, keys or installs on the phone. It has no package dependencies. The only third-party code is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) and [three.js](https://threejs.org/) (MIT, the 3D Features only), copied unchanged into `lib/vendor/` next to their licences. The camera picture never leaves the phone.

## Run it

You need Node 22 or later.

```
npm start
```

The server listens on port 3000 (set `PORT` to change it) and prints two addresses:

- **Screen page:** `http://localhost:3000/screen?app=/tests/apps/counter-app.js`. Open it on the big screen.
- **Simulator:** `http://localhost:3000/simulator?app=/tests/apps/counter-app.js`. The screen and a simulated phone side by side, to develop without a phone. The phone is laid out at a real phone's size (412 x 732 CSS px) and shown smaller, so an app's controls sit as they will on a phone. Drag on the phone to touch, Shift + drag to pinch, Alt + drag to twist, right drag or the wheel to move the camera. Pressing or turning the wheel on a phone selects it, and the panel below the phones drives the selected phone:
  - **+ Second phone** adds another phone in the same room, up to three, and a selector picks which one the panel drives.
  - **Distance**, **Turn**, **Tilt** and **Rotate** sliders move the camera, and the presets **Front**, **Close to a corner**, **Steep angle** and **Far** jump to a pose.
  - **Landscape** turns the selected phone on its side: a wide view and a wide camera picture, as a real phone held sideways.
  - **Hand shake** adds a small tremor to the view. **Hand in front of the screen** hides part of the screen, and **Hand position** moves it.
  - **Flick ↑**, **Flick →**, **Twist ↻** and **Shake** move the phone like a hand does, for the `wand` Feature. **Blow (hold)** sends a blow to the phone's microphone, for the `mic` Feature.
  - **Realistic camera** (or `?realistic` in the address) adds blur, noise and vignette to the camera picture, each with its own control.
  - The screen view outlines where each phone's camera looks.

### With real phones

Phones need HTTPS to use the camera, and the server speaks plain HTTP. Run a tunnel yourself, for example with [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/):

```
cloudflared tunnel --url http://localhost:3000
```

Then open the screen page with the tunnel's public address in the `public` parameter:

```
http://localhost:3000/screen?app=/tests/apps/counter-app.js&public=https://<your-tunnel>.trycloudflare.com
```

The join QR code on the screen now points to the tunnel. Players scan it with Chrome on Android, allow the camera, and point the phone at the screen.

To try every Feature on real phones, open `http://localhost:3000/tests/manual.html?public=https://<your-tunnel>.trycloudflare.com`. It links to one test app per Feature, with a line on what to check, and passes the tunnel address on to each screen link.

### On a server

The `Dockerfile` runs the whole of Loupe (pages, room relay and Simulator) in one Node process on port 3000, with no dependencies to install. Put it behind an HTTPS proxy, as Dokploy, Traefik or Caddy do: phones need HTTPS for the camera, and the pages then use `wss://` for the room on the same address, so the QR code needs no `public` parameter. The home page (`/`) links to each app's big screen and Simulator.

With Dokploy: create an Application from this GitHub repository, choose the Dockerfile build type, add a domain with HTTPS (Let's Encrypt) pointing to container port 3000, and deploy. WebSockets pass through the proxy as they are.

### Several screens

The server has eight marker blocks, so up to eight screens (in any rooms) get markers of their own; a ninth would share a block with the first. Up to three screens can share one room. Open the first screen page as usual, then open the second and the third with that room's id in the `room` parameter (it is the `room` in the join link under the QR code):

```
http://localhost:3000/screen?app=/tests/apps/counter-app.js&room=<room id>
```

Each screen gets its own screen number and so its own markers, and every screen's QR code leads to the same room. A fourth screen is refused ("room full"). A screen that drops keeps its number for its grace period and gets it back when it reconnects; after that its number is free again. Each screen runs its own copy of the app and hears every phone join and leave.

A phone looks for the markers of every screen in the room and follows the one it sees. `api.screenNumber()` and `api.screens()` on the lens name the screen in view and all of them, `onScreenChange({ screen, previous }, api)` in the app's `lens` part runs when the phone turns to another screen, and Features get the same through `screenNumber()`, `screens()` and `onScreenChange(fn)` on their context. `sendToHost` goes to the screen in view (the room's first screen until the phone has seen one). While a room has several screens, `onMessage` on the lens also gets `screen`, the number of the screen that sent the message. In a room with one screen, messages carry no `screen` and the phone always talks to that screen. Press **Q** on a screen to hide or show its QR code.

## Apps built on Loupe

Three apps in `apps/` show what the template is for. Each has its own spec in `.kiro/specs/<app>/` and its own tests (`apps/<app>/app.test.js`, run by `npm test`). Open one on the screen page or in the Simulator by its path, for example `http://localhost:3000/simulator?app=/apps/ghost-duel/app.js`.

| App | What it does | Features |
|---|---|---|
| [Ghost Duel](apps/ghost-duel/README.md) (`/apps/ghost-duel/app.js`) | A ghost hunt for two or more phones. The ghosts show up only on the phones, glued to the screen; the first good shot by the shared clock wins each one. The big screen is the referee: the hall, the scores, the shot effects and the results. | `clock`, `thumb`, `aim`, `language`, `zoom`, `numbers` |
| [Museum Lens](apps/museum-lens/README.md) (`/apps/museum-lens/app.js`) | A shelf with a Greek amphora, the Rosetta Stone and an Inca khipu in 3D. A phone pulls an object out of the screen, turns it and resizes it in its hand, and reads its card in its own language. | `thumb`, `layer3d`, `showcase`, `language`, `zoom`, `numbers` |
| [Inside the Body](apps/inside-the-body/README.md) (`/apps/inside-the-body/app.js`) | An anatomy mannequin on the big screen and an X-ray lens on every phone: the closer the phone, the deeper the layer, from muscles to bones. Tap a part for its card in the phone's language. | `thumb`, `aim`, `language`, `zoom`, `numbers` |


<table>
  <tr>
    <td width="33%"><a href="apps/ghost-duel/README.md"><img src="home/app-ghost-duel.webp" alt="Ghost Duel: the haunted hall on the big screen and the ghosts on the phone"></a><br><b>Ghost Duel</b></td>
    <td width="33%"><a href="apps/museum-lens/README.md"><img src="home/app-museum-lens.webp" alt="Museum Lens: the shelf on the big screen and the 3D case on the phone"></a><br><b>Museum Lens</b></td>
    <td width="33%"><a href="apps/inside-the-body/README.md"><img src="home/app-inside-the-body.webp" alt="Inside the Body: the mannequin on the big screen and the X-ray layers on the phone"></a><br><b>Inside the Body</b></td>
  </tr>
</table>

## Make an app

An app is one JavaScript module whose default export has a fixed shape. The library checks it when a page loads and lists every problem it finds. Importing the module must do nothing: the library calls into it.

```js
// apps/hello.js
export default {
  id: 'hello',                          // the app's channel in the room (not "loupe")
  scene: { width: 1920, height: 1080 }, // optional; scene coordinates, 1920 x 1080 by default
  meta: { title: 'Hello' },             // optional; an object the library does not read
  features: ['draw', { name: 'zoom' }], // optional; the Features to turn on (see "Features")

  screen: {
    paper: '#ece6d8',       // optional; CSS colour of the strip that holds the markers (a soft cream by default: less glare than white)
    background: '#10141c', // optional; CSS colour of the room between the strip and the scene (dark #10141c by default). Use your scene's own colour so the letterbox blends in.
    setup(api) {
      api.sendRetained('state', { taps: 0 }); // phones that join later get this at once
    },
    draw(g, api, time) {
      // g is a 2D canvas context in scene coordinates, clipped to the scene. The marker
      // frame lies outside the scene, in the strip around it, so the whole scene is yours.
      g.fillStyle = '#123';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
    onJoin(phoneId, api) {},
    onLeave(phoneId, api) {},
    onMessage(body, { from }, api) {
      // A message from the phone `from`. Reply with api.sendToPhone(from, body),
      // api.sendToAll(body) or api.sendRetained(key, body).
    },
  },

  lens: {
    setup(api) {},
    draw(g, api, time) {
      // The phone's own layer, also in scene coordinates. The library draws it
      // glued to the screen in the camera picture.
      g.strokeStyle = '#ff0';
      g.lineWidth = 10;
      g.strokeRect(300, 300, 1320, 480);
    },
    onTap(e, api) {
      // e.x, e.y are scene coordinates; e.outside is true off the scene.
      api.sendToHost({ type: 'tap', x: e.x, y: e.y });
    },
    onDrag(e, api) {},   // e.type is dragstart, dragmove or dragend
    onPinch(e, api) {},  // e.scale, centre e.cx, e.cy
    onTwist(e, api) {},  // e.rotation in radians, centre e.cx, e.cy
    onMessage(body, { retained }, api) {},
    onScreenChange({ screen, previous }, api) {}, // the phone turned to another screen of the room
    look: { accent: '#ffd54a' },                  // optional; the look of the phone's controls (see "Button style")
  },
};
```

### The marker frame

The screen page draws a frame around the **whole window** (the screen canvas), not on the scene. The whole canvas is painted in the app's paper colour, the rectangle inside the strip in the app's background colour, the scene is fitted and centred in that rectangle, and the markers are drawn in ink (black) on the paper strip, centred on the strip's middle line and evenly spaced along each edge (corners included). Any room left between the strip and the scene (the letterbox) shows the app's background colour. Markers never sit on the scene. All sizes are in device pixels of the canvas, `W x H`.

- **Marker side.** `side = round(min(W, H) * base * scale / 6) * 6`, so a whole number of 6-cell markers, with `base = 0.068` (`0.10` for a projector) and `scale = 1` until the marker-size Feature changes it. The side is kept between 36 px and `floor(min(W, H) * 0.22 / 6) * 6`. On a 1366 x 768 window that is 54 px, on 1920 x 1080 it is 72 px.
- **Strip.** `q = side / 6` is the quiet zone, one cell of white on each side of the marker, so `strip = side + 2q`: 72 px on 1366 x 768 and 96 px on 1920 x 1080. The scene is the largest `sceneW x sceneH` that fits in `{ x: strip, y: strip, w: W - 2 * strip, h: H - 2 * strip }`: about 1109 x 624 on 1366 x 768. While faint colours are on, the strip is `0.75 * side` deeper, because faint markers need more light around them.
- **Count.** At most 24 markers, as many as fit with no two quiet zones touching. The 12 gaps of a full frame are shared between the long and the short edges in proportion to their length, so the spacing is about the same all round: on 1366 x 768 that is 9 along the top and bottom and 5 down each side.
- **Scale.** The marker-size Feature grows the scale by 1.2 up to 2.6 when a phone cannot see the markers, and shrinks it again. Only the 22% limit on the side applies. On 1366 x 768 at scale 2.6 the side is 138 px and the scene is 711 x 400, about half of the window's height (18 markers).
- **Projector.** For a big, far-away picture, start the screen with `startScreen({ projector: true })` or open the screen page with `?projector=1` (or `?projector=true`): the markers are 10% of the shorter side instead of 6.8%.
- **Colours.** `paper` should be a light colour: it is the strip and the markers' own light colour. With the faint-markers Feature the paper is the light faint colour and the markers are the dark faint colour; there is no separate band. Without colours of its own, faint-markers takes them from `background`: a dark background is the dark colour and the light one is 36 levels above it, so the frame blends into the App. Dark backgrounds give faint markers the longest range. The Test_Apps set `background` to their scene colour.
- **Phones.** The screen sends the marker side and the window rectangle (both in scene units, the rectangle usually reaching below zero and past the scene's width and height) in the retained `marker-frame` message `{ size, seq, win: [x, y, w, h] }` on `loupe:phone`, plus `faint: true` while the deeper strip is on. The phones build the same layout from it, so what they map to the scene is exact. Touches and your layer still use scene coordinates.

### App api

The `api` is the last argument of every function of an app's `screen` and `lens` parts. On the lens, what depends on a screen follows the screen in view in a room with several screens.

On both pages:

- `api.scene`: `{ width, height }`, the scene size.
- `api.audio`: sound, off until you call `api.audio.enable()` from a tap.
- `api.screenNumber()`: the number of this screen. On the lens, the number of the screen in view, or null before the room answered.
- `api.features`: the api of each Feature that started, by name (see Features). A Feature that could not start has `{ state: 'unavailable', error }`.

On the screen:

- `api.roomId`: the room's id.
- `api.phones()`: the ids of the phones in the room.
- `api.phoneColor(phoneId)`: the colour this screen gave that phone, or null.
- `api.sendToPhone(phoneId, body)`, `api.sendToAll(body)`, `api.sendRetained(key, body)`: send a message on the app's channel. A retained message reaches phones that join later.

On the lens:

- `api.phoneId()`: this phone's id.
- `api.screens()`: every screen number of the room, the first screen first.
- `api.sendToHost(body)`: send a message to the screen in view.
- `api.buttonSlot({ label, icon, size, color, onPress, onRelease })`: add a button to the phone's controls.
- `api.addElement(el)`: add the app's own element over the view, below the tools; it goes away when the lens stops. Make it with `api.document`. Returns a remove function.
- `api.tracking()`: true while a homography is in use, so the layer is glued to the screen.
- `api.toScene({ x, y })` (lens): the scene point under a point of the view in CSS px, or null without a homography.
- `api.toCss({ x, y })` (lens): where a scene point appears in the view in CSS px, or null without a homography.
- `api.viewCenter()` (lens): the scene point under the middle of the view (the aim point, without the `wand` Feature), or null.
- `api.pose()` (lens): the phone's pose `{ distance, position, angle, R, f }` from the homography in use, or null: `distance` to the screen's plane and `position` (z > 0 in front of the screen) in scene units, `angle` in degrees between the view axis and the screen's normal.
- `api.myColor()` (lens): this phone's colour from the screen in view, or null until the screen sent it.

Open an app with `?app=/apps/hello.js` on the screen page or the simulator. The screen page owns the app's state; the relay only passes messages and keeps the last retained message per key. Messages are JSON and at most 64 KB. If an app needs helpers from the library, it imports them from `lib/index.js` only, never from deeper paths. [`tests/apps/minimal-app.js`](tests/apps/minimal-app.js) is the smallest valid app, and [`tests/apps/counter-app.js`](tests/apps/counter-app.js) shows messages, retained state and per-phone state.

### Button style

The phone's tools and buttons are styled by `lib/ui/loupe.css`: round, dark translucent buttons with a light rim, a tool's icon above a short uppercase label, an accent ring on the big button, and the accent fill while a button is held or a tool is on. Every colour and font is a CSS custom property with a default, so you can restyle them without editing the stylesheet:

| Property | Look key | Default |
| --- | --- | --- |
| `--loupe-accent` | `accent` | `#7cffb2`, the big button's ring and the held or on fill |
| `--loupe-accent-fg` | `accentText` | `#000`, text on the accent fill |
| `--loupe-button-bg` | `background` | `rgba(0, 0, 0, 0.55)` |
| `--loupe-button-fg` | `text` | `#fff` |
| `--loupe-button-border` | `border` | `rgba(255, 255, 255, 0.5)` |
| `--loupe-font` | `font` | `Inter, system-ui, sans-serif` |
| `--loupe-label-font` | `labelFont` | `ui-monospace, 'JetBrains Mono', Consolas, monospace`, the short labels |
| `--loupe-radius` | `radius` | `50%` |
| `--loupe-shadow` | `shadow` | `0 2px 14px rgba(0, 0, 0, 0.45)` |

A page sets them on the lens root or in its own CSS (`.loupe-lens { --loupe-accent: #ffd54a; }`). An App passes the same values by look key in `lens.look`, for example `lens: { look: { accent: '#ffd54a', font: 'Georgia, serif' }, setup, draw }`. An App that lists `thumb` can also pass them there: `features: [{ name: 'thumb', options: { look: { accent: '#ffd54a', font: 'Georgia, serif' } } }]`. One control can have its own accent with `color` in its spec, for example `api.buttonSlot({ label: 'Fire', icon: '✸', size: 'big', color: '#ff7a59', onPress })`. A tool shows the first word of its label under its icon; `short` sets another word. In a framework, include `loupe.css` or the controls are plain browser buttons.

## Features

![The 20 Features of Loupe, each turned on by name in an app's contract](home/features.webp)

A Feature is an optional capability. An app turns one on by listing it in the `features` field of its contract, as a name or as `{ name, options }`:

```js
features: ['zoom', { name: 'draw', options: { width: 12 } }, 'showcase'],
```

The library checks the list when it validates the app: an unknown name, a name listed twice or options that are not a plain object are errors. A Feature that needs another one (`showcase` needs `layer3d`) gets it started first, even when the app does not list it. A Feature's code loads only when an app lists it, and it runs on the pages shown below. If a Feature cannot start (for example an option has a wrong value), the page shows a message and keeps running, and `api.features.<name>` is `{ state: 'unavailable', error }`. The api of a started Feature is `api.features.<name>`, shown as `screen` or `lens` below when the two pages differ. `FEATURE_REGISTRY` in `lib/index.js` lists the names, the Features each one needs and its pages.

| Feature | Pages | What it does | Options |
| --- | --- | --- | --- |
| `thumb` | lens | Places the buttons and tools within thumb reach, with a "switch hand" tool (the choice is kept in `localStorage`). Api: `holdingSide()`, `setHoldingSide(side)`, `buttonSlot(spec)`. | `holdingSide: 'left' \| 'right'` (right by default), `look` (see Button style) |
| `zoom` | lens | A Freeze tool and a Zoom tool with a slider and a two-finger pinch: freeze the camera view and zoom in up to six times. Api: `frozen()`, `setFrozen(on)`, `zoom()`, `setZoom(n)`. | none |
| `sharp` | screen, lens | The screen sends a JPEG of its scene to every phone when it changes, and the phone draws it in perspective under the layer, so small text stays readable from far away. A "Sharp copy" tool turns it on and off. Api: screen `sendNow()`, `latest()`; lens `isShown()`, `setShown(on)`, `copy()`. | none |
| `numbers` | screen, lens | A panel of live numbers (fps, markers, tracking) opened with the `#` tool or button; **D** on the screen opens it too. Api: `open`, `setOpen(on)`, `toggle()`. | none |
| `draw` | screen, lens | A drawing board: draw on the big screen with one finger, in the phone's colour. Tools Draw, Erase, Size and Color. Strokes fade after 3 minutes, and **C** on the screen clears them. Api: screen `listStrokes()`, `clear()`, `erase(phoneId)`, `onStroke(fn)`; lens `isDrawing()`, `setDrawing(on)`, `erase()`, `width()`, `setWidth(w)`, `color()`, `setColor(c)`, `myColor()`. | `width` (scene units), `sizes` (multiples of `width`, `[]` hides the tool), `colors` (`'#rrggbb'` list, `[]` hides the tool), `expireMs` (0 keeps strokes) |
| `wand` | screen, lens | A Wii-style pointer: the phone sends where it aims, and the screen draws each phone's pointer with a short trail. Reports flick, twist and shake gestures. A gyroscope bridge carries the pointer when the screen leaves the picture, and a touchpad (Pad tool) takes over when there is no pointer. Api: screen `onFlick(fn)`, `onTwist(fn)`, `onShake(fn)`, `pointers()`; lens the same three plus `myColor()`, `wandOn()`, `setWand(on)`, `padOn()`, `setPad(on)`, `pointer()`, `pointerMode()`, `shakeState`. | none |
| `aim` | lens | A crosshair to shoot or point with. In `phone` mode the phone's aim moves it, in `arrows` mode an arrow pad steers it. Api: `aimPoint()`, `mode()`, `setMode(mode)`, `onAim(fn)`, `shown()`. | `mode`, `modes` (`['phone', 'arrows']`), `speed` (scene units per second), `crosshair` (false to draw your own) |
| `mic` | lens | Blow into the phone. A button asks for the microphone, and the app gets blow start, strength and end. Audio is measured on the phone and dropped. Api: `state`, `level`, `blowing`, `strength`, `onBlowStart(fn)`, `onBlowStrength(fn)`, `onBlowEnd(fn)`, `off()`. | `threshold` (RMS level, 0.02 by default) |
| `tilt` | lens | Roll and pitch in degrees, like a steering wheel, with a calibrate control. A button asks for the motion sensors. Api: `state`, `roll`, `pitch`, `reading`, `orientation`, `calibrated`, `onTilt(fn)`, `calibrate()`, `off()`. | none |
| `flashlight` | lens | The torch of the rear camera as a button, when the phone allows it. Api: `state`, `off()`. | none |
| `clock` | screen, lens | One shared clock: the screen's, in milliseconds, so the screen and every phone can act at the same moment. Api: `now()`, `scheduleAt(roomTime, fn)`; lens also `synced()`, `offset()`, `pairCount()`. | `now`, `pollMs` (for tests and special cases) |
| `marker-size` | screen, lens | The screen grows and shrinks its markers by how well the phones see them (see Scale in the marker frame). **+** and **-** on the screen step the size by hand. Api: screen `scale`, `size`, `reports`; lens `size`, `changing`, `tracking`, `medianPx`. | none |
| `faint-markers` | screen, lens | Draws the markers in two low-contrast colours so the frame blends into the scene, and sets the detector for them. | `dark`, `light` (CSS colours, given together); by default they come from `screen.background` |
| `picture-tracking` | screen, lens | Phones find the screen by its own picture, and the markers come back only as a backup. The screen hides the marker frame once every phone tracks by picture. Api: screen `shown`, `reason`, `keypoints`, `version`, `parts`; lens `state`, `message`, `keypoints`, `tracking`, `source`, `inliers`, `medianError`, `timeMs`. | `maxPartChars` (screen, 1000 to 60000) |
| `layer3d` | lens | A 3D layer glued to the screen, drawn with the vendored three.js from the phone's pose. Objects in front of the screen (z > 0) show across the view, those behind it only through the screen's outline. Api: `THREE`, `scene`, `camera`, `renderer`, `add(obj)`, `remove(obj)`, `pose()`, `project(p)`, `mode`, `visible`, `state`. | `fovDeg` or `focalLength` |
| `showcase` | screen, lens | Objects of the 3D scene that a player pulls out of the screen with a tap, scales and turns in the hand, and drops in the room. Needs `layer3d`. Api (lens): `add(id, object3d, restingPosition)`, `remove(id)`, `ids()`, `stateOf(id)`, `holding()`, `ask(id)`, `drop()`, `giveBack()`. | `drag`, `turn`, `pinch`, `tilt` (each true by default) |
| `class-mode` | screen, lens | The screen asks a question, each phone aims at its answer and presses Answer, and the screen shows a dot per phone. Api: screen `openQuestion(id, prompt, { live })`, `closeQuestion(id)`, `readAnswers(id)`, `question()`; lens `question()`, `answer()`, `lastAnswer()`, `controlsShown()`. | none |
| `measure` | screen, lens | A guided run on the phone (hold still, move sideways, come closer, step back, turn to a steep angle) that sends a small summary of numbers to the screen. The screen shows it, stores it in `localStorage` and offers a JSON download. Api: screen `summaries()`, `latest()`, `download()`; lens `start()`, `cancel()`, `skip()`, `running`, `step`, `progress`, `summary()`. | none |
| `language` | screen, lens | Each phone picks the language it reads in (EN, ES, PT, FR by default). The choice is kept in `localStorage`. The screen counts the languages being read. The app keeps its own texts. Api: lens `language()`, `languages()`, `setLanguage(code)`, `onChange(fn)`; screen `languages()`, `phoneLanguage(phoneId)`, `onChange(fn)`. | `languages` (`[['en', 'EN'], ...]`), `picker` (false to offer your own) |
| `realistic-camera` | simulator | Blur, noise and vignette on the Simulator's camera. It is turned on in the Simulator, never by an app: listing it in `features` is an error. | `blur`, `noise`, `vignette`, `seed` (Simulator only) |

Features that take no options throw on unexpected ones (`wand`, `tilt`, `class-mode`, `measure`) or ignore them (the others). [`tests/apps/`](tests/apps/) has one small app per Feature, and [`tests/manual.html`](tests/manual.html) links to each.

## Use Loupe with a framework

Loupe works inside React, Vue, Svelte, Next or any other page. A few things to know:

- **The core runs anywhere.** `lib/index.js` is plain ES modules with no dependencies, and importing it does nothing by itself. Install the folder (`npm install /path/to/loupe`, or a git URL) and import from `loupe`, or copy `lib/` into your project.
- **The app layer is drawn on canvas.** An app's `screen.draw` and `lens.draw` get a 2D canvas context in scene coordinates, so your app code stays the same in any framework. Your components handle what is around it: menus, scores and buttons.
- **The relay runs as its own server.** Serverless hosts such as Vercel or Netlify Functions do not keep WebSocket connections open, so run `server.mjs` (`npm start`) on a machine or a host that does, and pass its address as `relay`. The pages that use it can live anywhere.
- **Phones still need HTTPS** for the camera. A framework site on HTTPS is fine; the relay address should then be `wss://` (or `https://`, which Loupe turns into `wss://`).

`startScreen`, `startLens` and `startSimulator` take the element to render into and resolve to a handle whose `stop()` removes everything they added: canvases, messages, listeners, the camera and the room link. Mount them when the component mounts and stop them when it unmounts. Pass the app module itself as `app`. Give the element a size: Loupe fills it.

Options for `startScreen({ root, app, relay, publicUrl, lensPath, projector })`: `publicUrl` is the HTTPS address phones open, `lensPath` is the path of your lens page there (the join QR code points to `publicUrl + lensPath + ?room=…`), and `projector` makes the markers larger (see the marker frame). Options for `startLens({ root, app, relay, room })`: `room` defaults to the `room` parameter of the join link. Include `loupe/loupe.css` (or `lib/ui/loupe.css`) for the join panel and the status messages.

If a handle's `ok` is false, `error` says why (for example, the camera permission was denied) and the message is shown in the element.

### React

```jsx
import { useEffect, useRef } from 'react';
import { startScreen, startLens } from 'loupe';
import 'loupe/loupe.css';
import hello from './hello-app.js';

const RELAY = 'wss://relay.example.com';

// Same pattern for both: start on mount, stop on unmount, even if unmounted while starting.
function useLoupe(start) {
  const ref = useRef(null);
  useEffect(() => {
    let handle = null;
    let cancelled = false;
    start(ref.current).then((h) => {
      if (cancelled) h.stop();
      else handle = h;
    });
    return () => {
      cancelled = true;
      handle?.stop();
    };
  }, []);
  return ref;
}

export function Screen() {
  const ref = useLoupe((root) => startScreen({ root, app: hello, relay: RELAY, publicUrl: 'https://play.example.com', lensPath: '/lens' }));
  return <div ref={ref} style={{ width: '100vw', height: '100vh' }} />;
}

export function Lens() {
  const ref = useLoupe((root) => startLens({ root, app: hello, relay: RELAY }));
  return <div ref={ref} style={{ width: '100vw', height: '100dvh' }} />;
}
```

In Next, put these in client components (`'use client'`); Loupe only runs in the browser.

### Vue

```vue
<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { startScreen, startLens } from 'loupe';
import 'loupe/loupe.css';
import hello from './hello-app.js';

const props = defineProps({ role: { type: String, default: 'screen' } });
const el = ref(null);
let handle = null;
let unmounted = false;

onMounted(async () => {
  const options = { root: el.value, app: hello, relay: 'wss://relay.example.com' };
  const h = props.role === 'screen'
    ? await startScreen({ ...options, publicUrl: 'https://play.example.com', lensPath: '/lens' })
    : await startLens(options);
  if (unmounted) h.stop();
  else handle = h;
});

onBeforeUnmount(() => {
  unmounted = true;
  handle?.stop();
});
</script>

<template>
  <div ref="el" style="width: 100vw; height: 100vh" />
</template>
```

Svelte and plain pages follow the same pattern: call `start…` with an element, keep the handle, call `stop()` when done. The standalone `screen.html`, `lens.html` and `simulator.html` pages are themselves built this way. The simulator embeds the screen page served by the Loupe server, so use it on that server.

## Run the tests

```
npm test
```

(On Windows PowerShell, where `npm.ps1` may be blocked, use `npm.cmd test`.) This runs `node --test --test-concurrency=4 "tests/**/*.test.js" "apps/**/*.test.js"` (four files at a time, so the camera and relay tests do not starve each other on a laptop), so you can also call that command yourself, or give it one file. It uses Node's built-in `node:test` runner. The tests include one set per Feature in `tests/features/`. The tests start the real server on a free port, talk to it over WebSocket, and run the marker detector on simulated camera frames. Property tests draw many random cases from a seeded generator in `tests/rng.js`; a failure prints the seed and the case.

The browser checks open the real screen and lens pages in the simulator and use them the way a person would. Start the server and open:

```
http://localhost:3000/tests/browser.html?auto
```

Without `?auto`, press **Run the checks**. Each check shows pass or fail, with a total. The checks for the `draw`, `layer3d`, `realistic-camera`, `sharp`, `wand` and `zoom` Features live in `tests/browser/`.

For a try by hand on real phones, [`tests/manual.html`](tests/manual.html) lists one test app per Feature with what to check (see "With real phones").

To test your own app, copy the pattern in [`tests/apps.test.js`](tests/apps.test.js):

```js
import { test } from 'node:test';
import { validateApp } from '../lib/index.js';
import * as hello from '../apps/hello.js';

test('hello follows the app contract', () => {
  validateApp(hello);
});
```

## Built with Kiro

Loupe is developed in the Kiro IDE, and everything Kiro works from is in [`.kiro/`](.kiro/): the steering, the specs, the hooks, a custom agent and the MCP server settings. The [Power](#install-the-loupe-power-in-kiro) carries the same help to other workspaces.

### Steering

[`.kiro/steering/`](.kiro/steering/) holds six files. Three are always included: [`product.md`](.kiro/steering/product.md) (what Loupe is, who uses it, privacy and sound rules), [`tech.md`](.kiro/steering/tech.md) (targets, running, no dependencies, how tests run) and [`structure.md`](.kiro/steering/structure.md) (folders and imports). Three load only when Kiro works on matching files: [`apps.md`](.kiro/steering/apps.md) for `apps/**`, [`features.md`](.kiro/steering/features.md) for the Feature folders and [`tests.md`](.kiro/steering/tests.md) for `tests/**`.

### Specs

Seven specs, with more than 100 requirements, about 1,000 EARS acceptance criteria and more than 100 correctness properties in all:

| Spec | Type | What it covers |
|---|---|---|
| [`loupe-core`](.kiro/specs/loupe-core/) | feature | Markers, detection, the homography, tracking, the room relay, touch, the app contract and the Simulator |
| [`loupe-features`](.kiro/specs/loupe-features/) | feature | The extension points (Feature registry, page hooks, Feature channels, tool and button slots) and the 20 Features |
| [`loupe-sim-mcp`](.kiro/specs/loupe-sim-mcp/) | feature | The `loupe-sim` MCP server and its tools |
| [`loupe-bugfixes`](.kiro/specs/loupe-bugfixes/) | bugfix | Faint markers lost at normal distance, and the showcase Return that seemed to do nothing: current, expected and unchanged behaviour, then the fix and its tests |
| [`ghost-duel`](.kiro/specs/ghost-duel/) | feature | Ghost Duel |
| [`museum-lens`](.kiro/specs/museum-lens/) | feature | Museum Lens |
| [`inside-the-body`](.kiro/specs/inside-the-body/) | feature | Inside the Body |

Each feature spec has `requirements.md` (EARS criteria), `design.md` (the design and its numbered correctness properties) and `tasks.md`. Every task cites the criteria it meets (`_Requirements: 4.2, 4.3_`), and every property is a test that names it, for example `Property 1: Static path containment` in `loupe-core`. The tasks are ordered so that the extension points come first; after them each Feature lives in its own folders and touches no shared file, so independent tasks can run side by side. Property tests draw at least 100 seeded random cases each.

`node tools/spec-coverage.mjs` checks the link between specs and code: it lists criteria that no task cites and properties that no test names. With `--strict` it exits 1 when it finds any. The three app specs have no gaps.

### Hooks

[`.kiro/hooks/`](.kiro/hooks/) holds seven hooks in four groups. Their scripts are in [`.kiro/hooks/scripts/`](.kiro/hooks/scripts/).

| Hook | When | What it does |
|---|---|---|
| Check app on create, Check app on save | A file under `apps/` is created or saved | Validates the app contract with `validateApp` (about 0.3 s) |
| Check Feature docs on create, on save, on delete | A file in a Feature folder changes | Checks that the README Features table, the `loupe-features` tasks and `product.md` still match the Feature registry |
| Run related tests on save | A file under `lib/`, `tests/` or `apps/` is saved | Runs the few Node tests related to it, within 25 s; a change that touches more tests waits for the Stop hook |
| Run the tests of what changed when the agent stops | The agent ends its turn | Runs the tests related to every changed file, within 60 s, and reports any failure |

### Custom agent

[`loupe-app-builder`](.kiro/agents/loupe-app-builder.md) turns an app idea of a few sentences into a tested app under `apps/<name>/`. It reads the README and the steering, writes only `apps/` and `.tmp/`, installs nothing and changes nothing in git. Once the app's tests pass, it opens the app in the Simulator through `loupe-sim` and reads the tracking numbers back.

### MCP

[`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) registers `loupe-sim`, the MCP server described below. It gives Kiro the Simulator with up to three phones: open an app, set each phone's pose, tap, drag, pinch, make gestures and read the real tracking error.

## Try an app from Kiro (loupe-sim MCP)

`tools/loupe-sim-mcp.mjs` is an MCP server (stdio, no dependencies) that lets a Kiro agent open an app in the Simulator by itself and read real numbers back. It runs the app in Node the way the tests do: the real relay on a free port, the real screen page, and the Simulator with one to three simulated phones running the real lens, on the fake page of `tests/fake-dom.js`. The fake canvas cannot paint, so each camera frame shows the screen's marker frame (strip and Markers, a gray scene) through the phone's true pose. Tracking and touch are real; what the app draws is not in the picture.

`.kiro/settings/mcp.json` registers it as `loupe-sim` with `node tools/loupe-sim-mcp.mjs`, a path relative to the workspace root (this assumes Kiro starts workspace MCP servers there; if it does not, put the absolute path in `args`). `status` and `run_frames` only read or advance time, so they need no approval. The `loupe-app-builder` agent uses it after an app's tests pass.

| Tool | What it does |
|---|---|
| `open_app { app, phones? }` | Validates `apps/<name>/app.js` or `tests/apps/<name>-app.js`, starts the screen and 1 to 3 phones, runs frames until they track. Returns the Features and their results, lens status, Tracking_Error in px and Screen_Number. |
| `set_pose { phone?, distance?, yaw?, pitch?, roll?, x?, y? }` | The Simulator's view controls, then 20 frames. |
| `run_frames { n }` | Runs n frames of 33 ms. |
| `tap { phone?, x, y }`, `drag { phone?, from, to }`, `pinch { phone?, x, y, scale }` | Touches the lens where a scene point shows, with pointer events. Returns the messages each page received. |
| `gesture { phone?, kind }` | `flick-up`, `flick-right`, `twist` or `shake`, as the Simulator's gesture buttons. |
| `status { phone? }` | Lens status, Tracking_Error, the last messages the screen App and each phone App received, page metrics, console errors, Feature results and Feature_Api snapshots. |
| `close_app {}` | Stops everything. The server also stops when stdin ends. |

To try it by hand, pipe JSON-RPC lines into `node tools/loupe-sim-mcp.mjs`; `tests/loupe-sim-mcp.test.js` shows the exchange.

## Install the Loupe power in Kiro

The `power/` folder packages Loupe's app-building help as a Kiro power named `loupe`.

1. Clone the Loupe template and open that folder in Kiro. The power needs a checkout: the MCP server it starts runs `tools/loupe-sim-mcp.mjs` of the checkout. Kiro installs a power as a copy and starts its servers from the installed copy's folder, so the power starts its own launcher, `power/bin/loupe-sim.mjs`, which finds the checkout and runs the server there. The launcher looks, in order, at the `LOUPE_ROOT` environment variable, the working directory and each folder above it, and the checkout noted in `~/.loupe/checkout`. A folder counts as a checkout when it has `tools/loupe-sim-mcp.mjs` and `lib/index.js`. The note is written by the checkout's own `loupe-sim` server, which Kiro starts from `.kiro/settings/mcp.json` while the Loupe folder is open, so the power works once that folder has been open in Kiro.
2. In Kiro, open the Powers panel, choose **Add Custom Power**, then either **Import power from a folder** and pick the `power/` directory, or **Import power from a repository URL** with `https://github.com/Abel1011/loupe/tree/main/power`.
3. What activates: the steering `loupe-basics.md`, `apps.md`, `features.md` and `tests.md`, the skill `build-loupe-app`, and the MCP server `loupe-sim` (namespaced by Kiro, for example `power-loupe-loupe-sim`). Keywords such as "loupe", "phone lens", "magic lens", "homography" and "simulator" activate it. Say "build a Loupe app" to start.
4. Agents are not a power component, so the agent is a copy inside the skill. For its enforced permissions (write only `apps/` and `.tmp/`, no installs, no git changes), copy `power/skills/build-loupe-app/references/loupe-app-builder.agent.md` to `.kiro/agents/loupe-app-builder.md`. A Loupe checkout already has it.
5. The sources of truth stay in `.kiro/steering` and `.kiro/agents`. After editing them run `node tools/build-power.mjs` to regenerate the copies in `power/`, and `node tools/build-power.mjs --check` to verify (it exits 1 if a copy is stale; `tests/power.test.js` runs the same check).
6. If the `loupe-sim` server does not connect: open the Loupe folder in Kiro (so its own server notes the checkout), or set `LOUPE_ROOT` to the checkout's path. Each start of the launcher adds a line to `loupe-sim-launch.log` in the temp folder (where it looked and what it found), and when it finds no checkout it exits with a message on stderr that Kiro's MCP panel shows. Other limits: the server imports `lib/`, `tests/fake-dom.js` and `tests/helpers.js`, so it needs a Loupe checkout. The power has no agent component, and `mcp.json` has no `cwd` (the schema only allows plugin-relative paths), so the launcher does the search.

## Layout

```
lib/              the library; apps import only lib/index.js
  core/           pure logic that runs in Node: protocol, homography, markers, gestures, tracking, contract
    features/     the registry and the pure logic of each Feature, one folder per Feature
  screen/ lens/ network/ sim/ ui/   browser code by role
  features/       the browser part of each Feature, one folder per Feature
  vendor/         qrcode-generator and three/ (three.js), unchanged, each with its licence
apps/             apps built on Loupe: ghost-duel/, museum-lens/, inside-the-body/, each with its tests
tests/            tests, test apps and the browser test page
  apps/           test apps, one per Feature
  features/       tests of the Features
  browser/        checks for browser.html
  manual.html     links to the test apps for trying by hand
tools/            generate-dictionary.mjs, which produced the checked-in marker table, loupe-sim-mcp.mjs, the loupe-sim MCP server, build-power.mjs, which regenerates the copies in power/, and spec-coverage.mjs (`node tools/spec-coverage.mjs [--spec name] [--json] [--strict]` lists design properties no test names and requirement criteria no task cites)
power/            the Kiro power: plugin.json, mcp.json, bin/ (the launcher of the loupe-sim server), dev.kiro/ steering and skills/
server.mjs        static files and the WebSocket room relay
index.html        the home page, with a link to each app
home/             the styles and pictures of the home page and the Feature test page
screen.html lens.html simulator.html   the three pages
Dockerfile        runs Loupe on a server behind an HTTPS proxy
```

## Licence

MIT. See [LICENSE](LICENSE).
