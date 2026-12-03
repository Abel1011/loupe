// Camera frames: each frame the camera presents is analysed once, at full size for display.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCameraSource } from '../lib/index.js';
import { createFakeDocument } from './fake-dom.js';

function fakeVideo({ withCallback }) {
  const callbacks = [];
  const video = {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 4,
    currentTime: 0,
    ownerDocument: createFakeDocument(),
    /** The camera presents a new frame. */
    present(now) {
      video.currentTime += 1 / 30;
      const due = callbacks.splice(0);
      for (const cb of due) cb(now, { presentedFrames: 1 });
    },
  };
  if (withCallback) video.requestVideoFrameCallback = (cb) => callbacks.push(cb);
  return video;
}

test('with requestVideoFrameCallback, each camera frame is grabbed once', () => {
  const video = fakeVideo({ withCallback: true });
  const source = createCameraSource(video);
  assert.equal(source.usesVideoFrameCallback, true);
  assert.equal(source.grab(), null, 'no frame presented yet');
  video.present(1000);
  const first = source.grab();
  assert.equal(first.index, 0);
  assert.equal(first.time, 1000, 'the frame time comes from the camera');
  assert.equal(source.grab(), null, 'the same frame is not analysed twice');
  video.present(1033);
  video.present(1066);
  const next = source.grab();
  assert.equal(next.index, 1);
  assert.equal(next.time, 1066, 'the newest frame is taken');
  assert.equal(source.grab(), null);
});

test('the full frame is shown and a reduced copy of it is analysed', () => {
  const video = fakeVideo({ withCallback: true });
  const source = createCameraSource(video);
  video.present(5);
  const frame = source.grab();
  assert.equal(frame.picture.width, 1920);
  assert.equal(frame.picture.height, 1080);
  assert.equal(frame.width, 960);
  assert.equal(frame.height, 540);
  assert.equal(frame.gray.length, 960 * 540);
  // The detection picture is drawn from the picture, not from the video again.
  const sources = frame.picture.ops.map((o) => o.source);
  assert.ok(sources.includes(video), 'the picture copies the video frame');
});

test('without requestVideoFrameCallback, a frame is grabbed when the video time changes', () => {
  const video = fakeVideo({ withCallback: false });
  const source = createCameraSource(video);
  assert.equal(source.usesVideoFrameCallback, false);
  assert.ok(source.grab());
  assert.equal(source.grab(), null);
  video.present(0);
  assert.ok(source.grab());
});
