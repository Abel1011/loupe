// Museum Lens: the three procedural models and the lens's case.
//
// Every builder takes the THREE namespace from its caller (layer3d.THREE on the
// lens, loadThree() on the screen), so this file imports nothing and loads no
// model or image file: surfaces are canvas textures drawn here. Canvases come
// from `doc`, which defaults to the page's document at call time.
//
// The models are y up and centred on the origin, in scene units. The case is in
// Scene_Space (x right, y down, z toward the player, the screen at z 0).

import { knotsFor } from './logic.js';

const TAU = Math.PI * 2;

/** A small seeded generator, so a model looks the same every time it is built. */
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A canvas texture drawn by `paint(ctx, width, height)`. */
function canvasTexture(THREE, doc, width, height, paint) {
  const canvas = (doc ?? globalThis.document).createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  paint(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// ---- amphora ---------------------------------------------------------------------

const AMPHORA_CLAY = '#c66a36';
const AMPHORA_GLAZE = '#16100c';

// Profile control points (radius, height) from the foot to the lip, about 300 tall.
const AMPHORA_PROFILE = [
  [0, -150], [40, -150], [46, -143], [37, -128], [34, -112], [58, -92], [90, -52], [104, -10],
  [98, 32], [80, 68], [56, 94], [40, 108], [32, 118], [30, 128], [31, 138], [40, 146], [46, 150],
];

export function buildAmphora(THREE, doc) {
  const curve = new THREE.SplineCurve(AMPHORA_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)));
  const points = curve.getSpacedPoints(160).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  // Where a height sits along the profile, 0 at the foot and 1 at the lip (v of the lathe).
  const vOfY = (y) => {
    for (let i = 1; i < points.length; i++) {
      if (points[i].y >= y) {
        const a = points[i - 1];
        const b = points[i];
        return (i - 1 + (b.y === a.y ? 0 : (y - a.y) / (b.y - a.y))) / (points.length - 1);
      }
    }
    return 1;
  };

  const map = canvasTexture(THREE, doc, 1024, 1024, (ctx, W, H) => {
    const rnd = rngFrom(530);
    const rowOf = (y) => (1 - vOfY(y)) * H;
    ctx.fillStyle = AMPHORA_CLAY;
    ctx.fillRect(0, 0, W, H);
    // A little fired-clay mottling.
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(${rnd() < 0.5 ? '120,50,20' : '230,150,90'},${0.03 + rnd() * 0.05})`;
      ctx.beginPath();
      ctx.arc(rnd() * W, rnd() * H, 2 + rnd() * 9, 0, TAU);
      ctx.fill();
    }
    const band = (y0, y1, colour) => {
      ctx.fillStyle = colour;
      ctx.fillRect(0, rowOf(y1), W, rowOf(y0) - rowOf(y1));
    };
    // Black glaze: foot, shoulder, neck and lip.
    band(-150, -124, AMPHORA_GLAZE);
    band(84, 150, AMPHORA_GLAZE);
    // Rays rising from the top of the foot band, in clay.
    ctx.fillStyle = AMPHORA_CLAY;
    for (let i = 0; i < 24; i++) {
      const x = ((i + 0.5) / 24) * W;
      ctx.beginPath();
      ctx.moveTo(x - 7, rowOf(-124));
      ctx.lineTo(x, rowOf(-140));
      ctx.lineTo(x + 7, rowOf(-124));
      ctx.closePath();
      ctx.fill();
    }
    // Tongue pattern on the shoulder: clay tongues hanging from the black band.
    for (let i = 0; i < 20; i++) {
      const x = ((i + 0.5) / 20) * W;
      const top = rowOf(106);
      const bottom = rowOf(88);
      ctx.fillStyle = AMPHORA_CLAY;
      ctx.beginPath();
      ctx.moveTo(x - 17, top);
      ctx.lineTo(x - 17, bottom - 10);
      ctx.quadraticCurveTo(x, bottom + 8, x + 17, bottom - 10);
      ctx.lineTo(x + 17, top);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = AMPHORA_GLAZE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom - 4);
      ctx.stroke();
    }
    // Meander (Greek key) band under the shoulder.
    const m0 = rowOf(80);
    const m1 = rowOf(62);
    ctx.fillStyle = AMPHORA_GLAZE;
    ctx.fillRect(0, m0 - 2, W, 4);
    ctx.fillRect(0, m1 - 2, W, 4);
    ctx.strokeStyle = AMPHORA_GLAZE;
    ctx.lineWidth = 4;
    const step = 36;
    const h = m1 - m0 - 8;
    for (let x = 0; x < W; x += step) {
      const y = m0 + 4;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y);
      ctx.lineTo(x + step - 6, y);
      ctx.lineTo(x + step - 6, y + h - 7);
      ctx.lineTo(x + 8, y + h - 7);
      ctx.lineTo(x + 8, y + 8);
      ctx.lineTo(x + step - 16, y + 8);
      ctx.stroke();
    }
    // Four black-figure runners on the belly, with thin incised lines.
    for (let k = 0; k < 4; k++) {
      const cx = ((k + 0.5) / 4) * W;
      const base = rowOf(-62);
      const top = rowOf(34);
      const hgt = base - top;
      ctx.fillStyle = AMPHORA_GLAZE;
      ctx.strokeStyle = AMPHORA_GLAZE;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      // Legs mid-stride, arms swinging, torso, head.
      ctx.beginPath();
      ctx.moveTo(cx, top + hgt * 0.5);
      ctx.lineTo(cx - 38, top + hgt * 0.72);
      ctx.lineTo(cx - 62, base);
      ctx.moveTo(cx, top + hgt * 0.5);
      ctx.lineTo(cx + 30, top + hgt * 0.7);
      ctx.lineTo(cx + 66, top + hgt * 0.86);
      ctx.moveTo(cx, top + hgt * 0.3);
      ctx.lineTo(cx - 34, top + hgt * 0.38);
      ctx.moveTo(cx, top + hgt * 0.3);
      ctx.lineTo(cx + 34, top + hgt * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, top + hgt * 0.4, 17, hgt * 0.17, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx + 5, top + hgt * 0.1, 15, 0, TAU);
      ctx.fill();
      // Incised details scratched through the black, in clay.
      ctx.strokeStyle = AMPHORA_CLAY;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        ctx.moveTo(cx - 10, top + hgt * (0.4 + i * 0.05));
        ctx.lineTo(cx + 10, top + hgt * (0.4 + i * 0.05));
      }
      ctx.moveTo(cx + 2, top + hgt * 0.08);
      ctx.lineTo(cx + 12, top + hgt * 0.1);
      ctx.moveTo(cx - 62, base - 4);
      ctx.lineTo(cx - 40, top + hgt * 0.74);
      ctx.stroke();
      // Ground line under each runner.
      ctx.strokeStyle = AMPHORA_GLAZE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 100, base + 6);
      ctx.lineTo(cx + 100, base + 6);
      ctx.stroke();
    }
  });

  const clay = new THREE.MeshPhysicalMaterial({
    map, roughness: 0.38, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide,
  });
  const body = new THREE.Mesh(new THREE.LatheGeometry(points, 96), clay);

  const glaze = new THREE.MeshPhysicalMaterial({ color: AMPHORA_GLAZE, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const group = new THREE.Group();
  group.add(body);
  // Two black tube handles from the neck to the shoulder, one on each side.
  for (const side of [1, -1]) {
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 31, 124, 0),
      new THREE.Vector3(side * 62, 128, 0),
      new THREE.Vector3(side * 82, 106, 0),
      new THREE.Vector3(side * 74, 84, 0),
      new THREE.Vector3(side * 58, 90, 0),
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(path, 32, 6, 10, false), glaze));
  }
  return group;
}

// ---- Rosetta Stone ----------------------------------------------------------------

// The slab outline (x, y) in units, 240 wide and 290 tall: broken top corners,
// a chipped lower right corner.
const ROSETTA_OUTLINE = [
  [-120, -145], [84, -145], [96, -134], [112, -130], [120, -112], [120, 96], [104, 106], [96, 128], [76, 118],
  [58, 142], [30, 134], [8, 146], [-22, 136], [-50, 144], [-70, 122], [-96, 130], [-108, 106], [-120, 92],
];

const GRANODIORITE = '#2b2d30';
const INK = '#b9bdc2';

export function buildRosetta(THREE, doc) {
  const shape = new THREE.Shape(ROSETTA_OUTLINE.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 46, bevelEnabled: true, bevelThickness: 3, bevelSize: 3, bevelSegments: 2, curveSegments: 4,
  });
  geometry.translate(0, 0, -23);

  // The face texture covers x -120..120 and y -145..145 (the caps' uv is x and y).
  const face = canvasTexture(THREE, doc, 960, 1160, (ctx, W, H) => {
    const rnd = rngFrom(196);
    const px = (x) => ((x + 120) / 240) * W;
    const py = (y) => ((145 - y) / 290) * H;
    ctx.fillStyle = GRANODIORITE;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = `rgba(${rnd() < 0.5 ? '210,205,200' : '10,10,12'},${0.05 + rnd() * 0.1})`;
      ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 4, 1 + rnd() * 3);
    }
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.2;
    // Top band: hieroglyphs in rows, with a cartouche.
    const glyph = (x, y, kind) => {
      ctx.beginPath();
      if (kind === 0) ctx.arc(x, y, 7, 0, TAU);
      else if (kind === 1) { ctx.moveTo(x - 8, y + 8); ctx.lineTo(x, y - 9); ctx.lineTo(x + 8, y + 8); ctx.closePath(); }
      else if (kind === 2) { ctx.moveTo(x - 9, y); ctx.quadraticCurveTo(x, y - 12, x + 9, y); ctx.moveTo(x - 9, y + 5); ctx.quadraticCurveTo(x, y - 7, x + 9, y + 5); }
      else if (kind === 3) { ctx.moveTo(x, y - 10); ctx.lineTo(x, y + 10); ctx.moveTo(x - 7, y - 4); ctx.lineTo(x + 7, y - 4); }
      else if (kind === 4) ctx.rect(x - 7, y - 7, 14, 14);
      else { ctx.moveTo(x - 9, y + 3); ctx.bezierCurveTo(x - 4, y - 9, x + 4, y + 9, x + 9, y - 3); }
      ctx.stroke();
    };
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 13; col++) {
        const x = px(-104) + col * ((px(104) - px(-104)) / 12);
        const y = py(130 - row * 17);
        if (row >= 1 && row <= 2 && col >= 5 && col <= 7) continue;
        glyph(x, y, Math.floor(rnd() * 6));
      }
    }
    // Cartouche: a long rounded loop around a few glyphs, closed by a bar.
    const cx = px(0);
    const cy = py(96);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 46, cy - 38);
    ctx.lineTo(cx + 46, cy - 38);
    ctx.arc(cx + 46, cy, 38, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(cx - 46, cy + 38);
    ctx.arc(cx - 46, cy, 38, Math.PI / 2, (3 * Math.PI) / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 92, cy - 30);
    ctx.lineTo(cx + 92, cy + 30);
    ctx.stroke();
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 4; i++) glyph(cx - 54 + i * 36, cy, [0, 3, 5, 4][i]);
    // Divider lines between the bands.
    ctx.lineWidth = 2.6;
    for (const y of [44, -44]) {
      ctx.beginPath();
      ctx.moveTo(px(-108), py(y));
      ctx.lineTo(px(108), py(y));
      ctx.stroke();
    }
    // Middle band: Demotic, flowing cursive strokes.
    ctx.lineWidth = 2;
    for (let row = 0; row < 5; row++) {
      let x = px(-104);
      const y = py(32 - row * 15);
      ctx.beginPath();
      ctx.moveTo(x, y);
      while (x < px(104)) {
        const w = 14 + rnd() * 26;
        ctx.bezierCurveTo(x + w * 0.3, y - 10 - rnd() * 8, x + w * 0.7, y + 10 + rnd() * 8, x + w, y + (rnd() - 0.5) * 6);
        x += w + 4 + rnd() * 6;
        if (rnd() < 0.25) { ctx.moveTo(x, y); }
      }
      ctx.stroke();
    }
    // Bottom band: Greek capitals.
    ctx.font = 'bold 40px serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lines = [
      'ΒΑΣΙΛΕΥΟΝΤΟΣ ΤΟΥ ΝΕΟΥ', 'ΠΤΟΛΕΜΑΙΟΥ ΑΙΩΝΟΒΙΟΥ', 'ΗΓΑΠΗΜΕΝΟΥ ΥΠΟ ΤΟΥ ΦΘΑ',
      'ΕΥΧΑΡΙΣΤΟΥ ΘΕΟΥ ΕΠΙΦΑΝΟΥΣ', 'ΤΟΙΣ ΙΕΡΕΥΣΙ ΚΑΙ ΤΟΙΣ', 'ΠΡΟΦΗΤΑΙΣ ΚΑΙ ΤΟΙΣ',
    ];
    lines.forEach((text, i) => ctx.fillText(text, px(-106), py(-58 - i * 14.5)));
  });
  face.wrapS = face.wrapT = THREE.ClampToEdgeWrapping;
  // The cap uv is x and y in units; map -120..120 and -145..145 onto 0..1.
  face.repeat.set(1 / 240, 1 / 290);
  face.offset.set(0.5, 0.5);

  const faceMaterial = new THREE.MeshStandardMaterial({ map: face, roughness: 0.72, metalness: 0.05 });
  const sideMaterial = new THREE.MeshStandardMaterial({ color: '#25272a', roughness: 0.85 });
  const slab = new THREE.Mesh(geometry, [faceMaterial, sideMaterial]);

  const base = new THREE.Mesh(
    new THREE.BoxGeometry(272, 22, 92),
    new THREE.MeshStandardMaterial({ color: '#0d0d0f', roughness: 0.6, metalness: 0.1 }),
  );
  base.position.y = -156;
  const group = new THREE.Group();
  group.add(slab, base);
  // Lift the model so the foot of its base sits 145 units under the centre, like the others.
  group.children.forEach((c) => { c.position.y += 22; });
  return group;
}

// ---- khipu ------------------------------------------------------------------------

const ANDEAN = ['#a8322d', '#e3a72f', '#2f6f8f', '#3e7d4a', '#efe4cf', '#5b3a29', '#7a3b86', '#c9622f', '#2a2a2a', '#d9c27a'];
const WOOD = '#7a4c2c';

export function buildKhipu(THREE, cordNumbers, doc) {
  void doc;
  const group = new THREE.Group();
  const materials = new Map();
  const material = (colour, roughness = 0.9) => {
    const key = `${colour}/${roughness}`;
    if (!materials.has(key)) materials.set(key, new THREE.MeshStandardMaterial({ color: colour, roughness }));
    return materials.get(key);
  };
  const wood = material(WOOD, 0.7);

  // Stand: a bar 400 long on two posts, with feet and knobs.
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 400, 16), wood);
  bar.rotation.z = Math.PI / 2;
  bar.position.y = 112;
  group.add(bar);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(8, 9, 262, 14), wood);
    post.position.set(side * 170, -18, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(64, 10, 44), wood);
    foot.position.set(side * 170, -145, 0);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(11, 16, 12), wood);
    knob.position.set(side * 206, 112, 0);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(10, 14, 10), wood);
    cap.position.set(side * 170, 114, 0);
    group.add(post, foot, knob, cap);
  }

  // Main cord: two twisted cotton strands along the bar.
  const cordY = 100;
  for (const [phase, colour] of [[0, '#e8dcc0'], [Math.PI, '#d2c4a2']]) {
    const pts = [];
    for (let i = 0; i <= 160; i++) {
      const t = i / 160;
      const a = phase + t * 52 * Math.PI;
      pts.push(new THREE.Vector3(-196 + t * 392, cordY + Math.sin(a) * 2.4, Math.cos(a) * 2.4));
    }
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 320, 2.6, 6, false), material(colour)));
  }

  const knotGeometry = new THREE.SphereGeometry(3.6, 12, 10);
  const longGeometry = new THREE.CapsuleGeometry(3.2, 1, 6, 10);
  // Figure-eight knot as a closed tube.
  const eightPoints = [];
  for (let i = 0; i < 64; i++) {
    const t = (i / 64) * TAU;
    eightPoints.push(new THREE.Vector3((2 + Math.cos(2 * t)) * Math.cos(3 * t) * 1.9, (2 + Math.cos(2 * t)) * Math.sin(3 * t) * 1.9, Math.sin(4 * t) * 2.2));
  }
  const eightGeometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(eightPoints, true), 96, 1.5, 8, true);

  const rnd = rngFrom(1532);
  const spacing = 340 / (cordNumbers.length - 1);
  cordNumbers.forEach((number, i) => {
    const x = -170 + i * spacing;
    const colour = ANDEAN[i % ANDEAN.length];
    const mat = material(colour);
    const length = 178 + ((i * 37) % 5) * 12;
    const top = cordY - 2;
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, length, 8), mat);
    cord.position.set(x, top - length / 2, 0);
    group.add(cord);
    const at = (offset) => top - offset;

    const { hundreds, tens, units } = knotsFor(number);
    // Hundreds highest, then tens, then the units as one long knot.
    for (let k = 0; k < hundreds; k++) {
      const knot = new THREE.Mesh(knotGeometry, mat);
      knot.position.set(x, at(16 + k * 5.5), 0);
      knot.scale.set(1, 0.85, 1);
      group.add(knot);
    }
    for (let k = 0; k < tens; k++) {
      const knot = new THREE.Mesh(knotGeometry, mat);
      knot.position.set(x, at(76 + k * 5.5), 0);
      knot.scale.set(1, 0.85, 1);
      group.add(knot);
    }
    if (units === 1) {
      const eight = new THREE.Mesh(eightGeometry, mat);
      eight.position.set(x, at(140), 0);
      eight.rotation.y = Math.PI / 2;
      group.add(eight);
    } else if (units > 1) {
      const long = new THREE.Mesh(longGeometry, mat);
      long.position.set(x, at(140), 0);
      long.scale.set(1, 1 + units * 0.45, 1);
      group.add(long);
    }

    // Frayed tassel: thin strands fanning out from the end of the cord.
    const end = top - length;
    for (let s = 0; s < 6; s++) {
      const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.2, 15, 4), mat);
      const lean = (s - 2.5) * 0.12 + (rnd() - 0.5) * 0.05;
      strand.position.set(x + Math.sin(lean) * 7, end - Math.cos(lean) * 7, (rnd() - 0.5) * 3);
      strand.rotation.z = lean;
      group.add(strand);
    }

    // A short subsidiary cord on every fourth cord.
    if (i % 4 === 3) {
      const subMat = material(ANDEAN[(i + 3) % ANDEAN.length]);
      const sub = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 42, 6), subMat);
      sub.position.set(x + 8, at(34 + 21), 1.5);
      sub.rotation.z = -0.18;
      group.add(sub);
      const knot = new THREE.Mesh(knotGeometry, subMat);
      knot.position.set(x + 11, at(34 + 36), 1.5);
      knot.scale.setScalar(0.7);
      group.add(knot);
    }
  });
  return group;
}

// ---- the case on the lens -----------------------------------------------------------

export function buildCase(THREE, doc) {
  const group = new THREE.Group();

  const wallTexture = (repeatX, repeatY) => {
    const t = canvasTexture(THREE, doc, 512, 512, (ctx, W, H) => {
      ctx.fillStyle = '#1d3f48';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(190,230,235,.07)';
      ctx.lineWidth = 2;
      for (let y = 0; y < H; y += 32) {
        for (let x = 0; x < W; x += 32) {
          ctx.beginPath();
          ctx.arc(x + 16, y + 16, 9, 0, TAU);
          ctx.stroke();
        }
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    return t;
  };
  // One tile of 512 px covers 768 units, so the circles sit 48 units apart as on the screen.
  const wallMaterial = (w, h) => new THREE.MeshStandardMaterial({ map: wallTexture(w / 768, h / 768), roughness: 0.95, side: THREE.DoubleSide });

  const back = new THREE.Mesh(new THREE.PlaneGeometry(1600, 900), wallMaterial(1600, 900));
  back.position.set(800, 450, -650);
  group.add(back);
  for (const x of [0, 1600]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(650, 900), wallMaterial(650, 900));
    wall.rotation.y = Math.PI / 2;
    wall.position.set(x, 450, -325);
    group.add(wall);
  }
  const top = new THREE.Mesh(new THREE.PlaneGeometry(1600, 650), new THREE.MeshStandardMaterial({ color: '#0b1a1e', roughness: 1, side: THREE.DoubleSide }));
  top.rotation.x = Math.PI / 2;
  top.position.set(800, 0, -325);
  group.add(top);

  const woodTexture = canvasTexture(THREE, doc, 512, 128, (ctx, W, H) => {
    const rnd = rngFrom(660);
    ctx.fillStyle = '#6b4226';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) {
      ctx.strokeStyle = `rgba(30,15,5,${0.08 + rnd() * 0.15})`;
      ctx.lineWidth = 1 + rnd() * 2;
      const y = rnd() * H;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(W * 0.3, y + (rnd() - 0.5) * 14, W * 0.65, y + (rnd() - 0.5) * 14, W, y + (rnd() - 0.5) * 10);
      ctx.stroke();
    }
  });
  woodTexture.wrapS = woodTexture.wrapT = THREE.RepeatWrapping;
  woodTexture.repeat.set(3, 1);
  const wood = new THREE.MeshStandardMaterial({ map: woodTexture, roughness: 0.7 });

  // The board: top at y 660, from z -40 to z -650.
  const board = new THREE.Mesh(new THREE.BoxGeometry(1600, 28, 610), wood);
  board.position.set(800, 674, -345);
  group.add(board);
  // The base under it at the front: y 688 to 900, 20 deep, centred at z -50.
  const base = new THREE.Mesh(new THREE.BoxGeometry(1600, 212, 20), wood);
  base.position.set(800, 794, -50);
  group.add(base);

  for (const x of [380, 760, 1140]) {
    for (const y of [200, 520]) {
      const light = new THREE.PointLight(0xffd9a8, 1.1, 0, 0);
      light.position.set(x, y, -170);
      group.add(light);
    }
  }
  // The room's light, so an object taken out of the case and held in front of the screen stays lit:
  // a sky-and-floor fill, a white light from the front and above, and a cool light from the right.
  group.add(new THREE.HemisphereLight(0xdfe8ff, 0x302820, 1.4));
  const front = new THREE.DirectionalLight(0xffffff, 2.4);
  front.position.set(-700, -1400, 1600);
  group.add(front);
  const rim = new THREE.DirectionalLight(0x88aaff, 0.9);
  rim.position.set(1800, 400, 400);
  group.add(rim);
  return group;
}
