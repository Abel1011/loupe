// Inside the Body: the body's shapes and parts, pure data and geometry (no browser globals).
//
// Front view in a 1600 x 900 scene, the body's midline at x = 800, about 860 units tall.
// Shapes are path programs (see logic.js). "Right" and "left" are the person's sides, so
// the person's right is on the viewer's left. A part with `paired: true` is drawn on one
// side here and mirrored to the other. Arms are then shortened so the fingertips reach
// mid-thigh. Everything is computed once at import, with no side effects.
//
// Parts: 12 muscles, 9 blood vessels, 15 organs, 5 nerves and 13 bones (54). Their texts
// are in texts.js, by id.

import { mirrorCommand, mirrorShape, MIDLINE } from './logic.js';

// ---- shape helpers ------------------------------------------------------------------

/** A muscle belly: a spindle between two tendons, at most about 1.5 w wide. */
export function spindle(x1, y1, x2, y2, w) {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy), nx = (-dy / l) * w, ny = (dx / l) * w;
  const a = [x1 + dx * 0.3, y1 + dy * 0.3], b = [x1 + dx * 0.7, y1 + dy * 0.7];
  return { d: [['M', x1, y1], ['C', a[0] + nx, a[1] + ny, b[0] + nx, b[1] + ny, x2, y2], ['C', b[0] - nx, b[1] - ny, a[0] - nx, a[1] - ny, x1, y1], ['Z']], axis: Math.atan2(dy, dx) };
}

/** A long bone: a slightly waisted shaft with a rounded knob at each end (three shapes). */
export function longBone(x1, y1, x2, y2, w) {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l, r = w / 2, c = r * 0.72;
  const P = (t, s, k) => [x1 + dx * t + nx * s * k, y1 + dy * t + ny * s * k];
  const turn = Math.atan2(ny, nx);
  return [
    { d: [['M', ...P(0.04, 1, r)], ['C', ...P(0.35, 1, c), ...P(0.65, 1, c), ...P(0.96, 1, r)], ['L', ...P(0.96, -1, r)], ['C', ...P(0.65, -1, c), ...P(0.35, -1, c), ...P(0.04, -1, r)], ['Z']],
      marrow: [x1 + dx * 0.12, y1 + dy * 0.12, x1 + dx * 0.88, y1 + dy * 0.88] },
    { d: [['E', x1, y1, w * 0.85, w * 0.62, turn]] },
    { d: [['E', x2, y2, w * 0.85, w * 0.62, turn]] },
  ];
}

/** A rounded rectangle shape. */
export const box = (x, y, w, h, r) => ({ d: [['R', x, y, w, h, r]] });
/** A thick line through path commands. */
const line = (w, ...d) => ({ d, w });

/** A path drawn backwards (to close an outline with its mirrored half without a seam). */
export function reversePath(d) {
  const pts = d.map((c) => [c[c.length - 2], c[c.length - 1]]);
  const out = [['M', ...pts[pts.length - 1]]];
  for (let i = d.length - 1; i >= 1; i--) out.push(d[i][0] === 'C' ? ['C', d[i][3], d[i][4], d[i][1], d[i][2], ...pts[i - 1]] : ['L', ...pts[i - 1]]);
  return out;
}

// ---- the skin ---------------------------------------------------------------------------

const HALF_BODY = [['M', 801, 38], ['C', 774, 38, 752, 60, 752, 98], ['C', 752, 126, 764, 144, 778, 152], ['L', 780, 176],
  ['C', 760, 188, 728, 194, 708, 202], ['C', 688, 210, 676, 228, 674, 252], ['C', 668, 300, 660, 350, 650, 400], ['C', 640, 450, 624, 510, 612, 560],
  ['C', 600, 584, 604, 626, 620, 644], ['C', 632, 656, 652, 650, 656, 630], ['C', 660, 606, 652, 584, 652, 566], ['C', 664, 516, 680, 460, 690, 410],
  ['C', 698, 360, 704, 320, 710, 286], ['C', 714, 330, 720, 360, 722, 392], ['C', 716, 420, 704, 446, 704, 476], ['C', 708, 560, 718, 630, 724, 690],
  ['C', 730, 750, 730, 800, 732, 848], ['C', 722, 860, 712, 874, 722, 882], ['L', 768, 884], ['C', 774, 872, 768, 858, 766, 848],
  ['C', 768, 800, 772, 744, 774, 692], ['C', 780, 630, 790, 560, 798, 508], ['L', 800, 506]];

/** The body's outline: the viewer's left half down, then the mirrored half back up. */
export const SKIN = [{ d: [...HALF_BODY.map((c, i) => (i === 0 ? ['M', MIDLINE, 38] : c)), ...reversePath(HALF_BODY.map(mirrorCommand)).slice(1), ['Z']] }];

// ---- muscles --------------------------------------------------------------------------

const MUSCLES = [
  { id: 'sternocleidomastoid', shapes: [spindle(790, 140, 776, 206, 6)], paired: true },
  { id: 'trapezius', shapes: [{ d: [['M', 784, 172], ['C', 760, 186, 730, 194, 706, 202], ['C', 724, 210, 760, 206, 792, 198], ['Z']], axis: 2.9 }], paired: true },
  { id: 'pectoralis', shapes: [{ d: [['M', 798, 214], ['C', 770, 210, 736, 208, 712, 224], ['C', 708, 250, 716, 276, 740, 292], ['C', 760, 300, 784, 300, 798, 296], ['Z']], axis: 2.8 }], paired: true },
  { id: 'deltoid', shapes: [{ d: [['M', 712, 206], ['C', 690, 206, 674, 226, 674, 256], ['C', 676, 280, 682, 296, 688, 310], ['C', 696, 286, 704, 262, 712, 244], ['Z']], axis: 1.9 }], paired: true },
  { id: 'biceps', shapes: [spindle(696, 262, 676, 398, 12)], paired: true },
  { id: 'forearmFlexors', shapes: [spindle(672, 410, 640, 548, 11), spindle(660, 404, 626, 520, 7)], paired: true },
  { id: 'rectusAbdominis', shapes: [0, 1, 2, 3].flatMap((i) => {
    const y = 304 + i * 46, h = i === 3 ? 58 : 40;
    return [{ ...box(776, y, 22, h, 8), axis: Math.PI / 2 }, { ...box(802, y, 22, h, 8), axis: Math.PI / 2 }];
  }) },
  { id: 'externalOblique', shapes: [{ d: [['M', 724, 300], ['C', 744, 304, 764, 310, 772, 316], ['L', 772, 468], ['C', 752, 464, 730, 462, 712, 470], ['C', 720, 430, 724, 400, 722, 360], ['Z']], axis: 1.1 }], paired: true },
  { id: 'quadriceps', shapes: [spindle(766, 492, 756, 676, 14), spindle(724, 520, 742, 680, 11), spindle(786, 600, 766, 686, 9)], paired: true },
  { id: 'sartorius', shapes: [{ d: [['M', 712, 480], ['C', 730, 560, 760, 620, 780, 694]], w: 7 }], paired: true },
  { id: 'tibialisAnterior', shapes: [spindle(740, 712, 744, 832, 7)], paired: true },
  { id: 'calf', shapes: [spindle(766, 712, 760, 804, 7)], paired: true },
];

// ---- organs (drawing order: back to front) --------------------------------------------------

const brainFolds = [0, 1, 2, 3].map((r) => {
  const y = 66 + r * 13, d = [['M', 756, y]];
  for (let x = 762; x <= 846; x += 6) d.push(['L', x, y + 4 * Math.sin(x / 5 + r * 2)]);
  return d;
});
const smallGut = [['M', 772, 440], ['C', 792, 434, 810, 446, 828, 440], ['C', 838, 440, 838, 452, 828, 452], ['C', 810, 458, 790, 446, 772, 452], ['C', 762, 452, 762, 464, 772, 464],
  ['C', 792, 458, 810, 470, 828, 464], ['C', 838, 464, 838, 476, 828, 476], ['C', 810, 482, 790, 470, 772, 476], ['C', 762, 476, 762, 488, 772, 488], ['C', 790, 484, 806, 492, 820, 488]];
const kidney = [['M', 766, 400], ['C', 780, 400, 784, 414, 778, 420], ['C', 776, 424, 778, 430, 780, 434], ['C', 782, 446, 768, 448, 760, 442], ['C', 750, 434, 750, 406, 766, 400], ['Z']];
// The left kidney sits 4 units higher than the mirrored right one.
const raised = (c) => (c[0] === 'Z' ? c : [c[0], ...c.slice(1).map((v, i) => (i % 2 ? v - 4 : v))]);

const ORGANS = [
  { id: 'rightKidney', color: '#a0402f', shapes: [{ d: kidney }] },
  { id: 'leftKidney', color: '#a0402f', shapes: [{ d: kidney.map((c) => mirrorCommand(raised(c))) }] },
  { id: 'pancreas', color: '#f1c27a', shapes: [{ d: [['M', 790, 412], ['C', 806, 404, 840, 402, 868, 398], ['C', 874, 404, 862, 412, 842, 414], ['C', 822, 416, 802, 422, 792, 420], ['Z']] }] },
  { id: 'largeIntestine', color: '#c98a6a', ringed: true, shapes: [{ d: [['M', 808, 496], ['C', 820, 500, 846, 500, 852, 488], ['C', 858, 470, 856, 446, 852, 428], ['C', 840, 420, 800, 420, 752, 424], ['C', 746, 444, 746, 470, 752, 492], ['C', 754, 498, 758, 502, 766, 506]], w: 15 }] },
  { id: 'smallIntestine', color: '#f0b8a0', shapes: [{ d: smallGut, w: 8 }] },
  { id: 'bladder', color: '#e7d27a', shapes: [{ d: [['M', 786, 502], ['C', 786, 492, 814, 492, 814, 502], ['C', 816, 516, 806, 522, 800, 522], ['C', 794, 522, 784, 516, 786, 502], ['Z']] }] },
  { id: 'liver', color: '#8a3a2e', shapes: [{ d: [['M', 734, 370], ['C', 760, 358, 816, 356, 848, 366], ['C', 852, 374, 836, 388, 810, 396], ['C', 784, 406, 756, 412, 744, 406], ['C', 734, 398, 730, 384, 734, 370], ['Z']],
    deco: [[['M', 800, 360], ['C', 798, 376, 800, 390, 796, 400]]] }] },
  { id: 'gallbladder', color: '#5a9a4a', shapes: [{ d: [['E', 772, 404, 6, 10, 0.4]] }] },
  { id: 'stomach', color: '#e8a07c', shapes: [{ d: [['M', 834, 366], ['C', 848, 354, 874, 360, 880, 380], ['C', 886, 402, 872, 422, 848, 426], ['C', 830, 428, 816, 420, 812, 410], ['C', 826, 410, 840, 404, 844, 392], ['C', 848, 380, 840, 374, 834, 366], ['Z']],
    deco: [[['M', 852, 372], ['C', 862, 384, 864, 400, 852, 414]], [['M', 862, 370], ['C', 874, 386, 872, 404, 862, 418]]] }] },
  { id: 'spleen', color: '#7a3a6a', shapes: [{ d: [['M', 872, 352], ['C', 884, 350, 892, 362, 890, 378], ['C', 888, 390, 878, 390, 874, 382], ['C', 878, 370, 876, 360, 872, 352], ['Z']] }] },
  { id: 'rightLung', color: '#e98c9c', breathes: true, shapes: [{ d: [['M', 790, 218], ['C', 770, 214, 748, 228, 740, 258], ['C', 730, 296, 728, 340, 734, 374], ['C', 750, 382, 776, 378, 792, 368], ['C', 796, 330, 798, 262, 790, 218], ['Z']],
    deco: [[['M', 742, 300], ['C', 760, 304, 776, 300, 792, 296]], [['M', 746, 268], ['C', 762, 310, 776, 340, 790, 366]]] }] },
  { id: 'leftLung', color: '#e98c9c', breathes: true, shapes: [{ d: [['M', 810, 218], ['C', 830, 214, 852, 228, 860, 258], ['C', 870, 296, 872, 340, 866, 374], ['C', 852, 380, 834, 376, 822, 368], ['C', 826, 350, 832, 336, 826, 322], ['C', 816, 304, 812, 264, 810, 218], ['Z']],
    deco: [[['M', 856, 268], ['C', 846, 300, 836, 330, 826, 362]]] }] },
  { id: 'heart', color: '#d6283c', beats: true, shapes: [{ d: [['M', 796, 288], ['C', 802, 272, 828, 272, 838, 290], ['C', 848, 310, 838, 336, 812, 352], ['C', 798, 342, 786, 324, 786, 308], ['C', 786, 300, 790, 292, 796, 288], ['Z']],
    deco: [[['M', 814, 286], ['C', 808, 306, 814, 328, 812, 350]]] }, { d: [['M', 806, 286], ['C', 802, 260, 824, 252, 834, 266]], w: 7 }] },
  { id: 'trachea', color: '#9fd0e8', ringed: true, shapes: [line(11, ['M', 800, 156], ['L', 800, 232]), line(7, ['M', 800, 230], ['C', 792, 236, 782, 242, 774, 254]), line(7, ['M', 800, 230], ['C', 808, 236, 818, 242, 826, 254])] },
  { id: 'brain', color: '#f2a7b5', shapes: [{ d: [['M', 800, 50], ['C', 826, 48, 846, 66, 846, 94], ['C', 846, 114, 828, 122, 800, 120], ['C', 772, 122, 754, 114, 754, 94], ['C', 754, 66, 774, 48, 800, 50], ['Z']], deco: [[['M', 800, 52], ['L', 800, 118]], ...brainFolds] }] },
];

// ---- bones ------------------------------------------------------------------------------

const vertebrae = [];
for (let i = 0; i < 7; i++) vertebrae.push(box(793, 160 + i * 7, 14, 6, 2)); // cervical
for (let i = 0; i < 12; i++) vertebrae.push(box(792, 210 + i * 12.5, 16, 10, 3)); // thoracic
for (let i = 0; i < 5; i++) vertebrae.push(box(789, 362 + i * 17, 22, 14, 4)); // lumbar
const ribs = Array.from({ length: 10 }, (_, k) => {
  const y = 220 + k * 14, w = 46 + Math.min(k, 6) * 5;
  return { d: [['M', 806, y], ['C', 806 + w * 0.5, y - 10, 806 + w, y - 2, 806 + w, y + 22], ['C', 806 + w, y + 34 + k, 806 + w * 0.7, y + 40 + k * 2, 808 + w * 0.35, y + 44 + k * 3]], w: 5 };
});
const fingers = [[656, 580, 662, 596, 664, 616], [648, 588, 650, 612, 650, 640], [640, 590, 640, 616, 640, 646], [632, 588, 630, 612, 628, 640], [624, 584, 620, 604, 618, 628]]
  .map(([x0, y0, x1, y1, x2, y2]) => ({ d: [['M', x0, y0], ['C', x1, y1, x1, y1, x2, y2]], w: 4 }));

const BONES = [
  { id: 'skull', face: true, shapes: [
    { d: [['M', 800, 40], ['C', 830, 40, 852, 62, 852, 96], ['C', 852, 116, 846, 130, 838, 136], ['C', 834, 146, 822, 150, 812, 150], ['L', 788, 150], ['C', 778, 150, 766, 146, 762, 136], ['C', 754, 130, 748, 116, 748, 96], ['C', 748, 62, 770, 40, 800, 40], ['Z']] },
    { d: [['M', 772, 138], ['C', 774, 160, 790, 170, 800, 170], ['C', 810, 170, 826, 160, 828, 138], ['C', 820, 148, 808, 152, 800, 152], ['C', 792, 152, 780, 148, 772, 138], ['Z']] }] },
  { id: 'spine', shapes: vertebrae },
  { id: 'clavicle', shapes: [{ d: [['M', 796, 208], ['C', 776, 196, 744, 212, 708, 202]], w: 7 }], paired: true },
  { id: 'sternum', shapes: [{ d: [['M', 792, 212], ['L', 808, 212], ['L', 808, 318], ['C', 806, 330, 794, 330, 792, 318], ['Z']] }] },
  { id: 'ribs', shapes: ribs, paired: true },
  { id: 'pelvis', shapes: [
    { d: [['M', 800, 452], ['C', 782, 440, 754, 426, 734, 436], ['C', 722, 450, 728, 476, 746, 488], ['C', 760, 498, 774, 508, 792, 510], ['L', 798, 500], ['Z']], deco: [[['E', 776, 492, 8, 6, 0.4]]] },
    { d: [['M', 788, 444], ['L', 812, 444], ['L', 806, 490], ['L', 794, 490], ['Z']] }], paired: true },
  { id: 'humerus', shapes: longBone(696, 220, 664, 396, 11), paired: true },
  { id: 'radiusUlna', shapes: [...longBone(656, 406, 632, 560, 6), ...longBone(674, 406, 652, 560, 6)], paired: true },
  { id: 'hand', shapes: [{ d: [['E', 641, 574, 14, 9, 0.1]] }, ...fingers], paired: true },
  { id: 'femur', shapes: longBone(766, 480, 750, 682, 15), paired: true },
  { id: 'patella', shapes: [{ d: [['E', 750, 694, 10, 11, 0]] }], paired: true },
  { id: 'tibiaFibula', shapes: [...longBone(750, 708, 744, 846, 12), ...longBone(768, 712, 762, 844, 5)], paired: true },
  { id: 'foot', shapes: [{ d: [['M', 730, 858], ['C', 740, 852, 760, 852, 768, 860], ['L', 770, 878], ['L', 722, 882], ['C', 716, 874, 722, 862, 730, 858], ['Z']] }], paired: true },
];

// ---- blood vessels and nerves (thick lines) ------------------------------------------------

/** Colours of the vessels and nerves. */
export const ARTERY = '#e0303f';
export const VEIN = '#4a78e0';
export const NERVE = '#ffd24a';

const VESSELS = [
  { id: 'aorta', kind: 'artery', shapes: [line(8, ['M', 806, 292], ['C', 806, 258, 832, 252, 834, 276], ['C', 836, 300, 808, 330, 806, 372], ['L', 806, 452])] },
  { id: 'venaeCavae', kind: 'vein', shapes: [line(8, ['M', 792, 452], ['L', 792, 300]), line(6, ['M', 792, 300], ['C', 792, 270, 790, 250, 790, 236])] },
  { id: 'carotids', kind: 'artery', paired: true, shapes: [line(4, ['M', 800, 268], ['C', 796, 230, 790, 190, 788, 150], ['C', 786, 120, 790, 100, 792, 78])] },
  { id: 'jugulars', kind: 'vein', paired: true, shapes: [line(4, ['M', 792, 262], ['C', 786, 220, 780, 186, 778, 150], ['C', 776, 126, 780, 104, 782, 86])] },
  { id: 'armArteries', kind: 'artery', paired: true, shapes: [line(4, ['M', 796, 262], ['C', 770, 240, 730, 226, 706, 236], ['C', 690, 280, 680, 340, 670, 400], ['C', 660, 460, 648, 520, 640, 570])] },
  { id: 'armVeins', kind: 'vein', paired: true, shapes: [line(3.5, ['M', 792, 272], ['C', 768, 250, 724, 238, 700, 248], ['C', 684, 292, 672, 352, 662, 412], ['C', 652, 472, 640, 530, 632, 572])] },
  { id: 'legArteries', kind: 'artery', paired: true, shapes: [line(5, ['M', 806, 452], ['C', 790, 470, 770, 488, 764, 506], ['C', 760, 560, 758, 620, 754, 690], ['C', 750, 750, 746, 800, 744, 850])] },
  { id: 'legVeins', kind: 'vein', paired: true, shapes: [line(4, ['M', 794, 454], ['C', 778, 476, 760, 494, 752, 512], ['C', 748, 568, 746, 628, 742, 696], ['C', 738, 754, 734, 804, 732, 852])] },
  { id: 'heartPump', kind: 'heart', color: '#d6283c', beats: true, shapes: null }, // the heart's shapes, set below
];

const NERVES = [
  { id: 'brainSignals', kind: 'brain', shapes: null }, // the brain's shapes, set below
  { id: 'spinalCord', shapes: [line(6, ['M', 800, 124], ['L', 800, 470])] },
  { id: 'armNerves', paired: true, shapes: [line(2.6, ['M', 800, 232], ['C', 776, 232, 736, 242, 712, 252], ['C', 696, 302, 684, 362, 672, 412], ['C', 662, 472, 652, 522, 644, 566])] },
  { id: 'intercostalNerves', paired: true, shapes: [0, 1, 2, 3, 4, 5].map((k) => line(1.8, ['M', 800, 246 + k * 22], ['C', 780, 240 + k * 22, 760, 244 + k * 22, 742, 258 + k * 22])) },
  { id: 'sciaticNerve', paired: true, shapes: [line(3.6, ['M', 800, 470], ['C', 786, 490, 774, 506, 770, 520], ['C', 768, 580, 764, 640, 760, 700], ['C', 756, 760, 752, 810, 748, 856])] },
];

// ---- arms: shortened so the fingertips reach mid-thigh ------------------------------------------

/**
 * Points below the shoulder (y > 250) and out at the side (more than 100 units from the
 * midline, or more than 88 above y = 340) move up towards the shoulder by 20 %.
 */
export function armY(x, y) {
  const d = Math.abs(x - MIDLINE);
  return y > 250 && (d > 100 || (d > 88 && y < 340)) ? 250 + (y - 250) * 0.8 : y;
}

function shortenCommand(c) {
  switch (c[0]) {
    case 'M': case 'L': return [c[0], c[1], armY(c[1], c[2])];
    case 'C': return ['C', c[1], armY(c[1], c[2]), c[3], armY(c[3], c[4]), c[5], armY(c[5], c[6])];
    case 'E': { const y = armY(c[1], c[2]); return ['E', c[1], y, c[3], y !== c[2] ? c[4] * 0.9 : c[4], c[5]]; }
    case 'R': { const y = armY(c[1], c[2]); return y !== c[2] ? ['R', c[1], y, c[3], c[4] * 0.8, c[5]] : c; }
    default: return c;
  }
}

/** A shape with its arm points shortened (a new object). */
export function shortenArms(s) {
  const out = { ...s, d: s.d.map(shortenCommand) };
  if (s.deco) out.deco = s.deco.map((d) => d.map(shortenCommand));
  if (s.marrow) out.marrow = [s.marrow[0], armY(s.marrow[0], s.marrow[1]), s.marrow[2], armY(s.marrow[2], s.marrow[3])];
  return out;
}

// ---- finishing: mirror the pairs, shorten the arms, measure every shape -----------------------

/** Centre, radius and fibre axis of a shape, from its path's points. */
function measure(s) {
  const xs = [], ys = [];
  for (const c of s.d) {
    if (c[0] === 'M' || c[0] === 'L') { xs.push(c[1]); ys.push(c[2]); }
    else if (c[0] === 'C') { xs.push(c[1], c[3], c[5]); ys.push(c[2], c[4], c[6]); }
    else if (c[0] === 'E') { xs.push(c[1] - c[3], c[1] + c[3]); ys.push(c[2] - c[4], c[2] + c[4]); }
    else if (c[0] === 'R') { xs.push(c[1], c[1] + c[3]); ys.push(c[2], c[2] + c[4]); }
  }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return Object.freeze({
    ...s,
    c: Object.freeze({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }),
    radius: Math.max(x1 - x0, y1 - y0) / 2 + (s.w || 0),
    axis: s.axis ?? (y1 - y0 > x1 - x0 ? Math.PI / 2 : 0),
  });
}

function finish(parts) {
  for (const p of parts) {
    if (!p.shapes) continue;
    const both = p.paired ? [...p.shapes, ...p.shapes.map(mirrorShape)] : p.shapes;
    p.shapes = both.map(shortenArms).map(measure);
  }
}
finish(MUSCLES);
finish(ORGANS);
finish(BONES);
finish(VESSELS);
finish(NERVES);
VESSELS.find((p) => p.id === 'heartPump').shapes = ORGANS.find((p) => p.id === 'heart').shapes;
NERVES.find((p) => p.id === 'brainSignals').shapes = ORGANS.find((p) => p.id === 'brain').shapes;
SKIN.splice(0, 1, ...SKIN.map(shortenArms).map(measure));

/** The five layers, from the skin inwards, each with its colour and its parts in drawing order. */
export const LAYERS = Object.freeze([
  Object.freeze({ id: 'muscles', color: '#f08a6c', parts: Object.freeze(MUSCLES) }),
  Object.freeze({ id: 'vessels', color: ARTERY, parts: Object.freeze(VESSELS) }),
  Object.freeze({ id: 'organs', color: '#f2a7b5', parts: Object.freeze(ORGANS) }),
  Object.freeze({ id: 'nerves', color: NERVE, parts: Object.freeze(NERVES) }),
  Object.freeze({ id: 'bones', color: '#eef6fa', parts: Object.freeze(BONES) }),
]);

/** Every part of every layer. */
export const ALL_PARTS = Object.freeze(LAYERS.flatMap((l) => l.parts));
/** Every part id. */
export const PART_IDS = new Set(ALL_PARTS.map((p) => p.id));
/** A part by id. */
export const partById = (id) => ALL_PARTS.find((p) => p.id === id) ?? null;
/** The muscle shapes, for the faint lines on the screen's mannequin. */
export const MUSCLE_SHAPES = Object.freeze(MUSCLES.flatMap((p) => p.shapes));
