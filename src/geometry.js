// The spiral. All lengths are in millimetres.
//
// An Archimedean spiral with pitch p that starts at radius r0 has covered an arc
// length s = pi * (r^2 - r0^2) / p by the time it reaches radius r. (The exact
// expression differs by a relative (p / 2 pi r)^2 / 2, about 1e-10 here.)

import { FRAME_CHANNEL_BITS } from './efm.js';

export const TRACK_PITCH = 1.6e-3;
export const SCAN_SPEED = 1300; // mm/s; the standard allows 1200 to 1400
export const CHANNEL_BIT_RATE = 4_321_800;
export const INNER_RADIUS = 25;
export const OUTER_RADIUS = 58;
export const DISC_RADIUS = 60;
export const HOLE_RADIUS = 7.5;

export const BIT_LENGTH = SCAN_SPEED / CHANNEL_BIT_RATE; // ~0.30 um
export const FRAME_LENGTH = FRAME_CHANNEL_BITS * BIT_LENGTH; // ~0.177 mm
export const FRAMES_PER_SECOND = CHANNEL_BIT_RATE / FRAME_CHANNEL_BITS; // 7350

export const radiusAt = (s) => Math.sqrt(INNER_RADIUS ** 2 + (s * TRACK_PITCH) / Math.PI);

export const arcLengthAt = (r) => (Math.PI * (r * r - INNER_RADIUS ** 2)) / TRACK_PITCH;

/** Unwrapped angle in radians, zero where the programme area starts. */
export const angleAtRadius = (r) => (2 * Math.PI * (r - INNER_RADIUS)) / TRACK_PITCH;

/** Position on the disc after `s` mm of track. */
export function pointAt(s) {
  const r = radiusAt(s);
  const theta = angleAtRadius(r);
  return { r, theta, x: r * Math.cos(theta), y: r * Math.sin(theta) };
}

export const TRACK_LENGTH = arcLengthAt(OUTER_RADIUS);
export const DISC_FRAMES = Math.floor(TRACK_LENGTH / FRAME_LENGTH);

/** First frame of the revolution at radius r that starts at angle zero. */
export function frameAtRadius(r) {
  const turn = Math.round((r - INNER_RADIUS) / TRACK_PITCH);
  return Math.round(arcLengthAt(INNER_RADIUS + turn * TRACK_PITCH) / FRAME_LENGTH);
}

export const framesPerTurn = (r) => (2 * Math.PI * r) / FRAME_LENGTH;
