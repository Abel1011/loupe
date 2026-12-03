// Counter: a small test app. Phones tap, drag, pinch and twist; the screen
// counts the gestures in total and per phone and keeps the counts in a
// retained "state" message, so a phone that joins late sees them at once.

const TARGET = { x: 960, y: 540, r: 140 };
let state;
let lensState = null;

function emptyCounts() {
  return { taps: 0, drags: 0, pinches: 0, twists: 0, lastScale: 1, lastRotation: 0 };
}

export default {
  id: 'counter',
  meta: { title: 'Counter test app' },
  screen: {
    background: '#f4f1ea', // the letterbox matches the scene
    setup(api) {
      state = { ...emptyCounts(), perPhone: {} };
      api.sendRetained('state', state);
    },
    onJoin(phoneId) {
      state.perPhone[phoneId] ??= emptyCounts();
    },
    onMessage(body, info, api) {
      if (!info.from || !body || typeof body.type !== 'string') return;
      const mine = (state.perPhone[info.from] ??= emptyCounts());
      for (const counts of [state, mine]) {
        if (body.type === 'tap') counts.taps++;
        if (body.type === 'drag') counts.drags++;
        if (body.type === 'pinch') {
          counts.pinches++;
          counts.lastScale = body.scale;
        }
        if (body.type === 'twist') {
          counts.twists++;
          counts.lastRotation = body.rotation;
        }
      }
      api.sendRetained('state', state);
    },
    draw(g, api) {
      g.fillStyle = '#f4f1ea';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#c33';
      g.beginPath();
      g.arc(TARGET.x, TARGET.y, TARGET.r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#222';
      g.font = '56px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(`taps ${state.taps}   drags ${state.drags}   pinches ${state.pinches}`, api.scene.width / 2, 300);
    },
  },
  lens: {
    setup() {
      lensState = null;
    },
    onMessage(body) {
      lensState = body;
    },
    onTap(e, api) {
      api.sendToHost({ type: 'tap', x: e.x, y: e.y });
    },
    onDrag(e, api) {
      if (e.type === 'dragend') api.sendToHost({ type: 'drag', x: e.x, y: e.y });
    },
    onPinch(e, api) {
      api.sendToHost({ type: 'pinch', scale: e.scale });
    },
    onTwist(e, api) {
      api.sendToHost({ type: 'twist', rotation: e.rotation });
    },
    draw(g, api) {
      g.strokeStyle = '#0af';
      g.lineWidth = 16;
      g.beginPath();
      g.arc(TARGET.x, TARGET.y, TARGET.r + 30, 0, Math.PI * 2);
      g.stroke();
      if (lensState) {
        const mine = lensState.perPhone?.[api.phoneId()];
        g.fillStyle = '#0af';
        g.font = '64px system-ui, sans-serif';
        g.textAlign = 'center';
        g.fillText(`my taps: ${mine?.taps ?? 0}`, TARGET.x, TARGET.y + TARGET.r + 120);
      }
    },
  },
};
