# Requirements Document

## Introduction

This spec covers `loupe-sim`, a small MCP server (`tools/loupe-sim-mcp.mjs`, one file) that lets a Kiro agent try a Loupe App in the Simulator by itself and read real numbers back: the lens status, the Tracking_Error in pixels, the messages each page received, page metrics, console errors and the Feature results. The `loupe-app-builder` agent uses it after an App's tests pass.

The power `loupe` (`power/`) also registers the server, through a small launcher, because Kiro installs a power as a copy and starts its servers from that copy, away from the Loupe checkout. The server notes where its checkout is, and the launcher finds the checkout and runs the server there.

The server speaks MCP over stdio (one JSON-RPC 2.0 message per line), has no dependencies, starts no browser and uses no network except the loopback relay of the template. It runs the App the way the template tests do: the real relay on a free local port, the real Screen_Page and the real Simulator (one to three simulated phones running the real lens) on the fake DOM of `tests/fake-dom.js`.

The fake canvas cannot paint, so each camera picture is the Screen_Page's marker frame seen through the phone's True_Pose. Tracking and touch are real; what the App draws is not in the picture. This limit is part of the contract and every tool description says so.

The code stays plain JavaScript with ES modules on Node 22 or later, with no build step, and is tested with `node:test` through `npm test`. Every test named in this document is a required deliverable.

### Assumptions

- A1. The workspace config entry `node tools/loupe-sim-mcp.mjs` starts the server with the project root as its working directory. (The power starts it differently, through its launcher, Requirement 12.) The App paths in tool inputs are relative to the project root, and the server resolves them from its own file location, not from the working directory.
- A2. One App is open at a time. Tool calls are handled one at a time, in the order they arrive, because they share the open App.
- A3. Scene points in `tap`, `drag` and `pinch` are in the scene units of the App (Scene_Coordinates), the same units the App's screen draws in.
- A4. The Simulator's gestures and view controls are the ones the Simulator page offers; this spec does not change them.
- A5. Real use inside Kiro (spawning by Kiro, the power's launcher finding the checkout, the agent's permission rules, `autoApprove`) cannot be checked by the Node tests and is checked by the user (Requirement 10 and task 5).

## Glossary

Terms from `loupe-core` and `loupe-features` keep their meaning: **Simulator**, **Simulated_Camera**, **True_Pose**, **Screen_Page**, **Lens_Page**, **App**, **Test_App**, **Contract_Validator**, **Homography**, **Tracking_Error**, **Screen_Number**, **Feature**, **Feature_Api**, **Relay**, **Room**, **Marker_Frame**.

- **MCP_Server**: The `loupe-sim` process: `tools/loupe-sim-mcp.mjs`, run with `node`.
- **Tool**: One of the nine named operations the MCP_Server lists in `tools/list` and runs in `tools/call`.
- **Tool_Error**: A `tools/call` result with `isError: true` and one text content item that starts with `Error: `. The MCP_Server stays up.
- **Session**: The open App with its Relay, Screen_Page, Simulator and phones. The MCP_Server has at most one.
- **Phone_Number**: The 1-based index of a simulated phone (1 to 3). Tools that take `phone` use 1 when it is missing.
- **Marker_Picture**: The camera picture the MCP_Server gives each phone: the Screen_Page's strip with the Markers in black and white and a gray scene, seen through the phone's True_Pose.
- **Checkout**: A folder that holds `tools/loupe-sim-mcp.mjs` and `lib/index.js`: a Loupe template folder.
- **Checkout_Note**: The file `.loupe/checkout` in the user's home folder, which holds the path of the last Checkout whose MCP_Server started.
- **Launcher**: `power/bin/loupe-sim.mjs`, the script the power starts to find a Checkout and run the MCP_Server there.
- **Launch_Log**: The file `loupe-sim-launch.log` in the system temp folder, to which the Launcher adds one line per start.
- **Message_Log**: The last 5 messages the screen App or one phone App received, with their sender, retained flag, screen tag and a plain-data copy of the body.

## Requirements

### Requirement 1: Stdio JSON-RPC server and protocol

**User Story:** As an agent client such as Kiro, I want a standard MCP server on stdio, so that I can start it from a config file and call its tools without any install.

#### Acceptance Criteria

1. THE MCP_Server SHALL use no package dependency, no browser and no build step: it imports only Node built-ins, `lib/index.js` and the template's own test helpers (`tests/fake-dom.js`, `tests/helpers.js`).
2. THE MCP_Server SHALL read one JSON-RPC 2.0 message per line from stdin and write one message per line to stdout.
3. THE MCP_Server SHALL write only protocol messages to stdout; every log line, and every `console` call of the pages, SHALL go to stderr, and `console.warn` and `console.error` calls SHALL also be kept for the `status` Tool.
4. WHEN a request `initialize` arrives with a `protocolVersion` that the MCP_Server supports (`2025-11-25`, `2025-06-18`, `2025-03-26` or `2024-11-05`), THE MCP_Server SHALL answer with that version, the capability `tools: { listChanged: false }`, the server name `loupe-sim` and its instructions.
5. WHEN a request `initialize` arrives with any other `protocolVersion`, THE MCP_Server SHALL answer with `2025-11-25`.
6. WHEN a request `server/discover` arrives, THE MCP_Server SHALL answer with its supported versions, its capabilities, its server info and its instructions.
7. WHEN a request `ping` arrives, THE MCP_Server SHALL answer with an empty result.
8. WHEN a message without an `id` arrives (a notification such as `notifications/initialized`), THE MCP_Server SHALL send no answer.
9. WHEN a request names a method the MCP_Server does not know, THE MCP_Server SHALL answer with the JSON-RPC error -32601.
10. WHEN a line is not valid JSON, THE MCP_Server SHALL answer with the JSON-RPC error -32700 and keep reading.
11. WHEN a message is not a JSON-RPC 2.0 request object, THE MCP_Server SHALL answer with the JSON-RPC error -32600, except for a response object (it has an `id` and no `method`), which SHALL be ignored.
12. WHEN a `tools/call` names a Tool that does not exist, THE MCP_Server SHALL answer with the JSON-RPC error -32602.
13. IF a Tool fails for any reason (bad input, no open App, a page error), THEN THE MCP_Server SHALL answer with a Tool_Error that carries the failure message, and SHALL keep serving later requests.
14. WHEN a Tool succeeds, THE MCP_Server SHALL answer with `isError: false` and one text content item that holds the Tool's result as JSON.
15. THE MCP_Server SHALL handle `tools/call` requests one at a time, in arrival order.

### Requirement 2: Tool catalogue

**User Story:** As an agent, I want a fixed list of tools with typed inputs, so that I know what I can ask and what comes back.

#### Acceptance Criteria

1. WHEN a request `tools/list` arrives, THE MCP_Server SHALL answer with exactly these nine Tools, in this order: `open_app`, `set_pose`, `run_frames`, `tap`, `drag`, `pinch`, `gesture`, `status`, `close_app`.
2. THE MCP_Server SHALL give every Tool a description and an `inputSchema` of type `object`.
3. THE MCP_Server SHALL describe the inputs as follows: `open_app { app, phones? }` (`app` required); `set_pose { phone?, distance?, yaw?, pitch?, roll?, x?, y? }`; `run_frames { n }` (required); `tap { phone?, x, y }`; `drag { phone?, from, to }` where `from` and `to` are `{ x, y }`; `pinch { phone?, x, y, scale }`; `gesture { phone?, kind }` where `kind` is one of `flick-up`, `flick-right`, `twist`, `shake`; `status { phone? }`; `close_app {}`.
4. WHEN any Tool other than `open_app` or `close_app` is called and no App is open, THE MCP_Server SHALL answer with the Tool_Error "No App is open: call open_app first."
5. WHEN a Tool takes `phone` and the value is not a positive integer, or names a phone that is not open, THE MCP_Server SHALL answer with a Tool_Error that names the number and, for a phone that is not open, the number of phones opened.

6. THE `tools/list` result SHALL also carry `ttlMs` (3600000, one hour, a finite number above 0) and `cacheScope` (`public`), because Kiro's MCP client, from revision 2026-07-28 on, rejects a list result without them ("Invalid result for tools/list"). The Tools never change while the server runs and are the same for every client.

### Requirement 3: open_app and App validation

**User Story:** As an App author working with an agent, I want a clear error when the App path or the App is wrong, so that the agent can fix it without guessing.

#### Acceptance Criteria

1. WHEN `open_app` is called, THE MCP_Server SHALL accept `app` only as `apps/<name>/<file>.js` or `tests/apps/<name>-app.js` (a leading slash and backslashes are tolerated), and SHALL answer anything else with the Tool_Error `app must be "apps/<name>/app.js" or "tests/apps/<name>-app.js", got "<input>"`.
2. IF the path contains a `..` segment, THEN THE MCP_Server SHALL answer with a Tool_Error that says the App must stay inside the project.
3. IF the file does not exist, THEN THE MCP_Server SHALL answer with the Tool_Error `No such file: <path>`.
4. WHEN the path is accepted, THE MCP_Server SHALL import the module and run `validateApp` on its default export before starting anything, and SHALL answer a failure with a Tool_Error that carries the validator's message.
5. WHEN `phones` is given and is not an integer from 1 to 3, THE MCP_Server SHALL answer with the Tool_Error `phones must be 1, 2 or 3, got <value>`; WHEN it is missing, THE MCP_Server SHALL open 1 phone.
6. WHEN `open_app` is called while an App is open, THE MCP_Server SHALL close that App first, and SHALL clear the kept console errors.
7. WHEN the App starts, THE MCP_Server SHALL run frames until every phone is tracking with a measurable Tracking_Error for 3 frames in a row, or until 90 frames have run, and then let the room settle.
8. THE MCP_Server SHALL answer `open_app` with: `app`, `id`, `features` (names), `featureResults` (`screen` and one list per phone, each entry `{ name, ok, error? }`), `screenNumber`, `tracking` (true when every phone tracks), `framesRun`, `phones` (one summary per phone) and, when the pages logged errors, `consoleErrors` (the last 5).
9. THE MCP_Server SHALL give each phone summary: `phone`, lens `status`, `trackingErrorPx` (null when unknown), `screenNumber` and `view` (the Simulator's view values, rounded to 3 decimals).
10. IF the Screen_Page or the Simulator does not start, or the room does not come up within 5 seconds, THEN THE MCP_Server SHALL stop everything it started and answer with a Tool_Error, leaving no App open.

### Requirement 4: Simulated environment

**User Story:** As a developer on a laptop, I want the server to need no browser, no phone and no internet, so that it runs anywhere the template runs.

#### Acceptance Criteria

1. THE MCP_Server SHALL run the Screen_Page, the Simulator and the lenses in the fake DOM of `tests/fake-dom.js` inside its own process, and SHALL start no browser.
2. THE MCP_Server SHALL start the real Relay on a free port of `127.0.0.1` and use no other network; it SHALL send nothing outside the machine.
3. THE MCP_Server SHALL give the Screen_Page a window of 1920 by 1080 CSS px at a pixel ratio of 1.
4. THE MCP_Server SHALL give every phone's Simulated_Camera a Marker_Picture, built from the Screen_Page's current Marker_Frame (its strip, Markers, window, size and Marker_Block) and the frame's True_Pose, and SHALL rebuild the underlying picture only when the Marker_Frame changes.
5. THE MCP_Server SHALL give each phone its own copy of the App module, so that the App's module state is not shared between pages, and SHALL record the messages each page's App receives in its Message_Log without changing what the App does with them.
6. THE MCP_Server SHALL open exactly the number of phones asked for in `open_app` (phone 1 is selected), and no more.
7. THE MCP_Server SHALL step time by hand: each frame advances the pages' animation clock by 33 ms, and a frame is followed by one turn of the event loop so that room messages arrive.
8. THE MCP_Server SHALL state in its instructions and in the description of `open_app` that the Marker_Picture holds no App drawing, so that tracking and touch are real and the App's drawing is not seen.

### Requirement 5: View and time tools

**User Story:** As an agent, I want to move a phone and let time pass, so that I can check tracking from far away and from the side.

#### Acceptance Criteria

1. WHEN `set_pose` is called, THE MCP_Server SHALL accept `distance` from 0.2 to 3, `yaw` from -1.2 to 1.2, `pitch` from -1 to 1, `roll` from -3.14 to 3.14, and `x` and `y` from -1 to 1, apply the given values to the phone's view, run 20 frames and answer with that phone's summary.
2. IF a `set_pose` value is not a finite number or is outside its range, THEN THE MCP_Server SHALL answer with a Tool_Error that names the field and the range, and SHALL leave the view unchanged.
3. WHEN `set_pose` is called with no view values, THE MCP_Server SHALL run the 20 frames and change nothing else.
4. WHEN `run_frames` is called with an integer `n` from 1 to 600, THE MCP_Server SHALL run `n` frames and answer with `{ framesRun, phones }`, one summary per phone.
5. IF `n` is missing, not an integer, below 1 or above 600, THEN THE MCP_Server SHALL answer with the Tool_Error `n must be an integer from 1 to 600, got <value>`.

### Requirement 6: Touch and gesture tools

**User Story:** As an agent, I want to touch the lens where a scene point shows and to run wand gestures, so that I can check that the App reacts and the room carries the messages.

#### Acceptance Criteria

1. WHEN `tap`, `drag` or `pinch` is called, THE MCP_Server SHALL map the scene point(s) to the lens canvas with the phone's current Homography and fire real pointer events (`pointerdown`, `pointermove`, `pointerup`, pointer type touch) on the lens canvas.
2. IF the phone has no Homography, THEN THE MCP_Server SHALL answer with a Tool_Error that says the phone must track the screen to touch it, and SHALL fire no event.
3. IF a coordinate is not a finite number, THEN THE MCP_Server SHALL answer with a Tool_Error that names the coordinate.
4. WHEN `tap` is called, THE MCP_Server SHALL fire a press and a release at the mapped point, 50 ms apart.
5. WHEN `drag` is called, THE MCP_Server SHALL fire a press at `from`, 8 equal moves and a release at `to`, 16 ms apart.
6. WHEN `pinch` is called with `scale` above 0 and at most 5, THE MCP_Server SHALL fire two fingers 40 CSS px either side of the mapped point, 6 moves that scale the gap from 1 to `scale`, and two releases; IF `scale` is outside that range, THEN THE MCP_Server SHALL answer with the Tool_Error `scale must be above 0 and at most 5, got <value>`.
7. WHEN `gesture` is called with a `kind` of `flick-up`, `flick-right`, `twist` or `shake`, THE MCP_Server SHALL start that Simulator gesture on the phone and run frames until it ends (at most 120 frames); IF `kind` is anything else, THEN THE MCP_Server SHALL answer with a Tool_Error that lists the four kinds.
8. WHEN a touch or gesture Tool has fired its events, THE MCP_Server SHALL run frames until no page has received a message for 200 ms of real time, or 3 seconds have passed.
9. THE MCP_Server SHALL answer `tap`, `drag`, `pinch` and `gesture` with the phone's summary and `received`: for the screen and for each phone, the count of messages the App received since the Tool started and the last 3 of them. `tap` SHALL also give the lens point `css` (`x` and `y`, 1 decimal) and `gesture` SHALL give `kind`.

### Requirement 7: status

**User Story:** As an agent, I want to read the running App without changing it, so that I can check results, messages and errors after each step.

#### Acceptance Criteria

1. WHEN `status` is called, THE MCP_Server SHALL run no frame and send no input, and SHALL answer with `app`, `frame` (the frame count), `screen`, `phones` and `consoleErrors`.
2. THE MCP_Server SHALL give `screen`: `screenNumber`, `metrics`, `markerFrame` (plain data of the frame's state), `lastMessages` (the Message_Log), `featureResults` and `features`.
3. THE MCP_Server SHALL give each entry of `phones` its summary and `lastMessages`, `metrics`, `featureResults` and `features`; WHEN `phone` is given it SHALL list only that phone.
4. THE MCP_Server SHALL give each `features` map one snapshot per started Feature: the plain-data properties and getters of its Feature_Api, and the result of those functions that take no argument and only read (a fixed list, such as `language`, `aimPoint` or `mode`); any other function SHALL be left uncalled.
5. THE MCP_Server SHALL limit every value in a snapshot to JSON data: finite numbers rounded to 4 decimals, strings cut at 200 characters, arrays cut at 20 items, objects at 30 keys and depth 4, and SHALL leave out functions, class instances and values that throw.
6. THE MCP_Server SHALL give `consoleErrors` as the last 20 `console.warn` and `console.error` entries (`{ level, text }`, text cut at 500 characters) logged since the App was opened.
7. WHEN each Message_Log is kept, THE MCP_Server SHALL keep only the last 5 messages per page.

### Requirement 8: Shutdown

**User Story:** As a user, I want the server to leave nothing running, so that a closed Kiro session does not leave servers or ports behind.

#### Acceptance Criteria

1. WHEN `close_app` is called with an App open, THE MCP_Server SHALL stop the Simulator, the Screen_Page and the Relay, and answer `{ closed: true, app }`.
2. WHEN `close_app` is called with no App open, THE MCP_Server SHALL answer `{ closed: false, note: "No App was open." }` and it SHALL NOT be a Tool_Error.
3. WHEN stdin ends, THE MCP_Server SHALL finish the requests already read, close any open App and exit with code 0.
4. IF a handle stays open after the App is closed, THEN THE MCP_Server SHALL still exit within 2 seconds of stdin ending.
5. IF `open_app` fails after it started the Relay or pages, THEN THE MCP_Server SHALL close what it started before it answers.

### Requirement 9: Kiro configuration

**User Story:** As a user of the workspace, I want Kiro to start the server by itself with no setup, so that agents have the tools as soon as they open the project.

#### Acceptance Criteria

1. THE file `.kiro/settings/mcp.json` SHALL register one server named `loupe-sim` with the command `node` and the argument `tools/loupe-sim-mcp.mjs` (a path relative to the workspace root), and SHALL not be disabled.
2. THE configuration SHALL list `status` and `run_frames` in `autoApprove`, and no other Tool, because they only read or advance time.
3. THE configuration SHALL contain no key, token, account or absolute path.
4. THE README SHALL describe the server, the nine Tools and the relative path, and say that an absolute path in `args` is the fallback if Kiro does not start workspace servers at the project root.

### Requirement 10: Use by the loupe-app-builder agent

**User Story:** As an App author, I want the app-building agent to try its App in the Simulator before it reports, so that I get real tracking and interaction numbers, with safe limits on what it can change.

#### Acceptance Criteria

1. THE agent `loupe-app-builder` SHALL list `@loupe-sim` in its `tools` and set `includeMcpJson: true`.
2. THE agent SHALL be allowed to write only `apps/**` and `.tmp/**`, and SHALL be denied writes to `lib/**`, `.kiro/**`, `tests/**`, `server.mjs`, `package.json` and `*.html`.
3. THE agent SHALL be denied shell commands that install packages (`npm install*`, `npm.cmd install*`, `npm i *`, `npx *`) and every git command that changes history, index, working tree, refs or config (`git add*`, `git commit*`, `git push*`, `git pull*`, `git fetch*`, `git reset*`, `git checkout*`, `git switch*`, `git restore*`, `git rebase*`, `git merge*`, `git cherry-pick*`, `git revert*`, `git stash*`, `git clean*`, `git rm*`, `git mv*`, `git apply*`, `git am*`, `git tag*`, `git branch *`, `git worktree*`, `git submodule*`, `git config*`, `git init*`). Read-only git (`git status*`, `git diff*`, `git log*`, `git show*`) SHALL be allowed.
4. WHEN the App's tests and `check-app.mjs` are green, THE agent SHALL run its Simulator step: `open_app` with the App's path (`phones: 2` for a multi-player App), check that every Feature result is ok, the status is `tracking` and the Tracking_Error is at most 1.5 px.
5. THE agent's Simulator step SHALL then run the main interaction (`tap`, `drag`, `pinch` or `gesture`) at scene coordinates the App reacts to, and check in the result or in `status` that the screen App received the message and the phones got the reply.
6. THE agent's Simulator step SHALL then run `set_pose` with `distance: 2.6` and with `yaw: 0.6`, check that tracking holds, read `status` for console errors and Feature snapshots, and call `close_app`.
7. WHEN the Simulator step fails, THE agent SHALL fix the App and repeat its run-and-fix step, and SHALL report the numbers it measured.

### Requirement 11: Checkout note

**User Story:** As a user of the power, I want the server of my Loupe folder to tell where it is, so that the power can find the checkout from the installed copy.

#### Acceptance Criteria

1. WHEN the MCP_Server is run directly (not imported), THE MCP_Server SHALL create the folder `.loupe` in the user's home folder if it is missing and write the Checkout_Note: the absolute path of its own Checkout (the project root) followed by a newline, replacing any earlier note.
2. IF the Checkout_Note cannot be written, THEN THE MCP_Server SHALL log one line to stderr that says so, SHALL NOT exit or answer differently, and SHALL start serving as usual.

### Requirement 12: Power launcher

**User Story:** As a user who installed the Loupe power, I want its `loupe-sim` server to connect while my Loupe folder is open in Kiro, so that I need no path setup.

#### Acceptance Criteria

1. THE file `power/mcp.json` SHALL register one server named `loupe-sim` of type `stdio` with the command `node` and the single argument `${PLUGIN_ROOT}/bin/loupe-sim.mjs`, the Launcher in the power's own folder, and SHALL NOT point at `tools/loupe-sim-mcp.mjs` by a relative path.
2. WHEN the Launcher starts, THE Launcher SHALL look for a Checkout in this order and take the first that is one: the folder in the environment variable `LOUPE_ROOT`, the working directory, each folder above the working directory (nearest first), and the folder in the Checkout_Note.
3. THE Launcher SHALL treat a folder as a Checkout only when it has both `tools/loupe-sim-mcp.mjs` and `lib/index.js`, and SHALL skip a missing, empty or unreadable `LOUPE_ROOT` or Checkout_Note without failing.
4. WHEN the Launcher starts, THE Launcher SHALL add one line to the Launch_Log: the time, the working directory, the Checkout it found (or `not found`) and the names of the environment variables that match `KIRO`, `WORKSPACE`, `PLUGIN` or `LOUPE` (names only, never values). IF the Launch_Log cannot be written, THEN THE Launcher SHALL go on.
5. IF no Checkout is found, THEN THE Launcher SHALL write to stderr a message that names the working directory and tells the user to open the Loupe template folder in Kiro or set `LOUPE_ROOT`, SHALL write nothing to stdout, and SHALL exit with code 1.
6. WHEN a Checkout is found, THE Launcher SHALL run `tools/loupe-sim-mcp.mjs` of that Checkout with the same Node binary (`process.execPath`), with the Checkout as working directory and with stdin, stdout and stderr passed straight through, so that the MCP messages reach Kiro unchanged.
7. WHEN the server process ends, THE Launcher SHALL exit with the same exit code (0 when it ended by a signal). IF the server process cannot be started, THEN THE Launcher SHALL write the reason to stderr and exit with code 1.
8. THE Launcher SHALL use no package dependency and import only Node built-ins.
