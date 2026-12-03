// WebSocket opening handshake (RFC 6455, section 4). Server-only.

import { createHash } from 'node:crypto';

export const RFC6455_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function computeAcceptValue(secWebSocketKey) {
  return createHash('sha1').update(secWebSocketKey + RFC6455_GUID).digest('base64');
}

/** Checks upgrade headers. Returns { ok: true, accept } or { ok: false, status: 400 }. */
export function readUpgrade(headers) {
  const upgrade = String(headers.upgrade ?? '').toLowerCase();
  const connection = String(headers.connection ?? '').toLowerCase();
  const key = headers['sec-websocket-key'];
  const version = String(headers['sec-websocket-version'] ?? '');
  if (upgrade !== 'websocket' || !connection.split(',').map((s) => s.trim()).includes('upgrade')) return { ok: false, status: 400 };
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key)) return { ok: false, status: 400 };
  if (Buffer.from(key, 'base64').length !== 16) return { ok: false, status: 400 };
  if (version !== '13') return { ok: false, status: 400 };
  return { ok: true, accept: computeAcceptValue(key) };
}
