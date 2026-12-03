# Loupe

Loupe is a template for apps where a phone becomes a magic lens over a big screen: a laptop, a TV or a projector. The big screen shows one picture for everybody. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it by touching what it sees.

The library does the hard parts:

- finding the screen in the phone's camera, using coded markers drawn along the screen's border;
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
    setup(api) {
      api.sendRetained('state', { taps: 0 }); // phones that join later get this at once
    },
    draw(g, api, time) {
      // g is a 2D canvas context in scene coordinates. The marker frame is drawn
      // on top, along the border, so keep important things away from the edges.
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

Open it with `?app=/apps/hello.js` on the screen page or the simulator. The screen page owns the app's state; the relay only passes messages and keeps the last retained message per key. Messages are JSON and at most 64 KB. Sound starts off: call `api.audio.enable()` from a tap before playing sounds.

If an app needs helpers from the library, it imports them from `lib/index.js` only, never from deeper paths. [`tests/apps/minimal-app.js`](tests/apps/minimal-app.js) is the smallest valid app, and [`tests/apps/counter-app.js`](tests/apps/counter-app.js) shows messages, retained state and per-phone state.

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
