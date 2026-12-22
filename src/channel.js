// The optical channel: pits and lands -> photodiode signal -> channel bits.
//
// Model: the spot is a Gaussian whose width matches a 780 nm laser and NA 0.45.
// It blurs the pit pattern, damage scales the result, electronics add white noise,
// and the player slices the signal at zero, once per channel bit.

import { BIT_LENGTH } from './geometry.js';

export const WAVELENGTH_UM = 0.78;
export const NUMERICAL_APERTURE = 0.45;
/** Spot full width at half maximum, about lambda / (2 NA), in micrometres. */
export const SPOT_FWHM_UM = WAVELENGTH_UM / (2 * NUMERICAL_APERTURE);
/** RMS noise relative to a full-scale signal. A model choice, not a measurement. */
export const DEFAULT_NOISE = 0.05;

const SIGMA_BITS = SPOT_FWHM_UM / 2.3548 / (BIT_LENGTH * 1000);
const REACH = 4;

// Weight of each neighbouring bit cell, sampled at the centre of a cell:
// the Gaussian integrated over that cell, by Simpson's rule.
const KERNEL = Float64Array.from({ length: 2 * REACH + 1 }, (_, i) => {
  const g = (x) => Math.exp(-(x * x) / (2 * SIGMA_BITS ** 2));
  const x = i - REACH;
  return (g(x - 0.5) + 4 * g(x) + g(x + 0.5)) / 6;
});
const KERNEL_SUM = KERNEL.reduce((a, b) => a + b, 0);
KERNEL.forEach((w, i) => { KERNEL[i] = w / KERNEL_SUM; });

/** Integrate edges (NRZI) into levels: +1 for land, -1 for pit. */
export function toLevels(bits, start = 1) {
  const levels = new Int8Array(bits.length);
  let level = start;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i]) level = -level;
    levels[i] = level;
  }
  return levels;
}

/**
 * The photodiode signal, one sample per channel bit.
 * @param {Int8Array} levels
 * @param {(bit: number) => number} severity signal loss at each bit, 0..1
 * @param {() => number} normal source of standard normal deviates
 */
export function readSignal(levels, severity, normal, noise = DEFAULT_NOISE) {
  const n = levels.length;
  const signal = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -REACH; k <= REACH; k++) {
      const j = i + k < 0 ? 0 : i + k >= n ? n - 1 : i + k;
      sum += KERNEL[k + REACH] * levels[j];
    }
    signal[i] = sum * (1 - severity(i)) + noise * normal();
  }
  return signal;
}

/** Slice at zero and differentiate back into edges. */
export function sliceSignal(signal, start = 1) {
  const bits = new Uint8Array(signal.length);
  let previous = start;
  for (let i = 0; i < signal.length; i++) {
    const level = signal[i] >= 0 ? 1 : -1;
    bits[i] = level === previous ? 0 : 1;
    previous = level;
  }
  return bits;
}
