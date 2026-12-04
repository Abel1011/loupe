// Aim: a small Test_App for the `aim` Feature. The screen shows a grid of
// numbered cells; the phone shows, in big text, the cell under the crosshair
// and the Aim_Mode, and has a Shoot button that sends a shot `{ type: 'shot',
// x, y }` at the Aim_Point. The screen marks each shot on its cell. The App
// lists `thumb` before `aim`, so the Shoot button sits under the holding thumb
// and the Arrow_Pad in the other bottom corner. Like every app, it imports
// only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

const { width: W, height: H } = DEFAULT_SCENE;

/** The grid of numbered cells, in Scene_Coordinates, under a title band. */
export const GRID = Object.freeze({ cols: 6, rows: 4, top: 0.14 * H, left: 0.04 * W, width: 0.62 * W, height: 0.82 * H });
const CELL_W = GRID.width / GRID.cols;
const CELL_H = GRID.height / GRID.rows;
const MARK_MS = 900;

/** The number (1 to 24) of the cell under a scene point, or null off the grid. */
export function cellAt(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const col = Math.floor((point.x - GRID.left) / CELL_W);
  const row = Math.floor((point.y - GRID.top) / CELL_H);
  if (col < 0 || row < 0 || col >= GRID.cols || row >= GRID.rows) return null;
  return row * GRID.cols + col + 1;
}

/** The scene point at the centre of cell `n`. */
export function cellCentre(n) {
  const i = n - 1;
  return { x: GRID.left + ((i % GRID.cols) + 0.5) * CELL_W, y: GRID.top + (Math.floor(i / GRID.cols) + 0.5) * CELL_H };
}

/** The lines the phone shows: the cell under the crosshair and the Aim_Mode. */
export function describePhone({ point, mode }) {
  const cell = cellAt(point);
  const where = point === null ? 'POINT AT THE SCREEN' : cell === null ? 'CELL: —' : `CELL ${cell}`;
  return [where, `mode: ${mode}`];
}

/** The lines the screen shows: how many shots came in and the last one's cell. */
export function describeScreen({ shots, last }) {
  if (!shots) return ['NO SHOTS YET', 'aim at a cell and press Shoot'];
  return [`SHOTS: ${shots}`, last === null ? 'last shot: off the grid' : `last shot: cell ${last}`];
}

/** A shot from the phone, or null. */
export function parseShot(body) {
  if (!body || body.type !== 'shot' || !Number.isFinite(body.x) || !Number.isFinite(body.y)) return null;
  return { x: body.x, y: body.y };
}

// ---- the screen ---------------------------------------------------------------

const shots = []; // { x, y, cell, at } of the latest shots
let shotCount = 0;
let now = 0;

/** The shots the screen received, oldest first (at most 12): [{ x, y, cell }]. */
export function readShots() {
  return shots.map(({ x, y, cell }) => ({ x, y, cell }));
}

// ---- the phone's big text -------------------------------------------------------

const PHONE_FONT = '800 24px/1.2 ui-monospace, Consolas, monospace';

/**
 * The phone's text panel, in the corner of the lens view opposite the tools.
 * Only in a browser page that shows a lens (the /lens page or the Simulator);
 * null elsewhere, for example in tests.
 */
function makeLensHud() {
  const doc = globalThis.document;
  const canvas = [...(doc?.querySelectorAll?.('canvas.loupe-lens-canvas') ?? [])].find((c) => !c.parentElement?.dataset.aimHud);
  const parent = canvas?.parentElement;
  if (!parent) return null;
  parent.dataset.aimHud = 'on';
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'absolute', left: '10px', top: 'calc(10px + env(safe-area-inset-top, 0px))', zIndex: '4', padding: '8px 12px', borderRadius: '10px',
    maxWidth: 'calc(100% - 96px)', boxSizing: 'border-box', // clear of the Tool_Column on either side
    background: 'rgba(0, 0, 0, 0.7)', color: '#fff', font: PHONE_FONT, whiteSpace: 'pre-wrap', pointerEvents: 'none',
  });
  parent.appendChild(box);
  return (lines) => {
    const text = lines.join('\n');
    if (box.textContent !== text) box.textContent = text;
  };
}

export default {
  id: 'aim-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Aim test app' },
  features: ['thumb', 'aim'],
  screen: {
    background: '#1b2233', // the letterbox matches the scene
    setup() {},
    onMessage(body) {
      const shot = parseShot(body);
      if (!shot) return;
      shotCount++;
      shots.push({ ...shot, cell: cellAt(shot), at: now });
      if (shots.length > 12) shots.shift();
    },
    draw(g, api, time) {
      now = time;
      g.fillStyle = '#1b2233';
      g.fillRect(0, 0, W, H);
      const last = shots.length ? shots[shots.length - 1].cell : null;
      g.fillStyle = '#fff';
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.font = '700 52px ui-monospace, Consolas, monospace';
      describeScreen({ shots: shotCount, last }).forEach((line, i) => g.fillText(line, GRID.left, (0.06 + 0.055 * i) * H));
      const fresh = new Map(); // cell -> how fresh its latest shot is, 1 to 0
      for (const s of shots) if (s.cell !== null) fresh.set(s.cell, Math.max(0, 1 - (time - s.at) / MARK_MS));
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 64px system-ui, sans-serif';
      for (let n = 1; n <= GRID.cols * GRID.rows; n++) {
        const c = cellCentre(n);
        const k = fresh.get(n) ?? 0;
        g.fillStyle = k > 0 ? `rgba(255, 90, 90, ${0.35 + 0.65 * k})` : (n % 2 ? '#2c3a57' : '#34466a');
        g.fillRect(c.x - CELL_W / 2 + 4, c.y - CELL_H / 2 + 4, CELL_W - 8, CELL_H - 8);
        g.fillStyle = '#fff';
        g.fillText(String(n), c.x, c.y);
      }
      // A mark where each shot landed, the latest brightest.
      shots.forEach((s, i) => {
        g.strokeStyle = i === shots.length - 1 ? '#ffd54a' : 'rgba(255, 213, 74, 0.45)';
        g.lineWidth = 8;
        g.beginPath();
        g.moveTo(s.x - 22, s.y - 22);
        g.lineTo(s.x + 22, s.y + 22);
        g.moveTo(s.x + 22, s.y - 22);
        g.lineTo(s.x - 22, s.y + 22);
        g.stroke();
      });
    },
  },
  lens: {
    setup(api) {
      const aim = () => api.features.aim;
      api.buttonSlot({
        label: 'Shoot',
        icon: '✸',
        size: 'big',
        onPress: () => {
          const p = aim()?.aimPoint?.() ?? null;
          if (p) api.sendToHost({ type: 'shot', x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
        },
      });
      const setPhoneText = makeLensHud();
      if (setPhoneText) {
        setInterval(() => {
          const a = aim();
          setPhoneText(describePhone({ point: a?.aimPoint?.() ?? null, mode: a?.mode?.() ?? 'off' }));
        }, 100);
      }
    },
    draw() {},
  },
};
