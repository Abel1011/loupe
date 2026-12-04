# Structure

```
lib/              the library, imported through lib/index.js
  core/           pure logic that runs in Node
    geometry/     homography and robust fitting
    markers/      dictionary, marker frame, detector
    ws/           WebSocket framing and handshake (server side)
    sim/          pure parts of the simulator (frame rendering, sensors, true pose)
    features/     pure logic of the Features, one folder per Feature, plus the registry, channels and palette
    ...           protocol, contract, layout, gestures, tracking, smoothing, reconnect, url, static files
  screen/         the screen page, join QR code, marker frame drawing
  lens/           the lens page: camera, gestures, layer
  network/        the room client
  sim/            the simulator page, simulated camera and sensors
  ui/             mount, panels, slots (tools and buttons), audio, app and Feature loaders, loupe.css
  features/       browser part of the Features, one folder per Feature (index.js, plus files of its own)
  vendor/         third-party files copied unchanged, each next to its licence
    qrcode.mjs    qrcode-generator, with qrcode.LICENSE
    three/        three.js, with three.LICENSE
tests/            the template's tests and their small test apps
  apps/           one minimal test app per Feature, plus counter, minimal and features apps
  features/       tests of the Features and their helper modules
  browser/        checks that run in a real browser, loaded by browser.html
  browser.html    page that runs the browser checks (?auto)
  manual.html     links to every test app, for trying on real phones
apps/             apps built on the template: apps/<name>/app.js and apps/<name>/app.test.js (imports only lib/index.js)
tools/            developer tools (not part of the library): generators of checked-in files, the loupe-sim MCP server and `spec-coverage.mjs` (spec coverage report)
server.mjs        static files and room relay
screen.html       the screen page
lens.html         the lens page
simulator.html    the simulator page
```

## Rules

- `lib/index.js` is the only public entry point. Apps import from it, never from deeper paths. It does not import Feature code statically: `loadFeatureLogic(name)` loads a Feature's pure logic on demand.
- `lib/core/` holds pure, Node-runnable logic with no browser globals and no imports from outside `lib/core/`. Browser code goes in role folders next to it (screen, lens, network, sim, ui).
- Each Feature lives in two folders named after it: `lib/core/features/<name>/` for pure logic and `lib/features/<name>/` for the browser part. A Feature has an entry in `FEATURE_REGISTRY` (`lib/core/features/registry.js`), and every folder name must be a registry name. Apps that do not list a Feature never load its code.
- A Feature touches the pages only through the extension points of its context (hooks, slots, element, view, input claim, markers and detector options, room channel). It does not edit the page files. Its room messages use its own channel from `featureChannel(name)`.
- Only the 3D Features (`layer3d`, `showcase`) import `lib/vendor/three`. Neither the library entry nor the pages import three.js statically.
- `tests/` holds the template's tests and the small test apps they use. Keep test apps minimal and valid against the app contract. Feature tests go in `tests/features/`.
- Apps contain only content: the screen scene and the per-phone layer. Camera, homography, room and input handling belong in `lib/`.
- `tools/` holds scripts such as the marker dictionary generator, whose output is checked in and reproduced by the tests, and `loupe-sim-mcp.mjs`, the MCP server that lets a Kiro agent run an App in the Simulator (`.kiro/settings/mcp.json`). Apps and the library never import from `tools/`.
- Third-party code lives only in `lib/vendor/`, unmodified and next to its licence file. Adding a vendored file counts as adding a dependency, so ask first.
- `tests/structure.test.js` checks these rules: the public exports, a pure `lib/core/`, role folders, vendored code, on-demand Features and Feature folder names.
