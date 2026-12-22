// Runs the codec off the main thread. One request in, one reply out.
import {
  DamageMap, INNER_RADIUS, OUTER_RADIUS, encodeCirc, frameAtRadius, locateDamage, mapDisc, microscope,
  play, synthLoop,
} from './src/index.js';

let programme = null;

const handlers = {
  load({ pcm }) {
    programme = encodeCirc(pcm ?? synthLoop());
    return { frames: programme.frames };
  },
  listen({ shapes, radius }) {
    const startFrame = frameAtRadius(radius);
    const damage = new DamageMap(shapes);
    const reading = play(programme, { startFrame, frames: programme.frames, damage });
    const spot = locateDamage(programme, damage, { status: reading.status, startFrame });
    return { radius, startFrame, spot, ...reading };
  },
  map({ shapes, step }) {
    return {
      step,
      rings: mapDisc(programme, new DamageMap(shapes), { rMin: INNER_RADIUS, rMax: OUTER_RADIUS, step }),
    };
  },
  inspect({ shapes, radius, theta, startFrame }) {
    return microscope(programme, { radius, theta, startFrame, damage: new DamageMap(shapes) });
  },
};

self.onmessage = ({ data: { id, type, ...payload } }) => {
  try {
    self.postMessage({ id, result: handlers[type](payload) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
