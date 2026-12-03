// The `sharp` Feature: a sharp copy of the screen. The screen sends a JPEG of
// its own scene to every phone when the scene changes, and each phone draws
// it in perspective over the screen area of its camera picture, under the
// App's layer, so a player far away can read small text.
//
// Channel "loupe:sharp". A Sharp_Copy is 1600 px on its longer side at JPEG
// quality 0.82, in base64, split into as many retained parts as it needs under
// the fixed keys "sc:0", "sc:1", ... Each part body is { v, i, n, w, h, data }
// (design Adjustment 2). After the last part the screen removes the keys of
// the earlier copy that the new one did not overwrite, so a phone that joins
// or rejoins gets only the current copy.
//
// Feature_Api on the screen: { sendNow(), latest() }, where latest() is
// { v, n, width, height } of the last copy sent, or null.
// Feature_Api on the lens: { isShown(), setShown(on), copy() }, where copy()
// is { v, width, height } of the copy drawn, or null.

import {
  SHARP_QUALITY, SHARP_PART_CHARS, SHARP_KEY_PREFIX, CHECK_WIDTH, CHECK_HEIGHT, CHECK_EVERY_MS,
  sharpSize, grayOf, bytesToBase64, base64ToBytes,
  splitParts, createPartCollector, staleKeys, sceneHash, sceneChanged,
} from '../../core/features/sharp/index.js';

export function start(ctx) {
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

// ---- screen ---------------------------------------------------------------

/** A random 6-character id for the copies of this page. */
function randomEpoch() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

function encodeJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('the scene picture could not be encoded'))), 'image/jpeg', SHARP_QUALITY);
  });
}

function startScreen(ctx) {
  const { width: W, height: H } = ctx.scene;
  const size = sharpSize(W, H);
  const epoch = randomEpoch();
  const storageKey = `loupe:sharp:${ctx.roomId}`;
  let seq = 0;
  let lastHash = null; // hash of the scene of the last copy started
  let lastCheck = null; // frame time of the last check
  let frameTime = 0;
  let encoding = false;
  let forced = false;
  let stopped = false;
  let latest = null;

  // The largest part count that may still be on the relay, kept per room so
  // a reloaded page still removes the parts of the copy sent before.
  const storage = () => {
    try {
      return ctx.window?.sessionStorage ?? null;
    } catch {
      return null;
    }
  };
  let remembered = 0;
  const readPrevMax = () => {
    try {
      const n = Number.parseInt(storage()?.getItem(storageKey) ?? '', 10);
      if (Number.isInteger(n) && n >= 0) remembered = Math.max(remembered, n);
    } catch {
      // Storage is blocked: the count of this page is used.
    }
    return remembered;
  };
  const writePrevMax = (n) => {
    remembered = n;
    try {
      storage()?.setItem(storageKey, String(n));
    } catch {
      // Storage is blocked: the count of this page is used.
    }
  };

  function smallHash() {
    const picture = ctx.renderScene({ width: CHECK_WIDTH, height: CHECK_HEIGHT, withFrame: false });
    const { data } = picture.getContext('2d').getImageData(0, 0, CHECK_WIDTH, CHECK_HEIGHT);
    return sceneHash(grayOf(data, CHECK_WIDTH, CHECK_HEIGHT), CHECK_WIDTH, CHECK_HEIGHT);
  }

  async function send(hash) {
    encoding = true;
    lastHash = hash;
    try {
      // Only the page's own scene, without the Marker_Frame (Req 13.5).
      const picture = ctx.renderScene({ width: size.width, height: size.height, withFrame: false });
      const blob = await encodeJpeg(picture);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (stopped) return;
      const v = `${epoch}-${++seq}`;
      const parts = splitParts(bytesToBase64(bytes), {
        version: v, prefix: SHARP_KEY_PREFIX, maxChars: SHARP_PART_CHARS, meta: { w: size.width, h: size.height }, channel: ctx.room.channel,
      });
      const prevMax = readPrevMax();
      // Remember the larger count first: a reload part-way still cleans up.
      writePrevMax(Math.max(prevMax, parts.length));
      for (const { key, body } of parts) ctx.room.sendRetained(key, body, { parts: true });
      for (const key of staleKeys(prevMax, parts.length, SHARP_KEY_PREFIX)) ctx.room.removeRetained(key, { parts: true });
      writePrevMax(parts.length);
      latest = { v, n: parts.length, width: size.width, height: size.height };
    } catch (error) {
      lastHash = null; // try again at the next check
      if (!stopped) console.error('Loupe feature error (screen, sharp): the Sharp_Copy was not sent', error);
    } finally {
      encoding = false;
    }
    if (forced && !stopped) check(frameTime);
  }

  // At most once per second: send a copy when the scene changed (or sendNow asked).
  function check(time) {
    if (stopped || encoding) return;
    if (!forced && lastCheck !== null && time - lastCheck < CHECK_EVERY_MS) return;
    lastCheck = time;
    const hash = smallHash();
    if (!forced && !sceneChanged(lastHash, hash)) return;
    forced = false;
    send(hash);
  }

  const offTick = ctx.onDrawPage((g, time) => {
    frameTime = time;
    check(time);
  });

  const api = Object.freeze({
    /** Sends a new Sharp_Copy at once, changed scene or not (after the encode under way, if any). */
    sendNow() {
      if (stopped) return;
      forced = true;
      try {
        check(frameTime);
      } catch (error) {
        // Called while the scene is being drawn: the next frame sends it.
        if (!/already rendering/.test(error?.message ?? '')) throw error;
      }
    },
    latest: () => (latest ? { ...latest } : null),
  });

  return {
    api,
    stop() {
      stopped = true;
      offTick();
    },
  };
}

// ---- lens -----------------------------------------------------------------

function startLens(ctx) {
  const { width: W, height: H } = ctx.scene;
  const win = ctx.window ?? globalThis;
  const collector = createPartCollector();
  let shown = true;
  let bitmap = null;
  let copy = null;
  let decodes = 0; // the newest decode wins
  let stopped = false;

  async function decode(out) {
    const mine = ++decodes;
    let next = null;
    try {
      const create = win.createImageBitmap ?? globalThis.createImageBitmap;
      if (typeof create !== 'function') return;
      const BlobType = win.Blob ?? globalThis.Blob;
      next = await create.call(win, new BlobType([base64ToBytes(out.data)], { type: 'image/jpeg' }));
    } catch {
      return; // a copy that does not decode leaves the last one on screen
    }
    if (stopped || mine !== decodes) {
      next?.close?.();
      return;
    }
    bitmap?.close?.();
    bitmap = next;
    copy = { v: out.v, width: out.meta.w ?? next.width, height: out.meta.h ?? next.height };
  }

  const offRoom = ctx.room.on(({ body }) => {
    const out = collector.add(body);
    if (out) decode(out);
  });

  // Scene coordinates, under the App's layer, only while a Homography is in use.
  const offDraw = ctx.onDrawUnderLayer((g) => {
    if (shown && bitmap) g.drawImage(bitmap, 0, 0, W, H);
  });

  const tool = ctx.toolSlot({ label: 'Sharp copy', icon: '◩', on: shown, onPress: () => setShown(!shown) });

  function setShown(on) {
    const next = Boolean(on);
    if (next === shown) return;
    shown = next;
    tool.update({ on: shown });
  }

  const api = Object.freeze({
    isShown: () => shown,
    setShown,
    copy: () => (copy ? { ...copy } : null),
  });

  return {
    api,
    stop() {
      stopped = true;
      offRoom();
      offDraw();
      tool();
      bitmap?.close?.();
      bitmap = null;
      copy = null;
      collector.reset();
    },
  };
}
