// Loupe server: static files over plain HTTP and the WebSocket room relay.
//
//   npm start            listens on port 3000 (or $PORT)
//
// Phones need HTTPS for the camera. Run a tunnel yourself, for example
//   cloudflared tunnel --url http://localhost:3000
// and open the screen page with ?public=<the tunnel's https URL>.
//
// The relay is app-agnostic: it routes envelopes and never reads app data.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { resolveStaticPath } from './lib/core/staticfiles.js';
import { readUpgrade } from './lib/core/ws/handshake.js';
import { decodeFrames, encodeServerText, encodeClose, encodePong, encodePing, OP } from './lib/core/ws/framing.js';

/** The server pings every connection this often; tunnels close idle links. */
export const PING_MS = 25_000;
import { build, parse, byteLength, MESSAGE_LIMIT, LIBRARY_CHANNEL } from './lib/core/protocol.js';
import { GRACE_MS, PHONE_GRACE_MS } from './lib/core/reconnect.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LIMIT_TEXT = `Message exceeds the ${MESSAGE_LIMIT / 1024} KB limit (${MESSAGE_LIMIT} bytes)`;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Starts the server. Resolves to { port, url, close(), dropConnections(filter) }.
 * Test-only options: graceMs, phoneGraceMs, timers ({ setTimeout, clearTimeout }).
 * dropConnections destroys matching sockets without a close frame, the way a
 * lost network looks to the other side.
 */
export function startServer({
  port = 3000,
  host,
  root = ROOT,
  quiet = false,
  graceMs = GRACE_MS,
  phoneGraceMs = PHONE_GRACE_MS,
  timers = { setTimeout, clearTimeout },
  pingMs = PING_MS,
} = {}) {
  const log = quiet ? () => {} : (...args) => console.log(...args);
  const connections = new Set();
  const rooms = new Map(); // roomId -> Room
  const usedNumbers = new Set(); // screen numbers held by live hosts

  // ---------- static files ----------

  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const decision = resolveStaticPath(req.url, root);
    if (decision.status !== 200) {
      res.writeHead(decision.status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(decision.status === 403 ? 'Forbidden' : 'Not found');
      return;
    }
    try {
      const body = await readFile(decision.filePath);
      res.writeHead(200, {
        'Content-Type': decision.contentType,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });

  // ---------- WebSocket connections ----------

  server.on('upgrade', (req, socket) => {
    // Node leaves upgraded sockets without an error listener; a client that
    // resets the connection (for example after a refused upgrade) would
    // otherwise crash the server with an uncaught ECONNRESET.
    socket.on('error', () => socket.destroy());
    const check = readUpgrade(req.headers);
    if (!check.ok) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${check.accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);
    const conn = {
      socket,
      buffer: Buffer.alloc(0),
      fragments: null, // { opcode, parts, size, tooLarge }
      role: null, // 'host' | 'phone'
      room: null,
      phoneId: null,
      closed: false,
      closing: false,
    };
    connections.add(conn);
    socket.on('data', (chunk) => onData(conn, chunk));
    socket.on('close', () => onClose(conn));
  });

  function sendRaw(conn, frame) {
    if (!conn.closed && !conn.socket.destroyed) conn.socket.write(frame);
  }

  function send(conn, msg) {
    sendRaw(conn, encodeServerText(build(msg)));
  }

  function sendText(conn, text) {
    sendRaw(conn, encodeServerText(text));
  }

  function sendError(conn, reason, message) {
    send(conn, { t: 'error', reason, message });
  }

  function closeWith(conn, code) {
    if (conn.closing) return;
    conn.closing = true;
    sendRaw(conn, encodeClose(code));
    conn.socket.end();
  }

  // Keep-alive: ping every connection each pingMs. A connection that sent
  // nothing since the previous ping is dead; it is dropped, and the room's
  // grace period starts as for any dropped link.
  const pinger = setInterval(() => {
    for (const c of connections) {
      if (c.closing || c.closed) continue;
      if (c.awaitingPong) {
        c.socket.destroy();
        continue;
      }
      c.awaitingPong = true;
      sendRaw(c, encodePing());
    }
  }, pingMs);
  pinger.unref?.();

  function onData(conn, chunk) {
    conn.awaitingPong = false;
    conn.buffer = conn.buffer.length ? Buffer.concat([conn.buffer, chunk]) : chunk;
    const { frames, rest, error } = decodeFrames(conn.buffer, MESSAGE_LIMIT * 4);
    conn.buffer = Buffer.from(rest);
    for (const frame of frames) {
      if (conn.closing) return;
      if (!frame.masked) return closeWith(conn, 1002);
      switch (frame.opcode) {
        case OP.CLOSE: {
          const code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1000;
          return closeWith(conn, code >= 1000 && code < 5000 ? code : 1000);
        }
        case OP.PING:
          sendRaw(conn, encodePong(frame.payload));
          break;
        case OP.PONG:
          break;
        case OP.TEXT:
        case OP.BINARY:
          if (conn.fragments) return closeWith(conn, 1002);
          if (frame.fin) {
            onMessage(conn, frame.opcode, [frame.payload], frame.payload.length);
          } else {
            conn.fragments = { opcode: frame.opcode, parts: [frame.payload], size: frame.payload.length };
          }
          break;
        case OP.CONTINUATION: {
          const f = conn.fragments;
          if (!f) return closeWith(conn, 1002);
          f.size += frame.payload.length;
          if (f.size <= MESSAGE_LIMIT + 1) f.parts.push(frame.payload);
          else f.parts = null;
          if (frame.fin) {
            conn.fragments = null;
            onMessage(conn, f.opcode, f.parts, f.size);
          }
          break;
        }
        default:
          return closeWith(conn, 1002);
      }
    }
    if (error) closeWith(conn, error);
  }

  function onMessage(conn, opcode, parts, size) {
    if (size > MESSAGE_LIMIT || !parts) return sendError(conn, 'too-large', LIMIT_TEXT);
    if (opcode !== OP.TEXT) return sendError(conn, 'binary', 'Only JSON text messages are accepted');
    let text;
    try {
      text = utf8.decode(parts.length === 1 ? parts[0] : Buffer.concat(parts));
    } catch {
      return closeWith(conn, 1007);
    }
    if (byteLength(text) > MESSAGE_LIMIT) return sendError(conn, 'too-large', LIMIT_TEXT);
    const result = parse(text);
    if (!result.ok) return sendError(conn, result.reason, result.message);
    try {
      route(conn, result.msg);
    } catch (error) {
      sendError(conn, 'failed', error.message);
    }
  }

  // ---------- rooms ----------

  function lowestFreeNumber() {
    let n = 0;
    while (usedNumbers.has(n)) n++;
    return n;
  }

  function announceToHost(room, msg) {
    if (room.host) send(room.host, msg);
    else room.pendingForHost.push(msg); // delivered when the host comes back
  }

  function sendRetained(room, conn) {
    for (const text of room.retained.values()) sendText(conn, text);
  }

  function connectedPhones(room) {
    return [...room.phones.values()].filter((p) => p.conn);
  }

  function route(conn, msg) {
    switch (msg.t) {
      case 'host':
        return onHost(conn, msg.room);
      case 'join':
        return onJoin(conn, msg.room, msg.token);
      case 'up': {
        if (conn.role !== 'phone') return sendError(conn, 'not-in-room', 'Join a room before sending messages');
        const room = rooms.get(conn.room);
        if (room?.host) send(room.host, { t: 'up', channel: msg.channel, body: msg.body, from: conn.phoneId });
        return undefined;
      }
      case 'to': {
        if (conn.role !== 'host') return sendError(conn, 'not-in-room', 'Host a room before sending messages to phones');
        const entry = rooms.get(conn.room)?.phones.get(msg.phoneId);
        if (entry?.conn) send(entry.conn, { t: 'to', phoneId: msg.phoneId, channel: msg.channel, body: msg.body });
        return undefined;
      }
      case 'all': {
        if (conn.role !== 'host') return sendError(conn, 'not-in-room', 'Host a room before sending messages to phones');
        const room = rooms.get(conn.room);
        const out = { t: 'all', channel: msg.channel, body: msg.body };
        if (msg.retain !== undefined) out.retain = msg.retain;
        const text = build(out);
        if (msg.retain !== undefined) room.retained.set(`${msg.channel}\u0000${msg.retain}`, text);
        for (const p of connectedPhones(room)) sendText(p.conn, text);
        return undefined;
      }
      case 'unretain': {
        // The host drops one retained message, so no phone that joins or
        // rejoins later gets it. Generic: any channel, any key; nothing is
        // forwarded, and a key that is not held changes nothing.
        if (conn.role !== 'host') return sendError(conn, 'not-in-room', 'Host a room before removing retained messages');
        rooms.get(conn.room)?.retained.delete(`${msg.channel}\u0000${msg.retain}`);
        return undefined;
      }
      default:
        return sendError(conn, 'unexpected-type', `Clients may not send "${msg.t}" messages`);
    }
  }

  function onHost(conn, roomId) {
    if (conn.role) return sendError(conn, 'already-in-room', 'This connection is already in a room');
    let room = rooms.get(roomId);
    if (room && room.host) {
      return sendError(conn, 'host-conflict', `Room "${roomId}" already has a connected screen`);
    }
    conn.role = 'host';
    conn.room = roomId;
    if (!room) {
      room = {
        id: roomId,
        host: conn,
        state: 'live',
        screenNumber: lowestFreeNumber(),
        graceTimer: null,
        phones: new Map(), // phoneId -> { conn, token, graceTimer }
        tokens: new Map(), // token -> phoneId
        retained: new Map(), // channel + key -> message text
        pendingForHost: [],
        nextPhone: 1,
      };
      usedNumbers.add(room.screenNumber);
      rooms.set(roomId, room);
      send(conn, { t: 'screen', channel: LIBRARY_CHANNEL, number: room.screenNumber });
      log(`room ${roomId}: screen ${room.screenNumber} joined`);
      return undefined;
    }
    // The screen comes back within its grace period.
    timers.clearTimeout(room.graceTimer);
    room.graceTimer = null;
    room.host = conn;
    room.state = 'live';
    send(conn, { t: 'screen', channel: LIBRARY_CHANNEL, number: room.screenNumber });
    sendRetained(room, conn);
    for (const msg of room.pendingForHost.splice(0)) send(conn, msg);
    for (const p of connectedPhones(room)) send(p.conn, { t: 'host-back' });
    log(`room ${roomId}: screen ${room.screenNumber} is back`);
    return undefined;
  }

  function onJoin(conn, roomId, token) {
    if (conn.role) return sendError(conn, 'already-in-room', 'This connection is already in a room');
    const room = rooms.get(roomId);
    if (!room) {
      send(conn, { t: 'room-closed' });
      return undefined;
    }
    conn.role = 'phone';
    conn.room = roomId;
    const resumeId = token !== undefined ? room.tokens.get(token) : undefined;
    let entry = resumeId !== undefined ? room.phones.get(resumeId) : undefined;
    let resumed = false;
    if (entry) {
      // The same phone is back: same id, and the screen is told nothing.
      timers.clearTimeout(entry.graceTimer);
      entry.graceTimer = null;
      if (entry.conn && entry.conn !== conn) {
        // A stale socket of the same phone that has not noticed it is gone.
        entry.conn.role = null;
        entry.conn.socket.destroy();
      }
      entry.conn = conn;
      conn.phoneId = resumeId;
      resumed = true;
    } else {
      const phoneId = `p${room.nextPhone++}`;
      const newToken = randomUUID();
      entry = { conn, token: newToken, graceTimer: null };
      room.phones.set(phoneId, entry);
      room.tokens.set(newToken, phoneId);
      conn.phoneId = phoneId;
    }
    // A phone that joins while the screen is gone learns it from the welcome
    // itself, before anything else, so it keeps its queued messages.
    const welcome = { t: 'welcome', phoneId: conn.phoneId, token: entry.token };
    if (resumed) welcome.resumed = true;
    if (room.state === 'host-gone') welcome.hostGone = true;
    send(conn, welcome);
    send(conn, { t: 'screen', channel: LIBRARY_CHANNEL, number: room.screenNumber });
    sendRetained(room, conn);
    if (!resumed) announceToHost(room, { t: 'joined', phoneId: conn.phoneId });
    if (room.state === 'host-gone') send(conn, { t: 'host-left' });
    return undefined;
  }

  function removeRoom(room) {
    for (const p of room.phones.values()) timers.clearTimeout(p.graceTimer);
    for (const p of connectedPhones(room)) {
      send(p.conn, { t: 'room-closed' });
      p.conn.role = null;
      closeWith(p.conn, 1000);
    }
    usedNumbers.delete(room.screenNumber);
    rooms.delete(room.id);
    log(`room ${room.id}: closed, screen ${room.screenNumber} released`);
  }

  function onClose(conn) {
    if (conn.closed) return;
    conn.closed = true;
    connections.delete(conn);
    const room = conn.room ? rooms.get(conn.room) : null;
    if (!room) return;
    if (conn.role === 'host' && room.host === conn) {
      room.host = null;
      room.state = 'host-gone';
      for (const p of connectedPhones(room)) send(p.conn, { t: 'host-left' });
      room.graceTimer = timers.setTimeout(() => {
        room.graceTimer = null;
        if (!room.host) removeRoom(room);
      }, graceMs);
      log(`room ${room.id}: screen ${room.screenNumber} dropped, waiting ${graceMs} ms`);
    } else if (conn.role === 'phone') {
      const entry = room.phones.get(conn.phoneId);
      if (!entry || entry.conn !== conn) return;
      entry.conn = null;
      entry.graceTimer = timers.setTimeout(() => {
        entry.graceTimer = null;
        if (entry.conn || !rooms.has(room.id)) return;
        room.phones.delete(conn.phoneId);
        room.tokens.delete(entry.token);
        announceToHost(room, { t: 'left', phoneId: conn.phoneId });
      }, phoneGraceMs);
    }
  }

  // ---------- lifecycle ----------

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      const url = `http://localhost:${actual}`;
      resolve({
        port: actual,
        url,
        /** Test-only: drop matching connections without a close frame. */
        dropConnections(filter = () => true) {
          for (const c of [...connections]) {
            if (filter({ role: c.role, room: c.room, phoneId: c.phoneId })) c.socket.destroy();
          }
        },
        close() {
          clearInterval(pinger);
          for (const room of rooms.values()) {
            timers.clearTimeout(room.graceTimer);
            for (const p of room.phones.values()) timers.clearTimeout(p.graceTimer);
          }
          rooms.clear();
          usedNumbers.clear();
          for (const c of connections) c.socket.destroy();
          connections.clear();
          return new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          });
        },
      });
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT) || 3000;
  const s = await startServer({ port });
  const app = '/tests/apps/counter-app.js';
  console.log(`Loupe is running on ${s.url}`);
  console.log(`  Screen page:  ${s.url}/screen?app=${app}`);
  console.log(`  Simulator:    ${s.url}/simulator?app=${app}`);
  console.log('For phones, run an HTTPS tunnel, for example:');
  console.log(`  cloudflared tunnel --url http://localhost:${s.port}`);
  console.log('and add &public=<tunnel https URL> to the screen page address.');
}
