// A close-up of a few neighbouring turns: the pits, the damage, and what the
// photodiode makes of the middle one. It reads frames exactly as the player does,
// noise included, so the misread bits it shows are the ones the decoder had to face.

import { FRAME_CHANNEL_BITS } from './efm.js';
import { FRAME_BYTES } from './circ.js';
import { BIT_LENGTH, FRAME_LENGTH, arcLengthAt, pointAt, INNER_RADIUS, TRACK_PITCH } from './geometry.js';
import { toLevels } from './channel.js';
import { readFrame } from './player.js';

export const VIEW_BITS = 200;

/** Read `bits` channel bits of track, starting anywhere on the disc. */
function readTrack(programme, startFrame, firstBit, bits, damage) {
  const levels = new Int8Array(bits);
  const received = new Int8Array(bits);
  const signal = new Float32Array(bits);
  const N = programme.frames;
  for (let i = 0; i < bits;) {
    const frame = Math.floor((firstBit + i) / FRAME_CHANNEL_BITS);
    const o = ((((frame - startFrame) % N) + N) % N) * FRAME_BYTES;
    const reading = readFrame(programme.symbols.subarray(o, o + FRAME_BYTES), frame, damage);
    const receivedLevels = toLevels(reading.received);
    for (let b = firstBit + i - frame * FRAME_CHANNEL_BITS; b < FRAME_CHANNEL_BITS && i < bits; b++, i++) {
      levels[i] = reading.levels[b];
      received[i] = receivedLevels[b];
      signal[i] = reading.signal[b];
    }
  }
  return { levels, received, signal };
}

/**
 * Find a spot worth looking at: where the worst damage in a reading begins.
 * A frame's status can come from the frame after it, because each C1 word is
 * split across two frames, so this searches both for the misread bits themselves.
 * @param {object} programme from encodeCirc
 * @param {import('./damage.js').DamageMap} damage
 * @param {{status: Uint8Array, startFrame: number}} reading
 * @returns {{radius: number, theta: number}}
 */
export function locateDamage(programme, damage, { status, startFrame }) {
  const worst = status.reduce((a, b) => Math.max(a, b), 0);
  const firstBit = (startFrame + (worst ? status.indexOf(worst) : 0)) * FRAME_CHANNEL_BITS;
  let offset = 0;
  if (worst) {
    const from = pointAt(firstBit * BIT_LENGTH).r;
    const { levels, received } = readTrack(
      programme, startFrame, firstBit, 2 * FRAME_CHANNEL_BITS, damage.band(from - 0.05, from + 0.05),
    );
    // Misread bits in view for each possible position of the microscope.
    const counts = [];
    for (let at = 0; at + VIEW_BITS <= levels.length; at += 10) {
      let wrong = 0;
      for (let i = at; i < at + VIEW_BITS; i++) if (levels[i] !== received[i]) wrong++;
      counts.push(wrong);
    }
    // Stop at the edge of the damage, where good and bad signal are both in view.
    const most = counts.reduce((a, b) => Math.max(a, b), 0);
    offset = 10 * counts.findIndex((c) => c >= most / 2) + VIEW_BITS / 2;
  }
  const { r, theta } = pointAt((firstBit + offset) * BIT_LENGTH);
  return { radius: r, theta };
}

/**
 * @param {object} programme from encodeCirc
 * @param {{radius: number, theta: number, startFrame: number, damage: object,
 *   bits?: number, turns?: number}} view `startFrame` is where the programme begins
 * @returns {{turns: {levels: Int8Array, severity: Float32Array}[],
 *   signal: Float32Array, misread: number, bits: number}}
 */
export function microscope(programme, view) {
  const { radius, theta, startFrame, damage, bits = VIEW_BITS, turns = 5 } = view;
  const local = damage.band(radius - 0.05, radius + 0.05);
  const middle = (turns - 1) / 2;
  const angle = ((theta / (2 * Math.PI)) % 1 + 1) % 1;
  const turn = Math.round((radius - INNER_RADIUS) / TRACK_PITCH - angle);
  const rows = Array.from({ length: turns }, (_, t) => {
    const r = INNER_RADIUS + (Math.max(middle, turn) + t - middle + angle) * TRACK_PITCH;
    const firstBit = Math.max(0, Math.round(arcLengthAt(r) / BIT_LENGTH) - (bits >> 1));
    const severity = Float32Array.from({ length: bits }, (_, i) => {
      const p = pointAt((firstBit + i) * BIT_LENGTH);
      return local.severityAt(p.x, p.y);
    });
    return { ...readTrack(programme, startFrame, firstBit, bits, local), severity };
  });
  const { levels, received, signal } = rows[middle];
  let misread = 0;
  for (let i = 0; i < bits; i++) if (received[i] !== levels[i]) misread++;
  return { turns: rows.map(({ levels: l, severity }) => ({ levels: l, severity })), signal, misread, bits };
}
