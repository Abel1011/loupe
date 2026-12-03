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
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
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
 * A frame source over a playing <video>. grab() copies the current video
 * frame once, at full resolution, into a picture canvas, then reduces that
 * same copy to a detection picture (longer side 960 px) and reads its gray
 * levels. Returns { index, picture, gray, width, height }: `picture` is the
 * full frame the lens shows; width and height are the detection picture's.
 * The lens scales the homography from the detection picture to the full
 * frame, so the layer is drawn on the very frame that was analysed.
 */
export function createCameraSource(video, { doc = video.ownerDocument } = {}) {
  let index = 0;
  const pictures = [doc.createElement('canvas'), doc.createElement('canvas')];
  const detection = doc.createElement('canvas');
  const dg = detection.getContext('2d', { willReadFrequently: true });
  let gray = null;
  // Each camera frame is analysed once: requestVideoFrameCallback tells us
  // when a new frame is presented; without it, a change of currentTime does.
  const rvfc = typeof video.requestVideoFrameCallback === 'function';
  let presented = 0;
  let presentedAt = null;
  let taken = 0;
  let lastTime = null;
  let callbackId = null;
  let stopped = false;
  if (rvfc) {
    const onFrame = (now) => {
      presented++;
      presentedAt = now;
      if (!stopped) callbackId = video.requestVideoFrameCallback(onFrame);
    };
    callbackId = video.requestVideoFrameCallback(onFrame);
  }
  return {
    /** True when frames are signalled by requestVideoFrameCallback. */
    usesVideoFrameCallback: rvfc,
    /** Stops listening for video frames. */
    stop() {
      stopped = true;
      if (rvfc && callbackId !== null) video.cancelVideoFrameCallback?.(callbackId);
      callbackId = null;
    },
    /** The next new camera frame, or null when no new frame was presented since the last grab. */
    grab() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || video.readyState < 2) return null;
      if (rvfc) {
        if (presented === taken) return null;
        taken = presented;
      } else {
        if (video.currentTime === lastTime) return null;
        lastTime = video.currentTime;
      }
      const picture = pictures[index % 2];
      if (picture.width !== vw || picture.height !== vh) {
        picture.width = vw;
        picture.height = vh;
      }
      picture.getContext('2d').drawImage(video, 0, 0, vw, vh);
      const scale = Math.min(1, DETECTION_LONG_SIDE / Math.max(vw, vh));
      const width = Math.round(vw * scale);
      const height = Math.round(vh * scale);
      if (detection.width !== width || detection.height !== height) {
        detection.width = width;
        detection.height = height;
      }
      dg.imageSmoothingEnabled = true;
      dg.imageSmoothingQuality = 'medium';
      dg.drawImage(picture, 0, 0, width, height);
      const rgba = dg.getImageData(0, 0, width, height).data;
      if (!gray || gray.length !== width * height) gray = new Uint8Array(width * height);
      toGray(rgba, gray);
      return { index: index++, picture, gray, width, height, time: presentedAt ?? undefined };
    },
  };
}
