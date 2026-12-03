# Structure

```
lib/              the library, imported through lib/index.js
  core/           pure logic that runs in Node (math, detection, contract, protocol)
  ...             browser parts grouped by role (screen, lens, network, optional features, UI)
tests/            the template's tests and their small test apps
server.mjs        static files and room relay
```

## Rules

- `lib/index.js` is the only public entry point. Apps import from it, never from deeper paths.
- `lib/core/` holds pure, Node-runnable logic. Browser code goes in role folders next to it (screen, lens, network, optional features, UI).
- Optional capabilities (for example motion sensors or microphone) live in their own folders so apps that do not use them do not load them.
- `tests/` holds the template's tests and the small test apps they use. Keep test apps minimal and valid against the app contract.
- Apps contain only content: the screen scene and the per-phone layer. Camera, homography, room and input handling belong in `lib/`.