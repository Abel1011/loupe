// WebSocket frames (RFC 6455, section 5). Server-only.

export const OP = { CONTINUATION: 0x0, TEXT: 0x1, BINARY: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa };

/**
 * Decodes whole frames from the start of `buffer`.
 * Returns { frames: [{ fin, opcode, masked, payload }], rest, error? }.
 * `rest` holds the bytes of an incomplete frame. `error` is a close code when
 * a frame is malformed or larger than maxPayload.
 */
export function decodeFrames(buffer, maxPayload = 1 << 20) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    if (b0 & 0x70) return { frames, rest: buffer.subarray(offset), error: 1002 };
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let length = b1 & 0x7f;
    let pos = offset + 2;
    if (length === 126) {
      if (buffer.length < pos + 2) break;
      length = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (length === 127) {
      if (buffer.length < pos + 8) break;
      const high = buffer.readUInt32BE(pos);
      const low = buffer.readUInt32BE(pos + 4);
      if (high !== 0) return { frames, rest: buffer.subarray(offset), error: 1009 };
      length = low;
      pos += 8;
    }
    if (opcode >= 0x8 && (length > 125 || !fin)) return { frames, rest: buffer.subarray(offset), error: 1002 };
    if (length > maxPayload) return { frames, rest: buffer.subarray(offset), error: 1009 };
    const maskStart = pos;
    if (masked) pos += 4;
    if (buffer.length < pos + length) break;
    const payload = Buffer.from(buffer.subarray(pos, pos + length));
    if (masked) {
      for (let i = 0; i < length; i++) payload[i] ^= buffer[maskStart + (i & 3)];
    }
    frames.push({ fin, opcode, masked, payload });
    offset = pos + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

function header(opcode, length, fin = true) {
  const first = (fin ? 0x80 : 0) | opcode;
  if (length < 126) return Buffer.from([first, length]);
  if (length < 65536) {
    const h = Buffer.alloc(4);
    h[0] = first;
    h[1] = 126;
    h.writeUInt16BE(length, 2);
    return h;
  }
  const h = Buffer.alloc(10);
  h[0] = first;
  h[1] = 127;
  h.writeUInt32BE(Math.floor(length / 2 ** 32), 2);
  h.writeUInt32BE(length >>> 0, 6);
  return h;
}

/** An unmasked server frame. */
export function encodeServerFrame(opcode, payload, fin = true) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return Buffer.concat([header(opcode, data.length, fin), data]);
}

export function encodeServerText(str) {
  return encodeServerFrame(OP.TEXT, Buffer.from(str, 'utf8'));
}

export function encodeClose(code = 1000, reason = '') {
  const r = Buffer.from(reason, 'utf8').subarray(0, 123);
  const payload = Buffer.alloc(2 + r.length);
  payload.writeUInt16BE(code, 0);
  r.copy(payload, 2);
  return encodeServerFrame(OP.CLOSE, payload);
}

export function encodePong(payload) {
  return encodeServerFrame(OP.PONG, payload);
}

export function encodePing(payload = Buffer.alloc(0)) {
  return encodeServerFrame(OP.PING, payload);
}
