// Test helpers: a real server on a free port, room clients, a raw WebSocket
// socket for wire-level checks, and a manual clock. Everything a helper opens
// is closed by the test (usually in `after`), so nothing is left running.

import net from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import { startServer } from '../server.mjs';

/** Starts the real server on a free port, quietly. Test-only options pass through. */
export function startTestServer(options = {}) {
  return startServer({ port: 0, host: '127.0.0.1', quiet: true, ...options });
}

function wsUrl(server) {
  return server.url.replace('http://localhost', 'ws://127.0.0.1') + '/ws';
}

/**
 * A WebSocket client (Node's global WebSocket) that records every message.
 *   const c = await connect(server);
 *   c.send({ t: 'host', room: 'r1' });
 *   const msg = await c.next('screen');
 */
export async function connect(server) {
  const ws = new WebSocket(wsUrl(server));
  const client = {
    ws,
    messages: [], // every parsed message, in order
    unread: [],
    waiters: [],
    closed: false,
    send(msg) {
      ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    },
    /** Next unread message (optionally of type `t`), skipping others. */
    next(t, timeoutMs = 2000) {
      return client.waitFor((m) => t === undefined || m.t === t, timeoutMs, `message ${t ?? '(any)'}`);
    },
    /** Next unread message matching `predicate`; earlier non-matching unread messages are dropped. */
    waitFor(predicate, timeoutMs = 2000, label = 'message') {
      while (client.unread.length) {
        const m = client.unread.shift();
        if (predicate(m)) return Promise.resolve(m);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          client.waiters = client.waiters.filter((w) => w !== waiter);
          reject(new Error(`Timed out waiting for ${label}; got ${JSON.stringify(client.messages.slice(-5))}`));
        }, timeoutMs);
        const waiter = { predicate, resolve, timer };
        client.waiters.push(waiter);
      });
    },
    /** Resolves when no message arrives for `quietMs`; returns the messages that did arrive. */
    async settle(quietMs = 100) {
      let count = -1;
      while (count !== client.messages.length) {
        count = client.messages.length;
        await new Promise((r) => setTimeout(r, quietMs));
      }
      const out = client.unread.slice();
      client.unread.length = 0;
      return out;
    },
    close() {
      if (client.closed) return Promise.resolve();
      return new Promise((resolve) => {
        ws.addEventListener('close', () => resolve(), { once: true });
        ws.close();
      });
    },
  };
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    client.messages.push(m);
    const i = client.waiters.findIndex((w) => w.predicate(m));
    if (i >= 0) {
      const [w] = client.waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve(m);
    } else {
      client.unread.push(m);
    }
  });
  ws.addEventListener('close', () => {
    client.closed = true;
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket failed to open')), { once: true });
  });
  return client;
}

/** Hosts a room. Resolves to { client, number }. */
export async function host(server, room) {
  const client = await connect(server);
  client.send({ t: 'host', room });
  const screen = await client.next('screen');
  return { client, number: screen.number };
}

/** Joins a room as a phone. Resolves to { client, phoneId, token, number }. */
export async function join(server, room, token) {
  const client = await connect(server);
  client.send(token ? { t: 'join', room, token } : { t: 'join', room });
  const welcome = await client.next('welcome');
  const screen = await client.next('screen');
  return { client, phoneId: welcome.phoneId, token: welcome.token, resumed: welcome.resumed === true, number: screen.number };
}

/** Waits until `predicate()` is true, polling. */
export async function until(predicate, timeoutMs = 2000, label = 'condition') {
  const end = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ---------- raw WebSocket over node:net ----------

/** Encodes a client frame by hand (masked unless mask is false). */
export function clientFrame(opcode, payload, { mask = true, fin = true } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '');
  const len = data.length;
  const head = [(fin ? 0x80 : 0) | opcode];
  let ext = Buffer.alloc(0);
  if (len < 126) head.push((mask ? 0x80 : 0) | len);
  else if (len < 65536) {
    head.push((mask ? 0x80 : 0) | 126);
    ext = Buffer.alloc(2);
    ext.writeUInt16BE(len);
  } else {
    head.push((mask ? 0x80 : 0) | 127);
    ext = Buffer.alloc(8);
    ext.writeUInt32BE(Math.floor(len / 2 ** 32), 0);
    ext.writeUInt32BE(len >>> 0, 4);
  }
  if (!mask) return Buffer.concat([Buffer.from(head), ext, data]);
  const key = randomBytes(4);
  const body = Buffer.from(data);
  for (let i = 0; i < len; i++) body[i] ^= key[i & 3];
  return Buffer.concat([Buffer.from(head), ext, key, body]);
}

/**
 * A raw TCP socket that performs the WebSocket handshake itself, then lets a
 * test write frames byte by byte and read the server's frames.
 */
export function rawSocket(server, { key = randomBytes(16).toString('base64'), headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(server.port, '127.0.0.1');
    let buffer = Buffer.alloc(0);
    let response = null;
    const frames = [];
    const waiters = [];
    let ended = false;
    const raw = {
      socket,
      response,
      frames,
      write(bytes) {
        socket.write(bytes);
      },
      sendText(text, opts) {
        socket.write(clientFrame(0x1, Buffer.from(text, 'utf8'), opts));
      },
      nextFrame(timeoutMs = 2000) {
        if (frames.length) return Promise.resolve(frames.shift());
        if (ended) return Promise.resolve(null);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('Timed out waiting for a frame')), timeoutMs);
          waiters.push((f) => {
            clearTimeout(timer);
            res(f);
          });
        });
      },
      async nextText(timeoutMs) {
        for (;;) {
          const f = await raw.nextFrame(timeoutMs);
          if (!f) return null;
          if (f.opcode === 0x1) return JSON.parse(f.payload.toString('utf8'));
        }
      },
      close() {
        socket.destroy();
      },
    };
    const deliver = (f) => {
      const w = waiters.shift();
      if (w) w(f);
      else frames.push(f);
    };
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!response) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const text = buffer.subarray(0, end).toString('latin1');
        buffer = buffer.subarray(end + 4);
        const [statusLine, ...lines] = text.split('\r\n');
        const hdrs = {};
        for (const l of lines) {
          const i = l.indexOf(':');
          hdrs[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
        }
        response = { status: Number(statusLine.split(' ')[1]), headers: hdrs };
        raw.response = response;
        resolve(raw);
      }
      // Server frames are never masked.
      for (;;) {
        if (buffer.length < 2) break;
        let len = buffer[1] & 0x7f;
        let pos = 2;
        if (len === 126) {
          if (buffer.length < 4) break;
          len = buffer.readUInt16BE(2);
          pos = 4;
        } else if (len === 127) {
          if (buffer.length < 10) break;
          len = buffer.readUInt32BE(6);
          pos = 10;
        }
        if (buffer.length < pos + len) break;
        deliver({ fin: (buffer[0] & 0x80) !== 0, opcode: buffer[0] & 0x0f, masked: (buffer[1] & 0x80) !== 0, payload: Buffer.from(buffer.subarray(pos, pos + len)) });
        buffer = buffer.subarray(pos + len);
      }
    });
    socket.on('close', () => {
      ended = true;
      while (waiters.length) waiters.shift()(null);
      if (!response) reject(new Error('Socket closed during the handshake'));
    });
    socket.on('error', () => {});
    const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('');
    const keyLine = key === null ? '' : `Sec-WebSocket-Key: ${key}\r\n`;
    socket.write(
      `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
      + `${keyLine}Sec-WebSocket-Version: 13\r\n${extra}\r\n`,
    );
  });
}

/** The RFC 6455 accept value, computed independently of the server. */
export function expectedAccept(key) {
  return createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}

// ---------- manual clock ----------

/** A clock whose timers fire only when the test calls advance(ms). */
export function createManualClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map(); // id -> { at, fn }
  return {
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due = null;
        for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due[1].at)) due = [id, t];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    get pending() {
      return timers.size;
    },
    get now() {
      return now;
    },
  };
}
