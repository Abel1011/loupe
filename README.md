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

## Make an app

An app is one JavaScript module whose default export has a fixed shape. The library checks it when a page loads and lists every problem it finds. Importing the module must do nothing: the library calls into it.

```js
// apps/hello.js
export default {
  id: 'hello',                          // the app's channel in the room (not "loupe")
  scene: { width: 1920, height: 1080 }, // optional; scene coordinates, 1920 x 1080 by default

  screen: {
    paper: '#fff',      // optional; CSS colour of the strip that holds the markers (white by default)
    background: '#fff', // optional; CSS colour of the room between the strip and the scene (white by default)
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

The screen page draws a frame around the **whole window**, not on the scene: a strip in the app's paper colour along the four window edges, with the markers inside it, evenly spaced along each edge (corners included). The scene keeps its aspect ratio and is centred inside the strip. Any room left between the strip and the scene (the letterbox) is painted in the app's ackground colour. Markers never sit on the scene.

- **Size.** A marker's side is a tenth of the window's shorter side, times the *marker scale*. The strip is one marker's quiet zone plus a light margin deep: 4/3 + 0.75 = 2.08 marker sides. On a 1920 x 1080 window that is 108 px markers in a 225 px strip, and a 16:9 scene fills about 58% of the window height.
- **Count.** As many markers fit along each edge as the size allows, at most 24 in all. At scale 1 a 16:9 window gets 24 (8 along the top and bottom, 6 down each side) and a square window gets 20. Larger markers give fewer.
- **Scale.** The marker-size Feature grows the scale by 1.2 up to 2.6 when a phone cannot see the markers, and shrinks it again. A bigger marker means a deeper strip and a smaller scene, so the screen stops at the scale that still leaves the scene a tenth of the window's shorter side (about 2.16).
- **Colours.** paper should be a light colour: it is also the markers' own light colour. With the aint-markers Feature the strip is the light faint colour and the markers are the dark faint colour, so the strip is the one light band; there is no separate band.
- **Phones.** The screen sends the marker side and the window rectangle (both in scene units, the rectangle usually reaching below zero and past the scene's width and height) in the retained marker-frame message { size, seq, win: [x, y, w, h] } on loupe:phone. The phones build the same layout from it, so what they map to the scene is exact. Touches and your layer still use scene coordinates.

Open it with `?app=/apps/hello.js` on the screen page or the simulator. The screen page owns the app's state; the relay only passes messages and keeps the last retained message per key. Messages are JSON and at most 64 KB. Sound starts off: call `api.audio.enable()` from a tap before playing sounds.

If an app needs helpers from the library, it imports them from `lib/index.js` only, never from deeper paths. [`tests/apps/minimal-app.js`](tests/apps/minimal-app.js) is the smallest valid app, and [`tests/apps/counter-app.js`](tests/apps/counter-app.js) shows messages, retained state and per-phone state.

## Use Loupe with a framework

Loupe works inside React, Vue, Svelte, Next or any other page. A few things to know:

- **The core runs anywhere.** `lib/index.js` is plain ES modules with no dependencies, and importing it does nothing by itself. Install the folder (`npm install /path/to/loupe`, or a git URL) and import from `loupe`, or copy `lib/` into your project.
- **The app layer is drawn on canvas.** An app's `screen.draw` and `lens.draw` get a 2D canvas context in scene coordinates, so your app code stays the same in any framework. Your components handle what is around it: menus, scores and buttons.
- **The relay runs as its own server.** Serverless hosts such as Vercel or Netlify Functions do not keep WebSocket connections open, so run `server.mjs` (`npm start`) on a machine or a host that does, and pass its address as `relay`. The pages that use it can live anywhere.
- **Phones still need HTTPS** for the camera. A framework site on HTTPS is fine; the relay address should then be `wss://` (or `https://`, which Loupe turns into `wss://`).

`startScreen`, `startLens` and `startSimulator` take the element to render into and resolve to a handle whose `stop()` removes everything they added: canvases, messages, listeners, the camera and the room link. Mount them when the component mounts and stop them when it unmounts. Pass the app module itself as `app`. Give the element a size: Loupe fills it.

Options for `startScreen({ root, app, relay, publicUrl, lensPath })`: `publicUrl` is the HTTPS address phones open, and `lensPath` is the path of your lens page there (the join QR code points to `publicUrl + lensPath + ?room=…`). Options for `startLens({ root, app, relay, room })`: `room` defaults to the `room` parameter of the join link. Include `loupe/loupe.css` (or `lib/ui/loupe.css`) for the join panel and the status messages.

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
