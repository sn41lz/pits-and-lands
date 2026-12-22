// The player: reads a stretch of a damaged disc and decodes it back to audio.

import { C1, C2 } from './rs.js';
import {
  AUDIO_BYTES, C2_BYTES, FRAME_BYTES, INTERLEAVE_STEP, MAX_INTERLEAVE, PARITY_INVERT,
  SAMPLES_PER_FRAME, SCRAMBLE, SCRAMBLE_DELAY, symbolDelay,
} from './circ.js';
import { encodeFrame, decodeSymbol, FIRST_SYMBOL_BIT, SYMBOL_PITCH_BITS, FRAME_CHANNEL_BITS } from './efm.js';
import { toLevels, readSignal, sliceSignal, DEFAULT_NOISE } from './channel.js';
import { gaussian } from './prng.js';
import { BIT_LENGTH, FRAME_LENGTH, pointAt, frameAtRadius, framesPerTurn } from './geometry.js';

/** What happened to each physical frame on the disc. */
export const STATUS = { CLEAN: 0, C1_FIXED: 1, C2_FIXED: 2, LOST: 3 };

// Frames needed before and after a window so that every C2 word touching it is
// complete: 108 of interleave, 2 of sample delay, 1 of symbol delay, 1 spare.
const MARGIN = MAX_INTERLEAVE + 4;
// C1 may fill in at most 3 erasures. Using all 4 would leave nothing to detect a
// wrong answer with, and C2 copes far better with a flag than with a lie.
const C1_MAX_ERASURES = 3;
const PROBES_PER_FRAME = 6;

/**
 * Read one physical frame through the optical channel. The noise depends only on
 * the seed and the frame, so every reader sees the same errors in the same place.
 * @returns {{levels: Int8Array, signal: Float32Array, received: Uint8Array}}
 */
export function readFrame(symbols, discFrame, damage, noise = DEFAULT_NOISE, seed = 1) {
  const bits = encodeFrame([0, ...symbols]); // subcode byte is left at zero
  const start = discFrame * FRAME_LENGTH;
  const step = SYMBOL_PITCH_BITS;
  const severity = Array.from({ length: Math.ceil(FRAME_CHANNEL_BITS / step) + 1 }, (_, i) => {
    const p = pointAt(start + i * step * BIT_LENGTH);
    return damage.severityAt(p.x, p.y);
  });
  const normal = gaussian(Math.imul(discFrame + 1, 0x9e3779b1) ^ seed);
  const levels = toLevels(bits);
  const signal = readSignal(levels, (b) => severity[(b / step) | 0], normal, noise);
  return { levels, signal, received: sliceSignal(signal) };
}

function demodulate(received, outBytes, outFlags) {
  for (let i = 0; i < FRAME_BYTES; i++) {
    const byte = decodeSymbol(received, i + 1);
    outBytes[i] = byte < 0 ? 0 : byte;
    outFlags[i] = byte < 0 ? 1 : 0;
  }
}

/**
 * Play `frames` frames of the disc starting at physical frame `startFrame`.
 *
 * @param {{frames: number, symbols: Uint8Array, pcm: Int16Array}} programme from encodeCirc
 * @param {object} options
 * @param {number} options.startFrame physical frame on the spiral
 * @param {number} options.frames how many frames of audio to return
 * @param {import('./damage.js').DamageMap} [options.damage]
 * @param {(discFrame: number) => boolean} [options.eraseFrame] wipe whole frames,
 *   bypassing the optical model. Used to test the code itself.
 * @returns {{pcm: Int16Array, bad: Uint8Array, status: Uint8Array, stats: object}}
 *   `bad` marks samples the decoder knows it could not recover.
 */
export function play(programme, options) {
  const {
    startFrame, frames, damage = null, eraseFrame = null,
    noise = DEFAULT_NOISE, seed = 1,
  } = options;
  const N = programme.frames;
  const total = frames + 2 * MARGIN;
  const first = startFrame - MARGIN;
  // The programme is lined up so the returned window starts at its first sample.
  const contentFrame = (k) => (((k - MARGIN) % N) + N) % N;

  // 1. Read the disc.
  const raw = new Uint8Array(total * FRAME_BYTES);
  const erased = new Uint8Array(total * FRAME_BYTES);
  const touched = new Uint8Array(total);
  let local = null;
  if (damage && !damage.empty) {
    const from = pointAt(Math.max(0, first) * FRAME_LENGTH).r;
    const to = pointAt((first + total) * FRAME_LENGTH).r;
    local = damage.band(from - 0.01, to + 0.01);
    if (local.empty) local = null;
  }
  for (let k = 0; k < total; k++) {
    const o = k * FRAME_BYTES;
    const c = contentFrame(k) * FRAME_BYTES;
    const symbols = programme.symbols.subarray(c, c + FRAME_BYTES);
    raw.set(symbols, o);
    const discFrame = first + k;
    if (eraseFrame?.(discFrame)) {
      touched[k] = 1;
      raw.fill(0, o, o + FRAME_BYTES);
      erased.fill(1, o, o + FRAME_BYTES);
      continue;
    }
    if (!local || discFrame < 0) continue;
    for (let p = 0; p < PROBES_PER_FRAME; p++) {
      const { x, y } = pointAt((discFrame + (p + 0.5) / PROBES_PER_FRAME) * FRAME_LENGTH);
      if (local.severityAt(x, y) > 0) { touched[k] = 1; break; }
    }
    if (touched[k]) {
      demodulate(readFrame(symbols, discFrame, local, noise, seed).received,
        raw.subarray(o, o + FRAME_BYTES), erased.subarray(o, o + FRAME_BYTES));
    }
  }

  // 2. C1: undo the 1-frame delay, fix small errors, flag whatever is beyond repair.
  const words1 = total - 1;
  const data = new Uint8Array(words1 * C2_BYTES);
  const c1 = new Uint8Array(words1); // STATUS.CLEAN, C1_FIXED, or C2_FIXED meaning "failed"
  const word1 = new Uint8Array(FRAME_BYTES);
  const stats = {
    frames, c1Fixed: 0, c1Failed: 0, c2Fixed: 0, c2Failed: 0,
    lostSamples: 0, silentErrors: 0, totalSamples: frames * SAMPLES_PER_FRAME * 2,
  };
  const inWindow = (k) => k >= MARGIN && k < MARGIN + frames;
  for (let w = 0; w < words1; w++) {
    const erasures = [];
    for (let i = 0; i < FRAME_BYTES; i++) {
      const o = (w + symbolDelay(i)) * FRAME_BYTES + i;
      word1[i] = raw[o] ^ PARITY_INVERT[i];
      if (erased[o]) erasures.push(i);
    }
    if (touched[w] || touched[w + 1]) {
      const fixed = erasures.length > C1_MAX_ERASURES ? -1 : C1.decode(word1, erasures);
      if (fixed < 0) c1[w] = STATUS.C2_FIXED;
      else if (fixed > 0 || erasures.length) c1[w] = STATUS.C1_FIXED;
      if (inWindow(w)) {
        if (fixed < 0) stats.c1Failed++;
        else if (c1[w]) stats.c1Fixed++;
      }
    }
    for (let i = 0; i < C2_BYTES; i++) data[w * C2_BYTES + i] = word1[i];
  }

  // 3. C2: undo the long interleave, use C1's flags as erasures.
  const words2 = words1 - MAX_INTERLEAVE;
  const audio = new Uint8Array(words2 * C2_BYTES);
  const flags = new Uint8Array(words2 * C2_BYTES);
  const lost = new Uint8Array(words1);
  const word2 = new Uint8Array(C2_BYTES);
  for (let q = 0; q < words2; q++) {
    const erasures = [];
    let suspicious = false;
    for (let i = 0; i < C2_BYTES; i++) {
      const w = q + INTERLEAVE_STEP * i;
      word2[i] = data[w * C2_BYTES + i];
      if (c1[w] === STATUS.C2_FIXED) erasures.push(i);
      if (c1[w]) suspicious = true;
    }
    if (suspicious) {
      const fixed = C2.decode(word2, erasures);
      if (fixed < 0) {
        const unreliable = erasures.length ? erasures : word2.keys();
        for (const i of unreliable) {
          flags[q * C2_BYTES + i] = 1;
          lost[q + INTERLEAVE_STEP * i] = 1;
        }
      }
      if (inWindow(q)) {
        if (fixed < 0) stats.c2Failed++;
        else if (fixed > 0) stats.c2Fixed++;
      }
    }
    audio.set(word2, q * C2_BYTES);
  }

  // 4. Unscramble back into samples.
  const pcm = new Int16Array(stats.totalSamples);
  const bad = new Uint8Array(stats.totalSamples);
  for (let a = 0; a < frames; a++) {
    for (let j = 0; j < AUDIO_BYTES; j += 2) {
      const o = (MARGIN + a + SCRAMBLE_DELAY[j]) * C2_BYTES + SCRAMBLE[j];
      const n = a * SAMPLES_PER_FRAME * 2 + (j >> 1);
      pcm[n] = (audio[o] << 8) | audio[o + 1];
      bad[n] = flags[o] | flags[o + 1];
      if (bad[n]) stats.lostSamples++;
      else if (pcm[n] !== programme.pcm[n % programme.pcm.length]) stats.silentErrors++;
    }
  }

  // 5. Per-frame verdicts for the error map.
  const status = new Uint8Array(frames);
  for (let a = 0; a < frames; a++) {
    const w = MARGIN + a;
    status[a] = lost[w] ? STATUS.LOST : c1[w];
  }
  return { pcm, bad, status, stats };
}

/**
 * Read one full turn at evenly spaced radii and report what happened where.
 * @returns {{radius: number, status: Uint8Array}[]} status index 0 is angle zero
 */
export function mapDisc(programme, damage, { rMin, rMax, step = 0.25, noise, seed } = {}) {
  const rings = [];
  if (damage.empty) return rings;
  for (let radius = rMin; radius <= rMax + 1e-9; radius += step) {
    if (damage.band(radius - 0.01, radius + 0.01).empty) continue;
    const { status } = play(programme, {
      startFrame: frameAtRadius(radius),
      frames: Math.ceil(framesPerTurn(radius)),
      damage, noise, seed,
    });
    rings.push({ radius, status });
  }
  return rings;
}
