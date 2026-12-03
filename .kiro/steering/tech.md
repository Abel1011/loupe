# Tech

## Targets and running

- Main target: Android phones with Chrome. Nothing to install on the phone.
- Everything runs on a laptop with `npm start`, free and without API keys. Do not add paid services, cloud accounts or keys.
- `server.mjs` serves static files and relays WebSocket room messages.
- On this development machine, PowerShell blocks `npm.ps1`, so npm runs as `npm.cmd` (for example `npm.cmd start` and `npm.cmd test`).
- On this development machine, shell commands often return before they finish, and their output is lost. Write command output to a file under `.tmp/` (git-ignored), for example `node --test --test-reporter=spec --test-reporter-destination=.tmp/all.txt "tests/**/*.test.js"`, then wait and read the file. Do not rerun a command just because no output came back.

## Language and runtime

- Plain JavaScript with ES modules (`import`/`export`). No TypeScript, no bundler, no build step: the files in the repo are the files the browser and Node run.
- Node 22 or later.

## Dependencies

- Ask the user before adding any dependency (runtime or dev).
- Prefer browser APIs and Node built-ins.

## Code rules

- Code, names, comments, docs and commits are in English.
- `lib/core/` is pure logic (math, detection, contract, protocol) and must run in Node with no browser globals, so it can be tested directly.
- Importing an app has no side effects in the browser. Work starts only when the library calls into the app.
- Apps follow the app contract: one module with a fixed shape that the library validates.

## Commits

- Abel Mendez is the only author of this project and of every commit.
- Commit messages carry no co-author lines (no `Co-authored-by:` trailers) and no AI or tool attribution.

## Network and privacy

- Camera frames never leave the phone.
- Room messages are small. Pictures of the screen's own scene may be sent only when a feature needs them.
- Each app uses its own channel in the room.

## Testing

- Tests use Node's built-in `node:test` runner and run with `npm test`.
- Automated tests run silently: no sound, and no noisy output beyond the test report.
- Template tests check features through public interfaces only: the library API, the room's messages, and what a person does on the page. Do not test private internals.
- Template tests use their own small test apps under `tests/`.
- Write tests so they also serve as a model for authors testing their own apps.
- Use the simulator to test lens behaviour without a real phone.