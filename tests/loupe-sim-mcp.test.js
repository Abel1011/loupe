// The loupe-sim MCP server (tools/loupe-sim-mcp.mjs), used as Kiro uses it:
// spawned as a child process and spoken to in JSON-RPC over stdin and stdout.
// It opens the counter Test_App in the Simulator, the lens tracks the screen,
// a tap reaches the screen App, a far pose still tracks, and the process
// exits by itself when stdin ends. The server's stderr is kept and shown only
// when a check fails.
//
// One test covers the properties of the loupe-sim-mcp design that it can reach:
// Feature: loupe-sim-mcp, Property 1: stdout carries only answers
// Feature: loupe-sim-mcp, Property 2: every listed tool has an object schema
// Feature: loupe-sim-mcp, Property 3: a failing Tool does not stop the server (the bad path)
// Feature: loupe-sim-mcp, Property 4: a successful open tracks within 1.5 px
// Feature: loupe-sim-mcp, Property 5: touch reaches the App and is reported
// Feature: loupe-sim-mcp, Property 6: the process ends with its input
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'tools', 'loupe-sim-mcp.mjs');

/** Spawns the server; request(method, params) resolves to the JSON-RPC response. */
function startServer() {
  const child = spawn(process.execPath, [SERVER], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const waiting = new Map();
  const stray = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    const w = waiting.get(msg.id);
    if (w) {
      waiting.delete(msg.id);
      w(msg);
    } else {
      stray.push(msg);
    }
  });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  let nextId = 1;
  return {
    child,
    stray,
    exited,
    get stderr() {
      return stderr;
    },
    request(method, params = {}, timeoutMs = 60000) {
      const id = nextId++;
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`Timed out waiting for ${method}; stderr:\n${stderr.slice(-2000)}`));
        }, timeoutMs);
        waiting.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    notify(method, params = {}) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    },
  };
}

/** Calls a tool and returns its parsed JSON result; a tool error fails the test with its message. */
async function callTool(server, name, args = {}) {
  const response = await server.request('tools/call', { name, arguments: args });
  assert.equal(response.error, undefined, `${name}: ${JSON.stringify(response.error)}`);
  const text = response.result.content[0].text;
  assert.equal(response.result.isError, false, `${name} failed: ${text}\nstderr:\n${server.stderr.slice(-2000)}`);
  return JSON.parse(text);
}

test('loupe-sim opens the counter Test_App, the lens tracks within 1.5 px, a tap reaches the screen App, and the process ends with stdin', { timeout: 240000 }, async () => {
  const server = startServer();
  try {
    const init = await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-11-25');
    assert.equal(init.result.serverInfo.name, 'loupe-sim');
    assert.deepEqual(init.result.capabilities.tools, { listChanged: false });
    server.notify('notifications/initialized');
    assert.deepEqual((await server.request('ping')).result, { resultType: 'complete' });

    const list = await server.request('tools/list');
    const names = list.result.tools.map((t) => t.name);
    assert.deepEqual(names, ['open_app', 'set_pose', 'run_frames', 'tap', 'drag', 'pinch', 'gesture', 'status', 'close_app']);
    for (const tool of list.result.tools) assert.equal(tool.inputSchema.type, 'object', `${tool.name} has an input schema`);
    // Kiro's client rejects a list result without a cache lifetime and scope (MCP 2026-07-28).
    assert.ok(Number.isFinite(list.result.ttlMs) && list.result.ttlMs > 0, 'tools/list has ttlMs');
    assert.ok(['public', 'private'].includes(list.result.cacheScope), 'tools/list has cacheScope');

    const bad = await server.request('tools/call', { name: 'open_app', arguments: { app: 'lib/index.js' } });
    assert.equal(bad.result.isError, true, 'a path outside apps/ and tests/apps/ is a tool error');
    assert.match(bad.result.content[0].text, /apps\/<name>\/app\.js/);

    const opened = await callTool(server, 'open_app', { app: 'tests/apps/counter-app.js' });
    assert.equal(opened.id, 'counter');
    assert.deepEqual(opened.features, []);
    assert.equal(opened.tracking, true, `the lens tracks the screen: ${JSON.stringify(opened)}`);
    const [phone] = opened.phones;
    assert.equal(phone.status, 'tracking');
    assert.ok(phone.trackingErrorPx <= 1.5, `Tracking_Error within 1.5 px, got ${phone.trackingErrorPx}`);
    assert.equal(phone.screenNumber, opened.screenNumber, 'the lens sees the screen page of the room');

    const tapped = await callTool(server, 'tap', { x: 960, y: 540 });
    assert.equal(tapped.received.screen.count, 1, `the screen App got one message: ${JSON.stringify(tapped.received)}`);
    assert.equal(tapped.received.screen.last[0].body.type, 'tap', 'and it is the tap');
    const status = await callTool(server, 'status', {});
    const state = status.phones[0].lastMessages.at(-1)?.body;
    assert.equal(state?.taps, 1, `the counter went up and the phone heard it: ${JSON.stringify(status.phones[0].lastMessages)}`);
    assert.deepEqual(status.consoleErrors, [], 'no page logged an error');

    const far = await callTool(server, 'set_pose', { distance: 2.6 });
    assert.equal(far.view.distance, 2.6);
    assert.equal(far.status, 'tracking', `the phone still tracks from far: ${JSON.stringify(far)}`);
    assert.ok(far.trackingErrorPx <= 1.5, `Tracking_Error from far within 1.5 px, got ${far.trackingErrorPx}`);

    assert.deepEqual(await callTool(server, 'close_app'), { closed: true, app: 'tests/apps/counter-app.js' });
    assert.deepEqual(server.stray, [], 'every message on stdout answers a request');
  } finally {
    server.child.stdin.end();
  }
  const { code } = await server.exited;
  assert.equal(code, 0, `the server exits cleanly when stdin ends; stderr:\n${server.stderr.slice(-2000)}`);
});
