# Loupe power

Loupe is a template for apps where a phone becomes a magic lens over a big screen (laptop, TV, projector). The screen shows one shared picture. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it. Plain JavaScript ES modules, Node 22 or later, no dependencies.

## Requirement: a Loupe checkout

This power is for projects cloned from the Loupe template. The `loupe-sim` MCP server runs `tools/loupe-sim-mcp.mjs` from the workspace root, and it imports `lib/`, `tests/fake-dom.js` and `tests/helpers.js` of the checkout. In any other workspace the server fails to start with a "Cannot find module" error. The guidance and the skill are still readable there, but they describe a checkout.

## What the power gives

- Steering (read when you work on a Loupe app):
  - `steering/loupe-basics.md`: what Loupe is, controls, product rules, where files go, tech rules.
  - `steering/apps.md`: how to write an app (`apps/<name>/app.js`).
  - `steering/features.md`: how Features work and how to write one.
  - `steering/tests.md`: how tests are written (fake DOM, test relay, simulator).
- Skill `build-loupe-app` (`skills/build-loupe-app/SKILL.md`): turns an app idea into a working, tested app under `apps/<name>/`. It also holds the `loupe-app-builder` agent file in `skills/build-loupe-app/references/loupe-app-builder.agent.md`.
- MCP server `loupe-sim` (`mcp.json`): opens an app in the Simulator and reports real numbers. Tools: `open_app`, `set_pose`, `run_frames`, `tap`, `drag`, `pinch`, `gesture`, `status`, `close_app`.

## Agents are not a power component

Agent Plugins has no agent component, so Kiro does not install the agent from a power. To get its enforced permissions (write only `apps/` and `.tmp/`, no installs, no git changes), copy `skills/build-loupe-app/references/loupe-app-builder.agent.md` to `.kiro/agents/loupe-app-builder.md`. In a Loupe checkout that file already exists.

## Where to start

Say "build a Loupe app" and describe the idea in a few sentences. Then read `steering/loupe-basics.md` and `steering/apps.md`.
