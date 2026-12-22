// Damage is a set of shapes on the disc, in millimetres from the centre. Each
// shape reports a severity in [0, 1]: the fraction of the laser signal it removes.
//
// Shapes:
//   { type: 'stroke', points: [[x, y], ...], width, severity }
//   { type: 'spot', x, y, r, severity }
//   { type: 'print', x, y, rx, ry, ridge, severity }   (fingerprint)

import { uniform } from './prng.js';
import { INNER_RADIUS, OUTER_RADIUS } from './geometry.js';

const polar = (r, theta) => [r * Math.cos(theta), r * Math.sin(theta)];
const degrees = (d) => (d * Math.PI) / 180;

/** Break shapes into primitives that know which radii they cover. */
function toPrimitives(shape) {
  if (shape.type === 'stroke') {
    const half = shape.width / 2;
    const points = shape.points.length > 1 ? shape.points : [shape.points[0], shape.points[0]];
    return points.slice(1).map(([x2, y2], i) => {
      const [x1, y1] = points[i];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.min(1, Math.max(0, -(x1 * dx + y1 * dy) / len2)) : 0;
      return {
        rMin: Math.hypot(x1 + t * dx, y1 + t * dy) - half,
        rMax: Math.max(Math.hypot(x1, y1), Math.hypot(x2, y2)) + half,
        at(x, y) {
          const u = len2 ? Math.min(1, Math.max(0, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
          const ex = x - x1 - u * dx;
          const ey = y - y1 - u * dy;
          return ex * ex + ey * ey <= half * half ? shape.severity : 0;
        },
      };
    });
  }
  const centre = Math.hypot(shape.x, shape.y);
  if (shape.type === 'spot') {
    return [{
      rMin: centre - shape.r,
      rMax: centre + shape.r,
      at(x, y) {
        const dx = x - shape.x;
        const dy = y - shape.y;
        return dx * dx + dy * dy <= shape.r * shape.r ? shape.severity : 0;
      },
    }];
  }
  if (shape.type === 'print') {
    const reach = Math.max(shape.rx, shape.ry);
    return [{
      rMin: centre - reach,
      rMax: centre + reach,
      at(x, y) {
        const u = (x - shape.x) / shape.rx;
        const v = (y - shape.y) / shape.ry;
        const d = u * u + v * v;
        if (d >= 1) return 0;
        // Concentric ridges, bent into a whorl and fading out at the edge.
        const bend = 0.35 * Math.sin(2.2 * u + 1.3) + 0.25 * Math.sin(3.1 * v);
        const phase = (Math.sqrt(d) * reach) / shape.ridge + bend;
        const ridge = Math.max(0, Math.sin(2 * Math.PI * phase));
        return shape.severity * ridge * Math.min(1, 4 * (1 - d));
      },
    }];
  }
  throw new TypeError(`unknown damage shape: ${shape.type}`);
}

export class DamageMap {
  constructor(shapes = []) {
    this.primitives = shapes.flatMap(toPrimitives);
  }

  static #fromPrimitives(primitives) {
    const map = new DamageMap();
    map.primitives = primitives;
    return map;
  }

  /** The part of the map that can matter between two radii. */
  band(rMin, rMax) {
    return DamageMap.#fromPrimitives(
      this.primitives.filter((p) => p.rMax >= rMin && p.rMin <= rMax),
    );
  }

  get empty() {
    return this.primitives.length === 0;
  }

  severityAt(x, y) {
    let worst = 0;
    for (const p of this.primitives) {
      const s = p.at(x, y);
      if (s > worst) worst = s;
    }
    return worst;
  }
}

/** A scratch running straight from the hub towards the rim. */
export const radialScratch = (rMid, angle, length, width = 0.5) => ({
  type: 'stroke',
  points: [polar(rMid - length / 2, degrees(angle)), polar(rMid + length / 2, degrees(angle))],
  width,
  severity: 1,
});

/** A scratch of the same kind that follows the track instead of crossing it. */
export function tangentialScratch(r, angle, length, width = 0.5) {
  const span = length / r;
  const start = degrees(angle) - span / 2;
  const steps = 48;
  return {
    type: 'stroke',
    points: Array.from({ length: steps + 1 }, (_, i) => polar(r, start + (span * i) / steps)),
    width,
    severity: 1,
  };
}

function discRot(seed = 7) {
  const next = uniform(seed);
  const shapes = [];
  // Rot usually creeps in from the rim, where the lacquer seal fails first.
  for (let i = 0; i < 420; i++) {
    const depth = -Math.log(1 - next()) * 4.5;
    const r = OUTER_RADIUS + 0.5 - depth;
    if (r < INNER_RADIUS) continue;
    const [x, y] = polar(r, next() * 2 * Math.PI);
    shapes.push({ type: 'spot', x, y, r: 0.1 + 1.5 * next() ** 3, severity: 1 });
  }
  return shapes;
}

const spotAt = (r, angle, radius) => {
  const [x, y] = polar(r, degrees(angle));
  return { type: 'spot', x, y, r: radius, severity: 1 };
};

/**
 * Presets. `listen` lists the radii worth hearing, first one is the default.
 */
export const PRESETS = {
  clean: {
    label: 'Clean disc',
    blurb: 'No damage. Every byte comes back exactly.',
    shapes: () => [],
    listen: [{ label: 'Clean', radius: 40 }],
  },
  'radial-vs-tangential': {
    label: 'Radial vs tangential',
    blurb: 'Two scratches, both 20 mm long and 0.5 mm wide. Only the direction differs.',
    shapes: () => [radialScratch(36, 60, 20), tangentialScratch(52, 0, 20)],
    listen: [{ label: 'Radial', radius: 36 }, { label: 'Tangential', radius: 52 }],
  },
  radial: {
    label: 'Radial scratch',
    blurb: 'Crosses thousands of turns, but costs each one only half a millimetre.',
    shapes: () => [radialScratch(41.5, 60, 31)],
    listen: [{ label: 'Radial', radius: 41.5 }],
  },
  tangential: {
    label: 'Tangential scratch',
    blurb: 'Follows the track, so one turn loses 20 mm in a row.',
    shapes: () => [tangentialScratch(42, 0, 20)],
    listen: [{ label: 'Tangential', radius: 42 }],
  },
  fingerprint: {
    label: 'Fingerprint',
    blurb: 'Dims the signal instead of blocking it. Noise does the rest.',
    shapes: () => {
      const [x, y] = polar(42, degrees(20));
      return [{ type: 'print', x, y, rx: 8, ry: 11, ridge: 0.9, severity: 0.62 }];
    },
    listen: [{ label: 'Fingerprint', radius: 42 }],
  },
  rot: {
    label: 'Disc rot',
    blurb: 'The reflective layer corrodes from the rim inwards.',
    shapes: () => discRot(),
    listen: [{ label: 'Rim', radius: 56 }, { label: 'Further in', radius: 46 }],
  },
  hole: {
    label: 'Drilled holes',
    blurb: 'A 2 mm hole and a 4 mm hole, on either side of the correction limit.',
    shapes: () => [spotAt(36, 60, 1), spotAt(50, 0, 2)],
    listen: [{ label: '2 mm hole', radius: 36 }, { label: '4 mm hole', radius: 50 }],
  },
};
