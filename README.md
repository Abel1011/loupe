# Loupe

Loupe is a template for apps where a phone becomes a magic lens over a big screen: a laptop, a TV or a projector. The big screen shows one picture for everybody. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it by touching what it sees.

The library does the hard parts:

- finding the screen in the phone's camera, using coded markers drawn in a light strip along the edges of the whole window;
- computing the homography (the perspective transform) every frame, and smoothing it;
- the shared room that joins the screen and the phones, with automatic reconnect;
- touch: tap, drag, pinch and twist, reported in scene coordinates.

An app only brings its content: what the screen draws and what each phone's layer shows.

Loupe runs on a laptop with Node and needs no accounts, keys or installs on the phone. It has no package dependencies. The only third-party file is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), copied unchanged into `lib/vendor/`. The camera picture never leaves the phone.

## Run it

You need Node 22 or later.

```
npm start
```

The server listens on port 3000 (set `PORT` to change it) and prints two addresses:

- **Screen page:** `http://localhost:3000/screen?app=/tests/apps/counter-app.js`. Open it on the big screen.
- **Simulator:** `http://localhost:3000/simulator?app=/tests/apps/counter-app.js`. The screen and a simulated phone side by side, to develop without a phone. Drag on the phone to touch, Shift + drag to pinch, Alt + drag to twist, right drag or the wheel to move the camera, and the sliders to tilt it or put a hand in front of the screen.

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

Up to eight screens can run on one server with their own markers.

### Several screens

Up to three screens can share one room. Open the first screen page as usual, then open the second and the third with that room's id in the `room` parameter (it is the `room` in the join link under the QR code):

```
http://localhost:3000/screen?app=/tests/apps/counter-app.js&room=<room id>
```

Each screen gets its own screen number and so its own markers, and every screen's QR code leads to the same room. A fourth screen is refused ("room full"). A screen that drops keeps its number for its grace period and gets it back when it reconnects; after that its number is free again. Each screen runs its own copy of the app and hears every phone join and leave.

A phone looks for the markers of every screen in the room and follows the one it sees. `api.screenNumber()` and `api.screens()` on the lens name the screen in view and all of them, `onScreenChange({ screen, previous }, api)` in the app's `lens` part runs when the phone turns to another screen, and Features get the same through `screenNumber()`, `screens()` and `onScreenChange(fn)` on their context. `sendToHost` goes to the screen in view (the room's first screen until the phone has seen one). While a room has several screens, `onMessage` on the lens also gets `screen`, the number of the screen that sent the message. In a room with one screen, messages carry no `screen` and the phone always talks to that screen. Press **Q** on a screen to hide or show its QR code.

## Make an app

An app is one JavaScript module whose default export has a fixed shape. The library checks it when a page loads and lists every problem it finds. Importing the module must do nothing: the library calls into it.

```js
// apps/hello.js
export default {
  id: 'hello',                          // the app's channel in the room (not "loupe")
  scene: { width: 1920, height: 1080 }, // optional; scene coordinates, 1920 x 1080 by default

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
Open it with `?app=/apps/hello.js` on the screen page or the simulator. The screen page owns the app's state; the relay only passes messages and keeps the last retained message per key. Messages are JSON and at most 64 KB. Sound starts off: call `api.audio.enable()` from a tap before playing sounds.

If an app needs helpers from the library, it imports them from `lib/index.js` only, never from deeper paths. [`tests/apps/minimal-app.js`](tests/apps/minimal-app.js) is the smallest valid app, and [`tests/apps/counter-app.js`](tests/apps/counter-app.js) shows messages, retained state and per-phone state.

### App api

Besides the members in the example above, the `api` an App gets has these. On the lens they follow the screen in view in a room with several screens.

- `api.tracking()` (lens): true while a homography is in use, so the layer is glued to the screen.
- `api.toScene({ x, y })` (lens): the scene point under a point of the view in CSS px, or null without a homography.
- `api.toCss({ x, y })` (lens): where a scene point appears in the view in CSS px, or null without a homography.
- `api.viewCenter()` (lens): the scene point under the middle of the view (the aim point, without the `wand` Feature), or null.
- `api.pose()` (lens): the phone's pose `{ distance, position, angle, R, f }` from the homography in use, or null: `distance` to the screen's plane and `position` (z > 0 in front of the screen) in scene units, `angle` in degrees between the view axis and the screen's normal.
- `api.myColor()` (lens): this phone's colour from the screen in view, or null until the screen sent it.
- `api.phoneColor(phoneId)` (screen): the colour this screen gave that phone, or null.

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

This runs every `tests/**/*.test.js` file with Node's built-in `node:test` runner, silently. The tests start the real server on a free port, talk to it over WebSocket, and run the marker detector on simulated camera frames. Property tests draw many random cases from a seeded generator in `tests/rng.js`; a failure prints the seed and the case.

The browser checks open the real screen and lens pages in the simulator and use them the way a person would. Start the server and open:

```
http://localhost:3000/tests/browser.html?auto
```

Without `?auto`, press **Run the checks**. Each check shows pass or fail, with a total.

To test your own app, copy the pattern in [`tests/apps.test.js`](tests/apps.test.js):

```js
import { test } from 'node:test';
import { validateApp } from '../lib/index.js';
import * as hello from '../apps/hello.js';

test('hello follows the app contract', () => {
  validateApp(hello);
});
```

## Layout

```
lib/              the library; apps import only lib/index.js
  core/           pure logic that runs in Node: protocol, homography, markers, gestures, tracking, contract
  screen/ lens/ network/ sim/ ui/   browser code by role
  vendor/         qrcode-generator, unchanged, with its licence
tests/            tests, test apps and the browser test page
tools/            generate-dictionary.mjs, which produced the checked-in marker table
server.mjs        static files and the WebSocket room relay
```

## Licence

MIT. See [LICENSE](LICENSE).
