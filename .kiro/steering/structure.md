# Structure

```
lib/              the library, imported through lib/index.js
  core/           pure logic that runs in Node (math, detection, contract, protocol)
  vendor/         third-party files copied unchanged, each next to its licence
  ...             browser parts grouped by role (screen, lens, network, optional features, UI)
tests/            the template's tests and their small test apps
tools/            developer scripts that generate checked-in files (not part of the library)
server.mjs        static files and room relay
```

## Rules

- `lib/index.js` is the only public entry point. Apps import from it, never from deeper paths.
- `lib/core/` holds pure, Node-runnable logic. Browser code goes in role folders next to it (screen, lens, network, optional features, UI).
- Optional capabilities (for example motion sensors or microphone) live in their own folders so apps that do not use them do not load them.
- `tests/` holds the template's tests and the small test apps they use. Keep test apps minimal and valid against the app contract.
- Apps contain only content: the screen scene and the per-phone layer. Camera, homography, room and input handling belong in `lib/`.
- `tools/` holds scripts such as the marker dictionary generator. Their output is checked in, and tests check that running them reproduces it. Apps and the library never import from `tools/`.
- Third-party code lives only in `lib/vendor/`, unmodified and next to its licence file. Adding a vendored file counts as adding a dependency, so ask first.
