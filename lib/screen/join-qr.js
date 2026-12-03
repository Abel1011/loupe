// Join QR code: encodes the join URL with the vendored qrcode-generator
// (MIT, lib/vendor/qrcode.mjs) and draws it, with the URL as text next to it.

import qrcode from '../vendor/qrcode.mjs';

/**
 * Encodes the join URL at error correction level M; the QR module picks the
 * version. Returns { ok: true, moduleCount, isDark(row, col) } or
 * { ok: false, error }. Tests may pass their own factory.
 */
export function buildJoinQr(joinUrl, qrFactory = qrcode) {
  try {
    const qr = qrFactory(0, 'M');
    qr.addData(joinUrl);
    qr.make();
    return { ok: true, moduleCount: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Draws the join QR code (with a 4-module quiet zone) and the join URL as text
 * inside container. On failure shows the URL with "QR code could not be built".
 * Returns { ok, canvas?, text }.
 */
export function renderJoinQr(container, joinUrl, qrFactory = qrcode, { modulePx = 6 } = {}) {
  const doc = container.ownerDocument;
  const result = buildJoinQr(joinUrl, qrFactory);
  const text = doc.createElement('a');
  text.className = 'loupe-join-url';
  text.href = joinUrl;
  text.textContent = joinUrl;
  if (!result.ok) {
    const error = doc.createElement('div');
    error.className = 'loupe-error';
    error.textContent = 'QR code could not be built. Open this address on the phone:';
    container.appendChild(error);
    container.appendChild(text);
    return { ok: false, text };
  }
  const quiet = 4;
  const size = (result.moduleCount + 2 * quiet) * modulePx;
  const canvas = doc.createElement('canvas');
  canvas.className = 'loupe-join-qr';
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#000';
  for (let r = 0; r < result.moduleCount; r++) {
    for (let c = 0; c < result.moduleCount; c++) {
      if (result.isDark(r, c)) g.fillRect((c + quiet) * modulePx, (r + quiet) * modulePx, modulePx, modulePx);
    }
  }
  canvas.dataset.modules = String(result.moduleCount);
  container.appendChild(canvas);
  container.appendChild(text);
  return { ok: true, canvas, text };
}
