// Camera on the lens page. Frames stay in the page: they are drawn to local
// canvases and analysed here, never sent anywhere.

/** Detection picture size: about 540 x 960 (the longer side is 960). */
export const DETECTION_LONG_SIDE = 960;

/**
 * Opens the rear camera into `video`. Resolves to { ok: true } or
 * { ok: false, message } with a message for the person holding the phone.
 */
export async function openCamera(video, { win = globalThis } = {}) {
  if (!win.isSecureContext) {
    return { ok: false, message: 'The camera needs a secure page. Open this page over HTTPS (for example through the tunnel link in the QR code) or on localhost.' };
  }
  const media = win.navigator?.mediaDevices;
  if (!media?.getUserMedia) return { ok: false, message: 'This browser has no camera access (getUserMedia is missing).' };
  try {
    const stream = await media.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    return { ok: true };
  } catch (error) {
    if (error?.name === 'NotAllowedError') return { ok: false, message: 'Camera permission was denied. Allow the camera for this page and reload.' };
    if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return { ok: false, message: 'No camera was found on this device.' };
    return { ok: false, message: `The camera could not start: ${error?.message ?? error}` };
  }
}

/** Gray levels from RGBA pixels (integer luma). */
export function toGray(rgba, out) {
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  }
  return out;
}

/**
 * A frame source over a playing <video>: grab() copies the current video
 * frame once into a picture canvas (about 540 x 960) and returns it with its
 * gray levels. The lens shows exactly this picture, so the layer is always
 * drawn over the frame that was analysed.
 */
export function createCameraSource(video, { doc = video.ownerDocument } = {}) {
  let index = 0;
  const buffers = [doc.createElement('canvas'), doc.createElement('canvas')];
  let gray = null;
  return {
    grab() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || video.readyState < 2) return null;
      const scale = DETECTION_LONG_SIDE / Math.max(vw, vh);
      const width = Math.round(vw * scale);
      const height = Math.round(vh * scale);
      const picture = buffers[index % 2];
      if (picture.width !== width || picture.height !== height) {
        picture.width = width;
        picture.height = height;
      }
      const g = picture.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, 0, 0, width, height);
      const rgba = g.getImageData(0, 0, width, height).data;
      if (!gray || gray.length !== width * height) gray = new Uint8Array(width * height);
      toGray(rgba, gray);
      return { index: index++, picture, gray, width, height };
    },
  };
}
